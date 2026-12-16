"""Serializers for the family, sharing and genealogy apps."""
from django.contrib.auth import get_user_model
from django.contrib.auth.password_validation import validate_password
from rest_framework import serializers

from family.models import (
    MAX_SIBLING_BIRTH_YEAR_GAP,
    DatePrecision,
    LifeEvent,
    Marriage,
    Person,
    PhotoTag,
    Relationship,
    Tree,
    ancestor_ids,
    descendant_ids,
    person_birth_year,
    resolve_partial_date,
)
from sharing.models import InviteLink, Membership

User = get_user_model()


def check_child_born_after_parent(parent, child, year_overrides=None) -> None:
    """Reject a parent/child link where the child was born first.

    The rule applies to the WHOLE chain, not just to the two people in the
    link: a child may not be born before any of their ancestors, and a
    parent may not be born after any of their descendants.

    The chain is walked from both ends. Walking up from the child finds the
    ancestors the child would be born before; walking down from the parent
    finds the descendants the parent would be born after.

    Unknown birth years are allowed, because a missing year is not evidence of
    an impossible order. A person with an unknown year does not stop the walk,
    so the ancestors beyond them are still checked.

    `year_overrides` maps a person id to the birth year that person would
    have, for the case where the year is being changed and is not in the
    database yet.
    """
    overrides = year_overrides or {}

    def year_of(who):
        if who is None:
            return None
        override = overrides.get(who.pk)
        if override is not None:
            return override
        return person_birth_year(who)

    parent_year = year_of(parent)
    child_year = year_of(child)

    if (
        parent_year is not None
        and child_year is not None
        and child_year < parent_year
    ):
        raise serializers.ValidationError(
            {
                "child": (
                    f"{child.full_name} is recorded as born in {child_year}, "
                    f"before their parent {parent.full_name} was born in "
                    f"{parent_year}."
                )
            }
        )

    check_birth_order_chain(parent, child, year_overrides=overrides)


def check_new_relative_birth_order(anchor, candidate, relation) -> None:
    """Reject a new relative that breaks the birth order in the chain.

    The candidate is not in the database yet, so the chain has to be walked
    from the anchor, which is saved:

    * a new "child" must not be born before any of the anchor's ancestors;
    * a new "parent" must not be born after any of the anchor's descendants.
    """
    if anchor is None or candidate is None:
        return

    candidate_year = person_birth_year(candidate)
    if candidate_year is None:
        return

    if relation == "child":
        # The candidate joins the anchor's family as a child, so the
        # candidate must not be born before the anchor's ancestors.
        for ancestor_id in ancestor_ids(anchor):
            ancestor = Person.objects.filter(pk=ancestor_id).first()
            if ancestor is None:
                continue
            ancestor_year = person_birth_year(ancestor)
            if ancestor_year is None:
                continue
            if candidate_year < ancestor_year:
                raise serializers.ValidationError(
                    {
                        "child": (
                            f"{candidate.full_name} is recorded as born in "
                            f"{candidate_year}, before their ancestor "
                            f"{ancestor.full_name} was born in {ancestor_year}."
                        )
                    }
                )
    elif relation == "parent":
        # The candidate joins the anchor's family as a parent, so the
        # candidate must not be born after the anchor's descendants.
        for descendant_id in descendant_ids(anchor):
            descendant = Person.objects.filter(pk=descendant_id).first()
            if descendant is None:
                continue
            descendant_year = person_birth_year(descendant)
            if descendant_year is None:
                continue
            if candidate_year > descendant_year:
                raise serializers.ValidationError(
                    {
                        "parent": (
                            f"{candidate.full_name} is recorded as born in "
                            f"{candidate_year}, after their descendant "
                            f"{descendant.full_name} was born in "
                            f"{descendant_year}."
                        )
                    }
                )


