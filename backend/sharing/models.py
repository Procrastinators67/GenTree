"""Sharing, roles and branch-level access control."""
import uuid

from django.conf import settings
from django.db import models
from django.utils import timezone

from family.models import Tree


class MembershipRole(models.TextChoices):
    OWNER = "owner", "Owner"
    EDITOR = "editor", "Editor"
    VIEWER = "viewer", "Viewer"


class Membership(models.Model):
    """A user's access to a tree, with an optional branch scope."""

    tree = models.ForeignKey(Tree, on_delete=models.CASCADE, related_name="memberships")
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="memberships"
    )
    role = models.CharField(
        max_length=10, choices=MembershipRole.choices, default=MembershipRole.VIEWER
    )
    scope_person = models.ForeignKey(
        "family.Person",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="scoped_memberships",
        help_text="Restricts edit rights to this person's subtree when set.",
    )
    invited_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="sent_invites",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["id"]
        constraints = [
            models.UniqueConstraint(fields=["tree", "user"], name="uniq_tree_user_member")
        ]

    def __str__(self) -> str:
        return f"{self.user} {self.role} on {self.tree}"


class InviteLink(models.Model):
    """A shareable token granting Viewer or Editor access."""

    tree = models.ForeignKey(Tree, on_delete=models.CASCADE, related_name="invites")
    token = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    role = models.CharField(
        max_length=10, choices=MembershipRole.choices, default=MembershipRole.VIEWER
    )
    scope_person = models.ForeignKey(
        "family.Person",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="scoped_invites",
    )
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="created_invites"
    )
    expires_at = models.DateTimeField(null=True, blank=True)
    revoked = models.BooleanField(default=False)
    max_uses = models.PositiveIntegerField(null=True, blank=True)
    use_count = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self) -> str:
        return f"Invite {self.token} ({self.role})"

    @property
    def is_expired(self) -> bool:
        return bool(self.expires_at and self.expires_at < timezone.now())

    @property
    def is_usable(self) -> bool:
        if self.revoked or self.is_expired:
            return False
        if self.max_uses is not None and self.use_count >= self.max_uses:
            return False
        return True
