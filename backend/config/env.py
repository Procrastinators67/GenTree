"""Load environment variables from the project root's env files.

Neon's CLI writes the branch's variables into ``.env.local`` (or ``.env`` when
that file already exists) at the repository root, one directory above the
``backend`` package. Django is run from ``backend/``, so the loader walks up
to find the repository root.

Values already present in ``os.environ`` always win, so an explicit
environment variable (as set by a hosting platform) overrides the file.
"""
import os
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
REPO_ROOT = BASE_DIR.parent


def _load_env_files() -> None:
    # Ordered by precedence: the first file found wins for a given key.
    # .env.local holds machine-specific or secret values; .env is shared.
    for candidate in (
        REPO_ROOT / ".env.local",
        REPO_ROOT / ".env",
        BASE_DIR / ".env.local",
        BASE_DIR / ".env",
    ):
        if candidate.is_file():
            load_dotenv(candidate, override=False)


_load_env_files()
