"""Service layer: graph payloads, duplicate detection, digests and timelines."""
from collections import defaultdict
from datetime import date, timedelta
from difflib import SequenceMatcher

from django.conf import settings
from django.db.models import Q

from family.models import LifeEvent, Marriage, Person, Relationship
from sharing.models import Membership


def build_tree_graph(tree):
    """Assemble the full payload the client needs to render a tree."""
    people = list(Person.objects.filter(tree=tree))
    relationships = list(Relationship.objects.filter(tree=tree))
    marriages = list(Marriage.objects.filter(tree=tree))

    return {
        "tree": {"id": tree.id, "name": tree.name, "description": tree.description},
        "people": [
            {
                "id": person.id,
                "full_name": person.full_name,
                "nickname": person.nickname,
                "gender": person.gender,
                "birth_year": person.birth_year,
                "death_year": person.death_year,
                "birth_date": person.birth_date.isoformat() if person.birth_date else None,
                "death_date": person.death_date.isoformat() if person.death_date else None,
                "birth_precision": person.birth_precision,
                "death_precision": person.death_precision,
                "birth_label": person.birth_label,
                "death_label": person.death_label,
                "birthplace": person.birthplace,
                "residence": person.residence,
                "photo": person.photo.url if person.photo else None,
                "bio": person.bio,
                "is_collapsed": person.is_collapsed,
            }
            for person in people
        ],
        "relationships": [
            {
                "id": rel.id,
                "parent": rel.parent_id,
                "child": rel.child_id,
                "type": rel.relationship_type,
                "start_year": rel.start_year,
                "end_year": rel.end_year,
            }
            for rel in relationships
        ],
        "marriages": [
            {
                "id": marriage.id,
                "person_a": marriage.person_a_id,
                "person_b": marriage.person_b_id,
                "type": marriage.marriage_type,
                "start_year": marriage.start_year,
                "end_year": marriage.end_year,
                "place": marriage.place,
            }
            for marriage in marriages
        ],
    }


def _normalise_name(name: str) -> str:
    return "".join(ch for ch in (name or "").lower() if ch.isalnum() or ch.isspace()).strip()


def _name_similarity(a: str, b: str) -> float:
    return SequenceMatcher(None, _normalise_name(a), _normalise_name(b)).ratio()


def detect_duplicates(tree):
    """Flag likely duplicate people: similar names within a close birth window."""
    tolerance = settings.GENTREE_DUPLICATE_YEAR_TOLERANCE
    people = list(Person.objects.filter(tree=tree))
    results = []

    for index, first in enumerate(people):
        for second in people[index + 1 :]:
            if first.birth_year is None or second.birth_year is None:
                continue
            year_gap = abs(first.birth_year - second.birth_year)
            if year_gap > tolerance:
                continue

            similarity = _name_similarity(first.full_name, second.full_name)
            if similarity < 0.75:
                continue

            # Same name but different birth years within tolerance is also
            # suspicious when the years are approximate.
            confidence = round(similarity * 100)
            results.append(
                {
                    "person_a": {
                        "id": first.id,
                        "full_name": first.full_name,
                        "birth_year": first.birth_year,
                    },
                    "person_b": {
                        "id": second.id,
                        "full_name": second.full_name,
                        "birth_year": second.birth_year,
                    },
                    "similarity": confidence,
                    "year_gap": year_gap,
                    "reason": "Similar name and close birth year",
                }
            )

    results.sort(key=lambda item: item["similarity"], reverse=True)
    return results


def on_this_day_digest(tree, today=None):
    """Birthdays, anniversaries and milestones happening within the week."""
    today = today or date.today()
    window_start = today - timedelta(days=3)
    window_end = today + timedelta(days=3)

    people = list(Person.objects.filter(tree=tree))
    marriages = list(Marriage.objects.filter(tree=tree))
    events = list(LifeEvent.objects.filter(person__tree=tree))

    entries = []

    for person in people:
        if person.birth_date:
            candidate = person.birth_date.replace(year=today.year)
            if window_start <= candidate <= window_end:
                entries.append(
                    {
                        "kind": "birthday",
                        "person_id": person.id,
                        "person_name": person.full_name,
                        "date": candidate.isoformat(),
                        "label": f"{person.full_name}'s birthday",
                        "detail": _age_label(candidate.year - person.birth_date.year),
                    }
                )
        elif person.birth_year:
            for offset in range(-3, 4):
                candidate = date(today.year, 1, 1) + timedelta(days=offset)
                if candidate.month == today.month and candidate.day == today.day:
                    entries.append(
                        {
                            "kind": "birthday",
                            "person_id": person.id,
                            "person_name": person.full_name,
                            "date": candidate.isoformat(),
                            "label": f"{person.full_name}'s birthday",
                            "detail": f"{today.year - person.birth_year} years",
                        }
                    )

        if person.death_date:
            candidate = person.death_date.replace(year=today.year)
            if window_start <= candidate <= window_end:
                entries.append(
                    {
                        "kind": "memorial",
                        "person_id": person.id,
                        "person_name": person.full_name,
                        "date": candidate.isoformat(),
                        "label": f"Anniversary of {person.full_name}'s death",
                        "detail": f"{today.year - person.death_date.year} years",
                    }
                )

    for marriage in marriages:
        if marriage.start_date:
            candidate = marriage.start_date.replace(year=today.year)
            if window_start <= candidate <= window_end:
                name = _marriage_names(marriage, people)
                entries.append(
                    {
                        "kind": "anniversary",
                        "person_id": marriage.person_a_id,
                        "person_name": name,
                        "date": candidate.isoformat(),
                        "label": f"{name} — wedding anniversary",
                        "detail": f"{today.year - marriage.start_date.year} years",
                    }
                )

    for event in events:
        if event.event_date:
            candidate = event.event_date.replace(year=today.year)
            if window_start <= candidate <= window_end:
                entries.append(
                    {
                        "kind": "milestone",
                        "person_id": event.person_id,
                        "person_name": event.person.full_name,
                        "date": candidate.isoformat(),
                        "label": event.title,
                        "detail": event.description or event.category,
                    }
                )

    entries.sort(key=lambda entry: entry["date"])
    return {"today": today.isoformat(), "entries": entries}


