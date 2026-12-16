"""Views for accounts: the administrative endpoints for user accounts.

The account endpoints are for a superuser only. The rest of the app never
exposes the user table, so nothing here may leak another user's record to a
caller who is not a superuser.
"""
from django.contrib.auth import get_user_model
from django.db import transaction
from rest_framework import status, viewsets
from rest_framework.permissions import BasePermission
from rest_framework.response import Response

from accounts.management.commands.delete_user import summarise
from family.serializers import UserSerializer

User = get_user_model()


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
