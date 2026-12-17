import uuid

from django.conf import settings
from django.contrib.auth.models import AbstractUser
from django.db import models
from django.utils import timezone


class User(AbstractUser):
    """Individual account. One user may own or be invited to many trees."""

    email = models.EmailField(unique=True)
    locale = models.CharField(
        max_length=16, default="en", help_text="Language code for kinship titles."
    )
    created_at = models.DateTimeField(auto_now_add=True)

    REQUIRED_FIELDS = ["email"]

    def __str__(self) -> str:
        return self.username


class PasswordResetToken(models.Model):
    """A single-use link that lets a user set a new password.

    The token is sent by email and is only usable once. It stops working when
    it has been used or when it has expired, so an old link that turns up
    later cannot be used to change the password.
    """

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="reset_tokens",
    )
    token = models.UUIDField(unique=True, editable=False, default=uuid.uuid4)
    created_at = models.DateTimeField(auto_now_add=True)
    expires_at = models.DateTimeField()
    used_at = models.DateTimeField(null=True, blank=True)

    @property
    def is_usable(self) -> bool:
        """Whether the token can still be used to set a new password.

        A token that has been used is finished, and a token that has expired
        has run out of time. Both are refused.
        """
        if self.used_at is not None:
            return False
        return self.expires_at > timezone.now()

    def __str__(self) -> str:
        return f"Password reset for {self.user} (expires {self.expires_at})"
