"""Verify every pinned requirement resolves and imports.

Used as a pre-deploy sanity check for the container build.
"""
import importlib
import importlib.metadata as metadata

REQUIREMENTS = {
    "Django": "django",
    "djangorestframework": "rest_framework",
    "djangorestframework-simplejwt": "rest_framework_simplejwt",
    "django-cors-headers": "corsheaders",
    "psycopg2-binary": "psycopg2",
    "dj-database-url": "dj_database_url",
    "gunicorn": "gunicorn",
    "whitenoise": "whitenoise",
    "Pillow": "PIL",
    "python-dotenv": "dotenv",
    "django-storages": "storages",
    "boto3": "boto3",
    "pytest": "pytest",
    "pytest-django": "pytest_django",
    "httpx": "httpx",
}


def main() -> int:
    missing = 0
    for package, module in REQUIREMENTS.items():
        try:
            version = metadata.version(package)
        except metadata.PackageNotFoundError:
            print("  FAIL", package.ljust(30), "not installed")
            missing += 1
            continue
        try:
            importlib.import_module(module)
        except Exception as exc:  # noqa: BLE001
            print("  FAIL", package.ljust(30), f"{type(exc).__name__}: {exc}")
            missing += 1
            continue
        print("  OK  ", package.ljust(30), version)

    print()
    print("missing:", missing)
    return 1 if missing else 0


if __name__ == "__main__":
    raise SystemExit(main())
