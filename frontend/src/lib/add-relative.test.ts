/**
 * Tests for the rules of the "add a relative" flows.
 *
 * The rules live outside the panel so they can be checked without a
 * browser.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  CHILD_OPTIONS,
  describePerson,
  partnerCandidates,
  partnersOf,
  UNKNOWN_FATHER_NAME,
  UNKNOWN_MOTHER_NAME,
} from "./add-relative";
import type { Marriage, Person } from "./types";

let nextId = 1;

function person(fullName: string, extra: Partial<Person> = {}): Person {
  const id = nextId++;
  return {
    id,
    full_name: fullName,
    nickname: "",
    gender: "U",
    birth_year: null,
    death_year: null,
    birth_date: null,
    death_date: null,
    birth_precision: "unknown",
    death_precision: "unknown",
    birth_label: "",
    death_label: "",
    birthplace: "",
    residence: "",
    photo: null,
    bio: "",
    is_collapsed: false,
    ...extra,
  };
}

function marriage(a: number, b: number): Marriage {
  return {
    id: nextId++,
    person_a: a,
    person_b: b,
    type: "marriage",
    start_year: null,
    end_year: null,
    place: "",
  };
}

test("the partners of a person are found in the marriages", () => {
  const a = person("A");
  const b = person("B");
  const c = person("C");
  const marriages = [marriage(a.id, b.id), marriage(a.id, c.id)];

  assert.deepEqual(partnersOf(a.id, marriages), [b.id, c.id]);
  assert.deepEqual(partnersOf(b.id, marriages), [a.id]);
  assert.deepEqual(partnersOf(c.id, marriages), [a.id]);
});

test("a person with no partners has none", () => {
  const a = person("A");
  const b = person("B");

  assert.deepEqual(partnersOf(a.id, [marriage(b.id, b.id + 100)]), []);
});

test("the person themselves is never a candidate partner", () => {
  const anchor = person("Anchor");
  const spouse = person("Spouse");
  const other = person("Other");
  const marriages = [marriage(anchor.id, spouse.id)];

  const candidates = partnerCandidates(anchor, [anchor, spouse, other], marriages);

  assert.ok(
    !candidates.some((p) => p.id === anchor.id),
    "the anchor is not in the list",
  );
  assert.ok(
    !candidates.some((p) => p.id === spouse.id),
    "the existing partner is not in the list",
  );
  assert.ok(
    candidates.some((p) => p.id === other.id),
    "somebody else is in the list",
  );
});

test("a person is shown with their birth year", () => {
  const withYear = person("With Year", { birth_year: 1950 });
  const withoutYear = person("Without Year");

  assert.equal(describePerson(withYear), "With Year (1950)");
  assert.equal(describePerson(withoutYear), "Without Year");
});

test("the child options cover the ways a child can be added", () => {
  const ids = CHILD_OPTIONS.map((option) => option.id);
  assert.deepEqual(ids, [
    "with_partner",
    "on_own",
    "with_other",
    "unknown_other",
  ]);
  for (const option of CHILD_OPTIONS) {
    assert.ok(option.label.length > 0, "the option has a label");
    assert.ok(option.hint.length > 0, "the option explains itself");
  }
});

test("the placeholder names are the ones the app uses", () => {
  assert.equal(UNKNOWN_FATHER_NAME, "Unknown father");
  assert.equal(UNKNOWN_MOTHER_NAME, "Unknown mother");
});
