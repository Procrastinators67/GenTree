"""Make ``python manage.py migrate`` use the direct Neon connection.

The command lives in ``config/management/commands/migrate.py`` so it overrides
Django's built-in ``migrate``. Django looks for commands in the app listed
first in ``INSTALLED_APPS`` that provides ``management.commands``; adding
``config`` to the front guarantees this override wins.

Because the app label is ``config`` but the package is imported as ``config``,
the command is discoverable as ``python manage.py migrate``.
"""
