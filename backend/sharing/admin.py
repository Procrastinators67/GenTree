from django.contrib import admin

from sharing.models import InviteLink, Membership


@admin.register(Membership)
class MembershipAdmin(admin.ModelAdmin):
    list_display = ("user", "tree", "role", "scope_person", "created_at")
    list_filter = ("role",)
    search_fields = ("user__username", "user__email", "tree__name")
    ordering = ("tree", "role")
    raw_id_fields = ("tree", "user", "scope_person", "invited_by")


@admin.register(InviteLink)
class InviteLinkAdmin(admin.ModelAdmin):
    list_display = (
        "tree",
        "role",
        "created_by",
        "use_count",
        "max_uses",
        "revoked",
        "is_expired",
        "expires_at",
    )
    list_filter = ("role", "revoked")
    search_fields = ("tree__name", "created_by__username")
    ordering = ("-created_at",)
    raw_id_fields = ("tree", "created_by", "scope_person")
    readonly_fields = ("token", "use_count", "created_at")
