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

    def test_create_person_with_year_only(self, auth, tree):
        response = auth.post(
            "/api/people/",
            {"tree": tree.id, "full_name": "Year Only", "birth_year": 1945},
        )
        assert response.status_code == 201
        assert response.data["birth_year"] == 1945
        assert response.data["birth_date"] is None
        assert response.data["birth_precision"] == "year"
        assert response.data["birth_label"] == "1945"

    def test_create_person_with_year_and_month(self, auth, tree):
        response = auth.post(
            "/api/people/",
            {
                "tree": tree.id,
                "full_name": "Month Known",
                "birth_year": 1945,
                "birth_month": 3,
            },
        )
        assert response.status_code == 201
        assert response.data["birth_year"] == 1945
        assert response.data["birth_precision"] == "month"
        # The month is kept but the day is not invented.
        assert response.data["birth_date"] == "1945-03-01"
        assert response.data["birth_label"] == "Mar 1945"

    def test_create_person_with_full_date(self, auth, tree):
        response = auth.post(
            "/api/people/",
            {
                "tree": tree.id,
                "full_name": "Exact Date",
                "birth_year": 1945,
                "birth_month": 3,
                "birth_day": 12,
            },
        )
        assert response.status_code == 201
        assert response.data["birth_date"] == "1945-03-12"
        assert response.data["birth_precision"] == "exact"
        assert response.data["birth_label"] == "12 Mar 1945"

    def test_month_without_year_is_rejected(self, auth, tree):
        response = auth.post(
            "/api/people/",
            {"tree": tree.id, "full_name": "No Year", "birth_month": 3},
        )
        assert response.status_code == 400
        assert "birth_year" in response.data

    def test_impossible_day_falls_back_to_year(self, auth, tree):
        response = auth.post(
            "/api/people/",
            {
                "tree": tree.id,
                "full_name": "Bad Day",
                "birth_year": 1945,
                "birth_month": 2,
                "birth_day": 31,
            },
        )
        assert response.status_code == 201
        assert response.data["birth_year"] == 1945
        assert response.data["birth_precision"] == "year"

    def test_update_person_to_full_date(self, auth, tree):
        person = make_person(tree, "Updater", birth_year=1900, birth_precision="year")
        response = auth.patch(
            f"/api/people/{person.id}/",
            {"birth_year": 1900, "birth_month": 6, "birth_day": 15},
        )
        assert response.status_code == 200
        assert response.data["birth_date"] == "1900-06-15"
        assert response.data["birth_precision"] == "exact"

    def test_clearing_the_date(self, auth, tree):
        person = make_person(
            tree, "Forgetful", birth_year=1900, birth_precision="year"
        )
        response = auth.patch(
            f"/api/people/{person.id}/",
            {"birth_year": "", "birth_month": "", "birth_day": ""},
        )
        assert response.status_code == 200
        assert response.data["birth_year"] is None
        assert response.data["birth_date"] is None

    def test_dropping_the_month_clears_the_stored_date(self, auth, tree):
        """Going back from an exact date to a bare year must clear the date.

        The card label is built from the stored date, so a stale date would
        keep rendering a day the user has just removed.
        """
        person = make_person(tree, "Exact", birth_year=1900, birth_precision="year")
        auth.patch(
            f"/api/people/{person.id}/",
            {"birth_year": 1900, "birth_month": 6, "birth_day": 15},
            content_type="application/json",
        )
        response = auth.patch(
            f"/api/people/{person.id}/",
            {"birth_year": 1900, "birth_month": None, "birth_day": None},
            content_type="application/json",
        )
        assert response.status_code == 200
        assert response.data["birth_date"] is None
        assert response.data["birth_year"] == 1900
        assert response.data["birth_precision"] == "year"
        assert response.data["birth_label"] == "1900"

    def test_dropping_the_day_keeps_the_month(self, auth, tree):
        """Going back from an exact date to a year and month keeps the month."""
        person = make_person(tree, "Exact", birth_year=1900, birth_precision="year")
        auth.patch(
            f"/api/people/{person.id}/",
            {"birth_year": 1900, "birth_month": 6, "birth_day": 15},
            content_type="application/json",
        )
        response = auth.patch(
            f"/api/people/{person.id}/",
            {"birth_year": 1900, "birth_month": 6, "birth_day": None},
            content_type="application/json",
        )
        assert response.status_code == 200
        assert response.data["birth_date"] == "1900-06-01"
        assert response.data["birth_precision"] == "month"
        assert response.data["birth_label"] == "Jun 1900"


    def test_death_date_accepts_partial_input(self, auth, tree):
        response = auth.post(
            "/api/people/",
            {
                "tree": tree.id,
                "full_name": "Died In March",
                "birth_year": 1900,
                "death_year": 1980,
                "death_month": 3,
            },
        )
        assert response.status_code == 201
        assert response.data["death_precision"] == "month"
        assert response.data["death_label"] == "Mar 1980"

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


