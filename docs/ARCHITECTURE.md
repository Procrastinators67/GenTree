# GenTree architecture

## System shape

```mermaid
flowchart LR
  Browser["Browser"] -->|"HTTPS"| CF["Cloudflare Workers<br/>(Next.js via OpenNext)"]
  Browser -->|"HTTPS + JWT"| API["Django + DRF<br/>(Render / container)"]
  API --> DB[("Neon<br/>PostgreSQL")]
  CF -.->|"NEXT_PUBLIC_API_URL"| API
```

The frontend is a static-first Next.js app deployed to Cloudflare Workers. All
persistence lives behind the Django API, which the browser calls directly with a
JWT — the Workers layer serves assets and the static shell only.

## Backend

### Apps

| App | Responsibility |
| --- | --- |
| `accounts` | Custom `User` model (unique email, locale for kinship localisation). |
| `family` | `Tree`, `Person`, `Relationship`, `Marriage`, `LifeEvent`, `PhotoTag` plus the tree API. |
| `sharing` | `Membership`, `InviteLink`, and the permission helpers. |
| `genealogy` | Pure kinship engine plus service functions. |

### The graph model

`Person` nodes are connected by two independent edge types:

- **`Relationship`** — directed `parent -> child`, carrying
  `relationship_type` (`biological`, `adopted`, `step`, `foster`, `unknown`).
- **`Marriage`** — an undirected union between two people, carrying
  `marriage_type` (`marriage`, `partnership`, `engagement`, `separation`,
  `divorce`, `affairs`).

A child may have several parents (adoption, step-relationships) and a person
may have several marriages. Nothing in the schema assumes a strict tree, and
`UniqueConstraint(parent, child)` plus `CheckConstraint(parent != child)` keep
the DAG well-formed without rejecting legitimate real-world shapes.

### Kinship engine

`genealogy/kinship.py` has no Django imports — it operates on plain ids so it
can be unit tested in isolation.

```mermaid
flowchart TD
  Start["analyse_path(source, target)"] --> Path["shortest_path over<br/>parent/child edges only"]
  Path --> Found{"path found?"}
  Found -->|"no"| Spouse{"direct marriage edge?"}
  Spouse -->|"yes"| SpouseOut["title = husband / wife"]
  Spouse -->|"no"| NotFound["found = false"]
  Found -->|"yes"| Walk["walk path, classify each step<br/>as up (child to parent)<br/>or down (parent to child)"]
  Walk --> Turn["turn point = common ancestor"]
  Turn --> Dist["up = generations climbed<br/>down = generations descended"]
  Dist --> Title["kinship_title(up, down, genders)"]
  Title --> Out["title + relationship"]
```

Two details matter:

1. **Marriage edges never participate in path finding.** Kinship is defined by
   blood lines, so two people who marry and are also cousins still report
   `first cousin`. The marriage edge is only consulted when no blood path
   exists, and then it yields `husband`/`wife`.
2. **Gender selects the form, and which person it comes from depends on the
   relationship.** Direct lineage terms name the *target* (`son`, `father`),
   while collateral terms name the *source*'s relation to the target
   (`brother`, `uncle`). Titles are localised through a lookup table that
   includes Bengali (`চাচাতো ভাই`, `মামাতো বোন`).

### Permissions

```mermaid
flowchart TD
  View["can_view(user, tree)"] --> Owner{"tree owner?"}
  Owner -->|"yes"| AllowView["allow"]
  Owner -->|"no"| Member{"membership exists?"}
  Member -->|"no"| DenyView["403"]
  Member -->|"yes"| AllowView

  Edit["can_edit(user, tree)"] --> Owner2{"tree owner?"}
  Owner2 -->|"yes"| AllowEdit["allow whole tree"]
  Owner2 -->|"no"| Scope{"membership has<br/>scope_person?"}
  Scope -->|"yes"| DenyEdit["deny whole-tree edits<br/>(branch-scoped)"]
  Scope -->|"no"| Role{"role is editor/owner?"}
  Role -->|"yes"| AllowEdit
  Role -->|"no"| DenyEdit

  Branch["can_edit_branch(user, tree, person)"] --> Scope2{"scope_person set?"}
  Scope2 -->|"no"| DenyBranch["deny"]
  Scope2 -->|"yes"| Desc{"person inside<br/>scope subtree?"}
  Desc -->|"yes"| AllowBranch["allow"]
  Desc -->|"no"| DenyBranch
```

