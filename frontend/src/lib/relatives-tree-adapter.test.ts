/**
 * Connector tests for the relatives-tree adapter.
 *
 * The connectors are the orthogonal buses that join a couple to their
 * children. These tests check the shape of those buses, because a bus that
 * does not land on the cards, or two buses that draw the same stub, are the
 * things that make a family tree unreadable.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  computeRelativesTreeLayout,
  type PersonPosition,
} from "./relatives-tree-adapter";
import type { Marriage, Person, Relationship } from "./types";

let nextId = 1;

function person(name: string, gender: Person["gender"] = "U"): Person {
  return {
    id: nextId++,
    full_name: name,
    nickname: "",
    gender,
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

function marriage(a: number, b: number, type: Marriage["type"] = "marriage"): Marriage {
  return {
    id: nextId++,
    person_a: a,
    person_b: b,
    type,
    start_year: null,
    end_year: null,
    place: "",
  };
}

/** The width every card is given in these tests. */
const CARD_WIDTH = 96;

function widthsFor(people: Person[]): Map<number, number> {
  return new Map(people.map((p) => [p.id, CARD_WIDTH]));
}

/** A stroke that runs from the left card's right edge to the right card's left edge. */
function isMarriageLine(
  stroke: Array<{ x: number; y: number }>,
  a: PersonPosition,
  b: PersonPosition,
): boolean {
  const left = a.x <= b.x ? a : b;
  const right = a.x <= b.x ? b : a;
  const leftEdge = left.x + CARD_WIDTH;
  const rightEdge = right.x;
  return stroke.some((p) => Math.abs(p.x - leftEdge) < 0.01) &&
    stroke.some((p) => Math.abs(p.x - rightEdge) < 0.01);
}

/**
 * The horizontal bus of a family edge.
 *
 * The bus is the one stroke that runs sideways.
 */
function busOf(paths: Array<Array<{ x: number; y: number }>>) {
  const bus = paths.find((s) => s.length === 2 && s[0].y === s[1].y);
  assert.ok(bus, "the family edge has a horizontal bus");
  return {
    y: bus[0].y,
    left: Math.min(bus[0].x, bus[1].x),
    right: Math.max(bus[0].x, bus[1].x),
  };
}

/**
 * The strokes that run down into a child's card.
 *
 * A stub starts on the bus and ends at the top edge of a card.
 */
function stubsOf(paths: Array<Array<{ x: number; y: number }>>) {
  const bus = busOf(paths);
  return paths.filter(
    (s) =>
      s.length === 2 &&
      s[0].x === s[1].x &&
      Math.abs(s[0].y - bus.y) < 0.01 &&
      Math.abs(s[1].y - bus.y) > 0.01,
  );
}

/** The stroke that comes down from the couple onto the bus. */
function descentOf(paths: Array<Array<{ x: number; y: number }>>) {
  const bus = busOf(paths);
  const descent = paths.find(
    (s) =>
      s.length === 2 &&
      s[0].x === s[1].x &&
      Math.abs(s[1].y - bus.y) < 0.01 &&
      Math.abs(s[0].y - bus.y) > 0.01,
  );
  assert.ok(descent, "the family edge has a descent");
  return descent;
}

test("a family draws one bus, with a stub into each child", () => {
  const father = person("Father", "M");
  const mother = person("Mother", "F");
  const childA = person("Child A");
  const childB = person("Child B");

  const { positions, edges } = computeRelativesTreeLayout({
    people: [father, mother, childA, childB],
    relationships: [rel(father.id, childA.id), rel(mother.id, childA.id), rel(father.id, childB.id), rel(mother.id, childB.id)],
    marriages: [marriage(father.id, mother.id)],
    focusId: null,
    cardWidths: widthsFor([father, mother, childA, childB]),
  });

  const family = edges.find((e) => e.kind === "family");
  assert.ok(family, "the couple has a family edge");
  assert.equal(family.id, `family-${father.id}-${mother.id}`);

  const bus = busOf(family.paths);
  const stubs = stubsOf(family.paths);
  assert.equal(stubs.length, 2, "each child has a stub");

  // Every stub starts on the bus and ends at the top edge of a child's card.
  for (const stub of stubs) {
    assert.ok(
      stub[0].x >= bus.left - 0.01 && stub[0].x <= bus.right + 0.01,
      "the stub starts on the bus",
    );
    const child = [childA, childB].find((c) => {
      const pos = positions.get(c.id);
      return pos && Math.abs(pos.y - stub[1].y) < 0.01 && Math.abs(pos.x + CARD_WIDTH / 2 - stub[0].x) < 0.01;
    });
    assert.ok(child, "the stub ends at the top of a child's card");
  }

  // The bus sits above the children, so there is room for the stub.
  for (const child of [childA, childB]) {
    const pos = positions.get(child.id)!;
    assert.ok(bus.y < pos.y, "the bus is above the child's card");
  }

  // The descent comes down from the couple and lands on the bus.
  const descent = descentOf(family.paths);
  assert.ok(Math.abs(descent[0].y - descent[1].y) > 0.01, "the descent is vertical");
  assert.ok(
    descent[0].x >= bus.left - 0.01 && descent[0].x <= bus.right + 0.01,
    "the descent lands on the bus",
  );
});

