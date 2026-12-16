/**
 * Layout stability tests.
 *
 * Adding or removing a person has to leave the tree in a good shape every
 * time: no card on top of another card, no connector drawn across a card,
 * and the same result every time the same change is made.
 *
 * These tests cover the case that used to break: a person who is added as a
 * parent has a wide card — "Unknown father" is wider than the narrowest
 * card — and the tree used to be laid out on a fixed slot, so the wide card
 * landed on top of its neighbour.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { computeRelativesTreeLayout } from "./relatives-tree-adapter";
import {
  MAX_NODE_WIDTH,
  MIN_NODE_WIDTH,
  computeLayout,
  nodeWidthFor,
} from "./layout";
import type { Marriage, Person, Relationship } from "./types";

let nextId = 1;

function person(
  fullName: string,
  extra: Partial<Person> = {},
): Person {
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

/** The height of a card. */
const CARD_HEIGHT = 96;

/** The card widths of a set of people, as the adapter wants them. */
function widthsFor(people: Person[]): Map<number, number> {
  return new Map(people.map((p) => [p.id, nodeWidthFor(p)]));
}

/** Two cards that are on top of each other. */
function overlappingCards(
  people: Person[],
  positions: Map<number, { x: number; y: number }>,
): string[] {
  const problems: string[] = [];
  const placed = people
    .map((p) => ({ p, pos: positions.get(p.id) }))
    .filter((entry): entry is { p: Person; pos: { x: number; y: number } } =>
      entry.pos !== undefined,
    );

  for (let i = 0; i < placed.length; i += 1) {
    for (let j = i + 1; j < placed.length; j += 1) {
      const a = placed[i];
      const b = placed[j];
      const aWidth = nodeWidthFor(a.p);
      const bWidth = nodeWidthFor(b.p);
      const overlapX = a.pos.x < b.pos.x + bWidth && b.pos.x < a.pos.x + aWidth;
      const overlapY =
        a.pos.y < b.pos.y + CARD_HEIGHT && b.pos.y < a.pos.y + CARD_HEIGHT;
      if (overlapX && overlapY) {
        problems.push(
          `${a.p.full_name} and ${b.p.full_name} are on top of each other`,
        );
      }
    }
  }

  return problems;
}

/** A connector that is drawn across a card it does not belong to. */
function connectorsCrossingCards(
  people: Person[],
  positions: Map<number, { x: number; y: number }>,
  edges: Array<{
    id: string;
    source: number;
    target: number;
    paths: Array<Array<{ x: number; y: number }>>;
  }>,
): string[] {
  const problems: string[] = [];

  for (const edge of edges) {
    for (const stroke of edge.paths ?? []) {
      for (let i = 0; i < stroke.length - 1; i += 1) {
        const p1 = stroke[i];
        const p2 = stroke[i + 1];
        // Only the horizontal and vertical strokes can cross a card.
        if (p1.x !== p2.x && p1.y !== p2.y) continue;

        for (const p of people) {
          const pos = positions.get(p.id);
          if (!pos) continue;
          if (p.id === edge.source || p.id === edge.target) continue;

          const width = nodeWidthFor(p);
          const insideX =
            p1.x === p2.x
              ? pos.x < p1.x && p1.x < pos.x + width
              : pos.x < p2.x && p2.x < pos.x + width;
          const insideY =
            p1.y === p2.y
              ? pos.y < p1.y && p1.y < pos.y + CARD_HEIGHT
              : pos.y < p2.y && p2.y < pos.y + CARD_HEIGHT;

          if (insideX && insideY) {
            problems.push(`the connector ${edge.id} crosses ${p.full_name}`);
          }
        }
      }
    }
  }

  return problems;
}

/** The names of the parents that are added as a pair. */
const FATHER_NAME = "Unknown father";
const MOTHER_NAME = "Unknown mother";

test("adding a father and a mother does not put their cards on top of each other", () => {
  const anchor = person("Anchor", { gender: "M" });
  const spouse = person("Spouse", { gender: "F" });
  const child = person("Child");

  const father = person(FATHER_NAME, { gender: "M" });
  const mother = person(MOTHER_NAME, { gender: "F" });

  const people = [anchor, spouse, child, father, mother];
  const relationships = [
    rel(anchor.id, child.id),
    rel(spouse.id, child.id),
    rel(father.id, anchor.id),
    rel(mother.id, anchor.id),
  ];
  const marriages = [
    marriage(anchor.id, spouse.id),
    marriage(father.id, mother.id),
  ];

  const { positions, edges } = computeRelativesTreeLayout({
    people,
    relationships,
    marriages,
    focusId: null,
    cardWidths: widthsFor(people),
  });

  assert.deepEqual(
    overlappingCards(people, positions),
    [],
    "no two cards are on top of each other",
  );
  assert.deepEqual(
    connectorsCrossingCards(people, positions, edges),
    [],
    "no connector is drawn across a card",
  );
});

test("a couple whose names are long does not have its cards on top of each other", () => {
  const husband = person("Bartholomew Fitzgerald-Montgomery", { gender: "M" });
  const wife = person("Anastasia Konstantinopolous", { gender: "F" });
  const people = [husband, wife];

  const { positions } = computeRelativesTreeLayout({
    people,
    relationships: [],
    marriages: [marriage(husband.id, wife.id)],
    focusId: null,
    cardWidths: widthsFor(people),
  });

  assert.deepEqual(
    overlappingCards(people, positions),
    [],
    "no two cards are on top of each other",
  );
});

