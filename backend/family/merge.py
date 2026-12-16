"""Finding the person a new relative already is.

Genealogy data is often entered twice: the same ancestor is added under one
parent and again under another, and the user is left with two cards for one
person. When the user adds a parent, the app looks for that person in the
tree and links the existing card instead of creating a second one.

The rule the app uses is exact, and deliberately stricter than the fuzzy
duplicate report in :mod:`genealogy.services`:

* the names must be the same, ignoring case and surrounding and repeated
  whitespace;
* the birth dates must be the same;
* when neither person has a birth date, the birth years must be the same.

A fuzzy match is not enough to merge two cards, because merging the wrong
two people silently loses one of their histories. The fuzzy report stays as
it is and only ever *reports*; this module decides.
"""
import datetime

from family.models import Person


def parse_birth_date(value):
    """Turn a birth date from the request into a date.

    The API sends dates as ISO strings, so a date that comes in as text is
    parsed here. Anything that is not a date is treated as "no date", so a
    malformed value never matches another person.
    """
    if value is None or value == "":
        return None
    if isinstance(value, datetime.datetime):
        return value.date()
    if isinstance(value, datetime.date):
        return value
    try:
        return datetime.date.fromisoformat(str(value))
    except (TypeError, ValueError):
        return None


def normalise_name(name: str) -> str:
    """A name that can be compared for equality.

    Case is ignored and every run of whitespace is collapsed to a single
    space, so ``"  John   Smith "`` and ``"john smith"`` are the same name.
    """
    return " ".join((name or "").split()).casefold()


def _birth_date_of(person: Person) -> datetime.date | None:
    return person.birth_date


def _birth_year_of(person: Person) -> int | None:
    if person.birth_date is not None:
        return person.birth_date.year
    return person.birth_year


def find_existing_person(
    tree,
    full_name: str,
    *,
    birth_date=None,
    birth_year=None,
    exclude_ids=(),
):
    """Find the person in ``tree`` who is already this person.

    The match is exact: the same name and the same birth date. When neither
    side has a birth date, the birth years have to match instead, so two
    people who merely share a name are not confused for one another.

    ``exclude_ids`` holds the ids that must not be matched, which is how the
    anchor person is kept out of their own match.

    The oldest match wins when there is more than one, so the result does not
    depend on the order the rows came back in.
    """
    wanted_name = normalise_name(full_name)
    if not wanted_name:
        return None

    wanted_date = parse_birth_date(birth_date)
    wanted_year = birth_year
    if wanted_year is not None:
        try:
            wanted_year = int(wanted_year)
        except (TypeError, ValueError):
            wanted_year = None
    if wanted_date is not None:
        wanted_year = wanted_date.year

    excluded = {pk for pk in exclude_ids if pk is not None}

    candidates = Person.objects.filter(tree=tree).exclude(pk__in=excluded)
    matches = []
    for person in candidates:
        if normalise_name(person.full_name) != wanted_name:
            continue

        person_date = _birth_date_of(person)
        person_year = _birth_year_of(person)

        if wanted_date is not None:
            # Both sides know a birth date, so the dates have to match.
            if person_date != wanted_date:
                continue
        else:
            # No birth date on the new person. The existing person may have
            # one, and then they cannot be the same person unless the years
            # agree as well.
            if person_date is not None:
                if wanted_year is None or person_date.year != wanted_year:
                    continue
            else:
                # Neither side has a birth date, so the years are compared
                # instead. Two people with no year at all are not the same
                # person: there is nothing to tell them apart.
                if wanted_year is None or person_year is None:
                    continue
                if person_year != wanted_year:
                    continue

        matches.append(person)

    if not matches:
        return None

    # The oldest match wins, so the same tree always gives the same answer.
    matches.sort(key=lambda p: (p.birth_year if p.birth_year is not None else 10**9, p.pk))
    return matches[0]