test("the couple line joins the two cards", () => {
  const husband = person("Husband", "M");
  const wife = person("Wife", "F");

  const { positions, edges } = computeRelativesTreeLayout({
    people: [husband, wife],
    relationships: [],
    marriages: [marriage(husband.id, wife.id)],
    focusId: null,
    cardWidths: widthsFor([husband, wife]),
  });

  const couple = edges.find((e) => e.kind === "marriage");
  assert.ok(couple, "the couple has a marriage edge");
  assert.ok(couple.id.startsWith("mar-"), "the marriage edge keeps its id");
  assert.ok(
    isMarriageLine(
      couple.paths[0],
      positions.get(husband.id)!,
      positions.get(wife.id)!,
    ),
    "the couple line reaches both cards",
  );
});

test("a person with two partners gets a bus for each partnership", () => {
  const husband = person("Husband", "M");
  const wifeOne = person("Wife One", "F");
  const wifeTwo = person("Wife Two", "F");
  const son = person("Son", "M");
  const daughter = person("Daughter", "F");

  const { edges } = computeRelativesTreeLayout({
    people: [husband, wifeOne, wifeTwo, son, daughter],
    relationships: [
      rel(husband.id, son.id),
      rel(wifeOne.id, son.id),
      rel(husband.id, daughter.id),
      rel(wifeTwo.id, daughter.id),
    ],
    marriages: [
      marriage(husband.id, wifeOne.id),
      marriage(husband.id, wifeTwo.id, "divorce"),
    ],
    focusId: null,
    cardWidths: widthsFor([husband, wifeOne, wifeTwo, son, daughter]),
  });

  const familyIds = edges
    .filter((e) => e.kind === "family")
    .map((e) => e.id)
    .sort();
  assert.deepEqual(
    familyIds,
    [
      `family-${husband.id}-${wifeOne.id}`,
      `family-${husband.id}-${wifeTwo.id}`,
    ].sort(),
    "each partnership has its own bus",
  );

  // The divorced partnership keeps its marriage type.
  const divorced = edges.find((e) => e.id.startsWith("mar-") && e.relationshipType === "divorce");
  assert.ok(divorced, "the divorce is kept on the edge");
});

test("a child of a couple hangs from the bus of that couple", () => {
  const father = person("Father", "M");
  const mother = person("Mother", "F");
  const child = person("Child");

  // The child records only the father as a parent.
  const { positions, edges } = computeRelativesTreeLayout({
    people: [father, mother, child],
    relationships: [rel(father.id, child.id)],
    marriages: [marriage(father.id, mother.id)],
    focusId: null,
    cardWidths: widthsFor([father, mother, child]),
  });

  const family = edges.find((e) => e.kind === "family");
  assert.ok(family, "the couple has a family edge");
  assert.equal(stubsOf(family.paths).length, 1, "the child has a stub");

  const pos = positions.get(child.id)!;
  const stub = stubsOf(family.paths)[0];
  assert.equal(stub[1].y, pos.y, "the stub ends at the top of the child's card");
});

