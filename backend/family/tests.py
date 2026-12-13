"""API integration tests covering the core family-tree flows."""
import pytest
from django.urls import reverse
from rest_framework.test import APIClient

from family.models import Marriage, Person, Relationship, Tree
from sharing.models import InviteLink, Membership, MembershipRole

pytestmark = pytest.mark.django_db


@pytest.fixture
def api():
    return APIClient()


@pytest.fixture
def user(django_user_model):
    return django_user_model.objects.create_user(
        username="owner", email="owner@example.com", password="Str0ngPassw0rd!"
    )


@pytest.fixture
def tree(user):
    return Tree.objects.create(owner=user, name="Family Tree")


@pytest.fixture
def auth(api, user):
    api.force_authenticate(user=user)
    return api


def make_person(tree, name, **kwargs):
    return Person.objects.create(tree=tree, full_name=name, **kwargs)


class TestRegistration:
    def test_register_creates_user(self, api):
        response = api.post(
            "/api/auth/register/",
            {
                "username": "newbie",
                "email": "newbie@example.com",
                "password": "Str0ngPassw0rd!",
            },
        )
        assert response.status_code == 201
        assert response.data["username"] == "newbie"
        assert "password" not in response.data

    def test_register_rejects_duplicate_email(self, api, user):
        response = api.post(
            "/api/auth/register/",
            {
                "username": "another",
                "email": "owner@example.com",
                "password": "Str0ngPassw0rd!",
            },
        )
        assert response.status_code == 400

    def test_register_rejects_weak_password(self, api):
        response = api.post(
            "/api/auth/register/",
            {
                "username": "weak",
                "email": "weak@example.com",
                "password": "123",
            },
        )
        assert response.status_code == 400


class TestTreeCrud:
    def test_create_tree_assigns_owner(self, auth, user):
        response = auth.post("/api/trees/", {"name": "My Tree"})
        assert response.status_code == 201
        assert response.data["owner"] == user.id

    def test_list_only_shows_accessible_trees(self, auth, user, tree, django_user_model):
        other = django_user_model.objects.create_user(
            username="stranger", email="s@example.com", password="Str0ngPassw0rd!"
        )
        Tree.objects.create(owner=other, name="Not Mine")
        response = auth.get("/api/trees/")
        assert response.status_code == 200
        names = [item["name"] for item in response.data["results"]]
        assert "Family Tree" in names
        assert "Not Mine" not in names

    def test_unauthenticated_cannot_list(self, api):
        assert api.get("/api/trees/").status_code == 401


class TestPersonCrud:
    def test_create_person(self, auth, tree):
        response = auth.post(
            "/api/people/",
            {"tree": tree.id, "full_name": "Abul Hossain", "gender": "M"},
        )
        assert response.status_code == 201
        assert response.data["full_name"] == "Abul Hossain"

    def test_create_person_with_approximate_date(self, auth, tree):
        response = auth.post(
            "/api/people/",
            {
                "tree": tree.id,
                "full_name": "Old Ancestor",
                "birth_year": 1945,
                "birth_precision": "about",
            },
        )
        assert response.status_code == 201
        assert response.data["birth_label"] == "c. 1945"

    def test_rejects_death_before_birth(self, auth, tree):
        response = auth.post(
            "/api/people/",
            {
                "tree": tree.id,
                "full_name": "Time Traveller",
                "birth_year": 1980,
                "death_year": 1970,
            },
        )
        assert response.status_code == 400

    def test_delete_person(self, auth, tree):
        person = make_person(tree, "Temporary")
        response = auth.delete(f"/api/people/{person.id}/")
        assert response.status_code == 204
        assert not Person.objects.filter(pk=person.pk).exists()

    def test_toggle_collapse(self, auth, tree):
        person = make_person(tree, "Collapsible")
        response = auth.post(f"/api/people/{person.id}/toggle-collapse/")
        assert response.status_code == 200
        assert response.data["is_collapsed"] is True


