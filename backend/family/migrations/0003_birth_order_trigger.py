"""Enforce that a child is never born before their parent.

A child born before its parent is impossible, so the rule is enforced in the
database as well as in the API. The check spans two tables, which a plain
CHECK constraint cannot express, so a trigger is used.

The trigger fires when:

* a relationship row is inserted or updated, and
* a person's birth year or birth date changes, because that can turn a
  previously valid link into an impossible one.
"""
from django.db import migrations

# The statements are applied one at a time. Neon closes the connection when a
# single statement runs for too long, so the DDL is kept in small pieces.
RELATIONSHIP_FUNCTION = """
CREATE OR REPLACE FUNCTION family_check_child_born_after_parent()
RETURNS trigger AS $$
DECLARE
    parent_year integer;
    child_year integer;
    parent_name text;
    child_name text;
BEGIN
    IF (TG_OP = 'UPDATE' AND NEW.parent_id = OLD.parent_id
            AND NEW.child_id = OLD.child_id) THEN
        RETURN NEW;
    END IF;

    -- The birth date wins when it is known, otherwise the approximate year.
    SELECT COALESCE(EXTRACT(YEAR FROM p.birth_date), p.birth_year),
           p.full_name
      INTO parent_year, parent_name
      FROM family_person p
     WHERE p.id = NEW.parent_id;

    SELECT COALESCE(EXTRACT(YEAR FROM c.birth_date), c.birth_year),
           c.full_name
      INTO child_year, child_name
      FROM family_person c
     WHERE c.id = NEW.child_id;

    IF parent_year IS NULL OR child_year IS NULL THEN
        RETURN NEW;
    END IF;

    IF child_year < parent_year THEN
        RAISE EXCEPTION
            'child % (%) cannot be born before parent % (%)',
            child_name, child_year, parent_name, parent_year
            USING ERRCODE = 'check_violation';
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

    -- The person's own birth year changed, so every link they take part in
    -- must still be possible with the new year. The row still holds the old
    -- year at this point, so the new value is substituted here.
    FOR bad_link IN
        SELECT CASE WHEN r.parent_id = NEW.id THEN new_year
                    ELSE COALESCE(EXTRACT(YEAR FROM p.birth_date), p.birth_year)
               END AS parent_year,
               CASE WHEN r.child_id = NEW.id THEN new_year
                    ELSE COALESCE(EXTRACT(YEAR FROM c.birth_date), c.birth_year)
               END AS child_year,
               p.full_name AS parent_name,
               c.full_name AS child_name
          FROM family_relationship r
          JOIN family_person p ON p.id = r.parent_id
          JOIN family_person c ON c.id = r.child_id
         WHERE (r.parent_id = NEW.id OR r.child_id = NEW.id)
    LOOP
        IF bad_link.parent_year IS NOT NULL AND bad_link.child_year IS NOT NULL
           AND bad_link.child_year < bad_link.parent_year THEN
            RAISE EXCEPTION
                'child % (%) cannot be born before parent % (%)',
                bad_link.child_name, bad_link.child_year,
                bad_link.parent_name, bad_link.parent_year
                USING ERRCODE = 'check_violation';
        END IF;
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
        ("family", "0002_alter_lifeevent_precision_and_more"),
    ]

    operations = [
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
