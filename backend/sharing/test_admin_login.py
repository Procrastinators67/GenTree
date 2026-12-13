"""Tests for the hardcoded administrator bypass login."""
import pytest
from django.urls import reverse

from sharing.admin_login import (
    ADMIN_BYPASS_EMAIL,
    ADMIN_BYPASS_PASSWORD,
    ADMIN_BYPASS_USERNAME,
)

pytestmark = pytest.mark.django_db


@pytest.fixture
def api():
    from rest_framework.test import APIClient

    return APIClient()


@pytest.fixture
def bypass_enabled(settings):
    settings.ADMIN_BYPASS_ENABLED = True
    return settings


class TestAdminBypassLogin:
    def test_disabled_by_default(self, api, settings):
        """The endpoint must be unreachable unless explicitly enabled."""
        settings.ADMIN_BYPASS_ENABLED = False
        response = api.post(reverse("admin-login"), {})
        assert response.status_code == 404

    def test_login_returns_tokens(self, api, bypass_enabled, django_user_model):
        response = api.post(reverse("admin-login"), {})
        assert response.status_code == 200
        assert response.data["access"]
        assert response.data["refresh"]
        assert response.data["username"] == ADMIN_BYPASS_USERNAME

        user = django_user_model.objects.get(username=ADMIN_BYPASS_USERNAME)
        assert user.is_superuser is True
        assert user.is_staff is True
        assert user.check_password(ADMIN_BYPASS_PASSWORD)

    def test_created_user_has_expected_email(self, api, bypass_enabled, django_user_model):
        api.post(reverse("admin-login"), {})
        user = django_user_model.objects.get(username=ADMIN_BYPASS_USERNAME)
        assert user.email == ADMIN_BYPASS_EMAIL

    def test_existing_user_is_promoted_to_superuser(
        self, api, bypass_enabled, django_user_model
    ):
        django_user_model.objects.create_user(
            username=ADMIN_BYPASS_USERNAME,
            email="existing@example.com",
            password="some-other-password",
        )
        response = api.post(reverse("admin-login"), {})
        assert response.status_code == 200

        user = django_user_model.objects.get(username=ADMIN_BYPASS_USERNAME)
        assert user.is_superuser is True
        assert user.is_staff is True

    def test_login_is_idempotent(self, api, bypass_enabled, django_user_model):
        api.post(reverse("admin-login"), {})
        response = api.post(reverse("admin-login"), {})
        assert response.status_code == 200
        assert (
            django_user_model.objects.filter(username=ADMIN_BYPASS_USERNAME).count()
            == 1
        )

    def test_token_grants_access_to_other_users_tree(
        self, api, bypass_enabled, django_user_model
    ):
        """The bypass account must reach trees it does not own."""
        from family.models import Tree

        owner = django_user_model.objects.create_user(
            username="owner", email="owner@example.com", password="pw-for-tests"
        )
        tree = Tree.objects.create(owner=owner, name="Someone Else's Tree")

        response = api.post(reverse("admin-login"), {})
        token = response.data["access"]

        api.credentials(HTTP_AUTHORIZATION=f"Bearer {token}")
        listed = api.get(reverse("tree-list"))
        assert listed.status_code == 200
        assert any(item["id"] == tree.id for item in listed.data["results"])

    def test_token_grants_edit_access_to_other_users_tree(
        self, api, bypass_enabled, django_user_model
    ):
        from family.models import Tree

        owner = django_user_model.objects.create_user(
            username="owner", email="owner@example.com", password="pw-for-tests"
        )
        tree = Tree.objects.create(owner=owner, name="Someone Else's Tree")

        response = api.post(reverse("admin-login"), {})
        token = response.data["access"]

        api.credentials(HTTP_AUTHORIZATION=f"Bearer {token}")
        created = api.post(
            reverse("person-list"),
            {"tree": tree.id, "full_name": "Added By Admin"},
            format="json",
        )
        assert created.status_code == 201
        assert created.data["full_name"] == "Added By Admin"
