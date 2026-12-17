"""Tests for the accounts app: deleting a user and the password reset flow."""
import datetime

import pytest
from django.conf import settings
from django.core.management import CommandError, call_command
from django.core.management.base import CommandError as BaseCommandError
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import PasswordResetToken, User
from family.models import Gender, Marriage, Person, Relationship, Tree
from sharing.models import InviteLink, Membership, MembershipRole

pytestmark = pytest.mark.django_db


@pytest.fixture
def api():
    return APIClient()


@pytest.fixture
def user(django_user_model):
    return django_user_model.objects.create_user(
        username="owner", email="owner@example.com", password="[REDACTED]"
    )


@pytest.fixture
def other(django_user_model):
    return django_user_model.objects.create_user(
        username="other", email="other@example.com", password="[REDACTED]"
    )


@pytest.fixture
def superuser(django_user_model):
    return django_user_model.objects.create_superuser(
        username="root", email="root@example.com", password="[REDACTED]"
    )


@pytest.fixture
def auth(api, user):
    api.force_authenticate(user=user)
    return api


def make_person(tree, name, **kwargs):
    return Person.objects.create(tree=tree, full_name=name, **kwargs)


def make_tree(owner, name="Family Tree"):
    return Tree.objects.create(owner=owner, name=name)


class TestDeletingAUserCascades:
    """The data of a user goes with them."""

    def test_deleting_a_user_removes_their_tree_and_its_people(self, user):
        tree = make_tree(user)
        person = make_person(tree, "Ada")

        user.delete()

        assert not Tree.objects.filter(pk=tree.pk).exists()
        assert not Person.objects.filter(pk=person.pk).exists()

    def test_deleting_a_user_removes_relationships_and_marriages(self, user):
        tree = make_tree(user)
        parent = make_person(tree, "Parent", gender=Gender.MALE)
        child = make_person(tree, "Child", gender=Gender.FEMALE)
        spouse = make_person(tree, "Spouse", gender=Gender.FEMALE)

        relationship = Relationship.objects.create(
            tree=tree, parent=parent, child=child
        )
        marriage = Marriage.objects.create(
            tree=tree, person_a=parent, person_b=spouse
        )

        user.delete()

        assert not Relationship.objects.filter(pk=relationship.pk).exists()
        assert not Marriage.objects.filter(pk=marriage.pk).exists()

    def test_deleting_a_user_removes_their_memberships(self, user, other):
        tree = make_tree(other)
        membership = Membership.objects.create(
            tree=tree, user=user, role=MembershipRole.VIEWER
        )

        user.delete()

        assert not Membership.objects.filter(pk=membership.pk).exists()

    def test_deleting_a_user_removes_the_invites_they_created(self, user, other):
        tree = make_tree(other)
        invite = InviteLink.objects.create(tree=tree, created_by=user)

        user.delete()

        assert not InviteLink.objects.filter(pk=invite.pk).exists()

    def test_a_deleted_inviter_leaves_the_membership_with_an_empty_sender(
        self, user, other
    ):
        """A membership outlives the person who invited the member.

        The membership was made by somebody else and sent by the user who is
        being deleted. The sender is left empty rather than the membership
        being removed, so the member keeps their access.
        """
        tree = make_tree(other)
        membership = Membership.objects.create(
            tree=tree,
            user=other,
            role=MembershipRole.VIEWER,
            invited_by=user,
        )

        user.delete()

        membership.refresh_from_db()
        assert membership.invited_by is None


