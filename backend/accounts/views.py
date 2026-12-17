"""Views for accounts: the administrative endpoints for user accounts.

The account endpoints are for a superuser only. The rest of the app never
exposes the user table, so nothing here may leak another user's record to a
caller who is not a superuser.

The password reset flow lives here as well, because it is about a person's
own account and does not need a signed-in user.
"""
import datetime

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.mail import send_mail
from django.db import transaction
from django.utils import timezone
from rest_framework import status, viewsets
from rest_framework.permissions import AllowAny, BasePermission
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.management.commands.delete_user import summarise
from accounts.models import PasswordResetToken
from accounts.serializers import ForgotPasswordSerializer, ResetPasswordSerializer
from family.serializers import UserSerializer

User = get_user_model()

#: The message returned for every password reset request.
#:
#: The same message is returned whether or not an account exists for the
#: email address. A different answer for an unknown address would tell a
#: caller which email addresses are registered.
RESET_REQUEST_MESSAGE = (
    "If an account exists for that email, a reset link has been sent."
)


class IsSuperUser(BasePermission):
    """Only a superuser may pass.

    `IsAdminUser` would let a staff user through, which is not enough here:
    deleting an account takes the person's trees and their data with it, so
    it is reserved for the superusers who administer the site.

    The check runs before any record is looked up, so a caller who is not
    allowed to delete anybody is refused whether or not the id they guessed
    exists. A 404 would tell them which ids are real.
    """

    message = "Only a superuser may do this."

    def has_permission(self, request, view):
        return bool(
            request.user
            and request.user.is_authenticated
            and request.user.is_superuser
        )


class UserDeleteViewSet(viewsets.ViewSet):
    """Delete a user account and everything that belongs to it.

    Only a superuser may reach this endpoint. A staff user is not enough:
    deleting an account takes the person's trees and their data with it, so
    it is reserved for the superusers who administer the site.

    The endpoint does not return a user record unless the delete itself was
    asked for, so a caller cannot read the user table by guessing ids.

    The delete goes through `user.delete()`, so the cascades declared on the
    models do the work. The whole delete runs in one transaction, so a
    failure part way through leaves nothing half deleted.
    """

    permission_classes = [IsSuperUser]

    def get_queryset(self):
        """Every user, for the superuser only.

        The queryset is empty for anyone else, so a caller who is not a
        superuser cannot read a user record even if they guess an id.
        """
        if not self.request.user.is_superuser:
            return User.objects.none()
        return User.objects.all()

    def list(self, request):
        """The users of the site, for the superuser only."""
        users = self.get_queryset().order_by("id")
        return Response(UserSerializer(users, many=True).data)

    def destroy(self, request, pk=None):
        """Delete the user and report what went with it."""
        user = self.get_queryset().filter(pk=pk).first()
        if user is None:
            return Response(
                {"detail": "User not found."}, status=status.HTTP_404_NOT_FOUND
            )

        # A user may not delete their own account through this endpoint, so
        # that an administrator cannot lock themselves out by accident.
        if user.pk == request.user.pk:
            return Response(
                {
                    "detail": (
                        "You cannot delete your own account. "
                        "Ask another superuser to do it."
                    )
                },
                status=status.HTTP_403_FORBIDDEN,
            )

        # The last superuser cannot be deleted, because there would then be
        # nobody left who can administer the site.
        if user.is_superuser:
            remaining = User.objects.filter(is_superuser=True).exclude(pk=user.pk)
            if not remaining.exists():
                return Response(
                    {
                        "detail": (
                            "This is the last superuser. "
                            "Give another user superuser rights first."
                        )
                    },
                    status=status.HTTP_403_FORBIDDEN,
                )

        counts = summarise(user)

        # The details are read before the delete, because deleting a row
        # clears its id.
        deleted = {"id": user.pk, "username": user.username, "email": user.email}

        with transaction.atomic():
            user.delete()

        return Response(
            {
                "deleted": deleted,
                "counts": {
                    "trees": counts["trees"],
                    "people": counts["people"],
                    "relationships": counts["relationships"],
                    "marriages": counts["marriages"],
                    "memberships": counts["memberships"],
                    "invites_created": counts["invites_created"],
                },
            },
            status=status.HTTP_200_OK,
        )


def _mask_email(email: str) -> str:
    """An email address, with most of it hidden.

    The reset page shows which account the link is for, so the person knows
    they asked for the right one. The whole address is not shown, because
    the page may be left open on a shared screen.
    """
    if "@" not in email:
        return "***"
    local, _, domain = email.partition("@")
    head = local[:1] if local else ""
    return f"{head}***@{domain}"


