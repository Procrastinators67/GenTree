"""Test whether TCP keepalives cause Neon to close the SSL connection."""
import os

import django

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
django.setup()

import psycopg2  # noqa: E402

from config.env import _load_env_files  # noqa: E402

_load_env_files()

url = os.environ["DATABASE_URL_UNPOOLED"]

for label, options in [
    ("plain sslmode=require", {"sslmode": "require", "connect_timeout": 15}),
    (
        "with keepalives",
        {
            "sslmode": "require",
            "connect_timeout": 15,
            "keepalives": 1,
            "keepalives_idle": 30,
            "keepalives_interval": 10,
            "keepalives_count": 5,
        },
    ),
]:
    try:
        conn = psycopg2.connect(url, **options)
        with conn.cursor() as cur:
            cur.execute("SELECT 1")
            cur.fetchone()
        print("OK   %s" % label)
        conn.close()
    except Exception as err:
        print("FAIL %s -> %s: %s" % (label, type(err).__name__, str(err)[:90]))
