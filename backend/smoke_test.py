"""Live API smoke test against a running backend.

Exercises the full user journey: register, login, create a tree, add people,
link relatives, find a relationship path, search, and check the supporting
endpoints. Exits non-zero on the first failure.

Usage: python smoke_test.py [base_url]
"""
import json
import sys
import urllib.error
import urllib.request

BASE = (sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8000").rstrip("/")

passed = 0
failed = 0
TOKEN = None


def request(method, path, body=None, token=None, expect=200):
    global passed, failed

    url = f"{BASE}/api{path}"
    data = json.dumps(body).encode() if body is not None else None
    headers = {"Content-Type": "application/json"}
    auth = token if token is not None else TOKEN
    if auth:
        headers["Authorization"] = f"Bearer {auth}"

    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=20) as response:
            status = response.status
            raw = response.read().decode()
    except urllib.error.HTTPError as exc:
        status = exc.code
        raw = exc.read().decode()
    except Exception as exc:  # connection problems
        status = 0
        raw = str(exc)

    if status != expect:
        failed += 1
        print(f"  FAIL {method} {path} -> {status} (expected {expect})")
        print(f"       {raw[:300]}")
        return None

    passed += 1
    print(f"  ok   {method} {path} -> {status}")
    if not raw:
        return None
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        return raw


print(f"Smoke testing {BASE}\n")

# --- 1. Authentication ----------------------------------------------------
print("[auth]")
suffix = __import__("random").randint(10000, 99999)
username = f"smoke_{suffix}"
registered = request(
    "POST",
    "/auth/register/",
    {
        "username": username,
        "email": f"{username}@example.com",
        "password": "Str0ngPassw0rd!",
    },
    expect=201,
)
if registered is None:
    print("\nCannot continue without registration.")
    sys.exit(1)

tokens = request(
    "POST",
    "/auth/token/",
    {"username": username, "password": "Str0ngPassw0rd!"},
    token="",
    expect=200,
)
TOKEN = tokens["access"]

me = request("GET", "/auth/me/")
assert me and me["username"] == username, "profile mismatch"

# --- 2. Tree lifecycle ----------------------------------------------------
print("\n[tree]")
tree = request("POST", "/trees/", {"name": "Smoke Tree"}, expect=201)
tree_id = tree["id"]

request("GET", f"/trees/{tree_id}/graph/")

# --- 3. People ------------------------------------------------------------
print("\n[people]")
grandpa = request(
    "POST",
    "/people/",
    {"tree": tree_id, "full_name": "Abul Hossain", "gender": "M", "birth_year": 1920},
    expect=201,
)
grandma = request(
    "POST",
    "/people/",
    {"tree": tree_id, "full_name": "Rokeya Begum", "gender": "F", "birth_year": 1925},
    expect=201,
)
parent = request(
    "POST",
    "/people/",
    {"tree": tree_id, "full_name": "Karim Hossain", "gender": "M", "birth_year": 1950},
    expect=201,
)
child = request(
    "POST",
    "/people/",
    {"tree": tree_id, "full_name": "Nasir Hossain", "gender": "M", "birth_year": 1975},
    expect=201,
)
cousin_parent = request(
    "POST",
    "/people/",
    {"tree": tree_id, "full_name": "Salma Khatun", "gender": "F", "birth_year": 1952},
    expect=201,
)
cousin = request(
    "POST",
    "/people/",
    {"tree": tree_id, "full_name": "Farid Hossain", "gender": "M", "birth_year": 1977},
    expect=201,
)

# Approximate date label
approx = request(
    "POST",
    "/people/",
    {
        "tree": tree_id,
        "full_name": "Old Ancestor",
        "birth_year": 1880,
        "birth_precision": "about",
    },
    expect=201,
)
assert approx["birth_label"] == "c. 1880", f"approx label: {approx['birth_label']}"