def _age_label(years: int) -> str:
    if years == 0:
        return "born today"
    return f"turning {years}"


def _marriage_names(marriage, people):
    names = {person.id: person.full_name for person in people}
    first = names.get(marriage.person_a_id, "Someone")
    second = names.get(marriage.person_b_id, "Someone")
    return f"{first} & {second}"


def timeline_events(tree):
    """Merge life events, births, marriages and deaths into one chronology."""
    people = {person.id: person for person in Person.objects.filter(tree=tree)}
    entries = []

    for person in people.values():
        if person.birth_date or person.birth_year:
            entries.append(
                {
                    "kind": "birth",
                    "year": person.birth_year,
                    "date": person.birth_date.isoformat() if person.birth_date else None,
                    "label": f"Birth of {person.full_name}",
                    "person_id": person.id,
                    "person_name": person.full_name,
                    "precision": person.birth_precision,
                }
            )
        if person.death_date or person.death_year:
            entries.append(
                {
                    "kind": "death",
                    "year": person.death_year,
                    "date": person.death_date.isoformat() if person.death_date else None,
                    "label": f"Death of {person.full_name}",
                    "person_id": person.id,
                    "person_name": person.full_name,
                    "precision": person.death_precision,
                }
            )

    for marriage in Marriage.objects.filter(tree=tree):
        first = people.get(marriage.person_a_id)
        second = people.get(marriage.person_b_id)
        label = "Marriage"
        if first and second:
            label = f"Marriage of {first.full_name} & {second.full_name}"
        entries.append(
            {
                "kind": "marriage",
                "year": marriage.start_year,
                "date": marriage.start_date.isoformat() if marriage.start_date else None,
                "label": label,
                "person_id": marriage.person_a_id,
                "person_name": first.full_name if first else "",
                "precision": "year",
            }
        )

    for event in LifeEvent.objects.filter(person__tree=tree):
        entries.append(
            {
                "kind": "milestone",
                "year": event.event_year,
                "date": event.event_date.isoformat() if event.event_date else None,
                "label": f"{event.person.full_name}: {event.title}",
                "person_id": event.person_id,
                "person_name": event.person.full_name,
                "precision": event.precision,
            }
        )

    entries.sort(key=lambda entry: (entry["year"] is None, entry["year"] or 0))
    return entries


def descendant_ids(tree, root_person_id):
    """All descendant ids of a person, including the person themselves."""
    children = defaultdict(set)
    for parent_id, child_id in Relationship.objects.filter(tree=tree).values_list(
        "parent_id", "child_id"
    ):
        children[parent_id].add(child_id)

    seen = {root_person_id}
    frontier = [root_person_id]
    while frontier:
        current = frontier.pop()
        for child in children.get(current, ()):
            if child not in seen:
                seen.add(child)
                frontier.append(child)
    return seen


def ancestor_ids(tree, root_person_id):
    """All ancestor ids of a person, including the person themselves."""
    parents = defaultdict(set)
    for parent_id, child_id in Relationship.objects.filter(tree=tree).values_list(
        "parent_id", "child_id"
    ):
        parents[child_id].add(parent_id)

    seen = {root_person_id}
    frontier = [root_person_id]
    while frontier:
        current = frontier.pop()
        for parent in parents.get(current, ()):
            if parent not in seen:
                seen.add(parent)
                frontier.append(parent)
    return seen


def user_can_access_branch(user, tree, person):
    """Branch-scoped access check used by the focus/collapse endpoints."""
    from sharing.permissions import can_edit, can_view, is_descendant_of

    if not can_view(user, tree):
        return False
    if can_edit(user, tree):
        return True
    membership = Membership.objects.filter(tree=tree, user=user).first()
    if membership is None or membership.scope_person_id is None:
        return False
    return is_descendant_of(person, membership.scope_person)