class TestAddRelativeStatusCodes:
    """The status code must match the cause of the failure.

    A bad request has to answer 400, a missing person 404 and a permission
    failure 403. When a cause was answered with the wrong status, the
    interface could not tell a typo from a missing tree, so the person was
    told the wrong thing.
    """

    def test_an_unknown_relation_is_a_bad_request(self, auth, tree):
        child = make_person(tree, "Child")
        response = auth.post(
            f"/api/trees/{tree.id}/add-relative/",
            {
                "relation": "cousin",
                "anchor_id": child.id,
                "new_person": {"full_name": "Someone"},
            },
            format="json",
        )
        assert response.status_code == 400
        assert "detail" in response.data

    def test_a_missing_anchor_is_not_found(self, auth, tree):
        response = auth.post(
            f"/api/trees/{tree.id}/add-relative/",
            {
                "relation": "parent",
                "anchor_id": 999999,
                "new_person": {"full_name": "Father"},
            },
            format="json",
        )
        assert response.status_code == 404

    def test_a_missing_relative_is_not_found(self, auth, tree):
        child = make_person(tree, "Child")
        response = auth.post(
            f"/api/trees/{tree.id}/add-relative/",
            {
                "relation": "parent",
                "anchor_id": child.id,
                "relative_id": 999999,
            },
            format="json",
        )
        assert response.status_code == 404

    def test_details_that_are_not_a_set_of_fields_are_a_bad_request(
        self, auth, tree
    ):
        # A string where the details belong used to crash the server and
        # answer with a 500 page.
        child = make_person(tree, "Child")
        response = auth.post(
            f"/api/trees/{tree.id}/add-relative/",
            {
                "relation": "child",
                "anchor_id": child.id,
                "new_person": "Father",
            },
            format="json",
        )
        assert response.status_code == 400

    def test_a_field_that_does_not_exist_is_a_bad_request(self, auth, tree):
        # An unknown field used to reach the model and crash it, answering
        # with a 500 page instead of naming the field.
        child = make_person(tree, "Child")
        response = auth.post(
            f"/api/trees/{tree.id}/add-relative/",
            {
                "relation": "child",
                "anchor_id": child.id,
                "new_person": {"full_name": "Son", "not_a_field": "boom"},
            },
            format="json",
        )
        assert response.status_code == 400

    def test_an_unknown_field_in_a_parent_pair_is_a_bad_request(
        self, auth, tree
    ):
        child = make_person(tree, "Child")
        response = auth.post(
            f"/api/trees/{tree.id}/add-relative/",
            {
                "relation": "parent",
                "anchor_id": child.id,
                "parents": [
                    {"full_name": "Father", "not_a_field": "boom"},
                    {"full_name": "Mother"},
                ],
            },
            format="json",
        )
        assert response.status_code == 400

    def test_parents_that_are_not_two_sets_of_details_are_a_bad_request(
        self, auth, tree
    ):
        child = make_person(tree, "Child")
        response = auth.post(
            f"/api/trees/{tree.id}/add-relative/",
            {
                "relation": "parent",
                "anchor_id": child.id,
                "parents": ["Father", "Mother"],
            },
            format="json",
        )
        assert response.status_code == 400

    def test_a_viewer_may_not_add_a_relative(self, api, tree, django_user_model):
        viewer = django_user_model.objects.create_user(
            username="viewer", email="v@example.com", password="ViewerPass123!"
        )
        Membership.objects.create(
            tree=tree, user=viewer, role=MembershipRole.VIEWER
        )
        child = make_person(tree, "Child")
        api.force_authenticate(user=viewer)
        response = api.post(
            f"/api/trees/{tree.id}/add-relative/",
            {
                "relation": "parent",
                "anchor_id": child.id,
                "new_person": {"full_name": "Father"},
            },
            format="json",
        )
        assert response.status_code == 403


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


