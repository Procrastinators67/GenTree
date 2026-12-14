# Deploying the GenTree backend to Render

Render runs the Django API. The Cloudflare Worker (frontend) calls it over
HTTPS with a JWT. Both read and write the same Neon Postgres database and
Neon Object Storage bucket.

```
Browser ──> Cloudflare Worker (Next.js)
                │  HTTPS + JWT
                ▼
         Render  ──>  Django + DRF  ──>  Neon Postgres
                                          Neon Object Storage
```

---

## Before you start

You need these six values from the Neon console. Open your Neon project
**GenTree** (`cool-sea-05107205`), branch **production**, and copy them from
**Connect**.

| Variable | Where to find it in Neon |
| --- | --- |
| `DATABASE_URL` | Connection string, **pooled** (host contains `-pooler`) |
| `DATABASE_URL_UNPOOLED` | Connection string, **direct** (host has no `-pooler`) |
| `AWS_ACCESS_KEY_ID` | Object Storage → your storage credential |
| `AWS_SECRET_ACCESS_KEY` | Object Storage → your storage credential |
| `AWS_ENDPOINT_URL_S3` | Object Storage → branch endpoint |
| `AWS_REGION` | Object Storage → region (`us-east-2`) |

> The pooled string is for ordinary traffic. The direct string is only needed
> for schema migrations, because PgBouncer in transaction mode cannot hold the
> session state Django's migration framework relies on.

---

## Deploy from the blueprint (recommended)

The repo ships a `render.yaml` blueprint, so Render can configure the service
for you.

1. Push your changes first — Render deploys from the repo:
   ```bash
   git push origin main
   ```

2. In the Render dashboard: **New → Blueprint**.

3. Select your repository (`GhostDog45/GenTree`), and when asked for the
   blueprint path, enter:
   ```
   render.yaml
   ```

4. Render will list the six `sync: false` variables as **required**. Paste the
   Neon values into each.

5. Click **Apply**.

Render runs the service on its native Python runtime. The build step installs
the dependencies and applies migrations, then gunicorn starts on the port
Render assigns via the `PORT` environment variable.

---

## Deploy without the blueprint

If you'd rather configure it by hand:

1. **New → Web Service → connect the repo.**

2. **Deployment settings:**

   | Setting | Value |
   | --- | --- |
   | Runtime | Python |
   | Root directory | `backend` |
   | Build command | `pip install -r requirements.txt && python manage.py migrate --noinput && python manage.py collectstatic --noinput` |
   | Start command | `gunicorn config.wsgi:application --bind 0.0.0.0:$PORT --workers ${WEB_CONCURRENCY:-2} --timeout 120 --access-logfile - --error-logfile -` |
   | Health check path | `/api/health/` |

   > Setting the root directory to `backend` is what makes `requirements.txt`
   > and `manage.py` resolve. The start command must bind to `$PORT` — Render
   > forwards traffic to whatever that variable says, and a hardcoded port
   > makes the health check fail until the deploy times out.

3. **Environment variables:**

   ```
   PYTHON_VERSION=3.12.7
   DJANGO_SECRET_KEY=<long random string>
   DJANGO_DEBUG=0
   DJANGO_ALLOWED_HOSTS=.onrender.com
   DJANGO_CSRF_TRUSTED_ORIGINS=https://gentree.bd-band-music.workers.dev
   DJANGO_CORS_ALLOWED_ORIGINS=https://gentree.bd-band-music.workers.dev
   DATABASE_URL=<neon pooled>
   DATABASE_URL_UNPOOLED=<neon direct>
   AWS_ACCESS_KEY_ID=<neon>
   AWS_SECRET_ACCESS_KEY=<neon>
   AWS_ENDPOINT_URL_S3=<neon>
   AWS_REGION=us-east-2
   ADMIN_BYPASS_ENABLED=0
   ```

   `DJANGO_SECRET_KEY` is generated for you if you use the blueprint. To make
   your own:
   ```bash
   python -c "import secrets; print(secrets.token_urlsafe(64))"
   ```

   > **About the `bd-band-music` in the Worker URL.** A Cloudflare account gets
   > exactly one `workers.dev` subdomain, and yours is `bd-band-music`. The
   > GenTree frontend therefore lives at
   > `https://gentree.bd-band-music.workers.dev` — `gentree` is the *script*
   > name and `bd-band-music` is the *account* subdomain. It is not a separate
   > project, and it does not mean the Worker serves the music app. The only
   > two scripts on this account are `gentree` and `bd-band-music-api`.
   >
   > `https://gentree.gen-tree.workers.dev` is **not** yours: there is no
   > `gen-tree` script on this account, and that subdomain belongs to a
   > different Cloudflare account. It serves a stale build. Use the
   > `bd-band-music` hostname everywhere.

