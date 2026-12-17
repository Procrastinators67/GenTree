"""Create (or reset) the single fixed account used for testing the app.

Usage: python manage.py create_test_user

The account always exists and always has the same credentials, so the app
can be opened without going through the sign-in form. Running the command
again is safe: the user is updated in place, never duplicated, and the
password is reset so the printed credentials always work.

The user also owns at least one tree, because the tree view needs a tree to
show. An existing tree is never deleted and a second tree is never added
when the user already owns one.
"""
from django.contrib.auth import get_user_model
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from family.models import Tree

User = get_user_model()

USERNAME = "testuser"
EMAIL = "testuser@example.com"
PASSWORD = "TestTree!2024"
TREE_NAME = "Test Tree"


class Command(BaseCommand):
    help = "Create or reset the fixed test account used for testing the app."

    def handle(self, *args, **options):
        # The password is checked against the validators configured in
        # settings.py, so the command fails loudly if the configured rules
        # are tightened and this password no longer fits them.
        try:
            validate_password(PASSWORD)
        except ValidationError as exc:
            raise CommandError(
                "The test password does not satisfy AUTH_PASSWORD_VALIDATORS: "
                + "; ".join(exc.messages)
            ) from exc

        with transaction.atomic():
            user, created = User.objects.get_or_create(
                username=USERNAME,
                defaults={"email": EMAIL},
            )
            if not created:
                # Keep the account usable even when it was changed by hand.
                user.email = EMAIL
            user.set_password(PASSWORD)
            user.save()

            # The tree gives the app something to show. Existing trees are
            # left alone, so this never destroys work.
            tree = Tree.objects.filter(owner=user).first()
            if tree is None:
                tree = Tree.objects.create(owner=user, name=TREE_NAME)

        action = "Created" if created else "Reset"
        self.stdout.write(
            self.style.SUCCESS(f"{action} the test account and its tree.")
        )
        self.stdout.write(f"  username: {USERNAME}")
        self.stdout.write(f"  email:    {EMAIL}")
        self.stdout.write(f"  password: {PASSWORD}")
        self.stdout.write(f"  tree:     {tree.name} (id {tree.pk})")
        self.stdout.write(
            "Set NEXT_PUBLIC_UNIFIED_USER=1 in frontend/.env.local to let the "
            "frontend sign in with this account automatically."
        )