test("a card is wide enough for the name it will be given", () => {
  // A person whose name is not filled in yet still gets a card, and the
  // card has to be wide enough for the placeholder name.
  const width = nodeWidthFor({ full_name: "" });
  assert.ok(
    width >= nodeWidthFor({ full_name: MOTHER_NAME }),
    "an empty name reserves at least as much room as the placeholder name",
  );
  assert.ok(
    width >= nodeWidthFor({ full_name: FATHER_NAME }),
    "an empty name reserves at least as much room as the placeholder name",
  );
  assert.ok(width >= MIN_NODE_WIDTH);
  assert.ok(width <= MAX_NODE_WIDTH);
});

test("people with no birth year do not land on top of each other", () => {
  const people = [
    person("No Year A"),
    person("No Year B"),
    person("No Year C"),
    person("Has Year", { birth_year: 1950 }),
  ];

  const result = computeLayout({
    mode: "timeline",
    people,
    relationships: [],
    marriages: [],
    width: 1200,
    height: 800,
  });

  assert.deepEqual(
    overlappingCards(people, new Map(result.nodes.map((n) => [n.id, { x: n.x, y: n.y }]))),
    [],
    "no two cards are on top of each other",
  );
});

test("two people born in the same year do not land on top of each other", () => {
  const people = [
    person("First", { birth_year: 1950 }),
    person("Second", { birth_year: 1950 }),
  ];

  const result = computeLayout({
    mode: "timeline",
    people,
    relationships: [],
    marriages: [],
    width: 1200,
    height: 800,
  });

  assert.deepEqual(
    overlappingCards(people, new Map(result.nodes.map((n) => [n.id, { x: n.x, y: n.y }]))),
    [],
    "no two cards are on top of each other",
  );
});

test("the same tree is laid out the same way every time", () => {
  const anchor = person("Anchor", { gender: "M" });
  const spouse = person("Spouse", { gender: "F" });
  const child = person("Child");
  const father = person(FATHER_NAME, { gender: "M" });
  const mother = person(MOTHER_NAME, { gender: "F" });

  const people = [anchor, spouse, child, father, mother];
  const relationships = [
    rel(anchor.id, child.id),
    rel(spouse.id, child.id),
    rel(father.id, anchor.id),
    rel(mother.id, anchor.id),
  ];
  const marriages = [
    marriage(anchor.id, spouse.id),
    marriage(father.id, mother.id),
  ];

  const args = {
    people,
    relationships,
    marriages,
    focusId: null,
    cardWidths: widthsFor(people),
  };

  const first = computeRelativesTreeLayout(args);
  const second = computeRelativesTreeLayout(args);

  assert.deepEqual(
    [...first.positions.entries()].sort(),
    [...second.positions.entries()].sort(),
    "the same tree gives the same positions",
  );
  assert.deepEqual(
    first.edges.map((e) => e.id),
    second.edges.map((e) => e.id),
    "the same tree gives the same edges",
  );
});

test("adding a parent keeps the tree free of overlaps", () => {
  const anchor = person("Anchor", { gender: "M" });
  const spouse = person("Spouse", { gender: "F" });
  const child = person("Child");

  const before = computeRelativesTreeLayout({
    people: [anchor, spouse, child],
    relationships: [rel(anchor.id, child.id), rel(spouse.id, child.id)],
    marriages: [marriage(anchor.id, spouse.id)],
    focusId: null,
    cardWidths: widthsFor([anchor, spouse, child]),
  });

  assert.deepEqual(overlappingCards([anchor, spouse, child], before.positions), []);

  const father = person(FATHER_NAME, { gender: "M" });
  const mother = person(MOTHER_NAME, { gender: "F" });
  const people = [anchor, spouse, child, father, mother];

  const after = computeRelativesTreeLayout({
    people,
    relationships: [
      rel(anchor.id, child.id),
      rel(spouse.id, child.id),
      rel(father.id, anchor.id),
      rel(mother.id, anchor.id),
    ],
    marriages: [
      marriage(anchor.id, spouse.id),
      marriage(father.id, mother.id),
    ],
    focusId: null,
    cardWidths: widthsFor(people),
  });

  assert.deepEqual(
    overlappingCards(people, after.positions),
    [],
    "no two cards are on top of each other after the parents are added",
  );
  assert.deepEqual(
    connectorsCrossingCards(people, after.positions, after.edges),
    [],
    "no connector is drawn across a card after the parents are added",
  );
});

test("the parents are drawn above the person they are the parents of", () => {
  const anchor = person("Anchor", { gender: "M" });
  const father = person(FATHER_NAME, { gender: "M" });
  const mother = person(MOTHER_NAME, { gender: "F" });
  const people = [anchor, father, mother];

  const { positions } = computeRelativesTreeLayout({
    people,
    relationships: [rel(father.id, anchor.id), rel(mother.id, anchor.id)],
    marriages: [marriage(father.id, mother.id)],
    focusId: null,
    cardWidths: widthsFor(people),
  });

  const anchorPos = positions.get(anchor.id)!;
  const fatherPos = positions.get(father.id)!;
  const motherPos = positions.get(mother.id)!;

  assert.ok(
    fatherPos.y < anchorPos.y,
    "the father is drawn above the person",
  );
  assert.ok(
    motherPos.y < anchorPos.y,
    "the mother is drawn above the person",
  );
  assert.ok(
    Math.abs(fatherPos.y - motherPos.y) < 1,
    "the two parents are drawn in the same row",
  );
});