4. **Create the service.**

---

## Migrations

Migrations run as part of the build command, before the service goes live:

```
pip install -r requirements.txt && python manage.py migrate --noinput && python manage.py collectstatic --noinput
```

This is the build step rather than a separate release phase because
Render's `preDeployCommand` hook is only available on paid plans. The bundled
`migrate` command swaps to the direct Neon connection on its own, so nothing
extra is needed.

If you prefer to run migrations by hand instead:

```bash
cd backend
python manage.py migrate
```

The schema is currently fully migrated — 21 migrations across `accounts`,
`family` and `sharing` are already applied to the `production` branch.

---

## Point the frontend at Render

When Render finishes, it gives you a hostname such as
`https://gentree-api.onrender.com`. Copy it into
`frontend/wrangler.jsonc`:

```jsonc
{
  "vars": {
    "NEXT_PUBLIC_API_URL": "https://gentree-api.onrender.com"
  }
}
```

`NEXT_PUBLIC_*` values are inlined into the client bundle at build time, so
rebuild and redeploy:

```bash
cd frontend
npm run deploy:win
```

> Use `deploy:win` on Windows. `npm run deploy` shells out through
> `opennextjs-cloudflare`, which misreads the exit code on Windows and reports
> an empty error even when the upload succeeds.

---

## Verify

```bash
# 1. The API is alive (401 means "running, but unauthenticated")
curl -i https://gentree-api.onrender.com/api/auth/me/

# 2. CORS allows your Worker origin
curl -i -X OPTIONS https://gentree-api.onrender.com/api/auth/token/ \
  -H "Origin: https://gentree.bd-band-music.workers.dev" \
  -H "Access-Control-Request-Method: POST"
```

Then open the Worker URL, register an account and create a tree.

To check object storage, upload a photo through a person's profile. It should
appear in the Neon `uploads` bucket.

---

## The Django admin

`https://gentree-api.onrender.com/admin/` gives you a full admin for users,
trees, people, relationships, marriages, life events, memberships and invites.

Create a login with:

```bash
cd backend
python manage.py createsuperuser
```

---

## Notes and gotchas

**Keep `ADMIN_BYPASS_ENABLED=0`.** The hardcoded administrator account
(`GhostDog`) is an unauthenticated backdoor to superuser access on every tree.
It is useful locally; it is unsafe on a public deployment.

**Render's free tier sleeps.** Free web services idle after 15 minutes and take
~1 minute to wake. The first request after a pause will be slow. A paid `starter`
plan removes the cold start.

**Free tier and `gunicorn --workers 2`.** The free instance has 0.1 CPU. Two
workers is fine for light traffic; drop to `--workers 1` if you see thrashing.
`WEB_CONCURRENCY` in the environment overrides the worker count.

**`ALLOWED_HOSTS` uses a wildcard.** `.onrender.com` covers every Render
hostname. Tighten it to your exact hostname if you prefer.

**Health check.** `/api/auth/me/` returns 401 without a token, and Render
accepts any 2xx–5xx response as healthy, so it will not take the service out of
rotation.

**Neon connection limits.** The pooled URL points at PgBouncer, which multiplexes
many client connections over a small pool. This is why `DATABASE_URL` is the
pooled string and not the direct one.
