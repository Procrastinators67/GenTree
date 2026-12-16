"""Probe: connect/statement trace after removing the churn."""
import os
import sys

sys.argv = ["pytest"]
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
sys.path.insert(0, ".")
from config.env import _load_env_files as load_env_files

load_env_files()
import django

django.setup()

from django.db.backends.utils import CursorWrapper
from django.db.backends.postgresql.base import DatabaseWrapper

original_connect = DatabaseWrapper.connect
original_execute = CursorWrapper.execute
state = {"n": 0}


def traced_connect(self):
    state["n"] += 1
    name = self.settings_dict.get("NAME")
    try:
        result = original_connect(self)
    except Exception as exc:
        print(f"  [connect #{state['n']}] NAME={name!r} FAILED:", type(exc).__name__, str(exc)[:90])
        raise
    try:
        pid = self.connection.get_backend_pid()
    except Exception:
        pid = "?"
    print(f"  [connect #{state['n']}] NAME={name!r} ok pid={pid}")
    return result


def traced_execute(self, sql, params=None):
    text = " ".join(str(sql).split())[:95]
    try:
        result = original_execute(self, sql, params)
    except Exception as exc:
        print("  [FAIL]", text, "|", type(exc).__name__, str(exc)[:80])
        raise
    print("  [ok]  ", text)
    return result


DatabaseWrapper.connect = traced_connect
CursorWrapper.execute = traced_execute

from django.test.utils import setup_databases

try:
    setup_databases(verbosity=0, interactive=False, keepdb=False)
    print("SETUP OK")
except Exception as exc:
    print("FAILED:", type(exc).__name__, str(exc)[:150])
