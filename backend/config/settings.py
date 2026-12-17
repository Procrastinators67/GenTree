"""Django settings for GenTree backend."""
import os
import sys
from datetime import timedelta
from pathlib import Path

import dj_database_url
from django.core.exceptions import ImproperlyConfigured

# Load .env / .env.local from the repository root before reading settings.
from config.env import _load_env_files as _load_env

_load_env()

BASE_DIR = Path(__file__).resolve().parent.parent

SECRET_KEY = os.environ.get(
    "DJANGO_SECRET_KEY", "dev-only-insecure-key-change-in-production"
)
DEBUG = os.environ.get("DJANGO_DEBUG", "1") == "1"
ALLOWED_HOSTS = os.environ.get(
    "DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1,*.onrender.com,*.workers.dev"
).split(",")
CSRF_TRUSTED_ORIGINS = os.environ.get(
    "DJANGO_CSRF_TRUSTED_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000"
).split(",")

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "rest_framework",
    "rest_framework_simplejwt",
    "corsheaders",
    # Listed first so its `migrate` command overrides Django's built-in one
    # and migrations run against the direct (unpooled) Neon connection.
    "config",
    "accounts",
    "family",
    "sharing",
    "genealogy",
]

MIDDLEWARE = [
    "corsheaders.middleware.CorsMiddleware",
    "django.middleware.security.SecurityMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "config.urls"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

WSGI_APPLICATION = "config.wsgi.application"

# --- Database -------------------------------------------------------------
# Neon supplies two connection strings:
#   DATABASE_URL          -> pooled (PgBouncer) endpoint, use for app traffic
#   DATABASE_URL_UNPOOLED -> direct endpoint, use for schema migrations
# `dj_database_url` reads DATABASE_URL by default, so the pooled string is
# used for normal queries. Migrations are run by `manage.py migrate`, which
# needs a direct connection; that is handled by the `migrate` override in
# config/management.py.
DATABASE_URL = os.environ.get("DATABASE_URL", "")
DATABASE_URL_UNPOOLED = os.environ.get("DATABASE_URL_UNPOOLED", "")

# True while pytest-django provisions the test database. Detected from the
# command line because pytest sets its flags after settings are imported.
_IS_TEST_RUN = "pytest" in sys.argv or "PYTEST_CURRENT_TEST" in os.environ

# TCP keepalives for every connection to Neon.
#
# A connection that sits idle without any traffic is silently dropped on the
# way back from Neon, and the next statement fails with "SSL connection has
# been closed unexpectedly". That happens during a migration, which is idle
# between the statements of each migration, and in a test suite, which is
# idle between tests. The keepalives keep the socket warm so the session
# survives.
_KEEPALIVE_OPTIONS = {
    "keepalives": 1,
    "keepalives_idle": 30,
    "keepalives_interval": 10,
    "keepalives_count": 5,
}

if DATABASE_URL:
    DATABASES = {
        "default": dj_database_url.config(
            default=f"sqlite:///{BASE_DIR / 'db.sqlite3'}",
            conn_max_age=600,
            conn_health_checks=True,
        )
    }
    # PgBouncer (the Neon pooler) rejects session-level startup parameters,
    # so `statement_timeout` must not be sent in the startup packet. Neon
    # also requires TLS, hence `sslmode=require`.
    DATABASES["default"]["OPTIONS"] = {
        "connect_timeout": 10,
        "sslmode": "require",
        **_KEEPALIVE_OPTIONS,
    }
    if not DATABASE_URL_UNPOOLED:
        raise ImproperlyConfigured(
            "DATABASE_URL_UNPOOLED must be set when DATABASE_URL is set: "
            "migrations need a direct connection, not the pooled endpoint."
        )
    # Django's test runner creates and drops the test database with
    # CREATE/DROP DATABASE, which the Neon PgBouncer pooler cannot handle in
    # transaction mode. During a test run the *main* connection must also use
    # the direct endpoint, because the runner issues CREATE DATABASE over it
    # before switching to the test database.
    _test_db = dj_database_url.config(
        env="DATABASE_URL_UNPOOLED",
        conn_max_age=0,
    )
    _test_db["OPTIONS"] = {
        "sslmode": "require",
        "connect_timeout": 15,
        **_KEEPALIVE_OPTIONS,
    }
    if _IS_TEST_RUN:
        DATABASES["default"] = _test_db
    # The test database's own connections use the direct endpoint as well.
    # The Neon pooler hands out connections per transaction and refuses to
    # serve a database it did not create in the same session, which closes the
    # TLS socket mid-query ("SSL connection has been closed unexpectedly").
    # Custom backend: the stock PostgreSQL wrapper cannot create or drop the
    # test database on a shared Neon host when a stale session is attached.
    DATABASES["default"]["ENGINE"] = "config.neon_backend"
    DATABASES["default"]["TEST"] = {
        "NAME": "test_neondb",
        "USER": _test_db.get("USER"),
        "PASSWORD": _test_db.get("PASSWORD"),
        "HOST": _test_db.get("HOST"),
        "PORT": _test_db.get("PORT"),
        # The direct Neon endpoint closes the TLS handshake unless the client
        # explicitly requires SSL; without this the server drops the socket
        # mid-handshake ("SSL connection has been closed unexpectedly").
        "OPTIONS": {
            "sslmode": "require",
            "connect_timeout": 15,
            **_KEEPALIVE_OPTIONS,
        },
    }
else:
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.sqlite3",
            "NAME": BASE_DIR / "db.sqlite3",
        }
    }

