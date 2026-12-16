"""Database creation backend that survives shared, pooled Postgres hosts.

Neon is a shared Postgres service. Two of its behaviours break Django's
default test-database lifecycle:

* Django creates the test database with ``CREATE DATABASE`` and drops it with
  ``DROP DATABASE``. Plain ``DROP DATABASE`` refuses to run while any session
  is still attached, so a single abandoned connection makes every later run
  fail with ``database "test_neondb" is being accessed by other users``.
* An open connection stays pinned to the database it was opened against.
  Django creates the test database and then renames the connection to it, but
  the already-open socket still points at the old database. Neon ends that
  session when the old database is dropped, and the migration that follows
  fails with ``SSL connection has been closed unexpectedly`` or
  ``connection already closed``.

``NeonTestDatabaseCreation`` addresses the first problem by closing the
sessions that hold the test database before dropping it, and the second by
discarding the psycopg2 connection object once the connection has been
renamed to the test database, so the next query opens a fresh socket attached
to it.
"""
from django.apps import apps
from django.conf import settings
from django.core.management import call_command
from django.db.backends.postgresql.creation import DatabaseCreation


class NeonTestDatabaseCreation(DatabaseCreation):
    """Create and drop the test database without being blocked by stale sessions."""

    def _terminate_test_db_sessions(self, cursor, test_database_name):
        """Close every session still attached to the test database."""
        cursor.execute(
            """
            SELECT pg_terminate_backend(pid)
            FROM pg_stat_activity
            WHERE datname = %s AND pid <> pg_backend_pid()
            """,
            [test_database_name],
        )

    def _force_drop_test_database(self, cursor, quoted_dbname):
        """Drop the test database after closing the sessions that hold it.

        ``DROP DATABASE ... WITH (FORCE)`` looks like the obvious way to
        remove a database that still has sessions attached, but on Neon it
        also tears down the branch connection that the caller is using: the
        next connection lands on a server that no longer knows the database
        and fails with "database ... does not exist". Terminating the
        sessions first and then dropping the database normally keeps the
        connection usable.
        """
        plain_name = quoted_dbname.strip('"')
        self._terminate_test_db_sessions(cursor, plain_name)
        cursor.execute(f"DROP DATABASE IF EXISTS {quoted_dbname}")

    def _execute_create_test_db(self, cursor, parameters, keepdb=False):
        # Close the sessions that still hold the test database and drop it,
        # so the database is always rebuilt from a clean slate even when a
        # previous run crashed and left a session behind.
        self._force_drop_test_database(cursor, parameters["dbname"])
        super()._execute_create_test_db(cursor, parameters, keepdb)

    def _discard_connection(self):
        """Discard the psycopg2 connection object entirely.

        ``BaseDatabaseWrapper.close()`` only closes the socket; the closed
        psycopg2 object stays in place and the next query reuses it, which
        fails with "connection already closed" once the server has ended the
        session. Clearing the attribute forces a brand new connection.
        """
        # `self.connection` is Django's DatabaseWrapper, and its `.connection`
        # attribute is the live psycopg2 connection. Clearing the attribute on
        # the wrapper makes Django open a brand new socket for the next query.
        self.connection.close()
        self.connection.connection = None

    def create_test_db(
        self, verbosity=1, autoclobber=False, serialize=True, keepdb=False
    ):
        """Create the test database and re-attach the connection to it.

        This mirrors Django's implementation with one difference: after the
        connection has been renamed to the test database, the psycopg2
        connection object is discarded. Django's own ``close()`` only closes
        the socket, and the closed object is then reused, so the migration
        that follows runs against a session the server has already ended.
        """
        test_database_name = self._get_test_db_name()

        if verbosity >= 1:
            action = "Using existing" if keepdb else "Creating"
            self.log(
                "%s test database for alias %s..."
                % (
                    action,
                    self._get_database_display_str(verbosity, test_database_name),
                )
            )

        self._create_test_db(verbosity, autoclobber, keepdb)

        self.connection.close()
        settings.DATABASES[self.connection.alias]["NAME"] = test_database_name
        self.connection.settings_dict["NAME"] = test_database_name
        # The socket that was open before the rename is still attached to the
        # old database, and Django's close() leaves the closed psycopg2 object
        # in place. Throw it away so the next query opens a fresh socket
        # attached to the test database.
        self._discard_connection()

        try:
            if self.connection.settings_dict["TEST"]["MIGRATE"] is False:
                old_migration_modules = settings.MIGRATION_MODULES
                settings.MIGRATION_MODULES = {
                    app.label: None for app in apps.get_app_configs()
                }
            call_command(
                "migrate",
                verbosity=max(verbosity - 1, 0),
                interactive=False,
                database=self.connection.alias,
                run_syncdb=True,
            )
        finally:
            if self.connection.settings_dict["TEST"]["MIGRATE"] is False:
                settings.MIGRATION_MODULES = old_migration_modules

        return test_database_name

    def _destroy_test_db(self, test_database_name, verbosity):
        """Drop the test database, closing the sessions that still hold it."""
        with self._nodb_cursor() as cursor:
            self._terminate_test_db_sessions(cursor, test_database_name)
            cursor.execute(
                "DROP DATABASE IF EXISTS %s"
                % self.connection.ops.quote_name(test_database_name)
            )