def check_birth_order_chain(parent, child, year_overrides=None) -> None:
    """Reject a link that breaks the birth order somewhere in the chain.

    Walking up from the child finds every ancestor; the child must not be
    born before any of them. Walking down from the parent finds every
    descendant; the parent must not be born after any of them.

    The graph can contain a cycle, so both walks track the people they have
    already visited and stop when they would revisit one.

    `year_overrides` maps a person id to the birth year that person would
    have. It is used when a person's birth year is being changed and the new
    year is not in the database yet.
    """
    if parent is None or child is None:
        return

    overrides = year_overrides or {}

    def year_of(who):
        if who is None:
            return None
        override = overrides.get(who.pk)
        if override is not None:
            return override
        return person_birth_year(who)

    child_year = year_of(child)
    if child_year is not None:
        for ancestor_id in ancestor_ids(child):
            ancestor = Person.objects.filter(pk=ancestor_id).first()
            if ancestor is None:
                continue
            ancestor_year = year_of(ancestor)
            # An unknown year is not evidence of an impossible order, and it
            # does not stop the walk.
            if ancestor_year is None:
                continue
            if child_year < ancestor_year:
                raise serializers.ValidationError(
                    {
                        "child": (
                            f"{child.full_name} is recorded as born in "
                            f"{child_year}, before their ancestor "
                            f"{ancestor.full_name} was born in {ancestor_year}."
                        )
                    }
                )

    parent_year = year_of(parent)
    if parent_year is not None:
        for descendant_id in descendant_ids(parent):
            descendant = Person.objects.filter(pk=descendant_id).first()
            if descendant is None:
                continue
            descendant_year = year_of(descendant)
            if descendant_year is None:
                continue
            if parent_year > descendant_year:
                raise serializers.ValidationError(
                    {
                        "parent": (
                            f"{parent.full_name} is recorded as born in "
                            f"{parent_year}, after their descendant "
                            f"{descendant.full_name} was born in "
                            f"{descendant_year}."
                        )
                    }
                )


def check_siblings_share_birth_order(first, second) -> None:
    """Reject a sibling link between people born implausibly far apart.

    Siblings are stored as two mutual parent/child rows, so one of them would
    otherwise be treated as the parent of the other. They must be born within
    a plausible window of each other.
    """
    first_year = person_birth_year(first)
    second_year = person_birth_year(second)
    if first_year is None or second_year is None:
        return
    if abs(first_year - second_year) > MAX_SIBLING_BIRTH_YEAR_GAP:
        raise serializers.ValidationError(
            {
                "relative": (
                    f"{first.full_name} ({first_year}) and {second.full_name} "
                    f"({second_year}) are too far apart in birth years to be "
                    "siblings."
                )
            }
        )


class UserSerializer(serializers.ModelSerializer):
    class Meta:
        model = User
        fields = [
            "id",
            "username",
            "email",
            "locale",
            "first_name",
            "last_name",
            "is_superuser",
        ]
        read_only_fields = ["is_superuser"]


class RegisterSerializer(serializers.Serializer):
    username = serializers.CharField(max_length=150)
    email = serializers.EmailField()
    password = serializers.CharField(write_only=True)
    locale = serializers.CharField(max_length=16, required=False, default="en")

    def validate_email(self, value):
        if User.objects.filter(email__iexact=value).exists():
            raise serializers.ValidationError("An account with this email exists.")
        return value

    def validate_username(self, value):
        if User.objects.filter(username__iexact=value).exists():
            raise serializers.ValidationError("This username is taken.")
        return value

    def validate_password(self, value):
        validate_password(value)
        return value

    def create(self, validated_data):
        return User.objects.create_user(
            username=validated_data["username"],
            email=validated_data["email"],
            password=validated_data["password"],
            locale=validated_data.get("locale", "en"),
        )


class TreeSerializer(serializers.ModelSerializer):
    owner_username = serializers.CharField(source="owner.username", read_only=True)
    member_count = serializers.IntegerField(read_only=True, default=0)

    class Meta:
        model = Tree
        fields = [
            "id",
            "name",
            "description",
            "owner",
            "owner_username",
            "member_count",
            "created_at",
            "updated_at",
        ]
        read_only_fields = ["owner", "created_at", "updated_at"]