class TestDeleteUserCommand:
    """The management command."""

    def test_the_command_refuses_an_unknown_user(self):
        with pytest.raises(CommandError) as caught:
            call_command("delete_user", "nobody@example.com", "--yes")

        assert "No user matches" in str(caught.value)

    def test_the_command_refuses_to_delete_the_last_superuser(self, superuser):
        with pytest.raises(CommandError) as caught:
            call_command("delete_user", "root", "--yes")

        assert "last superuser" in str(caught.value)
        assert User.objects.filter(pk=superuser.pk).exists()

    def test_the_command_deletes_a_user_by_username(self, user):
        tree = make_tree(user)
        make_person(tree, "Ada")

        call_command("delete_user", "owner", "--yes")

        assert not User.objects.filter(pk=user.pk).exists()
        assert not Tree.objects.filter(pk=tree.pk).exists()

    def test_the_command_deletes_a_user_by_email(self, user):
        call_command("delete_user", "owner@example.com", "--yes")

        assert not User.objects.filter(pk=user.pk).exists()

    def test_the_command_with_a_dry_run_deletes_nothing(self, user):
        tree = make_tree(user)
        make_person(tree, "Ada")

        call_command("delete_user", "owner", "--dry-run")

        assert User.objects.filter(pk=user.pk).exists()
        assert Tree.objects.filter(pk=tree.pk).exists()
        assert Person.objects.filter(tree=tree).exists()

    def test_the_command_reports_what_will_be_deleted(self, user, capsys):
        tree = make_tree(user)
        make_person(tree, "Ada")
        make_person(tree, "Grace")

        call_command("delete_user", "owner", "--dry-run")

        output = capsys.readouterr().out
        assert "owner" in output
        assert "trees owned:" in output
        assert "people:" in output
        assert "relationships:" in output

    def test_the_command_refuses_an_ambiguous_identifier(self, django_user_model):
        """An identifier that matches more than one user is refused.

        The email of one user can be the username of another, so the
        identifier has to name exactly one user.
        """
        django_user_model.objects.create_user(
            username="first", email="shared@example.com", password="[REDACTED]"
        )
        django_user_model.objects.create_user(
            username="shared@example.com",
            email="second@example.com",
            password="[REDACTED]",
        )

        with pytest.raises(CommandError) as caught:
            call_command("delete_user", "shared@example.com", "--yes")

        assert "matches 2 users" in str(caught.value)
        assert User.objects.filter(username="first").exists()
        assert User.objects.filter(username="shared@example.com").exists()


class TestUserDeleteEndpoint:
    """The superuser-only endpoint."""

    def test_a_normal_user_cannot_delete_a_user(self, auth, other):
        response = auth.delete(f"/api/users/{other.pk}/")

        assert response.status_code == 403
        assert User.objects.filter(pk=other.pk).exists()

    def test_a_staff_user_cannot_delete_a_user(self, api, user, other):
        user.is_staff = True
        user.save(update_fields=["is_staff"])
        api.force_authenticate(user=user)

        response = api.delete(f"/api/users/{other.pk}/")

        assert response.status_code == 403
        assert User.objects.filter(pk=other.pk).exists()

    def test_a_normal_user_cannot_list_the_users(self, auth):
        response = auth.get("/api/users/")

        assert response.status_code == 403

    def test_a_superuser_can_delete_a_user(self, api, superuser, user):
        tree = make_tree(user)
        make_person(tree, "Ada")

        api.force_authenticate(user=superuser)
        response = api.delete(f"/api/users/{user.pk}/")

        assert response.status_code == 200
        assert not User.objects.filter(pk=user.pk).exists()
        assert not Tree.objects.filter(pk=tree.pk).exists()

        body = response.json()
        assert body["deleted"]["id"] == user.pk
        assert body["counts"]["trees"] == 1
        assert body["counts"]["people"] == 1

    def test_a_superuser_can_list_the_users(self, api, superuser, user):
        api.force_authenticate(user=superuser)

        response = api.get("/api/users/")

        assert response.status_code == 200
        assert any(entry["id"] == user.pk for entry in response.json())

    def test_a_superuser_cannot_delete_their_own_account(self, api, superuser):
        api.force_authenticate(user=superuser)

        response = api.delete(f"/api/users/{superuser.pk}/")

        assert response.status_code == 403
        assert User.objects.filter(pk=superuser.pk).exists()

    def test_a_superuser_cannot_delete_the_last_superuser(self, api, superuser, user):
        """The only superuser cannot be removed.

        The superuser calling the endpoint is the only one there is, so
        there is nobody left who could administer the site.
        """
        api.force_authenticate(user=superuser)

        response = api.delete(f"/api/users/{superuser.pk}/")

        assert response.status_code == 403
        assert User.objects.filter(pk=superuser.pk).exists()

    def test_a_superuser_can_delete_another_superuser_when_one_remains(
        self, api, superuser, user
    ):
        """The last-superuser rule only bites when there is no other one."""
        user.is_superuser = True
        user.save(update_fields=["is_superuser"])
        api.force_authenticate(user=superuser)

        response = api.delete(f"/api/users/{user.pk}/")

        assert response.status_code == 200
        assert not User.objects.filter(pk=user.pk).exists()

    def test_deleting_an_unknown_user_is_a_not_found(self, api, superuser):
        api.force_authenticate(user=superuser)

        response = api.delete("/api/users/999999/")

        assert response.status_code == 404


