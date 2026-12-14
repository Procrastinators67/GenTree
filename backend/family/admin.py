from django.contrib import admin

from family.models import (
    LifeEvent,
    Marriage,
    Person,
    PhotoTag,
    Relationship,
    Tree,
)


@admin.register(Tree)
class TreeAdmin(admin.ModelAdmin):
    list_display = ("name", "owner", "people_count", "created_at", "updated_at")
    list_filter = ("created_at",)
    search_fields = ("name", "owner__username", "owner__email")
    ordering = ("-updated_at",)
    raw_id_fields = ("owner",)

    @admin.display(description="People")
    def people_count(self, obj):
        return obj.people.count()


@admin.register(Person)
class PersonAdmin(admin.ModelAdmin):
    list_display = (
        "full_name",
        "tree",
        "gender",
        "birth_year",
        "death_year",
        "is_collapsed",
    )
    list_filter = ("gender", "is_collapsed", "tree")
    search_fields = ("full_name", "nickname", "birthplace", "residence")
    ordering = ("tree", "birth_year", "full_name")
    raw_id_fields = ("tree",)


@admin.register(Relationship)
class RelationshipAdmin(admin.ModelAdmin):
    list_display = ("parent", "child", "relationship_type", "tree")
    list_filter = ("relationship_type", "tree")
    search_fields = ("parent__full_name", "child__full_name")
    raw_id_fields = ("tree", "parent", "child")


@admin.register(Marriage)
class MarriageAdmin(admin.ModelAdmin):
    list_display = ("person_a", "person_b", "marriage_type", "start_year", "tree")
    list_filter = ("marriage_type", "tree")
    search_fields = ("person_a__full_name", "person_b__full_name")
    raw_id_fields = ("tree", "person_a", "person_b")


@admin.register(LifeEvent)
class LifeEventAdmin(admin.ModelAdmin):
    list_display = ("person", "title", "category", "event_date", "event_year")
    list_filter = ("category", "precision")
    search_fields = ("title", "person__full_name")
    raw_id_fields = ("person",)


@admin.register(PhotoTag)
class PhotoTagAdmin(admin.ModelAdmin):
    list_display = ("person", "label", "image", "created_at")
    search_fields = ("label", "person__full_name")
    raw_id_fields = ("person",)
