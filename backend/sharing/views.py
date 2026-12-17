"""Views for accounts: registration, profile and invitations."""
from django.contrib.auth import get_user_model
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from family.models import Tree
from family.serializers import RegisterSerializer, UserSerializer
from sharing.models import InviteLink, Membership, MembershipRole
from sharing.permissions import can_edit, can_manage_tree, redeem_invite, require_view

User = get_user_model()


@api_view(["GET"])
@permission_classes([AllowAny])
def health(request):
    """Liveness probe for the hosting platform.

    Render treats only a 2xx/3xx response as healthy, so the authenticated
    ``/api/auth/me/`` endpoint (which answers 401 without a token) cannot be
    used as the health check path. This endpoint is public and cheap: it
    touches neither the database nor object storage.
    """
    return Response({"status": "ok"})


class RegisterView(APIView):
    permission_classes = [AllowAny]

    def post(self, request):
        serializer = RegisterSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        user = serializer.save()
        return Response(UserSerializer(user).data, status=status.HTTP_201_CREATED)


class MeView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        return Response(UserSerializer(request.user).data)

    def patch(self, request):
        serializer = UserSerializer(request.user, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(serializer.data)


class AcceptInviteView(APIView):
    """Redeem a share link and attach the current user to the tree."""

    permission_classes = [IsAuthenticated]

    def post(self, request, token):
        # `redeem_invite` raises `NotFound` for a link that does not exist and
        # `PermissionDenied` for one that has expired or been revoked. Both are
        # handled by the framework, so the status code matches the cause
        # instead of every failure looking like a permission problem.
        invite = redeem_invite(request.user, token)
        return Response(
            {
                "tree": {"id": invite.tree_id, "name": invite.tree.name},
                "role": invite.role,
            },
            status=status.HTTP_200_OK,
        )


class InvitePreviewView(APIView):
    """Preview an invite before signing in."""

    permission_classes = [AllowAny]

    def get(self, request, token):
        invite = InviteLink.objects.select_related("tree").filter(token=token).first()
        if invite is None:
            return Response(
                {"detail": "Invite not found."}, status=status.HTTP_404_NOT_FOUND
            )
        return Response(
            {
                "tree_name": invite.tree.name,
                "role": invite.role,
                "usable": invite.is_usable,
            }
        )


class MembershipListView(APIView):
    """List and manage members of a tree."""

    permission_classes = [IsAuthenticated]

    def get(self, request, tree_id):
        tree = Tree.objects.filter(pk=tree_id).first()
        if tree is None:
            return Response(
                {"detail": "Tree not found."}, status=status.HTTP_404_NOT_FOUND
            )
        require_view(request.user, tree)
        members = Membership.objects.filter(tree=tree).select_related(
            "user", "scope_person"
        )
        return Response(
            [
                {
                    "id": member.id,
                    "user": member.user_id,
                    "username": member.user.username,
                    "email": member.user.email,
                    "role": member.role,
                    "scope_person": member.scope_person_id,
                    "scope_person_name": (
                        member.scope_person.full_name if member.scope_person else None
                    ),
                }
                for member in members
            ]
        )

    def post(self, request, tree_id):
        """Add or update a member directly (owner only)."""
        tree = Tree.objects.filter(pk=tree_id).first()
        if tree is None:
            return Response(
                {"detail": "Tree not found."}, status=status.HTTP_404_NOT_FOUND
            )
        if not can_manage_tree(request.user, tree):
            return Response(
                {"detail": "Only the tree owner can manage members."},
                status=status.HTTP_403_FORBIDDEN,
            )

        user_id = request.data.get("user")
        username = request.data.get("username")
        email = request.data.get("email")
        role = request.data.get("role", MembershipRole.VIEWER)
        scope_person = request.data.get("scope_person")

        target = None
        if user_id:
            target = User.objects.filter(pk=user_id).first()
        elif username:
            target = User.objects.filter(username__iexact=username).first()
        elif email:
            target = User.objects.filter(email__iexact=email).first()

        if target is None:
            return Response(
                {"detail": "No matching user found."},
                status=status.HTTP_404_NOT_FOUND,
            )

        if role not in MembershipRole.values:
            return Response(
                {"detail": "Invalid role."}, status=status.HTTP_400_BAD_REQUEST
            )

        membership, created = Membership.objects.update_or_create(
            tree=tree,
            user=target,
            defaults={
                "role": role,
                "scope_person_id": scope_person,
                "invited_by": request.user,
            },
        )
        return Response(
            {
                "id": membership.id,
                "user": target.id,
                "username": target.username,
                "role": membership.role,
                "scope_person": membership.scope_person_id,
                "created": created,
            },
            status=status.HTTP_201_CREATED if created else status.HTTP_200_OK,
        )

    def delete(self, request, tree_id):
        """Remove a member or revoke an invite."""
        tree = Tree.objects.filter(pk=tree_id).first()
        if tree is None:
            return Response(
                {"detail": "Tree not found."}, status=status.HTTP_404_NOT_FOUND
            )
        if not can_manage_tree(request.user, tree):
            return Response(
                {"detail": "Only the tree owner can manage members."},
                status=status.HTTP_403_FORBIDDEN,
            )

        member_id = request.data.get("member_id")
        invite_id = request.data.get("invite_id")
        if member_id:
            Membership.objects.filter(tree=tree, pk=member_id).delete()
        elif invite_id:
            InviteLink.objects.filter(tree=tree, pk=invite_id).update(revoked=True)
        else:
            return Response(
                {"detail": "member_id or invite_id is required."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        return Response(status=status.HTTP_204_NO_CONTENT)


class InviteListCreateView(APIView):
    """Create and list share links for a tree."""

    permission_classes = [IsAuthenticated]

    def get(self, request, tree_id):
        tree = Tree.objects.filter(pk=tree_id).first()
        if tree is None:
            return Response(
                {"detail": "Tree not found."}, status=status.HTTP_404_NOT_FOUND
            )
        require_view(request.user, tree)
        invites = InviteLink.objects.filter(tree=tree)
        return Response(
            [
                {
                    "id": invite.id,
                    "token": str(invite.token),
                    "role": invite.role,
                    "scope_person": invite.scope_person_id,
                    "expires_at": invite.expires_at.isoformat() if invite.expires_at else None,
                    "revoked": invite.revoked,
                    "max_uses": invite.max_uses,
                    "use_count": invite.use_count,
                    "usable": invite.is_usable,
                }
                for invite in invites
            ]
        )

    def post(self, request, tree_id):
        tree = Tree.objects.filter(pk=tree_id).first()
        if tree is None:
            return Response(
                {"detail": "Tree not found."}, status=status.HTTP_404_NOT_FOUND
            )
        if not can_manage_tree(request.user, tree):
            return Response(
                {"detail": "Only the tree owner can create invites."},
                status=status.HTTP_403_FORBIDDEN,
            )

        role = request.data.get("role", MembershipRole.VIEWER)
        if role not in MembershipRole.values:
            return Response(
                {"detail": "Invalid role."}, status=status.HTTP_400_BAD_REQUEST
            )

        invite = InviteLink.objects.create(
            tree=tree,
            role=role,
            scope_person_id=request.data.get("scope_person"),
            created_by=request.user,
            max_uses=request.data.get("max_uses"),
            expires_at=request.data.get("expires_at"),
        )
        return Response(
            {
                "id": invite.id,
                "token": str(invite.token),
                "role": invite.role,
                "usable": invite.is_usable,
            },
            status=status.HTTP_201_CREATED,
        )