class TestForgotPassword:
    """Asking for a password reset link."""

    def test_an_unknown_email_gets_the_same_answer_as_a_known_one(self, api, user):
        """The answer must not say whether an account exists.

        A different answer for an unknown address would tell a caller which
        email addresses are registered.
        """
        known = api.post(
            "/api/auth/forgot-password/", {"email": "owner@example.com"}
        )
        unknown = api.post(
            "/api/auth/forgot-password/", {"email": "nobody@example.com"}
        )

        assert known.status_code == 200
        assert unknown.status_code == 200
        assert known.json() == unknown.json()

    def test_a_known_email_makes_a_token_and_sends_an_email(self, api, user):
        from django.core import mail

        response = api.post(
            "/api/auth/forgot-password/", {"email": "owner@example.com"}
        )

        assert response.status_code == 200
        assert PasswordResetToken.objects.filter(user=user).count() == 1
        assert len(mail.outbox) == 1
        assert mail.outbox[0].to == [user.email]

    def test_the_email_carries_a_link_to_the_frontend(self, api, user):
        from django.core import mail

        api.post("/api/auth/forgot-password/", {"email": "owner@example.com"})

        token = PasswordResetToken.objects.get(user=user)
        body = mail.outbox[0].body
        assert f"/reset-password/{token.token}" in body
        assert settings.FRONTEND_BASE_URL in body

    def test_the_email_address_is_matched_without_regard_to_case(self, api, user):
        from django.core import mail

        response = api.post(
            "/api/auth/forgot-password/", {"email": "OWNER@EXAMPLE.COM"}
        )

        assert response.status_code == 200
        assert PasswordResetToken.objects.filter(user=user).count() == 1
        assert len(mail.outbox) == 1

    def test_the_token_is_not_in_the_answer(self, api, user):
        """The token goes in the email only, never in the response."""
        response = api.post(
            "/api/auth/forgot-password/", {"email": "owner@example.com"}
        )

        token = PasswordResetToken.objects.get(user=user)
        assert str(token.token) not in response.content.decode()

    def test_a_second_request_invalidates_the_first_token(self, api, user):
        api.post("/api/auth/forgot-password/", {"email": "owner@example.com"})
        first = PasswordResetToken.objects.get(user=user)

        api.post("/api/auth/forgot-password/", {"email": "owner@example.com"})

        # The first link stops working. The record is kept rather than
        # removed, so that the hourly count still sees every request that was
        # made.
        first.refresh_from_db()
        assert not first.is_usable

        # Only the newest link may still be used.
        usable = PasswordResetToken.objects.filter(
            user=user, used_at__isnull=True
        )
        assert usable.count() == 1
        assert usable.first().pk != first.pk

    def test_too_many_requests_in_an_hour_send_no_more_email(self, api, user):
        from django.core import mail

        for _ in range(3):
            api.post("/api/auth/forgot-password/", {"email": "owner@example.com"})

        assert len(mail.outbox) == 3

        api.post("/api/auth/forgot-password/", {"email": "owner@example.com"})

        # The answer is the same, so the caller cannot tell they were
        # limited.
        assert len(mail.outbox) == 3
        assert PasswordResetToken.objects.filter(user=user).count() == 3

    def test_the_rate_limit_is_measured_per_account(self, api, user, other):
        from django.core import mail

        for _ in range(3):
            api.post("/api/auth/forgot-password/", {"email": "owner@example.com"})

        api.post("/api/auth/forgot-password/", {"email": "other@example.com"})

        assert len(mail.outbox) == 4
        assert PasswordResetToken.objects.filter(user=other).count() == 1


