"""Serializers for the family, sharing and genealogy apps."""
from django.contrib.auth import get_user_model
from django.contrib.auth.password_validation import validate_password
from rest_framework import serializers

from family.models import (
    LifeEvent,
    Marriage,
    Person,
    PhotoTag,
    Relationship,
    Tree,
)
from sharing.models import InviteLink, Membership

User = get_user_model()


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
            "birth_label",
            "death_date",
            "death_precision",
            "death_year",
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
        birth_year = attrs.get("birth_year")
        death_year = attrs.get("death_year")
        if birth_year is not None and death_year is not None and death_year < birth_year:
            raise serializers.ValidationError(
                {"death_year": "Death year cannot be before birth year."}
            )
        return attrs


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
