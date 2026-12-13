"""End-to-end smoke check against a live Django server.

Starts no processes itself — it expects the API to be running on
http://127.0.0.1:8000 and exercises the real HTTP surface.
"""
import json
import sys
import urllib.error
import urllib.request

BASE = "http://127.0.0.1:8000"

PASS = 0
FAIL = 0


def check(label, condition, detail=""):
    global PASS, FAIL
    if condition:
        PASS += 1
        print(f"  PASS  {label}")
    else:
        FAIL += 1
        print(f"  FAIL  {label} {detail}")


def request(method, path, body=None, token=None):
    url = f"{BASE}{path}"
    data = json.dumps(body).encode() if body is not None else None
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"

    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=20) as response:
            raw = response.read().decode()
            return response.status, json.loads(raw) if raw else None
    except urllib.error.HTTPError as err:
        raw = err.read().decode()
        try:
            return err.code, json.loads(raw) if raw else None
        except json.JSONDecodeError:
            return err.code, raw


def main():
    import time

    print("Waiting for the API to come up…")
    for _ in range(40):
        try:
            urllib.request.urlopen(f"{BASE}/api/auth/me/", timeout=3)
            break
        except urllib.error.HTTPError:
            break
        except Exception:
            time.sleep(1)
    else:
        print("API never became reachable")
        return 1

    username = f"smoke_{int(time.time())}"
    print(f"\n== Registration ==")
    status, body = request(
        "POST",
        "/api/auth/register/",
        {
            "username": username,
            "email": f"{username}@example.com",
            "password": "Str0ngPassw0rd!",
        },
    )
    check("register returns 201", status == 201, f"got {status}: {body}")
    if status != 201:
        return 1

    print("\n== Authentication ==")
    status, body = request(
        "POST", "/api/auth/token/", {"username": username, "password": "Str0ngPassw0rd!"}
    )
    check("token issued", status == 200 and "access" in (body or {}), f"got {status}")
    token = body["access"] if status == 200 else None
    if not token:
        return 1

    status, body = request("GET", "/api/auth/me/", token=token)
    check("me returns the profile", status == 200 and body["username"] == username)

    status, _ = request("GET", "/api/trees/")
    check("unauthenticated tree list is rejected", status == 401, f"got {status}")

    print("\n== Tree ==")
    status, tree = request("POST", "/api/trees/", {"name": "Smoke Tree"}, token=token)
    check("tree created", status == 201 and "id" in tree, f"got {status}: {tree}")
    tree_id = tree["id"]

    status, body = request("GET", f"/api/trees/{tree_id}/graph/", token=token)
    check("graph loads empty", status == 200 and body["people"] == [], f"got {status}")

    print("\n== People ==")
    people = {}
    for name, gender, birth in [
        ("Grandfather", "M", 1920),
        ("Grandmother", "F", 1925),
        ("Father", "M", 1950),
        ("Uncle", "M", 1952),
        ("Child", "F", 1975),
        ("Cousin", "M", 1977),
    ]:
        status, person = request(
            "POST",
            "/api/people/",
            {"tree": tree_id, "full_name": name, "gender": gender, "birth_year": birth},
            token=token,
        )
        check(f"created {name}", status == 201, f"got {status}: {person}")
        if status == 201:
            people[name] = person["id"]

    status, person = request(
        "POST",
        "/api/people/",
        {
            "tree": tree_id,
            "full_name": "Ancient",
            "birth_year": 1890,
            "birth_precision": "about",
        },
        token=token,
    )
    check(
        "approximate date renders as 'c. 1890'",
        status == 201 and person["birth_label"] == "c. 1890",
        f"got {status}: {person.get('birth_label') if person else person}",
    )
    if status == 201:
        people["Ancient"] = person["id"]

    status, body = request(
        "POST",
        "/api/people/",
        {"tree": tree_id, "full_name": "Impossible", "birth_year": 2000, "death_year": 1990},
        token=token,
    )
    check("death before birth rejected", status == 400, f"got {status}")

    print("\n== Relationships ==")
    links = [
        ("Grandfather", "Father"),
        ("Grandmother", "Father"),
        ("Grandfather", "Uncle"),
        ("Father", "Child"),
        ("Uncle", "Cousin"),
    ]
    for parent, child in links:
        status, body = request(
            "POST",
            f"/api/trees/{tree_id}/add-relative/",
            {
                "relation": "parent",
                "anchor_id": people[child],
                "relative_id": people[parent],
            },
            token=token,
        )
        check(f"linked {parent} -> {child}", status == 201, f"got {status}: {body}")

    status, body = request(
        "POST",
        f"/api/trees/{tree_id}/add-relative/",
        {
            "relation": "spouse",
            "anchor_id": people["Grandfather"],
            "relative_id": people["Grandmother"],
        },
        token=token,
    )
    check("married Grandfather and Grandmother", status == 201, f"got {status}")

    status, body = request(
        "POST",
        f"/api/trees/{tree_id}/add-relative/",
        {
            "relation": "child",
            "anchor_id": people["Father"],
            "new_person": {"full_name": "Second Child"},
        },
        token=token,
    )
    check("created a child via add-relative", status == 201, f"got {status}")

    status, body = request(
        "POST",
        f"/api/trees/{tree_id}/add-relative/",
        {"relation": "cousin", "anchor_id": people["Father"]},
        token=token,
    )
    check("invalid relation rejected", status == 400, f"got {status}")

    status, body = request("GET", f"/api/trees/{tree_id}/graph/", token=token)
    check(
        "graph holds every person and link",
        status == 200
        and len(body["people"]) == 8
        and len(body["relationships"]) == 6
        and len(body["marriages"]) == 1,
        f"people={len(body.get('people', []))} rels={len(body.get('relationships', []))} mar={len(body.get('marriages', []))}"
        if status == 200
        else f"got {status}",
    )

    print("\n== Kinship paths ==")
    cases = [
        # Titles name the target's relation to the source, so the target's
        # gender selects the masculine or feminine form.
        ("Father", "Child", "daughter"),
        ("Child", "Father", "father"),
        ("Grandfather", "Child", "granddaughter"),
        ("Child", "Grandfather", "grandfather"),
        ("Grandfather", "Father", "son"),
        ("Uncle", "Cousin", "son"),
        ("Grandfather", "Uncle", "son"),
    ]
    for source, target, expected in cases:
        status, body = request(
            "GET",
            f"/api/trees/{tree_id}/path/?from={people[source]}&to={people[target]}",
            token=token,
        )
        actual = body.get("title") if status == 200 else None
        check(
            f"{source} -> {target} is '{expected}'",
            status == 200 and actual == expected,
            f"got {actual!r} ({status})",
        )

    status, body = request(
        "GET",
        f"/api/trees/{tree_id}/path/?from={people['Child']}&to={people['Cousin']}",
        token=token,
    )
    check(
        "Child and Cousin are first cousins",
        status == 200 and body["title"] == "first cousin",
        f"got {body.get('title') if status == 200 else status!r}",
    )

    # The same pair read in reverse must yield the reciprocal title.
    status, body = request(
        "GET",
        f"/api/trees/{tree_id}/path/?from={people['Cousin']}&to={people['Child']}",
        token=token,
    )
    check(
        "reverse path is also first cousin",
        status == 200 and body["title"] == "first cousin",
        f"got {body.get('title') if status == 200 else status!r}",
    )

    # A parent reads as father/mother depending on the parent's gender.
    status, body = request(
        "GET",
        f"/api/trees/{tree_id}/path/?from={people['Child']}&to={people['Grandmother']}",
        token=token,
    )
    check(
        "Child to Grandmother is 'grandmother'",
        status == 200 and body["title"] == "grandmother",
        f"got {body.get('title') if status == 200 else status!r}",
    )

    # Siblings through the shared parent.
    status, body = request(
        "GET",
        f"/api/trees/{tree_id}/path/?from={people['Father']}&to={people['Uncle']}",
        token=token,
    )
    check(
        "Father and Uncle are brothers",
        status == 200 and body["title"] == "brother",
        f"got {body.get('title') if status == 200 else status!r}",
    )

    print("\n== Search, digest, timeline, duplicates ==")
    status, body = request("GET", "/api/search/people/?q=Grandfather", token=token)
    check(
        "search finds Grandfather",
        status == 200 and len(body["results"]) >= 1,
        f"got {status}: {body}",
    )

    status, body = request("GET", f"/api/trees/{tree_id}/digest/", token=token)
    check("digest returns a payload", status == 200 and "entries" in body)

    status, body = request("GET", f"/api/trees/{tree_id}/timeline/", token=token)
    check(
        "timeline merges births and milestones",
        status == 200 and len(body["events"]) >= 6,
        f"got {status}: {len(body.get('events', [])) if status == 200 else body}",
    )

    request(
        "POST",
        "/api/people/",
        {"tree": tree_id, "full_name": "Grandfather", "birth_year": 1921},
        token=token,
    )
    status, body = request("GET", f"/api/trees/{tree_id}/duplicates/", token=token)
    check(
        "duplicate detection flags the near-match",
        status == 200 and len(body["results"]) >= 1,
        f"got {status}: {body}",
    )

    print("\n== Sharing ==")
    status, invite = request(
        "POST", f"/api/trees/{tree_id}/invites/", {"role": "viewer"}, token=token
    )
    check("invite link created", status == 201 and "token" in invite, f"got {status}")
    invite_token = invite["token"] if status == 201 else None

    if invite_token:
        status, body = request("GET", f"/api/invite/{invite_token}/preview/")
        check(
            "invite preview works without auth",
            status == 200 and body["tree_name"] == "Smoke Tree",
            f"got {status}: {body}",
        )

    status, body = request(
        "POST",
        "/api/auth/register/",
        {
            "username": f"guest_{int(time.time())}",
            "email": f"guest_{int(time.time())}@example.com",
            "password": "Str0ngPassw0rd!",
        },
    )
    guest_user = body["username"] if status == 201 else None

    if guest_user:
        status, body = request(
            "POST",
            "/api/auth/token/",
            {"username": guest_user, "password": "Str0ngPassw0rd!"},
        )
        guest_token = body["access"] if status == 200 else None

        if guest_token and invite_token:
            status, body = request(
                "POST", f"/api/invite/{invite_token}/accept/", token=guest_token
            )
            check("guest accepted the invite", status == 200, f"got {status}: {body}")

            status, body = request(
                "GET", f"/api/trees/{tree_id}/graph/", token=guest_token
            )
            check("viewer can read the tree", status == 200, f"got {status}")

            status, body = request(
                "POST",
                "/api/people/",
                {"tree": tree_id, "full_name": "Guest Addition"},
                token=guest_token,
            )
            check("viewer cannot add people", status == 403, f"got {status}")

    print("\n== Collapse ==")
    status, body = request(
        "POST", f"/api/people/{people['Father']}/toggle-collapse/", token=token
    )
    check("collapse toggles", status == 200 and body["is_collapsed"] is True)
    status, body = request(
        "POST", f"/api/people/{people['Father']}/toggle-collapse/", token=token
    )
    check("collapse toggles back", status == 200 and body["is_collapsed"] is False)

    print("\n== Cleanup ==")
    status, _ = request("DELETE", f"/api/people/{people['Child']}/", token=token)
    check("person deleted", status == 204, f"got {status}")

    status, _ = request("DELETE", f"/api/trees/{tree_id}/", token=token)
    check("tree deleted", status == 204, f"got {status}")

    print(f"\n{'=' * 46}")
    print(f"  PASSED: {PASS}    FAILED: {FAIL}")
    print(f"{'=' * 46}")
    return 1 if FAIL else 0


if __name__ == "__main__":
    sys.exit(main())