class TestRelationshipLinking:
    def test_add_parent_creates_edge(self, auth, tree):
        child = make_person(tree, "Child")
        response = auth.post(
            f"/api/trees/{tree.id}/add-relative/",
            {
                "relation": "parent",
                "anchor_id": child.id,
                "new_person": {"full_name": "Father"},
            },
            format="json",
        )
        assert response.status_code == 201
        assert Relationship.objects.filter(parent__full_name="Father", child=child).exists()

    def test_add_child_creates_edge(self, auth, tree):
        parent = make_person(tree, "Parent")
        response = auth.post(
            f"/api/trees/{tree.id}/add-relative/",
            {
                "relation": "child",
                "anchor_id": parent.id,
                "new_person": {"full_name": "Son"},
            },
            format="json",
        )
        assert response.status_code == 201
        assert Relationship.objects.filter(parent=parent, child__full_name="Son").exists()

    def test_add_spouse_creates_marriage(self, auth, tree):
        person = make_person(tree, "Husband")
        response = auth.post(
            f"/api/trees/{tree.id}/add-relative/",
            {
                "relation": "spouse",
                "anchor_id": person.id,
                "new_person": {"full_name": "Wife"},
            },
            format="json",
        )
        assert response.status_code == 201
        assert Marriage.objects.filter(tree=tree).count() == 1

    def test_add_sibling_links_both_to_shared_parent(self, auth, tree):
        parent = make_person(tree, "Shared Father")
        first = make_person(tree, "Sibling One")
        Relationship.objects.create(tree=tree, parent=parent, child=first)
        response = auth.post(
            f"/api/trees/{tree.id}/add-relative/",
            {
                "relation": "sibling",
                "anchor_id": first.id,
                "new_person": {"full_name": "Sibling Two"},
                "shared_parent_id": parent.id,
            },
            format="json",
        )
        assert response.status_code == 201
        second = Person.objects.get(full_name="Sibling Two")
        assert Relationship.objects.filter(parent=parent, child=second).exists()

    def test_invalid_relation_rejected(self, auth, tree):
        person = make_person(tree, "Person")
        response = auth.post(
            f"/api/trees/{tree.id}/add-relative/",
            {"relation": "cousin", "anchor_id": person.id},
            format="json",
        )
        assert response.status_code == 400

    def test_self_relationship_blocked(self, auth, tree):
        parent = make_person(tree, "P")
        child = make_person(tree, "C")
        response = auth.post(
            "/api/relationships/",
            {"tree": tree.id, "parent": parent.id, "child": parent.id},
        )
        assert response.status_code == 400

    def test_duplicate_edge_is_idempotent(self, auth, tree):
        parent = make_person(tree, "P")
        child = make_person(tree, "C")
        Relationship.objects.create(tree=tree, parent=parent, child=child)
        response = auth.post(
            f"/api/trees/{tree.id}/add-relative/",
            {
                "relation": "parent",
                "anchor_id": child.id,
                "relative_id": parent.id,
            },
            format="json",
        )
        assert response.status_code == 201
        assert Relationship.objects.filter(parent=parent, child=child).count() == 1


class TestGraphEndpoint:
    def test_graph_returns_people_and_edges(self, auth, tree):
        parent = make_person(tree, "P")
        child = make_person(tree, "C")
        Relationship.objects.create(tree=tree, parent=parent, child=child)
        Marriage.objects.create(tree=tree, person_a=parent, person_b=child)

        response = auth.get(f"/api/trees/{tree.id}/graph/")
        assert response.status_code == 200
        assert len(response.data["people"]) == 2
        assert len(response.data["relationships"]) == 1
        assert len(response.data["marriages"]) == 1


