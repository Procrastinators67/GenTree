"""Test whether the pooled endpoint can serve the test database."""
import os

import django

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
django.setup()

import psycopg2  # noqa: E402

from config.env import _load_env_files  # noqa: E402

_load_env_files()

pooled = os.environ["DATABASE_URL"]
direct = os.environ["DATABASE_URL_UNPOOLED"]

for label, url, dbname in [
    ("pooler -> neondb", pooled, "neondb"),
    ("pooler -> test_neondb", pooled, "test_neondb"),
    ("direct -> test_neondb", direct, "test_neondb"),
]:
    try:
        conn = psycopg2.connect(url, dbname=dbname, sslmode="require", connect_timeout=15)
        with conn.cursor() as cur:
            cur.execute("SELECT current_database(), count(*) FROM django_content_type")
            row = cur.fetchone()
        print("OK   %-24s db=%s content_types=%s" % (label, row[0], row[1]))
        conn.close()
    except Exception as err:
        print("FAIL %-24s -> %s: %s" % (label, type(err).__name__, str(err)[:80]))