class PersonSerializer(serializers.ModelSerializer):
    birth_label = serializers.CharField(read_only=True)
    death_label = serializers.CharField(read_only=True)
    photo_url = serializers.SerializerMethodField()
    # Partial-date input: the year is required, the month and day are not.
    # They are folded into birth_date/birth_year by `validate` below.
    birth_month = serializers.IntegerField(
        required=False, allow_null=True, min_value=1, max_value=12, write_only=True
    )
    birth_day = serializers.IntegerField(
        required=False, allow_null=True, min_value=1, max_value=31, write_only=True
    )
    death_month = serializers.IntegerField(
        required=False, allow_null=True, min_value=1, max_value=12, write_only=True
    )
    death_day = serializers.IntegerField(
        required=False, allow_null=True, min_value=1, max_value=31, write_only=True
    )

    class Meta:
        model = Person
        fields = [
            "id",
            "tree",
            "full_name",
            "nickname",
            "gender",
            "birth_date",
            "birth_precision",
            "birth_year",
            "birth_month",
            "birth_day",
            "birth_label",
            "death_date",
            "death_precision",
            "death_year",
            "death_month",
            "death_day",
            "death_label",
            "birthplace",
            "birth_place_lat",
            "birth_place_lng",
            "residence",
            "residence_lat",
            "residence_lng",
            "burial_place",
            "burial_lat",
            "burial_lng",
            "photo",
            "photo_url",
            "bio",
            "is_collapsed",
            "created_at",
            "updated_at",
        ]
        read_only_fields = ["tree", "created_at", "updated_at"]

    def get_photo_url(self, obj):
        if not obj.photo:
            return None
        request = self.context.get("request")
        url = obj.photo.url
        return request.build_absolute_uri(url) if request else url

    def validate(self, attrs):
        """Fold partial dates into the stored date/year/precision trio.

        A client may send `birth_year` plus optional `birth_month` and
        `birth_day`. When all three are present the exact date is stored;
        otherwise only the year is stored and the precision records how much
        is actually known.
        """
        for prefix in ("birth", "death"):
            year = attrs.get(f"{prefix}_year")
            month = attrs.get(f"{prefix}_month")
            day = attrs.get(f"{prefix}_day")

            # These are write-only helper fields with no model counterpart.
            attrs.pop(f"{prefix}_month", None)
            attrs.pop(f"{prefix}_day", None)

            if month is None and day is None:
                # No month or day supplied. A bare year is still a known year,
                # so record that precision unless the caller chose another
                # (about, before, after, decade) explicitly.
                #
                # The stored date is cleared here: otherwise an earlier exact
                # date would survive and the card would keep rendering a day
                # the user has just removed.
                attrs[f"{prefix}_date"] = None
                if year is not None:
                    precision = attrs.get(f"{prefix}_precision")
                    if precision in (None, "", DatePrecision.UNKNOWN):
                        attrs[f"{prefix}_precision"] = DatePrecision.YEAR
                continue

            if year is None:
                raise serializers.ValidationError(
                    {f"{prefix}_year": "A year is required to set a month or day."}
                )

            date_value, resolved_year, precision = resolve_partial_date(
                year, month, day
            )
            attrs[f"{prefix}_date"] = date_value
            attrs[f"{prefix}_year"] = resolved_year
            attrs[f"{prefix}_precision"] = precision

        birth_year = attrs.get("birth_year")
        death_year = attrs.get("death_year")
        if birth_year is not None and death_year is not None and death_year < birth_year:
            raise serializers.ValidationError(
                {"death_year": "Death year cannot be before birth year."}
            )
        self._validate_relationships_against_birth_year(attrs)
        return attrs

    def _validate_relationships_against_birth_year(self, attrs) -> None:
        """Reject a birth year that would make an existing link impossible.

        Changing a person's birth year can put them before their own parent or
        after their own child. The stored links are checked so the tree never
        ends up with a child born before their parent.

        The whole chain is checked, not only the direct links: a new birth
        year that puts a person before their grandparent is just as impossible
        as one that puts them before their parent.
        """
        person = getattr(self.instance, "pk", None) and self.instance
        if person is None:
            return

        new_date = attrs.get("birth_date")
        new_year = attrs.get("birth_year")
        if new_date is not None:
            new_year = new_date.year
        if new_year is None:
            return

        # Use the year that would result from this edit.
        person.birth_date = new_date
        person.birth_year = new_year

        # The chain walk reads the other people from the database, where this
        # person's year is still the old one, so the new year is passed along
        # as an override.
        overrides = {person.pk: new_year}

        # `child_links` are the links where this person is the parent;
        # `parent_links` are the links where this person is the child.
        for relationship in person.child_links.all():
            check_child_born_after_parent(
                person, relationship.child, year_overrides=overrides
            )
        for relationship in person.parent_links.all():
            check_child_born_after_parent(
                relationship.parent, person, year_overrides=overrides
            )