test("two groups of people that are not linked are drawn apart", () => {
  const man = person("Man", "M");
  const woman = person("Woman", "F");
  const son = person("Son", "M");
  const other = person("Other", "M");

  const { positions, edges } = computeRelativesTreeLayout({
    people: [man, woman, son, other],
    relationships: [rel(man.id, son.id), rel(woman.id, son.id)],
    marriages: [marriage(man.id, woman.id)],
    focusId: null,
    cardWidths: widthsFor([man, woman, son, other]),
  });

  // Everybody is placed.
  for (const p of [man, woman, son, other]) {
    assert.ok(positions.get(p.id), `${p.full_name} has a position`);
  }

  // The separate person is clear of the family.
  const familyPos = positions.get(man.id)!;
  const otherPos = positions.get(other.id)!;
  assert.ok(
    Math.abs(otherPos.x - familyPos.x) > CARD_WIDTH,
    "the separate person is drawn to one side of the family",
  );

  // Only the couple has a bus; the separate person has none.
  assert.equal(edges.filter((e) => e.kind === "family").length, 1);
});

test("no two edges share an id and no stroke is drawn twice", () => {
  const father = person("Father", "M");
  const mother = person("Mother", "F");
  const stepmother = person("Stepmother", "F");
  const childA = person("Child A");
  const childB = person("Child B");
  const stepchild = person("Stepchild");

  const { edges } = computeRelativesTreeLayout({
    people: [father, mother, stepmother, childA, childB, stepchild],
    relationships: [
      rel(father.id, childA.id),
      rel(mother.id, childA.id),
      rel(father.id, childB.id),
      rel(mother.id, childB.id),
      rel(father.id, stepchild.id),
    ],
    marriages: [
      marriage(father.id, mother.id),
      marriage(father.id, stepmother.id, "divorce"),
    ],
    focusId: null,
    cardWidths: widthsFor([father, mother, stepmother, childA, childB, stepchild]),
  });

  const ids = edges.map((e) => e.id);
  assert.equal(new Set(ids).size, ids.length, "every edge has its own id");

  const strokes = new Set<string>();
  for (const edge of edges) {
    for (const path of edge.paths) {
      const key = path.map((p) => `${p.x},${p.y}`).join(" ");
      assert.ok(!strokes.has(key), `the stroke ${key} is only drawn once`);
      strokes.add(key);
    }
  }
});

test("the focus person is placed and the tree is drawn around them", () => {
  const grandfather = person("Grandfather", "M");
  const grandmother = person("Grandmother", "F");
  const father = person("Father", "M");
  const mother = person("Mother", "F");
  const child = person("Child");

  const people = [grandfather, grandmother, father, mother, child];
  const relationships = [
    rel(grandfather.id, father.id),
    rel(grandmother.id, father.id),
    rel(father.id, child.id),
    rel(mother.id, child.id),
  ];
  const marriages = [
    marriage(grandfather.id, grandmother.id),
    marriage(father.id, mother.id),
  ];

  const { positions, edges } = computeRelativesTreeLayout({
    people,
    relationships,
    marriages,
    focusId: child.id,
    cardWidths: widthsFor(people),
  });

  assert.ok(positions.get(child.id), "the focused person is placed");
  for (const p of people) {
    assert.ok(positions.get(p.id), `${p.full_name} is placed`);
  }
  // The whole family is still joined up.
  assert.equal(edges.filter((e) => e.kind === "family").length, 2);
});

test("a person who is their own parent does not break the tree", () => {
  const person1 = person("Loop", "M");
  const other = person("Other", "F");

  const { positions, edges } = computeRelativesTreeLayout({
    people: [person1, other],
    relationships: [rel(person1.id, person1.id)],
    marriages: [],
    focusId: null,
    cardWidths: widthsFor([person1, other]),
  });

  assert.ok(positions.get(person1.id), "the person is still placed");
  assert.equal(
    edges.filter((e) => e.kind === "family").length,
    0,
    "no bus is drawn for the impossible link",
  );
});

/**
 * The height of a person's card.
 *
 * The card's height decides where the connectors run, so the tests that
 * look for an overlap use it to work out where a card ends.
 */
const CARD_HEIGHT = 96;

/**
 * The card of a person, as it is drawn.
 */
