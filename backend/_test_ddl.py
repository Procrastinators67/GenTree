"""Apply the trigger DDL statement by statement to find the failing one."""
import importlib
import os

import django

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
django.setup()

from django.db import connection  # noqa: E402

m = importlib.import_module("family.migrations.0003_birth_order_trigger")

statements = [
    ("relationship function", m.RELATIONSHIP_FUNCTION),
    ("relationship trigger", m.RELATIONSHIP_TRIGGER),
    ("person function", m.PERSON_FUNCTION),
    ("person trigger", m.PERSON_TRIGGER),
]

with connection.cursor() as cur:
    for label, sql in statements:
        try:
            cur.execute(sql)
            print("OK   %s" % label)
        except Exception as err:
            print("FAIL %s -> %s: %s" % (label, type(err).__name__, str(err)[:100]))
            break

    for statement in (
        m.DROP_TRIGGER_PERSON,
        m.DROP_TRIGGER_RELATIONSHIP,
        m.DROP_FUNCTION_PERSON,
        m.DROP_FUNCTION_RELATIONSHIP,
    ):
        cur.execute(statement)
    print("cleaned up")
