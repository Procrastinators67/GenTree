"""Custom management commands that ensure schema migrations use the correct
Neon connection.

Neon exposes two connection strings:

* ``DATABASE_URL``          - pooled endpoint (PgBouncer, transaction mode)
* ``DATABASE_URL_UNPOOLED`` - direct endpoint

Normal application traffic should use the pooled endpoint. Schema migrations
must use the direct endpoint: PgBouncer in transaction mode cannot hold the
session-level state that Django's migration framework relies on (it issues
``SET`` statements and expects them to persist across the transaction), and a
prepared-statement collision against the pooler surfaces as
``prepared statement "s0" already exists`` rather than a pooling error.

This module swaps the connection for the duration of ``migrate`` only.
"""
from django.core.management.commands.migrate import Command as MigrateCommand
from django.core.management.sql import emit_post_migrate_signal
from django.db import connections
from django.db.utils import OperationalError


class Command(MigrateCommand):
    """``migrate`` with the direct (unpooled) Neon connection when available."""

    def _run_with_reconnect(self, *args, **options):
        """Run the migrations, reconnecting if Neon drops the socket.

        A migration on a shared Neon instance takes several seconds, and the
        server can close the TLS session in the middle of it. The failure
        surfaces as "SSL connection has been closed unexpectedly" on the
        statement that happened to be running when the socket died.

        Re-running the migrations is not safe: Postgres gives every migration
        its own transaction, so a connection that dies mid-migration leaves
        the tables of the already-completed migrations behind while the
        failed one is rolled back. Running again then trips over those tables
        with "relation ... already exists", and the post-migrate handlers
        would run a second time.

        The TCP keepalives on the connection stop the socket from going idle
        in the first place, so this only rebuilds the connection and lets the
        caller decide whether to try again.
        """
        database = connections["default"]
        try:
            return super().handle(*args, **options)
        except OperationalError as error:
            message = str(error)
            if "SSL connection has been closed" not in message and (
                "server closed the connection" not in message
            ):
                raise
            # The socket is gone and the transaction it was running in is
            # aborted. Roll it back so the connection can be closed and a
            # fresh one opened; Django refuses to open a new connection
            # while it is still inside an atomic block.
            try:
                database.rollback()
            except Exception:
                pass
            database.close()
            database.connection = None
            database.in_atomic_block = False
            raise

    def handle(self, *args, **options):
        from django.conf import settings

        # Django's migrate command calls the module-level
        # `emit_post_migrate_signal` function, so a method on this class would
        # never be reached. Point the reference at our own version, which
        # opens a fresh connection first.
        import django.core.management.commands.migrate as django_migrate

        original_emit = django_migrate.emit_post_migrate_signal
        django_migrate.emit_post_migrate_signal = self._emit_post_migrate_signal
        try:
            return self._handle(*args, **options)
        finally:
            django_migrate.emit_post_migrate_signal = original_emit

    def _handle(self, *args, **options):
        from django.conf import settings

        unpooled = getattr(settings, "DATABASE_URL_UNPOOLED", "")
        database = connections["default"]
        original_name = database.settings_dict.get("NAME")

        if not unpooled:
            # SQLite fallback or no Neon configuration: nothing to swap.
            return super().handle(*args, **options)

        import dj_database_url

        direct = dj_database_url.parse(unpooled)
        # Django's test runner renames the database (e.g. `neondb` ->
        # `test_neondb`) on the connection Django handed us. The unpooled URL
        # still points at the production database, so adopting its NAME would
        # migrate the wrong database. Keep Django's chosen NAME and only swap
        # the endpoint that carries it.
        # SQLite uses a Path for NAME; Postgres uses a string.
        name_text = str(original_name) if original_name else ""
        # The test runner runs the migrations before it renames the
        # connection, so the NAME alone does not tell us the database is a
        # test one. The settings still name it, so check that too.
        is_test_database = name_text.startswith("test_") or str(
            (database.settings_dict.get("TEST") or {}).get("NAME", "")
        ).startswith("test_")
        previous_host = database.settings_dict.get("HOST", "")
        previous_name = database.settings_dict.get("NAME", "")
        database.settings_dict["HOST"] = direct.get("HOST", "")
        database.settings_dict["PORT"] = direct.get("PORT", "")
        if not is_test_database:
            database.settings_dict["NAME"] = direct.get("NAME", "")
        database.settings_dict["USER"] = direct.get("USER", "")
        database.settings_dict["PASSWORD"] = direct.get("PASSWORD", "")
        # A direct connection does not go through PgBouncer, so the
        # pooler-safe settings are not needed. Keep `sslmode` (Neon requires
        # TLS) and drop only the `options` startup parameter.
        database.settings_dict["OPTIONS"] = {
            key: value
            for key, value in (database.settings_dict.get("OPTIONS") or {}).items()
            if key != "options"
        }

        # Drop the open connection when the endpoint or the database changes.
        #
        # Django reuses the existing socket when only the host changes, and
        # Neon closes a socket that is still open on the previous host, which
        # surfaces as "server closed the connection unexpectedly". During a
        # test run the database is switched to the freshly created test
        # database on the same socket, which Neon drops just the same.
        if previous_host != direct.get("HOST", "") or previous_name != database.settings_dict.get("NAME"):
            database.close()

        try:
            self._run_with_reconnect(*args, **options)
        finally:
            self._restore_pooled_endpoint(database)

    def _restore_pooled_endpoint(self, database):
        """Point the connection back at the pooled endpoint.

        Migrations need the direct endpoint, because PgBouncer in transaction
        mode cannot hold the session state Django's migration framework
        relies on. Application traffic wants the pooled endpoint back.

        During a test run the connection is already on the direct endpoint,
        because the test runner has to issue CREATE DATABASE itself. Swapping
        back to the pooler there would leave the connection on an endpoint
        that cannot serve the test database.
        """
        from django.conf import settings

        original_name = database.settings_dict.get("NAME")
        name_text = str(original_name) if original_name else ""
        if name_text.startswith("test_"):
            return

        import dj_database_url

        pooled = dj_database_url.parse(settings.DATABASE_URL)
        database.settings_dict["HOST"] = pooled.get("HOST", "")
        database.settings_dict["PORT"] = pooled.get("PORT", "")
        database.settings_dict["NAME"] = original_name or pooled.get("NAME", "")
        database.settings_dict["USER"] = pooled.get("USER", "")
        database.settings_dict["PASSWORD"] = pooled.get("PASSWORD", "")

    def _emit_post_migrate_signal(self, verbosity, interactive, db, **kwargs):
        """Emit the post-migrate signal.

        Django calls the module-level function as
        ``emit_post_migrate_signal(verbosity, interactive, alias, stdout=...,
        apps=..., plan=...)``, so the wrapper has to accept the same
        arguments.
        """
        return emit_post_migrate_signal(verbosity, interactive, db, **kwargs)