function cardOf(
  positions: Map<number, PersonPosition>,
  widths: Map<number, number>,
  id: number,
) {
  const pos = positions.get(id);
  assert.ok(pos, `person ${id} is placed`);
  return {
    id,
    x: pos.x,
    y: pos.y,
    width: widths.get(id) ?? CARD_WIDTH,
    height: CARD_HEIGHT,
  };
}

/**
 * The cards that are drawn on top of each other.
 */
function overlappingCards(
  positions: Map<number, PersonPosition>,
  widths: Map<number, number>,
  people: Person[],
): string[] {
  const cards = people.map((p) => cardOf(positions, widths, p.id));
  const clashes: string[] = [];

  for (let i = 0; i < cards.length; i++) {
    for (let j = i + 1; j < cards.length; j++) {
      const a = cards[i];
      const b = cards[j];
      if (
        a.x < b.x + b.width &&
        b.x < a.x + a.width &&
        a.y < b.y + b.height &&
        b.y < a.y + a.height
      ) {
        clashes.push(`${a.id} and ${b.id}`);
      }
    }
  }

  return clashes;
}

/**
 * The connectors that run across a card.
 */
function crossings(
  positions: Map<number, PersonPosition>,
  widths: Map<number, number>,
  people: Person[],
  edges: Array<{
    id: string;
    source: number | string;
    target: number | string;
    paths: Array<Array<{ x: number; y: number }>>;
  }>,
): string[] {
  const cards = people.map((p) => cardOf(positions, widths, p.id));
  const hits: string[] = [];

  for (const edge of edges) {
    for (const path of edge.paths) {
      for (let i = 0; i < path.length - 1; i++) {
        const from = path[i];
        const to = path[i + 1];
        const minX = Math.min(from.x, to.x);
        const maxX = Math.max(from.x, to.x);
        const minY = Math.min(from.y, to.y);
        const maxY = Math.max(from.y, to.y);

        for (const card of cards) {
          // The card the stroke belongs to is not a crossing.
          if (String(card.id) === edge.source || String(card.id) === edge.target) {
            continue;
          }
          if (
            maxX > card.x &&
            minX < card.x + card.width &&
            maxY > card.y &&
            minY < card.y + card.height
          ) {
            hits.push(`${edge.id} across ${card.id}`);
          }
        }
      }
    }
  }

  return hits;
}

test("a child with two parent couples is drawn with both couples above it", () => {
  // The tree of the verification run: one child whose parents are two
  // married couples, and a second child with a parent of their own.
  const grandfather = person("George Fitzgerald", "M");
  const grandmother = person("Margaret Callahan", "F");
  const father = person("Bartholomew Fitzgerald-Montgomery", "M");
  const mother = person("Anastasia Konstantinopolous", "F");
  const unknownFather = person("Unknown father", "M");
  const unknownMother = person("Unknown mother", "F");
  const child = person("William Fitzgerald", "M");
  const otherChild = person("Charlotte Fitzgerald", "F");
  const loneFather = person("Henry Ashworth", "M");
  const loneMother = person("Henry Ashwurth", "M");

  const people = [
    grandfather,
    grandmother,
    father,
    mother,
    unknownFather,
    unknownMother,
    child,
    otherChild,
    loneFather,
    loneMother,
  ];

  const relationships = [
    rel(grandfather.id, father.id),
    rel(grandmother.id, father.id),
    rel(father.id, child.id),
    rel(mother.id, child.id),
    rel(father.id, otherChild.id),
    rel(mother.id, otherChild.id),
    rel(unknownFather.id, child.id),
    rel(unknownMother.id, child.id),
    rel(loneFather.id, otherChild.id),
    rel(loneMother.id, otherChild.id),
  ];

  const marriages = [
    marriage(grandfather.id, grandmother.id),
    marriage(father.id, mother.id),
    marriage(unknownFather.id, unknownMother.id),
  ];

  const widths = widthsFor(people);
  const { positions, edges } = computeRelativesTreeLayout({
    people,
    relationships,
    marriages,
    focusId: null,
    cardWidths: widths,
  });

  // Every family of the tree has its own bus.
  const familyIds = edges.filter((e) => e.kind === "family").map((e) => e.id);
  assert.equal(
    familyIds.length,
    5,
    `every family has a bus, got ${familyIds.join(", ")}`,
  );

  // Every marriage has its own line.
  assert.equal(edges.filter((e) => e.kind === "marriage").length, 3);

  // No two cards are drawn on top of each other.
  assert.deepEqual(
    overlappingCards(positions, widths, people),
    [],
    "no two cards overlap",
  );

  // No connector runs across a card.
  assert.deepEqual(crossings(positions, widths, people, edges), []);

  // The two couples of the child share the row of the parents, and the child
  // is in the row below them.
  const fatherRow = positions.get(father.id)!.y;
  const unknownRow = positions.get(unknownFather.id)!.y;
  const childRow = positions.get(child.id)!.y;

  assert.equal(fatherRow, unknownRow, "both couples are in the same row");
  assert.ok(childRow > fatherRow, "the child is in the row below its parents");

  // A couple stays together: the two cards of a marriage are close, while
  // two different couples are further apart.
  const fatherPos = positions.get(father.id)!;
  const motherPos = positions.get(mother.id)!;
  const unknownPos = positions.get(unknownFather.id)!;

  assert.ok(
    Math.abs(fatherPos.x - motherPos.x) < Math.abs(unknownPos.x - fatherPos.x),
    "the cards of a couple are next to each other",
  );
});

