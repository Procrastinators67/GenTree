"""Enforce that a child is never born before ANY ancestor.

Migration 0003 enforced the rule for a single parent/child pair only: a child
born before their direct parent was rejected, but a child born before their
grandparent was allowed. This migration extends the rule to the whole chain.

A child may not be born before any of their ancestors, and a parent may not be
born after any of their descendants.

The check spans several rows of two tables, which a plain CHECK constraint
cannot express, so a trigger is used. The trigger walks the relationship graph
with a recursive CTE. The graph can contain a cycle, because nothing stops one
from being written, so the walk records the path it has taken and refuses to
revisit anybody on it. A cycle therefore cannot make the trigger loop.

The trigger fires when:

* a relationship row is inserted or updated, and
* a person's birth year or birth date changes, because that can turn a
  previously valid link into an impossible one.

The function and trigger names are the ones from migration 0003, so the
existing triggers are replaced rather than duplicated.
"""
from django.db import migrations

# The statements are applied one at a time. Neon closes the connection when a
# single statement runs for too long, so the DDL is kept in small pieces.

# The recursive walk over the ancestors of a person.
#
# The walk follows the parent links upward. The path array holds the chain
# walked so far. A parent that is already on the path is a cycle, and the walk
# stops there, so a cycle cannot make the trigger loop.
#
# The seed row is a parent/child link, passed in as the first two parameters.
# The relationship trigger seeds it with the link that is being written, because
# the trigger fires BEFORE the row is written and the walk would otherwise
# never see it. The person trigger seeds it from the person's own stored
# links, because there is no new link in that case.
#
# The walk is a plain SQL statement that takes its values as parameters, so it
# can be run with EXECUTE from the trigger function.
ANCESTORS_SQL = """
WITH RECURSIVE ancestors AS (
    SELECT %s::bigint AS person_id,
           %s::bigint AS ancestor_id,
           ARRAY[%s::bigint, %s::bigint] AS path
    UNION ALL
    SELECT a.person_id,
           r.parent_id,
           a.path || r.parent_id
      FROM ancestors a
      JOIN family_relationship r ON r.child_id = a.ancestor_id
     WHERE NOT (r.parent_id = ANY(a.path))
)
SELECT a.ancestor_id,
       COALESCE(EXTRACT(YEAR FROM anc.birth_date), anc.birth_year)
           AS ancestor_year,
       anc.full_name AS ancestor_name
  FROM ancestors a
  JOIN family_person anc ON anc.id = a.ancestor_id
 WHERE COALESCE(EXTRACT(YEAR FROM anc.birth_date), anc.birth_year) IS NOT NULL
   AND %s < COALESCE(EXTRACT(YEAR FROM anc.birth_date), anc.birth_year)
"""

# The recursive walk over the descendants of a person.
DESCENDANTS_SQL = """
WITH RECURSIVE descendants AS (
    SELECT %s::bigint AS person_id,
           %s::bigint AS descendant_id,
           ARRAY[%s::bigint, %s::bigint] AS path
    UNION ALL
    SELECT d.person_id,
           r.child_id,
           d.path || r.child_id
      FROM descendants d
      JOIN family_relationship r ON r.parent_id = d.descendant_id
     WHERE NOT (r.child_id = ANY(d.path))
)
SELECT d.descendant_id,
       COALESCE(EXTRACT(YEAR FROM descendant.birth_date),
                descendant.birth_year) AS descendant_year,
       descendant.full_name AS descendant_name
  FROM descendants d
  JOIN family_person descendant ON descendant.id = d.descendant_id
 WHERE COALESCE(EXTRACT(YEAR FROM descendant.birth_date),
                 descendant.birth_year) IS NOT NULL
   AND %s > COALESCE(EXTRACT(YEAR FROM descendant.birth_date),
                     descendant.birth_year)
"""