class TestBirthOrderConstraint:
    """A child cannot be born before their parent."""

    def test_relationship_rejects_child_born_before_parent(self, auth, tree):
        parent = make_person(tree, "Parent", birth_year=2000)
        child = make_person(tree, "Child", birth_year=1990)
        response = auth.post(
            "/api/relationships/",
            {"tree": tree.id, "parent": parent.id, "child": child.id},
        )
        assert response.status_code == 400
        assert not Relationship.objects.filter(parent=parent, child=child).exists()

    def test_relationship_accepts_child_born_after_parent(self, auth, tree):
        parent = make_person(tree, "Parent", birth_year=1900)
        child = make_person(tree, "Child", birth_year=1950)
        response = auth.post(
            "/api/relationships/",
            {"tree": tree.id, "parent": parent.id, "child": child.id},
        )
        assert response.status_code == 201

    def test_relationship_allows_unknown_birth_year(self, auth, tree):
        parent = make_person(tree, "Parent", birth_year=None)
        child = make_person(tree, "Child", birth_year=1950)
        response = auth.post(
            "/api/relationships/",
            {"tree": tree.id, "parent": parent.id, "child": child.id},
        )
        assert response.status_code == 201

    def test_relationship_allows_same_birth_year(self, auth, tree):
        parent = make_person(tree, "Parent", birth_year=1950)
        child = make_person(tree, "Child", birth_year=1950)
        response = auth.post(
            "/api/relationships/",
            {"tree": tree.id, "parent": parent.id, "child": child.id},
        )
        assert response.status_code == 201

    def test_add_parent_rejects_parent_born_after_child(self, auth, tree):
        child = make_person(tree, "Child", birth_year=1990)
        response = auth.post(
            f"/api/trees/{tree.id}/add-relative/",
            {
                "relation": "parent",
                "anchor_id": child.id,
                "new_person": {"full_name": "Late Father", "birth_year": 2000},
            },
            format="json",
        )
        assert response.status_code == 400
        assert not Person.objects.filter(full_name="Late Father").exists()

    def test_add_child_rejects_child_born_before_parent(self, auth, tree):
        parent = make_person(tree, "Parent", birth_year=2000)
        response = auth.post(
            f"/api/trees/{tree.id}/add-relative/",
            {
                "relation": "child",
                "anchor_id": parent.id,
                "new_person": {"full_name": "Early Child", "birth_year": 1990},
            },
            format="json",
        )
        assert response.status_code == 400
        assert not Person.objects.filter(full_name="Early Child").exists()

    def test_changing_birth_year_cannot_break_an_existing_link(self, auth, tree):
        parent = make_person(tree, "Parent", birth_year=1900)
        child = make_person(tree, "Child", birth_year=1950)
        Relationship.objects.create(tree=tree, parent=parent, child=child)
        response = auth.patch(
            f"/api/people/{parent.id}/",
            {"birth_year": 1975},
        )
        assert response.status_code == 400
        parent.refresh_from_db()
        assert parent.birth_year == 1900

    def test_changing_birth_year_that_keeps_the_link_valid(self, auth, tree):
        parent = make_person(tree, "Parent", birth_year=1900)
        child = make_person(tree, "Child", birth_year=1950)
        Relationship.objects.create(tree=tree, parent=parent, child=child)
        response = auth.patch(
            f"/api/people/{parent.id}/",
            {"birth_year": 1890},
        )
        assert response.status_code == 200
        parent.refresh_from_db()
        assert parent.birth_year == 1890

    def test_database_rejects_a_child_born_before_their_parent(self, tree):
        from django.db import IntegrityError, transaction

        parent = make_person(tree, "Parent", birth_year=2000)
        child = make_person(tree, "Child", birth_year=1990)
        with pytest.raises(IntegrityError):
            with transaction.atomic():
                Relationship.objects.create(tree=tree, parent=parent, child=child)