if os.environ.get("DJANGO_TEST_SQLITE") == "1":
    # Run the test suite on a local SQLite file. The shared Neon database
    # keeps sessions attached to the test database, which blocks Django from
    # creating and dropping it between runs.
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.sqlite3",
            "NAME": BASE_DIR / "test_db.sqlite3",
            "TEST": {"NAME": BASE_DIR / "test_db.sqlite3"},
        }
    }

if os.environ.get("DJANGO_TEST_MIGRATE_ATOMIC") == "0":
    # Migrations wrapped in a transaction leave the connection "idle in
    # transaction", which keeps a session on the test database and stops
    # Django from dropping it between runs.
    MIGRATION_MODULES = {app: None for app in INSTALLED_APPS}

AUTH_USER_MODEL = "accounts.User"

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator"},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": (
        "rest_framework_simplejwt.authentication.JWTAuthentication",
        "rest_framework.authentication.SessionAuthentication",
    ),
    "DEFAULT_PERMISSION_CLASSES": ("rest_framework.permissions.IsAuthenticated",),
    "DEFAULT_PAGINATION_CLASS": "rest_framework.pagination.PageNumberPagination",
    "PAGE_SIZE": 50,
    "DEFAULT_RENDERER_CLASSES": (
        "rest_framework.renderers.JSONRenderer",
        "rest_framework.renderers.BrowsableAPIRenderer",
    ),
}

SIMPLE_JWT = {
    "ACCESS_TOKEN_LIFETIME": timedelta(hours=12),
    "REFRESH_TOKEN_LIFETIME": timedelta(days=30),
    "AUTH_HEADER_TYPES": ("Bearer",),
}

CORS_ALLOWED_ORIGINS = os.environ.get(
    "DJANGO_CORS_ALLOWED_ORIGINS",
    "http://localhost:3000,http://127.0.0.1:3000,http://localhost:8788",
).split(",")
CORS_ALLOW_CREDENTIALS = True

LANGUAGE_CODE = "en-us"
TIME_ZONE = "UTC"
USE_I18N = True
USE_TZ = True

STATIC_URL = "static/"
STATIC_ROOT = BASE_DIR / "staticfiles"

# --- Object storage ------------------------------------------------------
# Neon Object Storage is S3-compatible and branches with the database. It
# injects AWS-standard env vars (AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY,
# AWS_ENDPOINT_URL_S3, AWS_REGION) so the AWS SDK works with no extra config.
# Neon requires path-style addressing, hence `s3.addressing_style: path`.
AWS_ACCESS_KEY_ID = os.environ.get("AWS_ACCESS_KEY_ID", "")
AWS_SECRET_ACCESS_KEY = os.environ.get("AWS_SECRET_ACCESS_KEY", "")
AWS_ENDPOINT_URL_S3 = os.environ.get("AWS_ENDPOINT_URL_S3", "")
AWS_REGION = os.environ.get("AWS_REGION", "")
NEON_STORAGE_BUCKET = os.environ.get("NEON_STORAGE_BUCKET", "uploads")

