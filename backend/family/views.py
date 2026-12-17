"""API views for trees, people, relationships and the tree graph payload."""
from django.db.models import Q
from rest_framework import serializers, status, viewsets
from rest_framework.decorators import action, api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from family.models import (
    LifeEvent,
    Marriage,
    Person,
    PhotoTag,
    Relationship,
    RelationshipType,
    Tree,
)
from family.serializers import (
    LifeEventSerializer,
    MarriageSerializer,
    PersonSerializer,
    PersonSummarySerializer,
    PhotoTagSerializer,
    RelationshipSerializer,
    TreeSerializer,
    check_child_born_after_parent,
    check_new_relative_birth_order,
    check_siblings_share_birth_order,
)
from family.merge import find_existing_person, parse_birth_date
from genealogy.kinship import Graph, analyse_path
from genealogy.services import (
    build_tree_graph,
    detect_duplicates,
    on_this_day_digest,
    timeline_events,
)
from sharing.permissions import (
    accessible_trees,
    can_edit,
    can_view,
    redeem_invite,
    require_branch_edit,
    require_edit,
    require_view,
)


class TreeViewSet(viewsets.ModelViewSet):
    serializer_class = TreeSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        return accessible_trees(self.request.user)

    def perform_create(self, serializer):
        serializer.save(owner=self.request.user)

    def perform_update(self, serializer):
        tree = self.get_object()
        require_edit(self.request.user, tree)
        serializer.save()

    def perform_destroy(self, instance):
        require_edit(self.request.user, instance)
        instance.delete()

    @action(detail=True, methods=["get"])
    def graph(self, request, pk=None):
        """Full graph payload: people, relationships, marriages."""
        tree = self.get_object()
        require_view(request.user, tree)
        payload = build_tree_graph(tree)
        return Response(payload)

    @action(detail=True, methods=["get"])
    def people(self, request, pk=None):
        tree = self.get_object()
        require_view(request.user, tree)
        queryset = Person.objects.filter(tree=tree)
        search = request.query_params.get("q")
        if search:
            queryset = queryset.filter(
                Q(full_name__icontains=search)
                | Q(nickname__icontains=search)
                | Q(birthplace__icontains=search)
            )
        page = self.paginate_queryset(queryset)
        serializer = PersonSummarySerializer(page, many=True)
        return self.get_paginated_response(serializer.data)

    def _check_new_relative_birth_order(self, relation, anchor, new_person):
        """Reject a new relative whose birth year makes the link impossible.

        The check runs before the person is created so a rejected request does
        not leave a person behind without any relationship.

        The whole chain is checked, not only the direct link: a new parent
        must not be born after the anchor's own descendants, and a new child
        must not be born before the anchor's own ancestors.
        """
        new_year = new_person.get("birth_year")
        new_date = new_person.get("birth_date")
        if new_date is not None:
            new_year = new_date.year
        if new_year is None:
            return

        candidate = Person(
            full_name=new_person.get("full_name", ""),
            birth_year=new_year,
            birth_date=new_date,
        )

        if relation == "parent":
            check_child_born_after_parent(candidate, anchor)
        elif relation == "child":
            check_child_born_after_parent(anchor, candidate)

        # The candidate is not in the database yet, so the chain is walked
        # from the anchor, which is saved.
        check_new_relative_birth_order(anchor, candidate, relation)

    @action(detail=True, methods=["post"], url_path="add-relative")
    def add_relative(self, request, pk=None):
        """Attach a relative to an existing person.

        `relation` is one of parent, child, sibling, spouse.
        The new person is created or an existing id supplied via `relative_id`.

        A parent may be added as a *pair* — a father and a mother who are
        married to each other — by sending `parents` with the two people's
        details. This is how the app adds both parents of a person at once.

        When a parent is added, the tree is checked for that person already
        being there. A person with the same name and the same birth date (or
        the same birth year when neither has a date) is the same person, so
        the existing card is linked instead of a second one being created.
        The response says which happened, so the merge is never silent.
        """
        tree = self.get_object()
        require_edit(request.user, tree)

        relation = request.data.get("relation")
        anchor_id = request.data.get("anchor_id")
        relative_id = request.data.get("relative_id")
        new_person = request.data.get("new_person")
        parents = request.data.get("parents") or None
        relationship_type = request.data.get(
            "relationship_type", RelationshipType.BIOLOGICAL
        )
        marriage_type = request.data.get("marriage_type", "marriage")

        if relation not in {"parent", "child", "sibling", "spouse"}:
            return Response(
                {"detail": "relation must be parent, child, sibling or spouse."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        # The details of a new relative have to be a set of fields. Anything
        # else is a bad request, not a server error.
        if new_person is None:
            new_person = {}
        elif not isinstance(new_person, dict):
            return Response(
                {"detail": "new_person must hold the details of the new relative."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        anchor = Person.objects.filter(tree=tree, pk=anchor_id).first()
        if anchor is None:
            return Response(
                {"detail": "Anchor person not found."}, status=status.HTTP_404_NOT_FOUND
            )

        # A pair of parents is added in one go, so that the family is drawn
        # with one bus and both parents are visible.
        if parents is not None:
            if relation != "parent":
                return Response(
                    {"detail": "A pair of parents can only be added as a parent."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if not isinstance(parents, list) or len(parents) != 2:
                return Response(
                    {"detail": "parents must hold exactly two people."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            # Each parent is a set of details. A string or a number in the
            # list is a bad request, not a server error.
            if not all(isinstance(parent, dict) for parent in parents):
                return Response(
                    {"detail": "Each parent must hold the details of that person."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            return self._add_parent_pair(
                request,
                tree,
                anchor,
                parents,
                relationship_type,
                marriage_type,
            )

        # Whether the relative was linked to a person who was already in the
        # tree rather than created new. The response says so, so a merge is
        # never silent.
        merged = False

        if relative_id:
            relative = Person.objects.filter(tree=tree, pk=relative_id).first()
            if relative is None:
                return Response(
                    {"detail": "Relative not found."},
                    status=status.HTTP_404_NOT_FOUND,
                )
        else:
            if not new_person.get("full_name"):
                return Response(
                    {"detail": "full_name is required for a new relative."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if relation == "parent":
                # A parent who is already in the tree is linked, not copied.
                # Two people with the same name and the same birth date (or
                # the same birth year when neither has a date) are the same
                # person.
                relative, merged = self._resolve_or_create_parent(
                    tree, anchor, new_person
                )
            else:
                # The birth order is checked before the person is created, so a
                # rejected request does not leave an orphan person behind.
                self._check_new_relative_birth_order(relation, anchor, new_person)
                relative = self._create_person(tree, new_person)

        if relation == "parent":
            check_child_born_after_parent(relative, anchor)
            Relationship.objects.get_or_create(
                tree=tree,
                parent=relative,
                child=anchor,
                defaults={"relationship_type": relationship_type},
            )
        elif relation == "child":
            check_child_born_after_parent(anchor, relative)
            Relationship.objects.get_or_create(
                tree=tree,
                parent=anchor,
                child=relative,
                defaults={"relationship_type": relationship_type},
            )

            # The child may belong to a couple rather than to this person
            # alone. The other parent is then linked as well, and the two
            # parents are married to each other, so the family is drawn with
            # one bus over the child.
            other_parent = self._resolve_child_partner(
                tree,
                anchor,
                relative,
                request.data.get("shared_parent_id"),
                request.data.get("new_parents"),
                relationship_type,
                marriage_type,
            )
        elif relation == "sibling":
            # Link through the shared parent when one exists, otherwise use a
            # neutral sibling edge represented by two relationships.
            shared_parent = request.data.get("shared_parent_id")
            if shared_parent:
                parent = Person.objects.filter(tree=tree, pk=shared_parent).first()
                if parent:
                    check_child_born_after_parent(parent, anchor)
                    check_child_born_after_parent(parent, relative)
                    Relationship.objects.get_or_create(
                        tree=tree, parent=parent, child=anchor
                    )
                    Relationship.objects.get_or_create(
                        tree=tree, parent=parent, child=relative
                    )
            else:
                # Two mutual rows stand in for a sibling edge, so each person
                # must not be born before the other.
                check_siblings_share_birth_order(anchor, relative)
                Relationship.objects.get_or_create(
                    tree=tree, parent=anchor, child=relative
                )
                Relationship.objects.get_or_create(
                    tree=tree, parent=relative, child=anchor
                )
        else:  # spouse
            existing = Marriage.objects.filter(
                tree=tree,
                person_a=anchor,
                person_b=relative,
            ).first()
            if existing is None:
                existing = Marriage.objects.filter(
                    tree=tree,
                    person_a=relative,
                    person_b=anchor,
                ).first()
            if existing is None:
                existing = Marriage.objects.create(
                    tree=tree,
                    person_a=anchor,
                    person_b=relative,
                    marriage_type=marriage_type,
                )

        return Response(
            {
                "anchor": PersonSummarySerializer(anchor).data,
                "relative": PersonSummarySerializer(relative).data,
                "relation": relation,
                "merged": merged,
                "merged_names": [relative.full_name] if merged else [],
                "message": (
                    f"Linked to existing person {relative.full_name} — merged"
                    if merged
                    else ""
                ),
            },
            status=status.HTTP_201_CREATED,
        )

    def _create_person(self, tree, details):
        """Create a person from the details a client sent.

        The details go through the person serializer, so a value the model
        cannot hold is answered with a 400 that names the field. Creating
        the row directly would raise an unhandled error and answer with a
        500 page instead.

        A field that does not exist is refused as well. The serializer
        ignores such a field, which would quietly lose it, so it is named
        here instead.
        """
        payload = dict(details)
        payload.pop("tree", None)
        known = set(PersonSerializer().fields.keys())
        unknown = sorted(name for name in payload if name not in known)
        if unknown:
            raise serializers.ValidationError(
                {
                    name: (
                        "This is not a field of a person. "
                        "Check the name and try again."
                    )
                    for name in unknown
                }
            )
        serializer = PersonSerializer(data=payload, partial=True)
        serializer.is_valid(raise_exception=True)
        return serializer.save(tree=tree)

    def _resolve_or_create_parent(self, tree, anchor, details):
        """Link the parent that is already in the tree, or create a new one.

        The parent is looked up by name and birth date. A person with the
        same name and the same birth date is the same person, so the existing
        card is linked and the response says that a merge happened.

        Returns ``(person, merged)``.
        """
        details = dict(details)
        full_name = (details.get("full_name") or "").strip()
        details["full_name"] = full_name
        birth_date = parse_birth_date(details.get("birth_date"))
        birth_year = details.get("birth_year")
        if birth_year is not None:
            try:
                birth_year = int(birth_year)
            except (TypeError, ValueError):
                birth_year = None
        # The date is stored as a date, not as the text the request sent.
        details["birth_date"] = birth_date
        details["birth_year"] = birth_year

        if birth_date is not None:
            birth_year = birth_date.year

        existing = find_existing_person(
            tree,
            full_name,
            birth_date=birth_date,
            birth_year=birth_year,
            exclude_ids=[anchor.pk],
        )
        if existing is not None:
            return existing, True

        self._check_new_relative_birth_order("parent", anchor, details)
        created = self._create_person(tree, details)
        return created, False

    def _resolve_child_partner(
        self,
        tree,
        anchor,
        child,
        shared_parent_id,
        new_parents,
        relationship_type,
        marriage_type,
    ):
        """Link the other parent of a child, when the child has one.

        A child usually belongs to a couple rather than to one person, so
        the family is drawn with one bus that joins the couple to the
        child. The other parent is either somebody who is already in the
        tree, or a placeholder pair is created for them.

        Returns the other parent, or `None` when the child has only one.
        """
        other = None

        if shared_parent_id:
            other = Person.objects.filter(tree=tree, pk=shared_parent_id).first()
            if other is not None and other.id == anchor.id:
                # A person cannot be their own partner.
                other = None

        if other is None and new_parents:
            # The other parent is not known yet, so placeholders are made for
            # them and the child hangs from that couple.
            details = [
                dict(item or {}) for item in new_parents if isinstance(item, dict)
            ]
            if len(details) == 2:
                for entry, gender in zip(details, ("M", "F")):
                    if not entry.get("gender"):
                        entry["gender"] = gender
                    if not entry.get("full_name"):
                        entry["full_name"] = f"Unknown {gender == 'M' and 'father' or 'mother'}"

                father = self._create_person(tree, details[0])
                mother = self._create_person(tree, details[1])
                for parent in (father, mother):
                    Relationship.objects.get_or_create(
                        tree=tree,
                        parent=parent,
                        child=child,
                        defaults={"relationship_type": relationship_type},
                    )
                Marriage.objects.get_or_create(
                    tree=tree,
                    person_a=father,
                    person_b=mother,
                    defaults={"marriage_type": marriage_type},
                )
                return father

        if other is None:
            return None

        # The other parent is linked to the child, and the two parents are
        # married to each other.
        check_child_born_after_parent(other, child)
        Relationship.objects.get_or_create(
            tree=tree,
            parent=other,
            child=child,
            defaults={"relationship_type": relationship_type},
        )

        already_married = (
            Marriage.objects.filter(tree=tree, person_a=anchor, person_b=other).first()
            or Marriage.objects.filter(tree=tree, person_a=other, person_b=anchor).first()
        )
        if already_married is None:
            Marriage.objects.create(
                tree=tree,
                person_a=anchor,
                person_b=other,
                marriage_type=marriage_type,
            )

        return other

    def _add_parent_pair(
        self, request, tree, anchor, parents, relationship_type, marriage_type
    ):
        """Add a father and a mother as the parents of one person.

        The two are married to each other, so the family is drawn with a
        single bus and both parents are shown. Either of them may already be
        in the tree, in which case that card is linked instead of a second
        one being created.
        """
        father_details = dict(parents[0] or {})
        mother_details = dict(parents[1] or {})
        for details, gender in ((father_details, "M"), (mother_details, "F")):
            if not details.get("gender"):
                details["gender"] = gender

        father, father_merged = self._resolve_or_create_parent(
            tree, anchor, father_details
        )
        try:
            mother, mother_merged = self._resolve_or_create_parent(
                tree, anchor, mother_details
            )
        except serializers.ValidationError:
            # The mother could not be added. The father that was already
            # created has to go again, so a rejected request does not leave
            # a person behind without any relationship.
            if not father_merged:
                father.delete()
            raise
        check_child_born_after_parent(father, anchor)
        check_child_born_after_parent(mother, anchor)
        for parent in (father, mother):
            Relationship.objects.get_or_create(
                tree=tree,
                parent=parent,
                child=anchor,
                defaults={"relationship_type": relationship_type},
            )
        # The two parents are a couple, so the family is drawn with one bus.
        existing_marriage = (
            Marriage.objects.filter(tree=tree, person_a=father, person_b=mother).first()
            or Marriage.objects.filter(tree=tree, person_a=mother, person_b=father).first()
        )
        if existing_marriage is None:
            existing_marriage = Marriage.objects.create(
                tree=tree,
                person_a=father,
                person_b=mother,
                marriage_type=marriage_type,
            )
        merged_names = [
            person.full_name
            for person, merged in ((father, father_merged), (mother, mother_merged))
            if merged
        ]
        return Response(
            {
                "anchor": PersonSummarySerializer(anchor).data,
                "relative": PersonSummarySerializer(father).data,
                "relatives": [
                    PersonSummarySerializer(father).data,
                    PersonSummarySerializer(mother).data,
                ],
                "relation": "parent",
                "merged": bool(merged_names),
                "merged_names": merged_names,
                "message": (
                    f"Linked to existing person {', '.join(merged_names)} — merged"
                    if merged_names
                    else ""
                ),
            },
            status=status.HTTP_201_CREATED,
        )

    @action(detail=True, methods=["get"], url_path="duplicates")
    def duplicates(self, request, pk=None):
        tree = self.get_object()
        require_view(request.user, tree)
        return Response({"results": detect_duplicates(tree)})

    @action(detail=True, methods=["get"], url_path="digest")
    def digest(self, request, pk=None):
        tree = self.get_object()
        require_view(request.user, tree)
        return Response(on_this_day_digest(tree))

    @action(detail=True, methods=["get"], url_path="timeline")
    def timeline(self, request, pk=None):
        tree = self.get_object()
        require_view(request.user, tree)
        return Response({"events": timeline_events(tree)})

    @action(detail=True, methods=["get"], url_path="path")
    def path(self, request, pk=None):
        """Relationship path finder between two people."""
        tree = self.get_object()
        require_view(request.user, tree)

        source_id = request.query_params.get("from")
        target_id = request.query_params.get("to")
        if not source_id or not target_id:
            return Response(
                {"detail": "Both 'from' and 'to' query parameters are required."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        try:
            source_id = int(source_id)
            target_id = int(target_id)
        except (TypeError, ValueError):
            return Response(
                {"detail": "'from' and 'to' must be numeric person ids."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        people = {
            person.pk: person
            for person in Person.objects.filter(tree=tree).only(
                "id", "full_name", "gender"
            )
        }
        if source_id not in people or target_id not in people:
            return Response(
                {"detail": "Both people must exist in this tree."},
                status=status.HTTP_404_NOT_FOUND,
            )

        relationships = list(
            Relationship.objects.filter(tree=tree).values_list(
                "parent_id", "child_id"
            )
        )
        marriages = list(
            Marriage.objects.filter(tree=tree).values_list("person_a_id", "person_b_id")
        )

        graph = Graph()
        for parent_id, child_id in relationships:
            graph.connect_parent_child(parent_id, child_id)
        for person_a, person_b in marriages:
            graph.connect(person_a, person_b, "marriage")

        genders = {pk: person.gender for pk, person in people.items()}
        locales = {pk: getattr(person, "locale", "en") for pk, person in people.items()}

        result = analyse_path(graph, source_id, target_id, genders=genders, locales=locales)
        result["people"] = {
            str(pk): {"id": pk, "full_name": person.full_name}
            for pk, person in people.items()
        }
        return Response(result)

    @action(detail=True, methods=["get"], url_path="map")
    def map_data(self, request, pk=None):
        """Geographic points for the migration map."""
        tree = self.get_object()
        require_view(request.user, tree)
        points = []
        for person in Person.objects.filter(tree=tree):
            for kind, lat, lng, label in (
                ("birth", person.birth_place_lat, person.birth_place_lng, person.birthplace),
                ("residence", person.residence_lat, person.residence_lng, person.residence),
                ("burial", person.burial_lat, person.burial_lng, person.burial_place),
            ):
                if lat is not None and lng is not None:
                    points.append(
                        {
                            "person_id": person.id,
                            "person_name": person.full_name,
                            "kind": kind,
                            "label": label,
                            "lat": lat,
                            "lng": lng,
                            "year": person.birth_year if kind == "birth" else None,
                        }
                    )
        return Response({"points": points})


class PersonViewSet(viewsets.ModelViewSet):
    serializer_class = PersonSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        return Person.objects.filter(tree__in=accessible_trees(self.request.user))

    def perform_create(self, serializer):
        # `tree` is read-only on the serializer, so it arrives in request data.
        tree = Tree.objects.filter(pk=self.request.data.get("tree")).first()
        if tree is None:
            raise serializers.ValidationError(
                {"tree": "A valid tree is required."}
            )
        require_edit(self.request.user, tree)
        serializer.save(tree=tree)

    def perform_update(self, serializer):
        person = self.get_object()
        require_branch_edit(self.request.user, person.tree, person)
        serializer.save()

    def perform_destroy(self, instance):
        require_branch_edit(self.request.user, instance.tree, instance)
        instance.delete()

    @action(detail=True, methods=["post"], url_path="toggle-collapse")
    def toggle_collapse(self, request, pk=None):
        person = self.get_object()
        require_view(request.user, person.tree)
        person.is_collapsed = not person.is_collapsed
        person.save(update_fields=["is_collapsed"])
        return Response({"is_collapsed": person.is_collapsed})

    @action(detail=True, methods=["get"], url_path="events")
    def events(self, request, pk=None):
        person = self.get_object()
        require_view(request.user, person.tree)
        queryset = LifeEvent.objects.filter(person=person)
        return Response(LifeEventSerializer(queryset, many=True).data)

    @action(detail=True, methods=["get"], url_path="photos")
    def photos(self, request, pk=None):
        person = self.get_object()
        require_view(request.user, person.tree)
        queryset = PhotoTag.objects.filter(person=person)
        return Response(PhotoTagSerializer(queryset, many=True).data)


class RelationshipViewSet(viewsets.ModelViewSet):
    serializer_class = RelationshipSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        return Relationship.objects.filter(
            tree__in=accessible_trees(self.request.user)
        )

    def perform_create(self, serializer):
        tree = Tree.objects.filter(pk=self.request.data.get("tree")).first()
        if tree is None:
            raise serializers.ValidationError({"tree": "A valid tree is required."})
        require_edit(self.request.user, tree)
        serializer.save(tree=tree)

    def perform_update(self, serializer):
        instance = self.get_object()
        require_edit(self.request.user, instance.tree)
        serializer.save()

    def perform_destroy(self, instance):
        require_edit(self.request.user, instance.tree)
        instance.delete()


class MarriageViewSet(viewsets.ModelViewSet):
    serializer_class = MarriageSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        return Marriage.objects.filter(
            tree__in=accessible_trees(self.request.user)
        )

    def perform_create(self, serializer):
        tree = Tree.objects.filter(pk=self.request.data.get("tree")).first()
        if tree is None:
            raise serializers.ValidationError({"tree": "A valid tree is required."})
        require_edit(self.request.user, tree)
        serializer.save(tree=tree)

    def perform_update(self, serializer):
        instance = self.get_object()
        require_edit(self.request.user, instance.tree)
        serializer.save()

    def perform_destroy(self, instance):
        require_edit(self.request.user, instance.tree)
        instance.delete()


class LifeEventViewSet(viewsets.ModelViewSet):
    serializer_class = LifeEventSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        return LifeEvent.objects.filter(
            person__tree__in=accessible_trees(self.request.user)
        )

    def perform_create(self, serializer):
        person = serializer.validated_data["person"]
        require_branch_edit(self.request.user, person.tree, person)
        serializer.save()

    def perform_update(self, serializer):
        instance = self.get_object()
        require_branch_edit(self.request.user, instance.person.tree, instance.person)
        serializer.save()

    def perform_destroy(self, instance):
        require_branch_edit(
            self.request.user, instance.person.tree, instance.person
        )
        instance.delete()


class PhotoTagViewSet(viewsets.ModelViewSet):
    serializer_class = PhotoTagSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        return PhotoTag.objects.filter(
            person__tree__in=accessible_trees(self.request.user)
        )

    def perform_create(self, serializer):
        person = serializer.validated_data["person"]
        require_branch_edit(self.request.user, person.tree, person)
        serializer.save()

    def perform_update(self, serializer):
        instance = self.get_object()
        require_branch_edit(
            self.request.user, instance.person.tree, instance.person
        )
        serializer.save()

    def perform_destroy(self, instance):
        require_branch_edit(
            self.request.user, instance.person.tree, instance.person
        )
        instance.delete()


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def search_people(request):
    """Global search across every tree the user can view."""
    query = request.query_params.get("q", "").strip()
    if not query:
        return Response({"results": []})

    from sharing.models import Membership

    user = request.user
    trees = (
        Tree.objects.filter(owner=user)
        | Tree.objects.filter(memberships__user=user)
    ).distinct()

    people = Person.objects.filter(tree__in=trees).filter(
        Q(full_name__icontains=query)
        | Q(nickname__icontains=query)
        | Q(birthplace__icontains=query)
    )[:50]

    return Response(
        {
            "results": [
                {
                    "id": person.id,
                    "full_name": person.full_name,
                    "tree_id": person.tree_id,
                    "tree_name": person.tree.name,
                    "birth_label": person.birth_label,
                    "death_label": person.death_label,
                }
                for person in people
            ]
        }
    )