class TestAncestorBirthOrderConstraint:
    """A child cannot be born before ANY ancestor, not only their parent."""

    def test_child_born_before_grandparent_is_rejected(self, auth, tree):
        # The grandparent's birth year is unknown when the link to the parent
        # is created, so the direct rule cannot check it. The parent (1970)
        # has a child (1980). Setting the grandparent's year to 1995 puts
        # the parent before the grandparent and the child before the
        # grandparent, while the child is still after its direct parent.
        grandparent = make_person(tree, "Grandparent", birth_year=None)
        parent = make_person(tree, "Parent", birth_year=1970)
        child = make_person(tree, "Child", birth_year=1980)
        Relationship.objects.create(tree=tree, parent=grandparent, child=parent)
        Relationship.objects.create(tree=tree, parent=parent, child=child)

        response = auth.patch(
            f"/api/people/{grandparent.id}/",
            {"birth_year": 1995},
        )
        assert response.status_code == 400
        grandparent.refresh_from_db()
        assert grandparent.birth_year is None

    def test_child_born_before_direct_parent_is_still_rejected(self, auth, tree):
        parent = make_person(tree, "Parent", birth_year=1970)
        child = make_person(tree, "Child", birth_year=1960)
        response = auth.post(
            "/api/relationships/",
            {"tree": tree.id, "parent": parent.id, "child": child.id},
        )
        assert response.status_code == 400
        assert not Relationship.objects.filter(parent=parent, child=child).exists()

    def test_parent_born_after_their_own_descendant_is_rejected(self, auth, tree):
        parent = make_person(tree, "Parent", birth_year=1970)
        child = make_person(tree, "Child", birth_year=1990)
        Relationship.objects.create(tree=tree, parent=parent, child=child)

        # The parent is moved to 2000, which is after their own descendant.
        response = auth.patch(
            f"/api/people/{parent.id}/",
            {"birth_year": 2000},
        )
        assert response.status_code == 400
        parent.refresh_from_db()
        assert parent.birth_year == 1970

    def test_a_cycle_in_the_relationships_does_not_hang(self, auth, tree):
        # A cycle would make an unbounded walk loop forever. The request
        # must return instead.
        first = make_person(tree, "First", birth_year=1950)
        second = make_person(tree, "Second", birth_year=1960)
        Relationship.objects.create(tree=tree, parent=first, child=second)

        response = auth.post(
            "/api/relationships/",
            {"tree": tree.id, "parent": second.id, "child": first.id},
        )
        # The link closes the cycle, and it is rejected because the first
        # person was born before their own descendant. The point is that the
        # request returns at all.
        assert response.status_code in (201, 400)

    def test_unknown_birth_year_on_an_intermediate_ancestor_does_not_block(
        self, auth, tree
    ):
        # The walk has to cross the ancestor whose year is unknown and still
        # reach the ancestor beyond them.
        grandparent = make_person(tree, "Grandparent", birth_year=None)
        middle = make_person(tree, "Middle", birth_year=None)
        child = make_person(tree, "Child", birth_year=1980)
        Relationship.objects.create(tree=tree, parent=grandparent, child=middle)
        Relationship.objects.create(tree=tree, parent=middle, child=child)

        grandparent.birth_year = 1999
        response = auth.patch(
            f"/api/people/{grandparent.id}/",
            {"birth_year": 1999},
        )
        assert response.status_code == 400
        grandparent.refresh_from_db()
        assert grandparent.birth_year is None

    def test_a_valid_multi_generation_tree_is_accepted(self, auth, tree):
        grandparent = make_person(tree, "Grandparent", birth_year=1900)
        parent = make_person(tree, "Parent", birth_year=1930)
        child = make_person(tree, "Child", birth_year=1960)
        Relationship.objects.create(tree=tree, parent=grandparent, child=parent)
        Relationship.objects.create(tree=tree, parent=parent, child=child)

        response = auth.post(
            "/api/relationships/",
            {"tree": tree.id, "parent": parent.id, "child": child.id},
        )
        # The link already exists, so the response is a rejection of the
        # duplicate rather than of the birth order.
        assert response.status_code == 400

        fresh_child = make_person(tree, "Fresh Child", birth_year=1990)
        response = auth.post(
            "/api/relationships/",
            {"tree": tree.id, "parent": parent.id, "child": fresh_child.id},
        )
        assert response.status_code == 201

    def test_database_rejects_a_child_born_before_an_ancestor(self, tree):
        from django.db import IntegrityError, transaction

        grandparent = make_person(tree, "Grandparent", birth_year=None)
        parent = make_person(tree, "Parent", birth_year=None)
        child = make_person(tree, "Child", birth_year=1980)
        Relationship.objects.create(tree=tree, parent=grandparent, child=parent)
        Relationship.objects.create(tree=tree, parent=parent, child=child)

        # The grandparent is born after the child, but the direct parent's
        # year is unknown, so only the ancestor walk can catch it.
        with pytest.raises(IntegrityError):
            with transaction.atomic():
                grandparent.birth_year = 1999
                grandparent.save(update_fields=["birth_year"])

    def test_a_direct_sql_insert_cannot_bypass_the_ancestor_rule(self, tree):
        """The rule is in the database, so raw SQL cannot get around it.

        The rows are written with SQL rather than through the ORM, so the
        serializer is not involved and only the trigger can refuse the write.
        """
        from django.db import IntegrityError, connection, transaction

        grandparent = make_person(tree, "Grandparent", birth_year=1900)
        parent = make_person(tree, "Parent", birth_year=1970)
        child = make_person(tree, "Child", birth_year=1950)

        with connection.cursor() as cursor:
            cursor.execute(
                """
                INSERT INTO family_relationship
                       (tree_id, parent_id, child_id, relationship_type,
                        start_year, end_year, created_at)
                VALUES (%s, %s, %s, 'biological', NULL, NULL, NOW())
                """,
                [tree.id, grandparent.id, parent.id],
            )

        # The child (1950) is born before the parent (1970). The trigger
        # refuses the link, and it names the ancestor, which is what shows
        # the chain rule is what refused it rather than the single-level
        # rule of migration 0003.
        with pytest.raises(IntegrityError) as caught:
            with transaction.atomic():
                with connection.cursor() as cursor:
                    cursor.execute(
                        """
                        INSERT INTO family_relationship
                               (tree_id, parent_id, child_id, relationship_type,
                                start_year, end_year, created_at)
                        VALUES (%s, %s, %s, 'biological', NULL, NULL, NOW())
                        """,
                        [tree.id, parent.id, child.id],
                    )

        assert "ancestor" in str(caught.value), str(caught.value)

    def test_a_direct_sql_update_cannot_bypass_the_ancestor_rule(self, tree):
        """A birth year set with SQL is checked against the whole chain."""
        from django.db import IntegrityError, connection, transaction

        grandparent = make_person(tree, "Grandparent", birth_year=None)
        parent = make_person(tree, "Parent", birth_year=None)
        child = make_person(tree, "Child", birth_year=1980)

        with connection.cursor() as cursor:
            cursor.execute(
                """
                INSERT INTO family_relationship
                       (tree_id, parent_id, child_id, relationship_type,
                        start_year, end_year, created_at)
                VALUES (%s, %s, %s, 'biological', NULL, NULL, NOW())
                """,
                [tree.id, grandparent.id, parent.id],
            )
            cursor.execute(
                """
                INSERT INTO family_relationship
                       (tree_id, parent_id, child_id, relationship_type,
                        start_year, end_year, created_at)
                VALUES (%s, %s, %s, 'biological', NULL, NULL, NOW())
                """,
                [tree.id, parent.id, child.id],
            )

        # The grandparent is born after their own descendant, the child.
        with pytest.raises(IntegrityError):
            with transaction.atomic():
                with connection.cursor() as cursor:
                    cursor.execute(
                        """
                        UPDATE family_person
                           SET birth_year = 1999, updated_at = NOW()
                         WHERE id = %s
                        """,
                        [grandparent.id],
                    )

    def test_the_ancestor_rule_holds_when_the_ancestor_link_is_made_last(
        self, auth, tree
    ):
        """The chain is checked however the tree is built up.

        A tree is often filled in from the bottom: the child is linked first
        and the grandparent is linked afterwards. The rule still holds, because
        the grandparent is born after their own descendant.
        """
        grandparent = make_person(tree, "Grandparent", birth_year=1980)
        parent = make_person(tree, "Parent", birth_year=1970)
        child = make_person(tree, "Child", birth_year=1975)

        response = auth.post(
            "/api/relationships/",
            {"tree": tree.id, "parent": parent.id, "child": child.id},
        )
        assert response.status_code == 201

        response = auth.post(
            "/api/relationships/",
            {"tree": tree.id, "parent": grandparent.id, "child": parent.id},
        )
        assert response.status_code == 400
        assert not Relationship.objects.filter(parent=grandparent, child=parent).exists()


