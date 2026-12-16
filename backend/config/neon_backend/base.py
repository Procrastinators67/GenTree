"""PostgreSQL database wrapper that uses :class:`NeonTestDatabaseCreation`."""
from django.db.backends.postgresql import base as postgresql_base
from django.db.utils import OperationalError

from config.db_backends import NeonTestDatabaseCreation


class DatabaseWrapper(postgresql_base.DatabaseWrapper):
    """PostgreSQL wrapper with a Neon-aware test database creation helper."""

    creation_class = NeonTestDatabaseCreation

    def ensure_connection(self):
        """Open the connection, retrying once if Neon dropped the socket.

        Neon closes a TLS session that has been open for a while without
        traffic, so a long migration or a big test suite hits "SSL connection
        has been closed unexpectedly" on whichever statement happened to be
        running when the socket died.

        The retry only rebuilds the connection, so no statement is applied
        twice.
        """
        try:
            return super().ensure_connection()
        except OperationalError as error:
            if not _is_dropped_connection(error):
                raise
            self._discard_connection()
            return super().ensure_connection()

    def _discard_connection(self):
        """Throw the connection away so the next query opens a new socket.

        ``close()`` only shuts the socket down. The closed psycopg2 object
        stays in place and the next query reuses it, which fails with
        "connection already closed" once the server has ended the session.
        Clearing the attribute forces a brand new connection.
        """
        self.close()
        self.connection = None


def _is_dropped_connection(error):
    """True when the failure was caused by the server closing the socket."""
    message = str(error).lower()
    return "ssl connection has been closed" in message or (
        "server closed the connection" in message
    )