class TestResetPassword:
    """Setting a new password with a reset token."""

    #: The password the account in these tests starts with.
    OLD_PASSWORD = "[REDACTED]"

    @pytest.fixture
    def account(self, django_user_model):
        return django_user_model.objects.create_user(
            username="resetuser",
            email="reset@example.com",
            password=self.OLD_PASSWORD,
        )

    def make_token(self, user, **kwargs):
        defaults = {
            "user": user,
            "expires_at": timezone.now() + datetime.timedelta(hours=1),
        }
        defaults.update(kwargs)
        return PasswordResetToken.objects.create(**defaults)

    def test_a_token_can_be_checked(self, api, account):
        token = self.make_token(account)

        response = api.get(f"/api/auth/reset-password/{token.token}/")

        assert response.status_code == 200
        assert response.json()["valid"] is True

    def test_the_check_does_not_give_away_the_whole_email(self, api, account):
        token = self.make_token(account)

        response = api.get(f"/api/auth/reset-password/{token.token}/")

        assert "reset@example.com" not in response.content.decode()
        assert response.json()["email"].endswith("@example.com")

    def test_an_unknown_token_is_not_valid(self, api):
        response = api.get("/api/auth/reset-password/00000000-0000-0000-0000-000000000000/")

        assert response.status_code == 200
        assert response.json()["valid"] is False

    def test_the_password_changes_and_the_new_one_can_log_in(self, api, account):
        token = self.make_token(account)

        response = api.post(
            f"/api/auth/reset-password/{token.token}/",
            {"new_password": "N3w-and-str0ng-pass"},
        )

        assert response.status_code == 200

        account.refresh_from_db()
        assert account.check_password("N3w-and-str0ng-pass")

        login = api.post(
            "/api/auth/token/",
            {"username": account.username, "password": "N3w-and-str0ng-pass"},
        )
        assert login.status_code == 200

    def test_the_token_is_marked_used_after_a_reset(self, api, account):
        token = self.make_token(account)

        api.post(
            f"/api/auth/reset-password/{token.token}/",
            {"new_password": "N3w-and-str0ng-pass"},
        )

        token.refresh_from_db()
        assert token.used_at is not None
        assert token.is_usable is False

    def test_an_expired_token_is_refused(self, api, account):
        token = self.make_token(
            account, expires_at=timezone.now() - datetime.timedelta(minutes=1)
        )

        response = api.post(
            f"/api/auth/reset-password/{token.token}/",
            {"new_password": "N3w-and-str0ng-pass"},
        )

        assert response.status_code == 400
        account.refresh_from_db()
        assert not account.check_password("N3w-and-str0ng-pass")

    def test_an_already_used_token_is_refused(self, api, account):
        token = self.make_token(account, used_at=timezone.now())

        response = api.post(
            f"/api/auth/reset-password/{token.token}/",
            {"new_password": "N3w-and-str0ng-pass"},
        )

        assert response.status_code == 400
        account.refresh_from_db()
        assert not account.check_password("N3w-and-str0ng-pass")

    def test_a_weak_password_is_refused(self, api, account):
        token = self.make_token(account)

        response = api.post(
            f"/api/auth/reset-password/{token.token}/",
            {"new_password": "123"},
        )

        assert response.status_code == 400
        account.refresh_from_db()
        assert account.check_password(self.OLD_PASSWORD)

    def test_the_new_password_may_not_be_the_old_one(self, api, account):
        token = self.make_token(account)

        response = api.post(
            f"/api/auth/reset-password/{token.token}/",
            {"new_password": self.OLD_PASSWORD},
        )

        assert response.status_code == 400
        account.refresh_from_db()
        assert account.check_password(self.OLD_PASSWORD)

    def test_a_reset_finishes_the_other_tokens_of_the_account(self, api, account):
        used = self.make_token(account)
        other_token = self.make_token(account)

        api.post(
            f"/api/auth/reset-password/{used.token}/",
            {"new_password": "N3w-and-str0ng-pass"},
        )

        assert not PasswordResetToken.objects.filter(pk=other_token.pk).exists()

    def test_the_reset_works_without_being_signed_in(self, api, account):
        """Somebody who has forgotten their password is not signed in."""
        token = self.make_token(account)

        response = api.post(
            f"/api/auth/reset-password/{token.token}/",
            {"new_password": "N3w-and-str0ng-pass"},
        )

        assert response.status_code == 200
        assert response.wsgi_request.user.is_anonymous