class TestPathFinder:
    def _family(self, tree):
        gp = make_person(tree, "Grandpa", gender="M")
        parent = make_person(tree, "Parent", gender="F")
        child = make_person(tree, "Child", gender="M")
        Relationship.objects.create(tree=tree, parent=gp, child=parent)
        Relationship.objects.create(tree=tree, parent=parent, child=child)
        return gp, parent, child

    def test_parent_child_path(self, auth, tree):
        _, parent, child = self._family(tree)
        response = auth.get(
            f"/api/trees/{tree.id}/path/?from={parent.id}&to={child.id}"
        )
        assert response.status_code == 200
        assert response.data["found"] is True
        assert response.data["title"] == "son"
        assert response.data["path_length"] == 1

    def test_ancestor_path(self, auth, tree):
        gp, _, child = self._family(tree)
        response = auth.get(f"/api/trees/{tree.id}/path/?from={child.id}&to={gp.id}")
        assert response.data["title"] == "grandfather"

    def test_missing_params_return_400(self, auth, tree):
        response = auth.get(f"/api/trees/{tree.id}/path/?from=1")
        assert response.status_code == 400

    def test_unknown_person_returns_404(self, auth, tree):
        self._family(tree)
        response = auth.get(f"/api/trees/{tree.id}/path/?from=99999&to=99998")
        assert response.status_code == 404


class TestSharingAndPermissions:
    def test_viewer_cannot_create_people(self, api, tree, django_user_model):
        viewer = django_user_model.objects.create_user(
            username="viewer", email="v@example.com", password="Str0ngPassw0rd!"
        )
        Membership.objects.create(
            tree=tree, user=viewer, role=MembershipRole.VIEWER
        )
        api.force_authenticate(user=viewer)
        response = api.post("/api/people/", {"tree": tree.id, "full_name": "Nope"})
        assert response.status_code == 403

    def test_editor_can_create_people(self, api, tree, django_user_model):
        editor = django_user_model.objects.create_user(
            username="editor", email="e@example.com", password="Str0ngPassw0rd!"
        )
        Membership.objects.create(tree=tree, user=editor, role=MembershipRole.EDITOR)
        api.force_authenticate(user=editor)
        response = api.post("/api/people/", {"tree": tree.id, "full_name": "Yes"})
        assert response.status_code == 201

    def test_branch_scoped_editor_can_only_edit_own_branch(self, api, tree, django_user_model):
        uncle = make_person(tree, "Uncle")
        root = make_person(tree, "Root")
        child = make_person(tree, "Root Child")
        outsider = make_person(tree, "Outsider")
        Relationship.objects.create(tree=tree, parent=root, child=child)
        Relationship.objects.create(tree=tree, parent=uncle, child=root)

        scoped = django_user_model.objects.create_user(
            username="scoped", email="s@example.com", password="Str0ngPassw0rd!"
        )
        Membership.objects.create(
            tree=tree,
            user=scoped,
            role=MembershipRole.EDITOR,
            scope_person=uncle,
        )
        api.force_authenticate(user=scoped)

        # Inside the scope (a descendant of uncle): allowed.
        allowed = api.patch(
            f"/api/people/{child.id}/", {"full_name": "Root Child Edited"}
        )
        assert allowed.status_code == 200

        # Outside the scope: denied.
        outside = api.patch(f"/api/people/{outsider.id}/", {"full_name": "Hacked"})
        assert outside.status_code == 403

    def test_branch_scope_includes_direct_children(self, api, tree, django_user_model):
        """Regression: the scope root's direct children must be editable."""
        root = make_person(tree, "Scope Root")
        child = make_person(tree, "Scope Root Child")
        grandchild = make_person(tree, "Scope Root Grandchild")
        Relationship.objects.create(tree=tree, parent=root, child=child)
        Relationship.objects.create(tree=tree, parent=child, child=grandchild)

        scoped = django_user_model.objects.create_user(
            username="scoped2", email="s2@example.com", password="Str0ngPassw0rd!"
        )
        Membership.objects.create(
            tree=tree,
            user=scoped,
            role=MembershipRole.EDITOR,
            scope_person=root,
        )
        api.force_authenticate(user=scoped)

        # The scope root itself.
        assert api.patch(f"/api/people/{root.id}/", {"nickname": "A"}).status_code == 200
        # Its direct child.
        assert api.patch(f"/api/people/{child.id}/", {"nickname": "B"}).status_code == 200
        # Its grandchild.
        assert (
            api.patch(f"/api/people/{grandchild.id}/", {"nickname": "C"}).status_code
            == 200
        )

    def test_non_member_cannot_view_tree(self, api, tree, django_user_model):
        stranger = django_user_model.objects.create_user(
            username="stranger", email="x@example.com", password="Str0ngPassw0rd!"
        )
        api.force_authenticate(user=stranger)
        response = api.get(f"/api/trees/{tree.id}/graph/")
        assert response.status_code in (403, 404)

    def test_invite_link_grants_viewer_access(self, api, tree, django_user_model):
        invite = InviteLink.objects.create(
            tree=tree, role=MembershipRole.VIEWER, created_by=tree.owner
        )
        guest = django_user_model.objects.create_user(
            username="guest", email="g@example.com", password="Str0ngPassw0rd!"
        )
        api.force_authenticate(user=guest)
        response = api.post(f"/api/invite/{invite.token}/accept/")
        assert response.status_code == 200
        assert Membership.objects.filter(tree=tree, user=guest).exists()

    def test_revoked_invite_is_rejected(self, api, tree, django_user_model):
        invite = InviteLink.objects.create(
            tree=tree, role=MembershipRole.VIEWER, created_by=tree.owner, revoked=True
        )
        guest = django_user_model.objects.create_user(
            username="guest2", email="g2@example.com", password="Str0ngPassw0rd!"
        )
        api.force_authenticate(user=guest)
        response = api.post(f"/api/invite/{invite.token}/accept/")
        assert response.status_code == 403

    def test_owner_can_create_invite(self, auth, tree):
        response = auth.post(
            f"/api/trees/{tree.id}/invites/", {"role": "editor"}
        )
        assert response.status_code == 201
        assert "token" in response.data


