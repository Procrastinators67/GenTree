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
from django.db import connections


class Command(MigrateCommand):
    """``migrate`` with the direct (unpooled) Neon connection when available."""

    def handle(self, *args, **options):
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
        is_test_database = bool(original_name) and original_name.startswith("test_")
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

        try:
            super().handle(*args, **options)
        finally:
            # Restore the pooled configuration for the rest of the process.
            database.settings_dict["NAME"] = original_name
            pooled = dj_database_url.parse(settings.DATABASE_URL)
            database.settings_dict["HOST"] = pooled.get("HOST", "")
            database.settings_dict["PORT"] = pooled.get("PORT", "")
            database.settings_dict["NAME"] = original_name or pooled.get("NAME", "")
            database.settings_dict["USER"] = pooled.get("USER", "")
            database.settings_dict["PASSWORD"] = pooled.get("PASSWORD", "")
