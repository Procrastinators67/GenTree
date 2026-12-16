"""Core family-tree domain models.

The graph is a DAG (directed acyclic graph), not a strict tree: a person may
have several parents (adoption, step-relationships), multiple marriages, and
both biological and adoptive children. Every relationship is a first-class row
so that edge semantics (adopted, step, divorced) survive round-trips.
"""
import datetime

from django.conf import settings
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models
from django.db.models import Q


class Gender(models.TextChoices):
    MALE = "M", "Male"
    FEMALE = "F", "Female"
    OTHER = "O", "Other"
    UNKNOWN = "U", "Unknown"


class DatePrecision(models.TextChoices):
    EXACT = "exact", "Exact"
    MONTH = "month", "Month"
    DECADE = "decade", "Decade"
    YEAR = "year", "Year"
    ABOUT = "about", "About (c.)"
    BEFORE = "before", "Before"
    AFTER = "after", "After"
    UNKNOWN = "unknown", "Unknown"


class Tree(models.Model):
    """A family tree owned by one user, shared with others."""

    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="owned_trees"
    )
    name = models.CharField(max_length=160)
    description = models.TextField(blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-updated_at"]

    def __str__(self) -> str:
        return self.name


class Person(models.Model):
    """A single family member node."""

    tree = models.ForeignKey(Tree, on_delete=models.CASCADE, related_name="people")
    full_name = models.CharField(max_length=200)
    nickname = models.CharField(max_length=120, blank=True, default="")
    gender = models.CharField(
        max_length=1, choices=Gender.choices, default=Gender.UNKNOWN
    )

    birth_date = models.DateField(null=True, blank=True)
    birth_precision = models.CharField(
        max_length=10, choices=DatePrecision.choices, default=DatePrecision.UNKNOWN
    )
    birth_year = models.IntegerField(
        null=True,
        blank=True,
        validators=[MinValueValidator(-9999), MaxValueValidator(3000)],
        help_text="Year when the exact date is unknown or approximate.",
    )
    death_date = models.DateField(null=True, blank=True)
    death_precision = models.CharField(
        max_length=10, choices=DatePrecision.choices, default=DatePrecision.UNKNOWN
    )
    death_year = models.IntegerField(
        null=True,
        blank=True,
        validators=[MinValueValidator(-9999), MaxValueValidator(3000)],
    )

    birthplace = models.CharField(max_length=200, blank=True, default="")
    birth_place_lat = models.FloatField(null=True, blank=True)
    birth_place_lng = models.FloatField(null=True, blank=True)
    residence = models.CharField(max_length=200, blank=True, default="")
    residence_lat = models.FloatField(null=True, blank=True)
    residence_lng = models.FloatField(null=True, blank=True)
    burial_place = models.CharField(max_length=200, blank=True, default="")
    burial_lat = models.FloatField(null=True, blank=True)
    burial_lng = models.FloatField(null=True, blank=True)

    photo = models.ImageField(upload_to="people/", blank=True, null=True)
    bio = models.TextField(blank=True, default="")

    is_collapsed = models.BooleanField(
        default=False, help_text="Hide descendants of this node in the tree view."
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["full_name"]
        indexes = [models.Index(fields=["tree", "full_name"])]

    def __str__(self) -> str:
        return self.full_name

    @property
    def birth_label(self) -> str:
        return format_year(self.birth_date, self.birth_year, self.birth_precision)

    @property
    def death_label(self) -> str:
        return format_year(self.death_date, self.death_year, self.death_precision)

    @property
    def is_alive(self) -> bool:
        return not (self.death_date or self.death_year)


class RelationshipType(models.TextChoices):
    BIOLOGICAL = "biological", "Biological"
    ADOPTED = "adopted", "Adopted"
    STEP = "step", "Step"
    FOSTER = "foster", "Foster"
    UNKNOWN = "unknown", "Unknown"


class Relationship(models.Model):
    """A directed edge between two people (parent -> child)."""

    tree = models.ForeignKey(Tree, on_delete=models.CASCADE, related_name="relationships")
    parent = models.ForeignKey(
        Person, on_delete=models.CASCADE, related_name="child_links"
    )
    child = models.ForeignKey(
        Person, on_delete=models.CASCADE, related_name="parent_links"
    )
    relationship_type = models.CharField(
        max_length=16,
        choices=RelationshipType.choices,
        default=RelationshipType.BIOLOGICAL,
    )
    start_year = models.IntegerField(null=True, blank=True)
    end_year = models.IntegerField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["id"]
        constraints = [
            models.UniqueConstraint(
                fields=["parent", "child"], name="uniq_parent_child_edge"
            ),
            models.CheckConstraint(
                condition=~Q(parent=models.F("child")), name="no_self_relationship"
            ),
        ]
        indexes = [models.Index(fields=["tree", "parent"]), models.Index(fields=["tree", "child"])]

    def __str__(self) -> str:
        return f"{self.parent} -> {self.child} ({self.relationship_type})"


class MarriageType(models.TextChoices):
    MARRIAGE = "marriage", "Marriage"
    PARTNERSHIP = "partnership", "Partnership"
    ENGAGEMENT = "engagement", "Engagement"
    SEPARATION = "separation", "Separation"
    DIVORCE = "divorce", "Divorce"
    AFFAIRS = "affairs", "Affair"


class Marriage(models.Model):
    """A union between two people (spouse link, non-hierarchical)."""

    tree = models.ForeignKey(Tree, on_delete=models.CASCADE, related_name="marriages")
    person_a = models.ForeignKey(
        Person, on_delete=models.CASCADE, related_name="marriages_as_a"
    )
    person_b = models.ForeignKey(
        Person, on_delete=models.CASCADE, related_name="marriages_as_b"
    )
    marriage_type = models.CharField(
        max_length=16, choices=MarriageType.choices, default=MarriageType.MARRIAGE
    )
    start_date = models.DateField(null=True, blank=True)
    start_year = models.IntegerField(null=True, blank=True)
    end_date = models.DateField(null=True, blank=True)
    end_year = models.IntegerField(null=True, blank=True)
    place = models.CharField(max_length=200, blank=True, default="")
    notes = models.TextField(blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["id"]
        constraints = [
            models.CheckConstraint(
                condition=~Q(person_a=models.F("person_b")), name="no_self_marriage"
            )
        ]

    def __str__(self) -> str:
        return f"{self.person_a} & {self.person_b}"


class LifeEvent(models.Model):
    """A milestone in a person's life, merged into the family chronology."""

    class Category(models.TextChoices):
        EDUCATION = "education", "Education"
        MILITARY = "military", "Military service"
        CAREER = "career", "Career"
        MARRIAGE = "marriage", "Marriage"
        RELIGIOUS = "religious", "Religious"
        IMMIGRATION = "immigration", "Immigration"
        HEALTH = "health", "Health"
        OTHER = "other", "Other"

    person = models.ForeignKey(
        Person, on_delete=models.CASCADE, related_name="life_events"
    )
    category = models.CharField(
        max_length=16, choices=Category.choices, default=Category.OTHER
    )
    title = models.CharField(max_length=200)
    description = models.TextField(blank=True, default="")
    event_date = models.DateField(null=True, blank=True)
    event_year = models.IntegerField(null=True, blank=True)
    precision = models.CharField(
        max_length=10, choices=DatePrecision.choices, default=DatePrecision.YEAR
    )
    place = models.CharField(max_length=200, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["event_date", "event_year", "id"]

    def __str__(self) -> str:
        return f"{self.person}: {self.title}"


class PhotoTag(models.Model):
    """A face bounding box linked to a person, inside a family photo."""

    person = models.ForeignKey(
        Person, on_delete=models.CASCADE, related_name="photo_tags"
    )
    image = models.ImageField(upload_to="photos/")
    x = models.FloatField(help_text="Left edge, 0..1 relative to image width.")
    y = models.FloatField(help_text="Top edge, 0..1 relative to image height.")
    width = models.FloatField(help_text="Width, 0..1 relative to image width.")
    height = models.FloatField(help_text="Height, 0..1 relative to image height.")
    label = models.CharField(max_length=120, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self) -> str:
        return f"{self.person} @ {self.image}"


#: The largest birth-year gap still considered plausible between siblings.
MAX_SIBLING_BIRTH_YEAR_GAP = 40


def person_birth_year(person) -> int | None:
    """The year a person was born, or None when it is not known.

    A person may store an exact `birth_date` and a separate `birth_year` for
    partial dates, so the date wins when both are present.
    """
    if person is None:
        return None
    if person.birth_date is not None:
        return person.birth_date.year
    return person.birth_year


def ancestor_ids(person) -> list[int]:
    """Every ancestor of a person, walking up the parent links.

    The graph is a DAG in theory, but nothing stops a cycle from being
    written, so the walk tracks the people it has already visited and stops
    when it would revisit one. That keeps a cyclic graph from looping
    forever.
    """
    if person is None:
        return []

    seen: set[int] = {person.pk}
    found: list[int] = []
    # The frontier holds the people whose parents are not yet visited.
    frontier = [person.pk]
    while frontier:
        current = frontier.pop()
        parent_ids = (
            Relationship.objects.filter(child_id=current)
            .values_list("parent_id", flat=True)
            .distinct()
        )
        for parent_id in parent_ids:
            if parent_id in seen:
                # A cycle, or a second path to somebody already visited.
                continue
            seen.add(parent_id)
            found.append(parent_id)
            frontier.append(parent_id)
    return found


def descendant_ids(person) -> list[int]:
    """Every descendant of a person, walking down the child links.

    The same cycle guard as `ancestor_ids` applies: a cycle in the graph must
    not make the walk run forever.
    """
    if person is None:
        return []

    seen: set[int] = {person.pk}
    found: list[int] = []
    frontier = [person.pk]
    while frontier:
        current = frontier.pop()
        child_ids = (
            Relationship.objects.filter(parent_id=current)
            .values_list("child_id", flat=True)
            .distinct()
        )
        for child_id in child_ids:
            if child_id in seen:
                continue
            seen.add(child_id)
            found.append(child_id)
            frontier.append(child_id)
    return found


def format_year(date_value, year_value, precision) -> str:
    """Render an approximate date as a human label such as 'c. 1945'."""
    if date_value:
        if precision == DatePrecision.MONTH:
            # Stored as the first of the month: show month and year only.
            return date_value.strftime("%b %Y")
        return date_value.strftime("%d %b %Y")
    if year_value is None:
        return ""
    if precision == DatePrecision.ABOUT:
        return f"c. {year_value}"
    if precision == DatePrecision.BEFORE:
        return f"before {year_value}"
    if precision == DatePrecision.AFTER:
        return f"after {year_value}"
    if precision == DatePrecision.DECADE:
        return f"{year_value}s"
    return str(year_value)


def resolve_partial_date(year, month, day):
    """Turn a partially known date into (date, year, precision).

    Family histories rarely hold a full date. A user may know only the year,
    or the year and month. This normalises those combinations:

    - year only      -> (None, year, "year")
    - year + month   -> (date(year, month, 1), year, "month")
    - year + month + day -> (date(year, month, day), year, "exact")

    A known month is stored as the first of that month so the month itself is
    not lost; the "month" precision tells the label to render the year and
    month only rather than the full day.
    """
    if year is None:
        return None, None, DatePrecision.UNKNOWN

    if month is None:
        return None, year, DatePrecision.YEAR

    if day is None:
        try:
            return datetime.date(year, month, 1), year, DatePrecision.MONTH
        except ValueError:
            return None, year, DatePrecision.YEAR

    try:
        return datetime.date(year, month, day), year, DatePrecision.EXACT
    except ValueError:
        # Impossible date such as 31 February; fall back to the year alone.
        return None, year, DatePrecision.YEAR