class PersonSummarySerializer(serializers.ModelSerializer):
    """Compact representation used by tree graph payloads."""

    birth_label = serializers.CharField(read_only=True)
    death_label = serializers.CharField(read_only=True)

    class Meta:
        model = Person
        fields = [
            "id",
            "full_name",
            "nickname",
            "gender",
            "birth_label",
            "death_label",
            "birth_year",
            "death_year",
            "photo",
            "is_collapsed",
        ]


class RelationshipSerializer(serializers.ModelSerializer):
    class Meta:
        model = Relationship
        fields = [
            "id",
            "tree",
            "parent",
            "child",
            "relationship_type",
            "start_year",
            "end_year",
            "created_at",
        ]
        read_only_fields = ["tree", "created_at"]

    def validate(self, attrs):
        parent = attrs.get("parent") or getattr(self.instance, "parent", None)
        child = attrs.get("child") or getattr(self.instance, "child", None)
        if parent and child and parent.pk == child.pk:
            raise serializers.ValidationError(
                "A person cannot be their own parent."
            )
        if parent and child and parent.tree_id != child.tree_id:
            raise serializers.ValidationError(
                "Both people must belong to the same tree."
            )
        if parent and child:
            check_child_born_after_parent(parent, child)
        return attrs


class MarriageSerializer(serializers.ModelSerializer):
    class Meta:
        model = Marriage
        fields = [
            "id",
            "tree",
            "person_a",
            "person_b",
            "marriage_type",
            "start_date",
            "start_year",
            "end_date",
            "end_year",
            "place",
            "notes",
            "created_at",
        ]
        read_only_fields = ["tree", "created_at"]

    def validate(self, attrs):
        person_a = attrs.get("person_a") or getattr(self.instance, "person_a", None)
        person_b = attrs.get("person_b") or getattr(self.instance, "person_b", None)
        if person_a and person_b and person_a.pk == person_b.pk:
            raise serializers.ValidationError("A person cannot marry themselves.")
        if person_a and person_b and person_a.tree_id != person_b.tree_id:
            raise serializers.ValidationError(
                "Both people must belong to the same tree."
            )
        return attrs


class LifeEventSerializer(serializers.ModelSerializer):
    class Meta:
        model = LifeEvent
        fields = [
            "id",
            "person",
            "category",
            "title",
            "description",
            "event_date",
            "event_year",
            "precision",
            "place",
            "created_at",
        ]
        read_only_fields = ["created_at"]


class PhotoTagSerializer(serializers.ModelSerializer):
    class Meta:
        model = PhotoTag
        fields = [
            "id",
            "person",
            "image",
            "x",
            "y",
            "width",
            "height",
            "label",
            "created_at",
        ]
        read_only_fields = ["created_at"]


class MembershipSerializer(serializers.ModelSerializer):
    username = serializers.CharField(source="user.username", read_only=True)
    scope_person_name = serializers.CharField(
        source="scope_person.full_name", read_only=True, default=None
    )

    class Meta:
        model = Membership
        fields = [
            "id",
            "tree",
            "user",
            "username",
            "role",
            "scope_person",
            "scope_person_name",
            "created_at",
        ]
        read_only_fields = ["tree", "user", "created_at"]


class InviteLinkSerializer(serializers.ModelSerializer):
    token = serializers.UUIDField(read_only=True)
    share_url = serializers.SerializerMethodField()
    is_usable = serializers.BooleanField(read_only=True)

    class Meta:
        model = InviteLink
        fields = [
            "id",
            "tree",
            "token",
            "role",
            "scope_person",
            "share_url",
            "expires_at",
            "revoked",
            "max_uses",
            "use_count",
            "is_usable",
            "created_at",
        ]
        read_only_fields = ["tree", "token", "use_count", "created_at"]

    def get_share_url(self, obj):
        request = self.context.get("request")
        path = f"/invite/{obj.token}"
        return request.build_absolute_uri(path) if request else path