class TestDuplicateDetection:
    def test_similar_names_flagged(self, auth, tree):
        make_person(tree, "Rahim Uddin", birth_year=1945)
        make_person(tree, "Rahim Uddin", birth_year=1947)
        response = auth.get(f"/api/trees/{tree.id}/duplicates/")
        assert response.status_code == 200
        assert len(response.data["results"]) == 1

    def test_distant_birth_years_not_flagged(self, auth, tree):
        make_person(tree, "Rahim Uddin", birth_year=1900)
        make_person(tree, "Rahim Uddin", birth_year=1980)
        response = auth.get(f"/api/trees/{tree.id}/duplicates/")
        assert response.data["results"] == []


class TestSearchAndDigest:
    def test_search_finds_people(self, auth, tree):
        make_person(tree, "Nurul Islam")
        response = auth.get("/api/search/people/?q=Nurul")
        assert response.status_code == 200
        assert len(response.data["results"]) == 1

    def test_search_empty_query_returns_empty(self, auth):
        response = auth.get("/api/search/people/?q=")
        assert response.data["results"] == []

    def test_digest_endpoint_responds(self, auth, tree):
        response = auth.get(f"/api/trees/{tree.id}/digest/")
        assert response.status_code == 200
        assert "entries" in response.data

    def test_timeline_endpoint_merges_events(self, auth, tree):
        person = make_person(tree, "Timeline Person", birth_year=1950)
        auth.post(
            "/api/events/",
            {
                "person": person.id,
                "title": "Graduated",
                "event_year": 1970,
                "category": "education",
            },
        )
        response = auth.get(f"/api/trees/{tree.id}/timeline/")
        assert response.status_code == 200
        kinds = {entry["kind"] for entry in response.data["events"]}
        assert "birth" in kinds
        assert "milestone" in kinds


class TestMapEndpoint:
    def test_map_returns_geographic_points(self, auth, tree):
        make_person(
            tree,
            "Traveller",
            birthplace="Dhaka",
            birth_place_lat=23.81,
            birth_place_lng=90.41,
        )
        response = auth.get(f"/api/trees/{tree.id}/map/")
        assert response.status_code == 200
        assert len(response.data["points"]) == 1
        assert response.data["points"][0]["kind"] == "birth"
