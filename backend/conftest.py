"""Shared pytest fixtures.

The Neon direct endpoint closes a TLS session that is still open on another
database. Django's test runner issues ``CREATE DATABASE`` on the main
connection and then opens a fresh connection to the new test database, which
leaves the first socket alive on the old database. Neon drops that socket and
the next query fails with "SSL connection has been closed unexpectedly".

Closing every connection after the test database has been created makes sure
the stale socket is gone before the tests start using the test database.
"""
import pytest
from django.db import connections


@pytest.fixture(scope="session", autouse=True)
def _close_stale_connections():
    """Close leftover connections once the test database is ready."""
    yield
    connections.close_all()


@pytest.fixture(autouse=True)
def _close_connection_after_test():
    """Close the database connection after each test.

    Each test runs in a transaction that is rolled back, so the connection is
    left in a state where the next test can reuse it. Closing it keeps the
    number of open sessions on the shared Neon database low, which is what
    lets Django drop the test database at the end of the run.
    """
    yield
    connections.close_all()
