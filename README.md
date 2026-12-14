# GenTree

A collaborative, web-based family tree. Build a DAG of people and relationships
on an infinite canvas with animated edges, automatic layout, kinship path
finding and shareable access controls.

**Stack:** Next.js (App Router) on Cloudflare Workers · Django + DRF on Neon
(PostgreSQL) · Motion for animation · React Flow for the canvas.

---

## Features

| Area | What it does |
| --- | --- |
| **Interactive canvas** | Infinite pan/zoom canvas, search-and-jump, minimap, keyboard-friendly controls. |
| **Person CRUD** | Name, nickname, gender, birth/death dates with approximate precision (`c. 1945`, `before 1900`, `1840s`), birthplace, residence, photo, bio. |
| **Relationship linking** | `+ Add Parent / Child / Sibling / Spouse` directly on a node. Edges wire up and the layout re-flows without losing your place. |
| **DAG support** | Multiple marriages, divorce, adoption, step-relationships and consanguineous (cousin) marriages — the graph is a DAG, not a strict tree. |
| **Focus mode** | Double-click a node to re-centre on ±2 generations and collapse distant branches. |
| **Layout views** | Classic top-down hierarchy, radial fan chart, and horizontal birth-year timeline. All auto-scale to member density and tree height. |
| **Path finder** | Pick any two people; the shortest blood path is highlighted and the exact kinship title computed (`first cousin`, `second cousin, once removed`, `চাচাতো ভাই`). |
| **Sharing** | Invite links with Viewer/Editor roles, plus branch-scoped permissions (an uncle may edit only his own descendants). |
| **Life events** | Custom milestones (education, military, career, marriage) merged into a family chronology. |
| **On this day** | Dashboard widget surfacing birthdays, anniversaries and memorials within the week. |
| **Duplicate detection** | Flags likely duplicate entries — similar names with close birth years. |
| **Migration map** | Birthplace, residence and burial coordinates returned for map plotting with a time slider. |
| **Photo tagging** | Upload family photos and bind face bounding boxes to nodes. |

---

## Repository layout

```
.
├── backend/          Django + DRF API
│   ├── accounts/     Custom user model, registration
│   ├── family/       Tree, Person, Relationship, Marriage, LifeEvent, PhotoTag
│   ├── sharing/      Membership, InviteLink, permission helpers
│   ├── genealogy/    Kinship engine, path finding, services
│   └── config/       Settings and URL routing
├── frontend/         Next.js app (Cloudflare Workers via OpenNext)
│   └── src/
│       ├── app/      Routes: /, /login, /tree, /invite/[token]
│       ├── components/  TreeCanvas, PersonNode, PersonEdge, panels
│       ├── lib/      API client, layout engines, types
│       └── store/    Zustand app state
└── docs/             Architecture and deployment notes
```

---

## Local development

### 1. Backend

```bash
cd backend
python -m venv .venv && source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements.txt

python manage.py migrate
python manage.py createsuperuser        # optional
python manage.py runserver 8000
```

The API serves at `http://127.0.0.1:8000/api/`.

Copy `.env.example` to `.env` to point at Neon:

```bash
DATABASE_URL=postgresql://user:password@ep-xxx-pooler.region.aws.neon.tech/neondb?sslmode=require
```

### 2. Frontend

```bash
cd frontend
npm install
npm run dev
```

Runs at `http://localhost:3000`. Point it at the API with
`NEXT_PUBLIC_API_URL` (see `frontend/.env.local`).

### 3. Tests

```bash
cd backend  && python -m pytest        # 58 tests: API + kinship engine
cd frontend && npx tsx --test src/lib/layout.test.ts   # 19 tests: layout engine
cd frontend && npm run typecheck
cd frontend && npm run lint
```

### 4. Live API checks

Both scripts run against a live server (`python manage.py runserver 8000`) and
exit non-zero on failure. They cover different ground on purpose:

```bash
cd backend
python smoke_test.py    # 39 checks: endpoints, error codes, branch permissions
python smoke_check.py   # 47 checks: kinship titles, sharing, digest, duplicates
```

### 5. Demo data

```bash
cd backend
python manage.py seed_demo    # creates a 20-person family tree
```

---

## Deployment

### Backend → Render

See **[docs/RENDER.md](docs/RENDER.md)** for the full walkthrough.

