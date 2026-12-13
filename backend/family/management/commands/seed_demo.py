"""Seed a demo family tree so the app can be explored immediately.

Usage: python manage.py seed_demo
"""
import random
import sys

from django.core.management.base import BaseCommand

from accounts.models import User
from family.models import (
    Gender,
    LifeEvent,
    Marriage,
    MarriageType,
    Person,
    Relationship,
    RelationshipType,
    Tree,
)


class Command(BaseCommand):
    help = "Seed a demo family tree with several generations."

    def add_arguments(self, parser):
        parser.add_argument("--username", default="demo")
        parser.add_argument("--email", default="demo@example.com")
        parser.add_argument("--password", default="Str0ngPassw0rd!")

    def handle(self, *args, **options):
        seed(
            username=options["username"],
            email=options["email"],
            password=options["password"],
        )


def seed(username="demo", email="demo@example.com", password="Str0ngPassw0rd!"):
    user, created = User.objects.get_or_create(
        username=username, defaults={"email": email}
    )
    if created:
        user.set_password(password)
        user.email = email
        user.save()

    tree, _ = Tree.objects.get_or_create(
        owner=user, name="The Family Tree", defaults={"description": "Demo data"}
    )

    if tree.people.exists():
        print(f"Tree '{tree.name}' already has {tree.people.count()} people.")
        return tree

    random.seed(7)

    first_names_m = ["Abul", "Hasan", "Karim", "Rahim", "Jahangir", "Nasir", "Salma"]
    first_names_f = ["Rokeya", "Fatema", "Ayesha", "Nasrin", "Shirin", "Ruma"]
    last_names = ["Hossain", "Islam", "Khan", "Rahman", "Chowdhury", "Miah"]
    places = [
        "Dhaka, Bangladesh",
        "Mymensingh, Bangladesh",
        "Kolkata, India",
        "London, United Kingdom",
        "New York, USA",
    ]

    people = []

    def make(name, gender, year, place):
        person = Person.objects.create(
            tree=tree,
            full_name=name,
            gender=gender,
            birth_year=year,
            birth_precision="year",
            birthplace=place,
            residence=random.choice(places),
            bio=f"{name} lived in {place}.",
        )
        people.append(person)
        return person

    # --- Three generations ------------------------------------------------
    # Generation 0: two grandparents couples
    gen0_pairs = []
    for pair_index in range(2):
        surname = last_names[pair_index]
        grandfather = make(
            f"{random.choice(first_names_m)} {surname}",
            Gender.MALE,
            1920 + pair_index * 3,
            places[pair_index],
        )
        grandmother = make(
            f"{random.choice(first_names_f)} {surname}",
            Gender.FEMALE,
            1924 + pair_index * 3,
            places[pair_index],
        )
        Marriage.objects.create(
            tree=tree,
            person_a=grandfather,
            person_b=grandmother,
            marriage_type=MarriageType.MARRIAGE,
            start_year=1945 + pair_index,
            place=places[pair_index],
        )
        gen0_pairs.append((grandfather, grandmother))

    # Generation 1: their children
    gen1 = []
    for grandfather, grandmother in gen0_pairs:
        for child_index in range(2):
            surname = grandfather.full_name.split()[-1]
            if child_index == 0:
                name = f"{random.choice(first_names_m)} {surname}"
                gender = Gender.MALE
            else:
                name = f"{random.choice(first_names_f)} {surname}"
                gender = Gender.FEMALE
            child = make(name, gender, 1950 + child_index * 2, places[child_index % 2])
            Relationship.objects.create(
                tree=tree, parent=grandfather, child=child
            )
            Relationship.objects.create(
                tree=tree, parent=grandmother, child=child
            )
            gen1.append(child)

    # Generation 2: grandchildren, including cousins
    gen2 = []
    for parent in gen1:
        for child_index in range(2):
            surname = parent.full_name.split()[-1]
            if child_index == 0:
                name = f"{random.choice(first_names_m)} {surname}"
                gender = Gender.MALE
            else:
                name = f"{random.choice(first_names_f)} {surname}"
                gender = Gender.FEMALE
            child = make(name, gender, 1975 + child_index * 3, places[child_index])
            Relationship.objects.create(tree=tree, parent=parent, child=child)
            gen2.append(child)

    # Generation 3: great-grandchildren
    for parent in gen2[:2]:
        child = make(
            f"{random.choice(first_names_m)} {parent.full_name.split()[-1]}",
            Gender.MALE,
            2000,
            places[3],
        )
        Relationship.objects.create(tree=tree, parent=parent, child=child)

    # A cousin marriage: a non-traditional edge the layout must survive.
    if len(gen2) >= 4:
        Marriage.objects.create(
            tree=tree,
            person_a=gen2[0],
            person_b=gen2[3],
            marriage_type=MarriageType.MARRIAGE,
            start_year=2005,
        )

    # A step relationship and an adoption.
    if len(gen2) >= 5:
        stepchild = make(
            f"{random.choice(first_names_m)} {gen2[4].full_name.split()[-1]}",
            Gender.MALE,
            1985,
            places[2],
        )
        Relationship.objects.create(
            tree=tree,
            parent=gen2[2],
            child=stepchild,
            relationship_type=RelationshipType.STEP,
        )
        if len(gen2) >= 6:
            adopted = make(
                f"{random.choice(first_names_f)} {gen2[5].full_name.split()[-1]}",
                Gender.FEMALE,
                1990,
                places[1],
            )
            Relationship.objects.create(
                tree=tree,
                parent=gen2[5],
                child=adopted,
                relationship_type=RelationshipType.ADOPTED,
            )

    # Life events
    for person in people[:6]:
        LifeEvent.objects.create(
            person=person,
            category=LifeEvent.Category.EDUCATION,
            title="Completed schooling",
            event_year=(person.birth_year or 1950) + 16,
        )

    print(
        f"Seeded tree '{tree.name}' with {tree.people.count()} people, "
        f"{tree.relationships.count()} relationships, "
        f"{tree.marriages.count()} marriages."
    )
    print(f"Sign in as '{username}' with password '{password}'")
    return tree


if __name__ == "__main__":
    seed()
    sys.exit(0)