def _reset_url(token: PasswordResetToken) -> str:
    """The link that is sent in the email.

    The link points at the frontend, because that is where the form for
    the new password is.
    """
    return f"{settings.FRONTEND_BASE_URL}/reset-password/{token.token}"


class ForgotPasswordView(APIView):
    """Ask for a password reset link.

    The endpoint is open, because somebody who has forgotten their password
    is by definition not signed in. The answer is the same for every email
    address, so the endpoint cannot be used to find out which addresses are
    registered.
    """

    permission_classes = [AllowAny]

    def post(self, request):
        serializer = ForgotPasswordSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        email = serializer.validated_data["email"]

        user = User.objects.filter(email__iexact=email).first()
        if user is not None:
            self._send_reset_link(user)

        # The same answer is returned either way.
        return Response(
            {"message": RESET_REQUEST_MESSAGE}, status=status.HTTP_200_OK
        )

    def _send_reset_link(self, user) -> None:
        """Make a token and email the link.

        Only the most recent link works: the older unused tokens are
        finished first. A person who asks for a second link has usually lost
        the first one, and an old link that turns up later should not be
        able to change the password.
        """
        now = timezone.now()
        window_start = now - datetime.timedelta(hours=1)

        # No more than a few requests an hour for one address, so the
        # endpoint cannot be used to flood an inbox. The count is of the
        # tokens made in the last hour, so it counts the requests that were
        # made rather than the links that are still around.
        recent = PasswordResetToken.objects.filter(
            user=user, created_at__gte=window_start
        ).count()
        if recent >= settings.GENTREE_PASSWORD_RESET_MAX_PER_HOUR:
            return

        # The older links stop working. They are marked as used rather than
        # removed, so that the count above still sees every request that was
        # made.
        PasswordResetToken.objects.filter(user=user, used_at__isnull=True).update(
            used_at=now
        )

        token = PasswordResetToken.objects.create(
            user=user,
            expires_at=now
            + datetime.timedelta(
                minutes=settings.GENTREE_PASSWORD_RESET_TTL_MINUTES
            ),
        )

        send_mail(
            subject="Reset your GenTree password",
            message=(
                "A password reset was requested for your GenTree account.\n\n"
                f"Use this link to choose a new password:\n{_reset_url(token)}\n\n"
                "The link stops working once it has been used, or when it "
                "expires. If you did not ask for this, you can ignore this "
                "message and nothing will change."
            ),
            from_email=settings.DEFAULT_FROM_EMAIL,
            recipient_list=[user.email],
            fail_silently=False,
        )


class ResetPasswordView(APIView):
    """Check a reset token and set a new password with it.

    The endpoint is open, because somebody who has forgotten their password
    is by definition not signed in. The token itself is what proves they may
    set a new password.
    """

    permission_classes = [AllowAny]

    def get(self, request, token):
        """Whether the token may still be used, and which account it is for."""
        reset_token = PasswordResetToken.objects.filter(token=token).first()
        if reset_token is None:
            return Response({"valid": False}, status=status.HTTP_200_OK)

        return Response(
            {
                "valid": reset_token.is_usable,
                "email": _mask_email(reset_token.user.email),
            },
            status=status.HTTP_200_OK,
        )

    def post(self, request, token):
        """Set the new password and finish the token."""
        serializer = ResetPasswordSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        new_password = serializer.validated_data["new_password"]

        reset_token = PasswordResetToken.objects.filter(token=token).first()
        if reset_token is None or not reset_token.is_usable:
            return Response(
                {"detail": "This reset link is not valid or has expired."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        user = reset_token.user

        # The new password has to be a different one, otherwise the link
        # could be used to "change" a password that was never changed.
        if user.check_password(new_password):
            return Response(
                {"new_password": ["The new password must be different."]},
                status=status.HTTP_400_BAD_REQUEST,
            )

        with transaction.atomic():
            user.set_password(new_password)
            user.save(update_fields=["password"])

            reset_token.used_at = timezone.now()
            reset_token.save(update_fields=["used_at"])

            # Any other link for this account stops working now.
            PasswordResetToken.objects.filter(
                user=user, used_at__isnull=True
            ).exclude(pk=reset_token.pk).delete()

        return Response(
            {"message": "Your password has been changed."},
            status=status.HTTP_200_OK,
        )
