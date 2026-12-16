/**
 * The "add a relative" flows of the family tree.
 *
 * The profile panel offers several ways of adding somebody, and each one
 * needs a little bit of its own behaviour, so the rules live here rather
 * than in the panel itself:
 *
 *  - adding a parent adds a father and a mother at once, because a person
 *    usually has two parents and the tree is drawn with one bus for the
 *    couple;
 *  - adding a partner asks first whether the partner is somebody who is
 *    already in the tree or a new person;
 *  - adding a child asks which of the known ways of having a child applies,
 *    because each of them links the child to a different pair of people.
 */
import type { Marriage, Person } from "./types";

/**
 * The names given to the parents that are added as a pair.
 *
 * The names are obvious on purpose: the user fills the details in later by
 * clicking the card and using Edit.
 */
export const UNKNOWN_FATHER_NAME = "Unknown father";
export const UNKNOWN_MOTHER_NAME = "Unknown mother";

/**
 * The ways a child can be added.
 *
 * Each option says which people the child is linked to, so the family bus
 * is drawn from the right couple.
 */
export type ChildOption =
  /** The child of the person and their partner. */
  | "with_partner"
  /** The child of the person alone. */
  | "on_own"
  /** The child of the person and somebody else. */
  | "with_other"
  /** The child of a couple the person is part of, without naming the other. */
  | "unknown_other";

export interface ChildOptionInfo {
  id: ChildOption;
  label: string;
  /** What the option does, shown under the label. */
  hint: string;
}

/**
 * The options for adding a child.
 *
 * The options that need more than the person are only offered when they
 * can be carried out: a child can only be added to a partner who is
 * already known.
 */
export const CHILD_OPTIONS: readonly ChildOptionInfo[] = [
  {
    id: "with_partner",
    label: "Child with partner",
    hint: "Link the child to this person and their partner.",
  },
  {
    id: "on_own",
    label: "Child on their own",
    hint: "Link the child to this person only.",
  },
  {
    id: "with_other",
    label: "Child with someone else",
    hint: "Pick the other parent, so the child hangs from that couple.",
  },
  {
    id: "unknown_other",
    label: "Child, other parent unknown",
    hint: "Add a placeholder for the other parent.",
  },
];

/**
 * The people a person is married to.
 *
 * A person may have more than one partner, and each partnership is its own
 * family, so they are kept in the order they were recorded.
 */
export function partnersOf(personId: number, marriages: Marriage[]): number[] {
  const partners: number[] = [];
  for (const marriage of marriages) {
    if (marriage.person_a === personId) {
      if (!partners.includes(marriage.person_b)) partners.push(marriage.person_b);
    } else if (marriage.person_b === personId) {
      if (!partners.includes(marriage.person_a)) partners.push(marriage.person_a);
    }
  }
  return partners;
}

/**
 * The people who are married to each other, as the pairs of their ids.
 */
export function coupleKey(a: number, b: number): string {
  return [a, b].sort((x, y) => x - y).join("-");
}

/**
 * The name a person is shown with, and the year they were born.
 *
 * The year is shown next to the name so that two people with the same name
 * can be told apart.
 */
export function describePerson(person: Person): string {
  const year = person.birth_year ?? null;
  return year === null ? person.full_name : `${person.full_name} (${year})`;
}

/**
 * The people who can be picked as a partner.
 *
 * The person themselves is never in the list, and neither is anybody they
 * are already married to.
 */
export function partnerCandidates(
  anchor: Person,
  people: Person[],
  marriages: Marriage[],
): Person[] {
  const already = new Set(partnersOf(anchor.id, marriages));
  return people
    .filter((person) => person.id !== anchor.id && !already.has(person.id))
    .sort((a, b) => a.full_name.localeCompare(b.full_name));
}
