# GenTree

**Your family's story, on one living map.**

GenTree is a collaborative family tree you build together. Add the people you
love, link them the way life actually links them — parents, siblings,
spouses, remarriages, adoptions — and watch the whole map rearrange itself
into a shape that makes sense.

---

## What you can do

| | |
| --- | --- |
| **See your whole family at once** | An infinite canvas you can pan, zoom and wander through. No scrolling a list, no squinting at a chart. |
| **Add someone in seconds** | Type a name, hit enter. Then drag their life into place with **Add Parent / Child / Sibling / Spouse**. |
| **Three ways to read your history** | Switch between a classic **Hierarchy**, a circular **Fan** chart, and a **Timeline** that lines people up by birth year. One click, instant redraw. |
| **Ask "how are we related?"** | Pick any two people. GenTree traces the blood line, lights it up on the canvas, and tells you: *first cousin, once removed*. |
| **Collapse the parts you don't need** | Fold away a whole branch to make room. Expand it again whenever you want. |
| **Zoom into one person** | Focus on someone and their immediate family, with everything else folded away. |
| **Never miss a date** | The **On this day** panel surfaces birthdays, anniversaries and milestones for the week ahead. |
| **Remember the milestones** | Attach life events — schooling, a career, a wedding — to any person, and read them back as a family chronology. |
| **Be honest about the dates** | Record "about 1945", "before 1900", "the 1840s". Real families are full of approximate dates, and GenTree doesn't force you to pretend otherwise. |
| **Share without over-sharing** | Invite a relative as a **Viewer** or an **Editor** — or scope their access to a single branch, so an uncle can add to his own side without touching the rest. |
| **Invite without accounts** | Share a link. Your relatives can open the tree and look around without signing up for anything. |
| **Find anyone instantly** | Search by name or birthplace, across this tree and all your others. |

---

## Getting started

1. **Create an account** and sign in.
2. **Add your first person** with the **Add person** button.
3. **Connect them** — open anyone's card and add a parent, child, sibling or
   spouse. The tree re-flows as you go.
4. **Explore** — try the Fan and Timeline views, then use the path finder to
   work out how two people are connected.

Want to see it with data in it first? Seed a demo tree:

```bash
cd backend
python manage.py seed_demo
```

---

## How it handles real families

Most family tree software assumes a neat pyramid: two parents, married once,
never divorced. Real genealogy is messier, and GenTree is built for that.

- **Someone can have more than two parents.** Adoption, step-parents and
  foster parents are first-class links, not workarounds.
- **Someone can be married more than once**, with the type recorded —
  marriage, partnership, engagement, separation, divorce.
- **Cousins really can marry each other**, and the app doesn't complain.
- **Kinship follows blood, not marriage.** Two people who married and are also
  cousins are still reported as cousins.
- **Kinship terms are localised**, including Bengali (`চাচাতো ভাই`,
  `মামাতো বোন`).

---

## Running it yourself

GenTree is a Next.js app talking to a Django API backed by Postgres.

### Backend

```bash
cd backend
python -m venv .venv && source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements.txt

python manage.py migrate
python manage.py runserver 8000
```

The API is then at `http://127.0.0.1:8000/api/`. Point it at a database by
copying `backend/.env.example` to `backend/.env` and setting `DATABASE_URL`.

### Frontend

```bash
cd frontend
npm install
npm run dev
```

Opens at `http://localhost:3000`. Set `NEXT_PUBLIC_API_URL` in
`frontend/.env.local` to point it at your API.

### Tests

```bash
cd backend  && python -m pytest        # API + kinship engine
cd frontend && npx tsx --test src/lib/layout.test.ts   # layout engine
cd frontend && npm run typecheck
cd frontend && npm run lint
```

---

## Deploying

| Piece | Where it goes | Notes |
| --- | --- | --- |
| Frontend | Cloudflare Workers | `cd frontend && npm run deploy:win` (Windows) or `npm run deploy`. See `frontend/wrangler.jsonc`. |
| Backend | Render | The repo ships a `render.yaml` blueprint — **New → Blueprint** in the Render dashboard. Full walkthrough in **[docs/RENDER.md](docs/RENDER.md)**. |
| Database | Neon | Use the **pooled** connection string for `DATABASE_URL` and the **direct** one for `DATABASE_URL_UNPOOLED` (migrations). Set both in the Render dashboard — they are not filled in automatically. |

The backend's build step runs `python manage.py migrate --noinput` before the
service goes live, so schema changes land automatically on every deploy.

Keep `ADMIN_BYPASS_ENABLED=0` in production — it enables a hardcoded
administrator account that must stay unreachable.

---

## Project layout

```
.
├── backend/          Django + DRF API
│   ├── accounts/     Users and registration
│   ├── family/       Tree, Person, Relationship, Marriage, LifeEvent, PhotoTag
│   ├── sharing/      Membership, invite links, permissions
│   ├── genealogy/    Kinship engine and analysis services
│   └── config/       Settings and URL routing
├── frontend/         Next.js app (Cloudflare Workers via OpenNext)
│   └── src/
│       ├── app/      Pages: /, /login, /tree, /invite/[token]
│       ├── components/  TreeCanvas, PersonNode, PersonEdge, panels
│       ├── lib/      API client, layout engines, types
│       └── store/    App state
└── docs/             Architecture and deployment notes
```

---

## Further reading

- **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)** — how the kinship engine,
  layout engines and permission model work.
- **[docs/RENDER.md](docs/RENDER.md)** — step-by-step backend deployment.
