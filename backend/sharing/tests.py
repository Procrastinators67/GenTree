import datetime

import pytest
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from family.models import Tree
from sharing.models import InviteLink, Membership, MembershipRole


class HealthEndpointTests(TestCase):
    """The hosting platform only treats a 2xx/3xx as healthy.

    Render polls `healthCheckPath` and fails the deploy when it does not
    return 200, so the probe must be public and must not need a token.
    """

    def test_health_returns_200_without_authentication(self):
        response = self.client.get("/api/health/")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"status": "ok"})

    def test_health_does_not_require_a_session_or_token(self):
        # No credentials are sent, so a 200 proves the endpoint is public.
        response = self.client.get("/api/health/")

        self.assertEqual(response.status_code, 200)
        self.assertNotIn("detail", response.json())

    def test_auth_me_still_requires_authentication(self):
        # Guards against weakening /api/auth/me/ to make the health check pass.
        response = self.client.get("/api/auth/me/")

        self.assertEqual(response.status_code, 401)


@pytest.fixture
def api():
    return APIClient()


@pytest.fixture
def invitee(django_user_model):
    return django_user_model.objects.create_user(
        username="invitee", email="invitee@example.com", password="InvitePass123!"
    )


@pytest.fixture
def shared_tree(invitee):
    return Tree.objects.create(owner=invitee, name="Shared Tree")


@pytest.fixture
def auth(api, invitee):
    api.force_authenticate(user=invitee)
    return api


@pytest.mark.django_db
class TestInviteAcceptStatus:
    """Accepting an invite: a missing link is 404, an unusable one is 403.

    A link that does not exist used to be answered with 403, which made it
    look like the person was not allowed to use a link that was simply
    wrong.
    """

    def test_accepting_a_link_that_does_not_exist_is_not_found(self, auth):
        response = auth.post(
            "/api/invite/00000000-0000-0000-0000-000000000000/accept/"
        )

        assert response.status_code == 404
        assert "detail" in response.data

    def test_accepting_a_revoked_link_is_forbidden(self, auth, shared_tree, invitee):
        invite = InviteLink.objects.create(
            tree=shared_tree,
            role=MembershipRole.VIEWER,
            created_by=invitee,
            revoked=True,
        )

        response = auth.post(f"/api/invite/{invite.token}/accept/")

        assert response.status_code == 403
        assert "detail" in response.data

    def test_accepting_an_expired_link_is_forbidden(
        self, auth, shared_tree, invitee
    ):
        invite = InviteLink.objects.create(
            tree=shared_tree,
            role=MembershipRole.VIEWER,
            created_by=invitee,
            expires_at=timezone.now() - datetime.timedelta(hours=1),
        )

        response = auth.post(f"/api/invite/{invite.token}/accept/")

        assert response.status_code == 403

    def test_accepting_a_usable_link_grants_the_membership(
        self, auth, shared_tree, invitee
    ):
        invite = InviteLink.objects.create(
            tree=shared_tree, role=MembershipRole.EDITOR, created_by=invitee
        )

        response = auth.post(f"/api/invite/{invite.token}/accept/")

        assert response.status_code == 200
        assert (
            Membership.objects.filter(
                tree=shared_tree, user=invitee, role=MembershipRole.EDITOR
            ).exists()
        )

    def test_a_link_that_does_not_exist_is_not_found_when_previewed(self, api):
        response = api.get(
            "/api/invite/00000000-0000-0000-0000-000000000000/preview/"
        )

        assert response.status_code == 404


@pytest.mark.django_db
class TestMembershipStatus:
    """Managing the members of a tree."""

    def test_adding_a_user_that_does_not_exist_is_not_found(self, auth, shared_tree):
        response = auth.post(
            f"/api/trees/{shared_tree.id}/members/",
            {"username": "nobody", "role": "viewer"},
            format="json",
        )

        assert response.status_code == 404

    def test_an_unknown_role_is_a_bad_request(self, auth, shared_tree, invitee):
        # The user has to exist, so the role is what the request is refused
        # for rather than the missing account.
        response = auth.post(
            f"/api/trees/{shared_tree.id}/members/",
            {"username": "invitee", "role": "wizard"},
            format="json",
        )

        assert response.status_code == 400

    def test_a_tree_that_does_not_exist_is_not_found(self, auth):
        response = auth.post(
            "/api/trees/999999/members/",
            {"username": "invitee", "role": "viewer"},
            format="json",
        )

        assert response.status_code == 404