test("a lone parent is drawn in the row of the other parents", () => {
  const grandfather = person("Grandfather", "M");
  const grandmother = person("Grandmother", "F");
  const father = person("Father", "M");
  const mother = person("Mother", "F");
  const child = person("Child", "M");
  const loneParent = person("Lone Parent", "F");

  const people = [grandfather, grandmother, father, mother, child, loneParent];

  const relationships = [
    rel(grandfather.id, father.id),
    rel(grandmother.id, father.id),
    rel(father.id, child.id),
    rel(mother.id, child.id),
    rel(loneParent.id, child.id),
  ];

  const marriages = [
    marriage(grandfather.id, grandmother.id),
    marriage(father.id, mother.id),
  ];

  const widths = widthsFor(people);
  const { positions, edges } = computeRelativesTreeLayout({
    people,
    relationships,
    marriages,
    focusId: null,
    cardWidths: widths,
  });

  // The lone parent is a family of its own, and it has a bus.
  assert.equal(edges.filter((e) => e.kind === "family").length, 3);

  assert.deepEqual(overlappingCards(positions, widths, people), []);
  assert.deepEqual(crossings(positions, widths, people, edges), []);

  // The lone parent is in the row of the couple that also parents the child.
  assert.equal(
    positions.get(loneParent.id)!.y,
    positions.get(father.id)!.y,
    "the lone parent is in the row of the other parents",
  );
});

test("the same tree is always laid out the same way", () => {
  const grandfather = person("George Fitzgerald", "M");
  const grandmother = person("Margaret Callahan", "F");
  const father = person("Bartholomew Fitzgerald-Montgomery", "M");
  const mother = person("Anastasia Konstantinopolous", "F");
  const unknownFather = person("Unknown father", "M");
  const unknownMother = person("Unknown mother", "F");
  const child = person("William Fitzgerald", "M");

  const people = [
    grandfather,
    grandmother,
    father,
    mother,
    unknownFather,
    unknownMother,
    child,
  ];

  const relationships = [
    rel(grandfather.id, father.id),
    rel(grandmother.id, father.id),
    rel(father.id, child.id),
    rel(mother.id, child.id),
    rel(unknownFather.id, child.id),
    rel(unknownMother.id, child.id),
  ];

  const marriages = [
    marriage(grandfather.id, grandmother.id),
    marriage(father.id, mother.id),
    marriage(unknownFather.id, unknownMother.id),
  ];

  const widths = widthsFor(people);
  const first = computeRelativesTreeLayout({
    people,
    relationships,
    marriages,
    focusId: null,
    cardWidths: widths,
  });

  const second = computeRelativesTreeLayout({
    people,
    relationships,
    marriages,
    focusId: null,
    cardWidths: widths,
  });

  for (const p of people) {
    assert.deepEqual(
      first.positions.get(p.id),
      second.positions.get(p.id),
      `${p.full_name} is placed the same way twice`,
    );
  }

  assert.deepEqual(
    first.edges.map((e) => e.id),
    second.edges.map((e) => e.id),
    "the same edges are drawn twice",
  );
});