# The same two walks, but seeded from the rows that are already stored.
#
# These are used by the person trigger. A person can have several parents and
# several children, so the seed is every stored link that touches the person
# rather than a single link. There is no new link in that case, so the walks
# start from the stored rows.
PERSON_ANCESTORS_SQL = """
WITH RECURSIVE ancestors AS (
    SELECT r.child_id AS person_id,
           r.parent_id AS ancestor_id,
           ARRAY[r.child_id, r.parent_id] AS path
      FROM family_relationship r
     WHERE r.child_id = %s
    UNION ALL
    SELECT a.person_id,
           r.parent_id,
           a.path || r.parent_id
      FROM ancestors a
      JOIN family_relationship r ON r.child_id = a.ancestor_id
     WHERE NOT (r.parent_id = ANY(a.path))
)
SELECT a.ancestor_id,
       COALESCE(EXTRACT(YEAR FROM anc.birth_date), anc.birth_year)
           AS ancestor_year,
       anc.full_name AS ancestor_name
  FROM ancestors a
  JOIN family_person anc ON anc.id = a.ancestor_id
 WHERE COALESCE(EXTRACT(YEAR FROM anc.birth_date), anc.birth_year) IS NOT NULL
   AND %s < COALESCE(EXTRACT(YEAR FROM anc.birth_date), anc.birth_year)
"""

PERSON_DESCENDANTS_SQL = """
WITH RECURSIVE descendants AS (
    SELECT r.parent_id AS person_id,
           r.child_id AS descendant_id,
           ARRAY[r.parent_id, r.child_id] AS path
      FROM family_relationship r
     WHERE r.parent_id = %s
    UNION ALL
    SELECT d.person_id,
           r.child_id,
           d.path || r.child_id
      FROM descendants d
      JOIN family_relationship r ON r.parent_id = d.descendant_id
     WHERE NOT (r.child_id = ANY(d.path))
)
SELECT d.descendant_id,
       COALESCE(EXTRACT(YEAR FROM descendant.birth_date),
                descendant.birth_year) AS descendant_year,
       descendant.full_name AS descendant_name
  FROM descendants d
  JOIN family_person descendant ON descendant.id = d.descendant_id
 WHERE COALESCE(EXTRACT(YEAR FROM descendant.birth_date),
                 descendant.birth_year) IS NOT NULL
   AND %s > COALESCE(EXTRACT(YEAR FROM descendant.birth_date),
                      descendant.birth_year)
"""

# The check for a relationship row: the child must not be born before any of
# the child's ancestors, and the parent must not be born after any of the
# parent's descendants.
RELATIONSHIP_FUNCTION = """
CREATE OR REPLACE FUNCTION family_check_child_born_after_parent()
RETURNS trigger AS $$
DECLARE
    bad_link record;
    child_year integer;
    parent_year integer;
BEGIN
    IF (TG_OP = 'UPDATE' AND NEW.parent_id = OLD.parent_id
            AND NEW.child_id = OLD.child_id) THEN
        RETURN NEW;
    END IF;

    -- The birth date wins when it is known, otherwise the approximate year.
    SELECT COALESCE(EXTRACT(YEAR FROM c.birth_date), c.birth_year)
      INTO child_year
      FROM family_person c
     WHERE c.id = NEW.child_id;

    SELECT COALESCE(EXTRACT(YEAR FROM p.birth_date), p.birth_year)
      INTO parent_year
      FROM family_person p
     WHERE p.id = NEW.parent_id;

    -- The child must not be born before any of the child's ancestors.
    --
    -- The walk is seeded with the link that is being written, because this
    -- trigger runs BEFORE the row exists and the walk would otherwise not
    -- see the link being checked.
    IF child_year IS NOT NULL THEN
        FOR bad_link IN EXECUTE format(
            $query$
            """ + ANCESTORS_SQL + """
            $query$, NEW.child_id, NEW.parent_id,
                     NEW.child_id, NEW.parent_id, child_year)
        LOOP
            RAISE EXCEPTION
                'child (%) cannot be born before ancestor % (%)',
                child_year, bad_link.ancestor_name, bad_link.ancestor_year
                USING ERRCODE = 'check_violation';
        END LOOP;
    END IF;

    -- The parent must not be born after any of the parent's descendants.
    --
    -- The walk is seeded with the link that is being written, for the same
    -- reason as the ancestor walk above.
    IF parent_year IS NOT NULL THEN
        FOR bad_link IN EXECUTE format(
            $query$
            """ + DESCENDANTS_SQL + """
            $query$, NEW.parent_id, NEW.child_id,
                     NEW.parent_id, NEW.child_id, parent_year)
        LOOP
            RAISE EXCEPTION
                'parent (%) cannot be born after descendant % (%)',
                parent_year, bad_link.descendant_name, bad_link.descendant_year
                USING ERRCODE = 'check_violation';
        END LOOP;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
"""