The repo ships a `render.yaml` blueprint, so the shortest path is
**New → Blueprint** in the Render dashboard, pointing at `render.yaml`. Fill in
the six Neon values it asks for and Render handles the rest.

`backend/Dockerfile` and `backend/Procfile` are ready for a manual setup too.
The `Procfile` declares a `release` step that runs `python manage.py migrate
--noinput` on every deploy, using the direct Neon connection automatically.

Key environment variables:

- `DATABASE_URL` → Neon **pooled** connection string (traffic)
- `DATABASE_URL_UNPOOLED` → Neon **direct** connection string (migrations)
- `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_ENDPOINT_URL_S3`, `AWS_REGION` → Neon Object Storage
- `DJANGO_SECRET_KEY`, `DJANGO_ALLOWED_HOSTS`, `DJANGO_CSRF_TRUSTED_ORIGINS`, `DJANGO_CORS_ALLOWED_ORIGINS`
- `ADMIN_BYPASS_ENABLED=0` → keep off in production

### Frontend → Cloudflare Workers

```bash
cd frontend
npx wrangler login
npm run deploy:win      # on Windows; `npm run deploy` on Linux/macOS
```

`NEXT_PUBLIC_API_URL` lives in `frontend/wrangler.jsonc` under `vars` — it is
inlined into the client bundle at build time, so changing it needs a rebuild.

`wrangler.jsonc` is configured for the OpenNext adapter.

### Database → Neon

Create a Neon project, copy the **pooled** connection string, and use it as
`DATABASE_URL`. Django reads it through `dj-database-url`.

---

## API reference

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `POST` | `/api/auth/register/` | Create an account |
| `POST` | `/api/auth/token/` | Obtain JWT access/refresh tokens |
| `GET` | `/api/auth/me/` | Current user profile |
| `GET/POST` | `/api/trees/` | List or create trees |
| `GET` | `/api/trees/{id}/graph/` | Full graph payload (people, links, unions) |
| `POST` | `/api/trees/{id}/add-relative/` | Link a relative to a node |
| `GET` | `/api/trees/{id}/path/?from=&to=` | Kinship path and title |
| `GET` | `/api/trees/{id}/duplicates/` | Likely duplicate people |
| `GET` | `/api/trees/{id}/digest/` | On-this-week birthdays/anniversaries |
| `GET` | `/api/trees/{id}/timeline/` | Merged family chronology |
| `GET` | `/api/trees/{id}/map/` | Geographic points for the map |
| `GET` | `/api/trees/{id}/members/` | Members and their roles |
| `GET/POST` | `/api/trees/{id}/invites/` | Shareable invite links |
| `GET/POST/PATCH/DELETE` | `/api/people/` | Person CRUD |
| `GET` | `/api/search/people/?q=` | Cross-tree people search |

---

## Colour palette

| Token | Hex |
| --- | --- |
| Brand | `#349783` |
| Brand soft | `#e5f5ef` |
| Muted surface | `#e3e5e9` |
| Canvas | `#ffffff` |

Defined as CSS custom properties in `frontend/src/app/globals.css`.

---

## Design notes

**Why a DAG and not a tree.** Real genealogies contain multiple marriages,
adoption, step-parents and cousin marriages. Every relationship is therefore a
first-class row with its own semantics (`biological`, `adopted`, `step`,
`foster`), and layout code never assumes a single parent.

**Kinship titles.** `backend/genealogy/kinship.py` is a pure module with no
database dependency. It walks the shortest blood path, locates the common
ancestor, and converts the up/down generation distances into a title. Marriage
edges deliberately do **not** participate in path finding, so two people who
marry are still reported as cousins. Titles are localised, including Bengali
(`চাচাতো ভাই`, `মামাতো বোন`).

**Layout.** `frontend/src/lib/layout.ts` holds three independent engines. The
top-down engine assigns each person a depth from the shallowest ancestor and
orders siblings by a depth-first traversal that keeps spouses adjacent.
A density boost widens spacing as the member count grows, and the whole result
is scaled to fit the viewport, which is what produces the auto-scaling
behaviour.

**Permissions.** A membership may carry a `scope_person`, which restricts edit
rights to that person's descendant subtree. `can_edit()` returns false for
branch-scoped members so that whole-tree operations are never granted by
accident; `can_edit_branch()` grants the subtree access.

---

## License

MIT
