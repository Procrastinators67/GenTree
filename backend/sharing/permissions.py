"""Permission helpers for tree access and branch-scoped editing."""
from rest_framework.exceptions import NotFound, PermissionDenied

from sharing.models import InviteLink, Membership, MembershipRole


def get_membership(user, tree):
    """Return the user's membership for a tree, or None."""
    if not user.is_authenticated:
        return None
    return Membership.objects.filter(tree=tree, user=user).first()


def accessible_trees(user):
    """Trees the user may list.

    A superuser (for example the administrator bypass account) may list every
    tree; anyone else sees only the trees they own or were invited to.
    """
    from family.models import Tree

    if not user.is_authenticated:
        return Tree.objects.none()
    if user.is_superuser:
        return Tree.objects.all()
    return (
        Tree.objects.filter(owner=user)
        | Tree.objects.filter(memberships__user=user)
    ).distinct()


def can_view(user, tree) -> bool:
    if not user.is_authenticated:
        return False
    if user.is_superuser:
        return True
    if tree.owner_id == user.id:
        return True
    return get_membership(user, tree) is not None


def can_edit(user, tree) -> bool:
    """Full edit rights over the whole tree.

    A membership with a `scope_person` is branch-limited and therefore does
    NOT grant whole-tree edit rights.
    """
    if not user.is_authenticated:
        return False
    if user.is_superuser:
        return True
    if tree.owner_id == user.id:
        return True
    membership = get_membership(user, tree)
    if membership is None:
        return False
    if membership.role not in (MembershipRole.OWNER, MembershipRole.EDITOR):
        return False
    # A branch-scoped membership is limited to its subtree.
    return membership.scope_person_id is None


def can_edit_branch(user, tree, person) -> bool:
    """Edit rights that may be limited to a branch (a person's subtree).

    A membership with a `scope_person` grants edit rights only for that
    person and their descendants.
    """
    if can_edit(user, tree):
        return True
    if not user.is_authenticated:
        return False
    membership = get_membership(user, tree)
    if membership is None or membership.scope_person_id is None:
        return False
    if membership.role not in (MembershipRole.OWNER, MembershipRole.EDITOR):
        return False
    return is_descendant_of(person, membership.scope_person)


def can_manage_tree(user, tree) -> bool:
    """Rights over a tree's membership list and invite links.

    These are reserved for the tree owner; a superuser (for example the
    administrator bypass account) may also manage them.
    """
    if not user.is_authenticated:
        return False
    if user.is_superuser:
        return True
    return tree.owner_id == user.id


def is_descendant_of(person, ancestor) -> bool:
    """True when `person` is `ancestor` or lies within their descendant tree."""
    if person.pk == ancestor.pk:
        return True
    from family.models import Relationship

    # Breadth-first over descendants, guarding against cycles.
    frontier = {ancestor.pk}
    seen = {ancestor.pk}
    while frontier:
        next_frontier = set(
            Relationship.objects.filter(parent_id__in=frontier).values_list(
                "child_id", flat=True
            )
        ) - seen
        if not next_frontier:
            break
        if person.pk in next_frontier:
            return True
        seen |= next_frontier
        frontier = next_frontier
    return False


def require_view(user, tree) -> None:
    if not can_view(user, tree):
        raise PermissionDenied("You do not have access to this tree.")


def require_edit(user, tree) -> None:
    if not can_edit(user, tree):
        raise PermissionDenied("You do not have edit access to this tree.")


def require_branch_edit(user, tree, person) -> None:
    if not can_edit_branch(user, tree, person):
        raise PermissionDenied(
            "You do not have edit access to this branch of the tree."
        )


def redeem_invite(user, token) -> InviteLink:
    """Consume an invite link and grant the matching membership.

    A link that does not exist raises `NotFound`, so the caller answers 404.
    A link that exists but can no longer be used raises `PermissionDenied`,
    so the caller answers 403.
    """
    invite = InviteLink.objects.select_related("tree").filter(token=token).first()
    if invite is None:
        raise NotFound("This invite link does not exist.")
    if not invite.is_usable:
        raise PermissionDenied("This invite link has expired or been revoked.")

    membership, created = Membership.objects.get_or_create(
        tree=invite.tree,
        user=user,
        defaults={
            "role": invite.role,
            "scope_person": invite.scope_person,
        },
    )
    if not created:
        # Upgrade an existing weaker membership.
        if membership.role == MembershipRole.VIEWER and invite.role != MembershipRole.VIEWER:
            membership.role = invite.role
        if invite.scope_person_id and not membership.scope_person_id:
            membership.scope_person = invite.scope_person
        membership.save(update_fields=["role", "scope_person"])

    invite.use_count += 1
    invite.save(update_fields=["use_count"])
    return invite