RELATIONSHIP_TRIGGER = """
CREATE TRIGGER family_relationship_birth_order
BEFORE INSERT OR UPDATE ON family_relationship
FOR EACH ROW EXECUTE FUNCTION family_check_child_born_after_parent();
"""

# The check for a person's own birth year: the new year must not put the
# person before any of their ancestors, and must not put them after any of
# their descendants.
#
# The person's own year is substituted for the stored one, because the row
# still holds the old year at this point.
PERSON_FUNCTION = """
CREATE OR REPLACE FUNCTION family_check_person_birth_order()
RETURNS trigger AS $$
DECLARE
    bad_link record;
    new_year integer;
BEGIN
    -- The birth date wins when it is known, otherwise the approximate year.
    new_year := COALESCE(EXTRACT(YEAR FROM NEW.birth_date), NEW.birth_year);
    IF new_year IS NULL THEN
        RETURN NEW;
    END IF;

    -- The person must not be born before any of their ancestors.
    --
    -- The walk is seeded from the links that are already stored, because
    -- there is no new link in this trigger.
    FOR bad_link IN EXECUTE format(
        $query$
        """ + PERSON_ANCESTORS_SQL + """
        $query$, NEW.id, new_year)
    LOOP
        RAISE EXCEPTION
            'person (%) cannot be born before ancestor % (%)',
            new_year, bad_link.ancestor_name, bad_link.ancestor_year
            USING ERRCODE = 'check_violation';
    END LOOP;

    -- The person must not be born after any of their descendants.
    FOR bad_link IN EXECUTE format(
        $query$
        """ + PERSON_DESCENDANTS_SQL + """
        $query$, NEW.id, new_year)
    LOOP
        RAISE EXCEPTION
            'person (%) cannot be born after descendant % (%)',
            new_year, bad_link.descendant_name, bad_link.descendant_year
            USING ERRCODE = 'check_violation';
    END LOOP;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
"""

PERSON_TRIGGER = """
CREATE TRIGGER family_person_birth_order
BEFORE UPDATE OF birth_year, birth_date ON family_person
FOR EACH ROW EXECUTE FUNCTION family_check_person_birth_order();
"""

DROP_TRIGGER_RELATIONSHIP = (
    "DROP TRIGGER IF EXISTS family_relationship_birth_order ON family_relationship;"
)
DROP_TRIGGER_PERSON = "DROP TRIGGER IF EXISTS family_person_birth_order ON family_person;"
DROP_FUNCTION_RELATIONSHIP = (
    "DROP FUNCTION IF EXISTS family_check_child_born_after_parent();"
)
DROP_FUNCTION_PERSON = "DROP FUNCTION IF EXISTS family_check_person_birth_order();"


class Migration(migrations.Migration):

    dependencies = [
        ("family", "0003_birth_order_trigger"),
    ]

    operations = [
        # The triggers from migration 0003 are dropped first, because they
        # carry the same names as the ones below. Dropping a trigger also
        # removes the function it called, so both functions are recreated.
        migrations.RunSQL(
            sql=DROP_TRIGGER_RELATIONSHIP,
            reverse_sql=migrations.RunSQL.noop,
        ),
        migrations.RunSQL(
            sql=DROP_TRIGGER_PERSON,
            reverse_sql=migrations.RunSQL.noop,
        ),
        migrations.RunSQL(
            sql=RELATIONSHIP_FUNCTION,
            reverse_sql=DROP_FUNCTION_RELATIONSHIP,
        ),
        migrations.RunSQL(
            sql=RELATIONSHIP_TRIGGER,
            reverse_sql=DROP_TRIGGER_RELATIONSHIP,
        ),
        migrations.RunSQL(
            sql=PERSON_FUNCTION,
            reverse_sql=DROP_FUNCTION_PERSON,
        ),
        migrations.RunSQL(
            sql=PERSON_TRIGGER,
            reverse_sql=DROP_TRIGGER_PERSON,
        ),
    ]
