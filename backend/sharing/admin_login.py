"""Hardcoded administrator bypass login.

Provides a single, always-available superuser account so the application can
be accessed without registering an account first. The credentials are fixed
constants in this module by design.

Security note: this endpoint intentionally skips normal credential checks, so
it must not be exposed publicly. It is gated behind
``settings.ADMIN_BYPASS_ENABLED`` which defaults to off and is switched on
only through the environment.
"""
from django.contrib.auth import get_user_model
from django.utils.module_loading import module_has_submodule
from rest_framework import status
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework_simplejwt.tokens import RefreshToken

# Fixed administrator credentials for the bypass login.
ADMIN_BYPASS_USERNAME = "GhostDog"
ADMIN_BYPASS_PASSWORD = "GhostDog@2024"
ADMIN_BYPASS_EMAIL = "ghostdog@gentree.local"

User = get_user_model()


def admin_bypass_enabled() -> bool:
    """The bypass is opt-in so it cannot be reached by accident."""
    from django.conf import settings

    return bool(getattr(settings, "ADMIN_BYPASS_ENABLED", False))


def ensure_admin_bypass_user():
    """Return the administrator account, creating or promoting it as needed."""
    user = User.objects.filter(username=ADMIN_BYPASS_USERNAME).first()
    if user is None:
        user = User(
            username=ADMIN_BYPASS_USERNAME,
            email=ADMIN_BYPASS_EMAIL,
            is_staff=True,
            is_superuser=True,
            is_active=True,
        )
        user.set_password(ADMIN_BYPASS_PASSWORD)
        user.save()
        return user, True

    changed = False
    if not user.is_superuser:
        user.is_superuser = True
        changed = True
    if not user.is_staff:
        user.is_staff = True
        changed = True
    if not user.is_active:
        user.is_active = True
        changed = True
    if changed:
        user.save()
    return user, False


class AdminBypassLoginView(APIView):
    """Exchange the hardcoded administrator credentials for JWT tokens."""

    permission_classes = [AllowAny]

    def post(self, request):
        from django.conf import settings

        if not admin_bypass_enabled():
            return Response(
                {"detail": "Administrator bypass login is disabled."},
                status=status.HTTP_404_NOT_FOUND,
            )

        user, created = ensure_admin_bypass_user()
        refresh = RefreshToken.for_user(user)
        refresh["username"] = user.username
        refresh["is_superuser"] = True

        return Response(
            {
                "access": str(refresh.access_token),
                "refresh": str(refresh),
                "username": user.username,
                "is_superuser": True,
                "created": created,
            },
            status=status.HTTP_200_OK,
        )