class TestAddParentPair:
    """Adding a parent adds a father and a mother who are married to each other."""

    def test_add_parent_creates_a_married_pair(self, auth, tree):
        child = make_person(tree, "Child")
        response = auth.post(
            f"/api/trees/{tree.id}/add-relative/",
            {
                "relation": "parent",
                "anchor_id": child.id,
                "parents": [
                    {"full_name": "Unknown father", "gender": "M"},
                    {"full_name": "Unknown mother", "gender": "F"},
                ],
            },
            format="json",
        )
        assert response.status_code == 201
        assert Person.objects.filter(full_name="Unknown father").exists()
        assert Person.objects.filter(full_name="Unknown mother").exists()
        # Both parents are linked to the child.
        assert Relationship.objects.filter(
            child=child, parent__full_name="Unknown father"
        ).exists()
        assert Relationship.objects.filter(
            child=child, parent__full_name="Unknown mother"
        ).exists()
        # The two parents are married to each other, so the family is drawn
        # with one bus.
        marriage = Marriage.objects.get(tree=tree)
        assert {marriage.person_a.full_name, marriage.person_b.full_name} == {
            "Unknown father",
            "Unknown mother",
        }

    def test_add_parent_pair_reports_the_two_parents(self, auth, tree):
        child = make_person(tree, "Child")
        response = auth.post(
            f"/api/trees/{tree.id}/add-relative/",
            {
                "relation": "parent",
                "anchor_id": child.id,
                "parents": [
                    {"full_name": "Unknown father", "gender": "M"},
                    {"full_name": "Unknown mother", "gender": "F"},
                ],
            },
            format="json",
        )
        assert response.status_code == 201
        assert len(response.data["relatives"]) == 2
        assert response.data["merged"] is False

    def test_add_parent_pair_is_only_allowed_for_a_parent(self, auth, tree):
        person = make_person(tree, "Person")
        response = auth.post(
            f"/api/trees/{tree.id}/add-relative/",
            {
                "relation": "child",
                "anchor_id": person.id,
                "parents": [
                    {"full_name": "A", "gender": "M"},
                    {"full_name": "B", "gender": "F"},
                ],
            },
            format="json",
        )
        assert response.status_code == 400
        assert not Person.objects.filter(full_name="A").exists()

    def test_add_parent_pair_needs_exactly_two_people(self, auth, tree):
        child = make_person(tree, "Child")
        response = auth.post(
            f"/api/trees/{tree.id}/add-relative/",
            {
                "relation": "parent",
                "anchor_id": child.id,
                "parents": [{"full_name": "Only One", "gender": "M"}],
            },
            format="json",
        )
        assert response.status_code == 400
        assert not Person.objects.filter(full_name="Only One").exists()


