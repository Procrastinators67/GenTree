/**
 * A mock family used by the layout checks.
 *
 * It has the awkward shapes that break tree drawings: long names, a couple
 * that married in, several children, a second branch, a remarriage and
 * unknown birth dates.
 */
import type { Marriage, Person, Relationship } from "./types";

export interface MockFamily {
  people: Person[];
  relationships: Relationship[];
  marriages: Marriage[];
}

let nextId = 1000;

export function resetMockIds(): void {
  nextId = 1000;
}

function person(
  fullName: string,
  birthYear: number | null,
  birthMonth: number | null = null,
  birthDay: number | null = null,
): Person {
  const precision =
    birthYear === null
      ? "unknown"
      : birthMonth === null
        ? "year"
        : birthDay === null
          ? "month"
          : "exact";

  let birthLabel = "";
  if (birthYear !== null) {
    const month = birthMonth === null ? null : String(birthMonth).padStart(2, "0");
    const day = birthDay === null ? null : String(birthDay).padStart(2, "0");
    birthLabel = [yearOf(birthYear), month, day].filter(Boolean).join("-");
  }

  return {
    id: nextId++,
    full_name: fullName,
    nickname: "",
    gender: "U",
    birth_year: birthYear,
    death_year: null,
    birth_date: null,
    death_date: null,
    birth_precision: precision,
    death_precision: "unknown",
    birth_label: birthLabel,
    death_label: "",
    birthplace: "",
    residence: "",
    photo: null,
    bio: "",
    is_collapsed: false,
  };
}

function yearOf(year: number): string {
  return String(year);
}

function rel(parent: number, child: number): Relationship {
  return {
    id: nextId++,
    parent,
    child,
    type: "biological",
    start_year: null,
    end_year: null,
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

/**
 * Builds the mock family.
 *
 * The shape is:
 *
 *   generation 0     grandfather + grandmother
 *   generation 1     father + mother, uncle + aunt
 *   generation 2     four children of father and mother
 *   generation 3     one grandchild
 */
export function buildMockFamily(): MockFamily {
  resetMockIds();

  const grandfather = person("Md. Akhtaruzzaman Mollah", 1900, 3, 14);
  const grandmother = person("Menwarun Nassa", 1905, 11, 2);
  const father = person("Md. Maniruzzaman Bera", 1930, 7, 21);
  const mother = person("Rokeya Begum", 1932, 1, 9);
  const uncle = person("Md. Abdul Karim", 1931, 9);
  const aunt = person("Sahera Khatun", 1934, 4, 18);
  const child1 = person("Md. Sohel Mia", 1955, 5, 5);
  const child2 = person("Nasima Akter", 1958, 2, 19);
  const child3 = person("Md. Rafiqul Islam", 1960, 8, 1);
  const child4 = person("Mehedi Hasan", 1962, 12, 25);
  const grandchild = person("Sharmin Akter", 1985, 6, 11);

  const people = [
    grandfather,
    grandmother,
    father,
    mother,
    uncle,
    aunt,
    child1,
    child2,
    child3,
    child4,
    grandchild,
  ];

  const relationships = [
    rel(grandfather.id, father.id),
    rel(grandfather.id, mother.id),
    rel(grandfather.id, uncle.id),
    rel(grandfather.id, aunt.id),
    rel(father.id, child1.id),
    rel(mother.id, child1.id),
    rel(father.id, child2.id),
    rel(mother.id, child2.id),
    rel(father.id, child3.id),
    rel(mother.id, child3.id),
    rel(father.id, child4.id),
    rel(mother.id, child4.id),
    rel(child1.id, grandchild.id),
  ];

  const marriages = [
    marriage(grandfather.id, grandmother.id),
    marriage(father.id, mother.id),
    marriage(uncle.id, aunt.id),
  ];

  return { people, relationships, marriages };
}

/**
 * Builds a family where one parent remarried, so there are two families for
 * the same person.
 */
export function buildRemarriageFamily(): MockFamily {
  resetMockIds();

  const father = person("Abdur Rahman", 1950);
  const firstWife = person("Fatema Khatun", 1952);
  const secondWife = person("Zahera Sultana", 1958);
  const child1 = person("Imran Hossain", 1975);
  const child2 = person("Tanvir Ahmed", 1980);
  const child3 = person("Sadia Islam", 1985);

  const people = [father, firstWife, secondWife, child1, child2, child3];

  const relationships = [
    rel(father.id, child1.id),
    rel(firstWife.id, child1.id),
    rel(father.id, child2.id),
    rel(secondWife.id, child2.id),
    rel(father.id, child3.id),
    rel(secondWife.id, child3.id),
  ];

  const marriages = [
    marriage(father.id, firstWife.id),
    marriage(father.id, secondWife.id),
  ];

  return { people, relationships, marriages };
}
