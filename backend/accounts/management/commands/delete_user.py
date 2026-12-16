"""Delete a user account and everything that belongs to it.

Usage: python manage.py delete_user <username-or-email>

The foreign keys already cascade, so the trees a user owns go with them, and
so do the people, relationships, marriages, life events and photo tags of
those trees. A membership or an invite the user sent survives, with the
sender left empty, because an invite should outlive the person who sent it.

The delete is done through `user.delete()`, so that the cascades declared on
the models are the ones that do the work. Deleting the row with plain SQL
would leave the trees behind, because the database refuses to drop a user
that still owns a tree.
"""
from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from family.models import Marriage, Person, Relationship, Tree
from sharing.models import InviteLink, Membership

User = get_user_model()


def find_user(identifier):
    """The users that match a username or an email.

    A username and an email are both unique, so an identifier normally
    matches one user. The email of one user can still be the username of
    another, so every match is collected and the caller decides what to do
    when there is more than one.
    """
    return list(
        User.objects.filter(username__iexact=identifier)
        | User.objects.filter(email__iexact=identifier)
    )


def summarise(user):
    """The rows that will be removed when the user is deleted.

    The counts are taken before the delete, because afterwards the rows are
    gone and cannot be counted.
    """
    trees = Tree.objects.filter(owner=user)
    people = Person.objects.filter(tree__in=trees)
    relationships = Relationship.objects.filter(tree__in=trees)
    marriages = Marriage.objects.filter(tree__in=trees)

    return {
        "trees": trees.count(),
        "tree_names": list(trees.values_list("name", flat=True)),
        "people": people.count(),
        "relationships": relationships.count(),
        "marriages": marriages.count(),
        "memberships": Membership.objects.filter(user=user).count(),
        "invites_created": InviteLink.objects.filter(created_by=user).count(),
    }


class Command(BaseCommand):
    help = "Delete a user account and all of the data that belongs to it."

    def add_arguments(self, parser):
        parser.add_argument(
            "identifier",
            help="The username or the email address of the user to delete.",
        )
        parser.add_argument(
            "--yes",
            action="store_true",
            help="Delete without asking for confirmation.",
        )
        parser.add_argument(
            "--dry-run",
            action="store_true",
            help="Show what would be deleted, and delete nothing.",
        )

    def handle(self, *args, **options):
        identifier = options["identifier"]

        matches = find_user(identifier)
        if not matches:
            raise CommandError(
                f"No user matches {identifier!r}. "
                "Give the exact username or email address."
            )
        if len(matches) > 1:
            listed = ", ".join(
                f"{user.username} <{user.email}>" for user in matches
            )
            raise CommandError(
                f"{identifier!r} matches {len(matches)} users: {listed}. "
                "Give the exact username or email address of the one to delete."
            )

        user = matches[0]

        # The last superuser cannot be deleted, because there would then be
        # nobody left who can administer the site.
        if user.is_superuser:
            remaining = User.objects.filter(is_superuser=True).exclude(pk=user.pk)
            if not remaining.exists():
                raise CommandError(
                    f"{user.username} is the last superuser. "
                    "Give another user superuser rights before deleting this one."
                )

        counts = summarise(user)

        self.stdout.write(f"User: {user.username} <{user.email}> (id {user.pk})")
        self.stdout.write("The following will be deleted:")
        self.stdout.write(f"  trees owned:      {counts['trees']}")
        for name in counts["tree_names"]:
            self.stdout.write(f"    - {name}")
        self.stdout.write(f"  people:           {counts['people']}")
        self.stdout.write(f"  relationships:    {counts['relationships']}")
        self.stdout.write(f"  marriages:        {counts['marriages']}")
        self.stdout.write(f"  memberships:      {counts['memberships']}")
        self.stdout.write(f"  invites created:  {counts['invites_created']}")
        self.stdout.write(
            "  invites sent by them are kept, with the sender left empty."
        )

        if options["dry_run"]:
            self.stdout.write("Dry run: nothing was deleted.")
            return

        if not options["yes"]:
            answer = input(f"Delete {user.username}? [y/N] ").strip().lower()
            if answer not in {"y", "yes"}:
                self.stdout.write("Cancelled. Nothing was deleted.")
                return

        # The delete happens in one transaction, so a failure part way through
        # leaves nothing half deleted.
        with transaction.atomic():
            user.delete()

        self.stdout.write(
            self.style.SUCCESS(f"Deleted {user.username} and their data.")
        )