class TestPedigreeMerge:
    """A parent who is already in the tree is linked, not duplicated."""

    def test_same_name_and_birth_date_links_the_existing_person(self, auth, tree):
        child = make_person(tree, "Child")
        existing = make_person(
            tree, "John Smith", birth_date="1950-05-04", gender="M"
        )
        response = auth.post(
            f"/api/trees/{tree.id}/add-relative/",
            {
                "relation": "parent",
                "anchor_id": child.id,
                "new_person": {
                    "full_name": "John Smith",
                    "birth_date": "1950-05-04",
                    "gender": "M",
                },
            },
            format="json",
        )
        assert response.status_code == 201
        # No second card was created.
        assert Person.objects.filter(full_name="John Smith").count() == 1
        # The existing person is now a parent of the child.
        assert Relationship.objects.filter(parent=existing, child=child).exists()
        # The merge is reported, not silent.
        assert response.data["merged"] is True
        assert "John Smith" in response.data["message"]

    def test_the_name_is_compared_without_case_or_extra_spaces(self, auth, tree):
        child = make_person(tree, "Child")
        existing = make_person(
            tree, "John Smith", birth_date="1950-05-04", gender="M"
        )
        response = auth.post(
            f"/api/trees/{tree.id}/add-relative/",
            {
                "relation": "parent",
                "anchor_id": child.id,
                "new_person": {
                    "full_name": "  john   SMITH ",
                    "birth_date": "1950-05-04",
                    "gender": "M",
                },
            },
            format="json",
        )
        assert response.status_code == 201
        assert Person.objects.filter(full_name="John Smith").count() == 1
        assert Relationship.objects.filter(parent=existing, child=child).exists()
        assert response.data["merged"] is True

    def test_two_people_with_no_dates_match_on_the_year(self, auth, tree):
        child = make_person(tree, "Child")
        existing = make_person(tree, "John Smith", birth_year=1950, gender="M")
        response = auth.post(
            f"/api/trees/{tree.id}/add-relative/",
            {
                "relation": "parent",
                "anchor_id": child.id,
                "new_person": {"full_name": "John Smith", "birth_year": 1950, "gender": "M"},
            },
            format="json",
        )
        assert response.status_code == 201
        assert Person.objects.filter(full_name="John Smith").count() == 1
        assert Relationship.objects.filter(parent=existing, child=child).exists()
        assert response.data["merged"] is True

    def test_a_different_birth_date_is_not_a_match(self, auth, tree):
        child = make_person(tree, "Child")
        make_person(tree, "John Smith", birth_date="1950-05-04", gender="M")
        response = auth.post(
            f"/api/trees/{tree.id}/add-relative/",
            {
                "relation": "parent",
                "anchor_id": child.id,
                "new_person": {
                    "full_name": "John Smith",
                    "birth_date": "1949-05-04",
                    "gender": "M",
                },
            },
            format="json",
        )
        assert response.status_code == 201
        # A second person is created, because they are two different people.
        assert Person.objects.filter(full_name="John Smith").count() == 2
        assert response.data["merged"] is False

    def test_the_same_name_with_no_dates_is_not_a_match(self, auth, tree):
        child = make_person(tree, "Child")
        make_person(tree, "John Smith")
        response = auth.post(
            f"/api/trees/{tree.id}/add-relative/",
            {
                "relation": "parent",
                "anchor_id": child.id,
                "new_person": {"full_name": "John Smith"},
            },
            format="json",
        )
        assert response.status_code == 201
        # With nothing to tell them apart, two people are kept apart.
        assert Person.objects.filter(full_name="John Smith").count() == 2
        assert response.data["merged"] is False

    def test_the_anchor_is_never_matched_with_themselves(self, auth, tree):
        anchor = make_person(tree, "John Smith", birth_year=1950)
        response = auth.post(
            f"/api/trees/{tree.id}/add-relative/",
            {
                "relation": "parent",
                "anchor_id": anchor.id,
                "new_person": {"full_name": "John Smith", "birth_year": 1950},
            },
            format="json",
        )
        assert response.status_code == 201
        assert response.data["merged"] is False
        assert Person.objects.filter(full_name="John Smith").count() == 2

    def test_a_parent_pair_merges_an_existing_parent(self, auth, tree):
        child = make_person(tree, "Child")
        existing = make_person(
            tree, "John Smith", birth_date="1950-05-04", gender="M"
        )
        response = auth.post(
            f"/api/trees/{tree.id}/add-relative/",
            {
                "relation": "parent",
                "anchor_id": child.id,
                "parents": [
                    {
                        "full_name": "John Smith",
                        "birth_date": "1950-05-04",
                        "gender": "M",
                    },
                    {"full_name": "Unknown mother", "gender": "F"},
                ],
            },
            format="json",
        )
        assert response.status_code == 201
        # The existing father is linked, and only the mother is new.
        assert Person.objects.filter(full_name="John Smith").count() == 1
        assert Person.objects.filter(full_name="Unknown mother").count() == 1
        assert Relationship.objects.filter(parent=existing, child=child).exists()
        # The merge is reported.
        assert response.data["merged"] is True
        assert response.data["merged_names"] == ["John Smith"]
        # The two parents are still married to each other.
        marriage = Marriage.objects.get(tree=tree)
        assert existing in (marriage.person_a, marriage.person_b)

    def test_the_fuzzy_duplicate_report_is_not_used_for_the_merge(self, auth, tree):
        """A near-miss name is reported as a duplicate but is not merged."""
        child = make_person(tree, "Child")
        make_person(tree, "Rahim Uddin", birth_year=1945)
        response = auth.post(
            f"/api/trees/{tree.id}/add-relative/",
            {
                "relation": "parent",
                "anchor_id": child.id,
                "new_person": {"full_name": "Rahim Udddin", "birth_year": 1945},
            },
            format="json",
        )
        assert response.status_code == 201
        # The names are not the same, so a second person is created.
        assert Person.objects.filter(full_name="Rahim Udddin").count() == 1
        assert Person.objects.filter(full_name="Rahim Uddin").count() == 1
        assert response.data["merged"] is False


