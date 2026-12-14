FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends build-essential libpq-dev \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

# collectstatic runs as a Render release step, not here: the build stage has no
# environment variables, so STATIC_ROOT and the storage backend are not
# configured yet and the command would either fail or write to the wrong place.

# Render assigns the service port through the PORT environment variable. A
# hardcoded 8000 makes gunicorn bind a port Render's proxy is not listening on,
# so the health check never passes and the deploy times out. Falling back to
# 8000 keeps `docker run` and local development working.
EXPOSE 8000

CMD ["sh", "-c", "gunicorn config.wsgi:application --bind 0.0.0.0:${PORT:-8000} --workers ${WEB_CONCURRENCY:-2} --timeout 120"]