The key rule: a branch-scoped membership returns `False` from `can_edit`, so
whole-tree operations are never granted accidentally. Only `can_edit_branch`
consults the subtree, via a breadth-first walk over descendants that guards
against cycles.

## Frontend

### Layout engines

`lib/layout.ts` contains three independent engines behind a common
`computeLayout(options)` entry point.

**Top-down hierarchy.** Depth is assigned by breadth-first walk from every
root (people with no parents in the visible set), then relaxed so that a node
always sits below its shallowest ancestor — this is what makes multiple
parentage (a DAG) lay out sensibly. Siblings are ordered by a depth-first
traversal, which naturally keeps each family contiguous and places spouses
adjacent to each other.

**Radial fan chart.** The focal ancestor sits at the origin. Ancestors occupy
inner rings (negative radius), descendants outer rings. Spouses are sorted to
sit next to each other on the same ring.

**Timeline.** Nodes are ordered by birth year along X, keeping the generation
depth on Y so related people still line up in rows.

**Auto-scaling.** After a layout is computed, a density boost widens spacing
proportionally to the member count, then the whole result is scaled to fit the
viewport and a `suggestedZoom` is returned. This is what makes a tree with 8
people and a tree with 400 both readable without manual adjustment.

### Focus and collapse

`computeFocusScope(focusId, ...)` walks up and down the graph and returns the
ids to keep, including spouses of everyone in scope. `applyCollapsed(...)`
hides the descendants of any node flagged `is_collapsed`. Both operate on the
*visible* subset, so they compose cleanly.

### Rendering

`TreeCanvas` wraps React Flow with:

- `PersonNode` — a Motion-animated card with avatar, name, and a birth/death
  band, springing into place and pulsing when highlighted.
- `PersonEdge` — a bezier for parent/child links carrying an animated dashed
  overlay that flows along the path, and a smooth-step dashed line for
  marriages.

### State

Zustand with `persist` middleware holds the session, active tree, layout mode,
focus target and path selection. It is deliberately separate from server
state: graph data is fetched into local component state so that a refetch after
a mutation replaces the whole payload atomically.

## API contract

All endpoints live under `/api/`. Authentication is JWT (access + refresh)
from `djangorestframework-simplejwt`; the client stores tokens in
`localStorage` and transparently refreshes on a 401.

The tree payload is delivered in one round trip:

```json
{
  "tree": { "id": 1, "name": "Rahman Family" },
  "people": [ { "id": 1, "full_name": "...", "birth_label": "c. 1945" } ],
  "relationships": [ { "id": 1, "parent": 1, "child": 2, "type": "biological" } ],
  "marriages": [ { "id": 1, "person_a": 1, "person_b": 3, "type": "marriage" } ]
}
```

Analysis endpoints (`path`, `duplicates`, `digest`, `timeline`, `map`) are
computed server-side so that the rules live in one place and stay consistent
across clients.

## Verification

| Layer | Command | Result |
| --- | --- | --- |
| Backend unit + API | `python -m pytest` | 58 passed |
| Kinship engine | `backend/genealogy/tests.py` | 20 passed |
| Live API smoke | `python smoke_check.py` | 47 passed |
| Frontend layout | `npx tsx --test src/lib/layout.test.ts` | 19 passed |
| Type safety | `npm run typecheck` | clean |
| Lint | `npm run lint` | clean |
| Production build | `npm run build` | 5 routes |
| Workers bundle | `npx opennextjs-cloudflare build` | complete |
| Deploy config | `python manage.py check --deploy` | no issues |