class TestNormaliseName:
    def test_case_and_whitespace_are_ignored(self):
        from family.merge import normalise_name

        assert normalise_name("  John   Smith ") == "john smith"
        assert normalise_name("JOHN SMITH") == normalise_name("john smith")
        assert normalise_name("") == ""


class TestAddChildWithCouple:
    """A child is added with the couple it belongs to."""

    def test_a_child_with_a_partner_is_linked_to_both_parents(self, auth, tree):
        anchor = make_person(tree, "Anchor")
        partner = make_person(tree, "Partner")
        marriage = Marriage.objects.create(
            tree=tree, person_a=anchor, person_b=partner
        )
        assert marriage.pk

        response = auth.post(
            f"/api/trees/{tree.id}/add-relative/",
            {
                "relation": "child",
                "anchor_id": anchor.id,
                "new_person": {"full_name": "Child"},
                "shared_parent_id": partner.id,
            },
            format="json",
        )
        assert response.status_code == 201
        child = Person.objects.get(full_name="Child")
        assert Relationship.objects.filter(parent=anchor, child=child).exists()
        assert Relationship.objects.filter(parent=partner, child=child).exists()
        # The two parents are a couple, so the family is drawn with one bus.
        assert Marriage.objects.filter(
            tree=tree, person_a=anchor, person_b=partner
        ).exists()

    def test_a_child_on_their_own_is_linked_to_one_parent(self, auth, tree):
        anchor = make_person(tree, "Anchor")
        response = auth.post(
            f"/api/trees/{tree.id}/add-relative/",
            {
                "relation": "child",
                "anchor_id": anchor.id,
                "new_person": {"full_name": "Child"},
            },
            format="json",
        )
        assert response.status_code == 201
        child = Person.objects.get(full_name="Child")
        assert Relationship.objects.filter(parent=anchor, child=child).exists()
        assert Relationship.objects.filter(parent=anchor, child=child).count() == 1

    def test_a_child_with_an_unknown_other_parent_gets_a_placeholder_couple(
        self, auth, tree
    ):
        anchor = make_person(tree, "Anchor")
        response = auth.post(
            f"/api/trees/{tree.id}/add-relative/",
            {
                "relation": "child",
                "anchor_id": anchor.id,
                "new_person": {"full_name": "Child"},
                "new_parents": [
                    {"full_name": "Unknown father", "gender": "M"},
                    {"full_name": "Unknown mother", "gender": "F"},
                ],
            },
            format="json",
        )
        assert response.status_code == 201
        child = Person.objects.get(full_name="Child")
        father = Person.objects.get(full_name="Unknown father")
        mother = Person.objects.get(full_name="Unknown mother")
        # The child hangs from the placeholder couple.
        assert Relationship.objects.filter(parent=father, child=child).exists()
        assert Relationship.objects.filter(parent=mother, child=child).exists()
        # The placeholders are a couple.
        assert Marriage.objects.filter(
            tree=tree, person_a=father, person_b=mother
        ).exists()

    def test_a_child_with_another_parent_makes_that_parent_a_partner(
        self, auth, tree
    ):
        anchor = make_person(tree, "Anchor")
        other = make_person(tree, "Other")
        response = auth.post(
            f"/api/trees/{tree.id}/add-relative/",
            {
                "relation": "child",
                "anchor_id": anchor.id,
                "new_person": {"full_name": "Child"},
                "shared_parent_id": other.id,
            },
            format="json",
        )
        assert response.status_code == 201
        child = Person.objects.get(full_name="Child")
        assert Relationship.objects.filter(parent=other, child=child).exists()
        # The two parents are a couple.
        assert Marriage.objects.filter(
            tree=tree, person_a=anchor, person_b=other
        ).exists()

    def test_a_partner_can_be_linked_from_the_tree(self, auth, tree):
        anchor = make_person(tree, "Anchor")
        partner = make_person(tree, "Partner")
        response = auth.post(
            f"/api/trees/{tree.id}/add-relative/",
            {
                "relation": "spouse",
                "anchor_id": anchor.id,
                "relative_id": partner.id,
            },
            format="json",
        )
        assert response.status_code == 201
        assert Marriage.objects.filter(
            tree=tree, person_a=anchor, person_b=partner
        ).exists()
        assert response.data["merged"] is False
