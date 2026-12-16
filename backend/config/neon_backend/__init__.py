"""Custom PostgreSQL backend for Neon-hosted databases.

Django resolves a custom database backend by importing ``<ENGINE>.base`` and
reading the ``DatabaseWrapper`` subclass from it. This package provides that
wrapper, which swaps in a creation helper able to build and tear down the
test database on a shared, pooled Postgres host such as Neon.

The creation helper lives in :mod:`config.db_backends`.
"""