USE_NEON_STORAGE = bool(
    AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY and AWS_ENDPOINT_URL_S3
)

if USE_NEON_STORAGE:
    STORAGES = {
        "default": {
            "BACKEND": "storages.backends.s3.S3Storage",
            "OPTIONS": {
                "bucket_name": NEON_STORAGE_BUCKET,
                "endpoint_url": AWS_ENDPOINT_URL_S3,
                "region_name": AWS_REGION,
                # Neon only supports path-style addressing.
                "addressing_style": "path",
                "default_acl": None,
                "querystring_auth": True,
                "signature_version": "s3v4",
            },
        },
        "staticfiles": {
            "BACKEND": "whitenoise.storage.CompressedManifestStaticFilesStorage"
        },
    }
    MEDIA_URL = f"https://{AWS_ENDPOINT_URL_S3.split('//')[-1]}/{NEON_STORAGE_BUCKET}/"
else:
    STORAGES = {
        "default": {"BACKEND": "django.core.files.storage.FileSystemStorage"},
        "staticfiles": {
            "BACKEND": "whitenoise.storage.CompressedManifestStaticFilesStorage"
        },
    }
    MEDIA_URL = "media/"

MEDIA_ROOT = BASE_DIR / "media"

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

# --- Production security -------------------------------------------------
# These only take effect when DEBUG is off, so local development is unaffected.
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
# The test client does not speak real HTTPS, so the redirect is disabled while
# running the suite. Production still forces HTTPS.
TESTING = "pytest" in sys.modules or "test" in sys.argv
SECURE_SSL_REDIRECT = not DEBUG and not TESTING
SECURE_HSTS_SECONDS = 0 if DEBUG else 31536000
SECURE_HSTS_INCLUDE_SUBDOMAINS = not DEBUG
SECURE_HSTS_PRELOAD = not DEBUG
SESSION_COOKIE_SECURE = not DEBUG
CSRF_COOKIE_SECURE = not DEBUG
X_FRAME_OPTIONS = "DENY"
SECURE_CONTENT_TYPE_NOSNIFF = True
SECURE_REFERRER_POLICY = "same-origin"

# --- GenTree domain settings ---
GENTREE_MAX_UPLOAD_MB = int(os.environ.get("GENTREE_MAX_UPLOAD_MB", "10"))
GENTREE_DUPLICATE_YEAR_TOLERANCE = int(
    os.environ.get("GENTREE_DUPLICATE_YEAR_TOLERANCE", "3")
)

# --- Email ---------------------------------------------------------------
# The password reset link is sent by email, so the backend needs to be able to
# send mail.
#
# When no host is configured the console backend is used, which prints the
# message to the terminal instead of sending it. That way the flow can be
# tried and tested locally without any SMTP credentials.
EMAIL_HOST = os.environ.get("EMAIL_HOST", "")
EMAIL_PORT = int(os.environ.get("EMAIL_PORT", "587"))
EMAIL_HOST_USER = os.environ.get("EMAIL_HOST_USER", "")
EMAIL_HOST_PASSWORD = os.environ.get("EMAIL_HOST_PASSWORD", "")
EMAIL_USE_TLS = os.environ.get("EMAIL_USE_TLS", "1") not in {"0", "false", "False"}
DEFAULT_FROM_EMAIL = os.environ.get("DEFAULT_FROM_EMAIL", "no-reply@gentree.local")

if EMAIL_HOST:
    EMAIL_BACKEND = os.environ.get(
        "EMAIL_BACKEND", "django.core.mail.backends.smtp.EmailBackend"
    )
else:
    EMAIL_BACKEND = "django.core.mail.backends.console.EmailBackend"

# The base address of the frontend.
#
# The reset link in the email points at the frontend, not at the API, because
# the frontend is where the password form is.
FRONTEND_BASE_URL = os.environ.get(
    "FRONTEND_BASE_URL", "http://localhost:3000"
).rstrip("/")

# How long a password reset link stays usable, and how many reset requests
# one email address may make in an hour.
GENTREE_PASSWORD_RESET_TTL_MINUTES = int(
    os.environ.get("GENTREE_PASSWORD_RESET_TTL_MINUTES", "60")
)
GENTREE_PASSWORD_RESET_MAX_PER_HOUR = int(
    os.environ.get("GENTREE_PASSWORD_RESET_MAX_PER_HOUR", "3")
)