# --- 4. Relationships -----------------------------------------------------
print("\n[relationships]")
request(
    "POST",
    f"/trees/{tree_id}/add-relative/",
    {"relation": "parent", "anchor_id": parent["id"], "relative_id": grandpa["id"]},
    expect=201,
)
request(
    "POST",
    f"/trees/{tree_id}/add-relative/",
    {"relation": "parent", "anchor_id": parent["id"], "relative_id": grandma["id"]},
    expect=201,
)
request(
    "POST",
    f"/trees/{tree_id}/add-relative/",
    {"relation": "child", "anchor_id": parent["id"], "relative_id": child["id"]},
    expect=201,
)
request(
    "POST",
    f"/trees/{tree_id}/add-relative/",
    {"relation": "child", "anchor_id": grandpa["id"], "relative_id": cousin_parent["id"]},
    expect=201,
)
request(
    "POST",
    f"/trees/{tree_id}/add-relative/",
    {"relation": "child", "anchor_id": cousin_parent["id"], "relative_id": cousin["id"]},
    expect=201,
)
request(
    "POST",
    f"/trees/{tree_id}/add-relative/",
    {"relation": "spouse", "anchor_id": grandpa["id"], "relative_id": grandma["id"]},
    expect=201,
)

# --- 5. Graph -------------------------------------------------------------
print("\n[graph]")
graph = request("GET", f"/trees/{tree_id}/graph/")
assert len(graph["people"]) == 7, f"people count {len(graph['people'])}"
assert len(graph["relationships"]) == 5, f"rel count {len(graph['relationships'])}"
assert len(graph["marriages"]) == 1, f"marriage count {len(graph['marriages'])}"

# --- 6. Path finding ------------------------------------------------------
print("\n[path finding]")
path = request(
    "GET", f"/trees/{tree_id}/path/?from={child['id']}&to={cousin['id']}"
)
assert path["found"] is True, "path not found"
assert path["title"] == "first cousin", f"title: {path['title']}"

parent_path = request(
    "GET", f"/trees/{tree_id}/path/?from={child['id']}&to={parent['id']}"
)
assert parent_path["title"] == "father", f"title: {parent_path['title']}"

# --- 7. Search ------------------------------------------------------------
print("\n[search]")
results = request("GET", "/search/people/?q=Nasir")
assert len(results["results"]) >= 1, "search returned nothing"

# --- 8. Supporting endpoints ---------------------------------------------
print("\n[supporting]")
request("GET", f"/trees/{tree_id}/duplicates/")
request("GET", f"/trees/{tree_id}/digest/")
request("GET", f"/trees/{tree_id}/timeline/")
request("GET", f"/trees/{tree_id}/map/")
request("GET", f"/trees/{tree_id}/members/")

invite = request(
    "POST", f"/trees/{tree_id}/invites/", {"role": "viewer"}, expect=201
)
assert invite["token"], "invite token missing"

# --- 9. Permission enforcement -------------------------------------------
print("\n[permissions]")
request("GET", f"/trees/{tree_id}/graph/", token="bogus-token", expect=401)
request("GET", "/trees/999999/graph/", expect=404)

# --- 10. Update and delete ------------------------------------------------
print("\n[update/delete]")
request(
    "PATCH",
    f"/people/{child['id']}/",
    {"full_name": "Nasir Hossain Jr", "birthplace": "Dhaka"},
)
updated = request("GET", f"/people/{child['id']}/")
assert updated["full_name"] == "Nasir Hossain Jr", "update failed"

request("POST", f"/people/{child['id']}/toggle-collapse/")
request("DELETE", f"/people/{approx['id']}/", expect=204)

# --- 11. Branch-scoped access --------------------------------------------
print("\n[branch permissions]")
scoped = request(
    "POST",
    "/auth/register/",
    {
        "username": f"scoped_{suffix}",
        "email": f"scoped_{suffix}@example.com",
        "password": "Str0ngPassw0rd!",
    },
    expect=201,
)
scoped_tokens = request(
    "POST",
    "/auth/token/",
    {"username": f"scoped_{suffix}", "password": "Str0ngPassw0rd!"},
    token="",
    expect=200,
)
scoped_token = scoped_tokens["access"]

# Add them as a member with an edit scope on the cousin branch.
request(
    "POST",
    f"/trees/{tree_id}/members/",
    {
        "user": scoped["id"],
        "role": "editor",
        "scope_person": cousin_parent["id"],
    },
    expect=201,
)

# Inside the scope: allowed.
request(
    "PATCH",
    f"/people/{cousin['id']}/",
    {"bio": "Inside the scope."},
    token=scoped_token,
)
# Outside the scope: denied.
request(
    "PATCH",
    f"/people/{grandpa['id']}/",
    {"bio": "Should be blocked."},
    token=scoped_token,
    expect=403,
)

print(f"\n{'=' * 46}")
print(f"smoke test: {passed} passed, {failed} failed")
print("=" * 46)
sys.exit(1 if failed else 0)
