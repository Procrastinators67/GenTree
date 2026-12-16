/**
 * Layout geometry tests that check the connectors actually look right.
 *
 * These are the tests that catch the "scrambled tree" problem: connectors that
 * cross each other, connectors that run through a card, and cards that
 * overlap.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { computeLayout, NODE_HEIGHT } from "./layout";
import type { Marriage, Person, Relationship } from "./types";

let nextId = 1;

function person(fullName: string, birthYear: number | null = null): Person {
  return {
    id: nextId++,
    full_name: fullName,
    nickname: "",
    gender: "U",
    birth_year: birthYear,
    death_year: null,
    birth_date: null,
    death_date: null,
    birth_precision: birthYear === null ? "unknown" : "year",
    death_precision: "unknown",
    birth_label: birthYear === null ? "" : String(birthYear),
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

const CANVAS = { width: 1600, height: 1000 };

/** A point on a connector. */
interface Pt {
  x: number;
  y: number;
}

/**
 * Splits a connector's points into the straight segments between them.
 *
 * A connector is one polyline with several bends. Each bend is a corner, and
 * a corner is where two segments meet.
 */
function segments(points: Pt[]): Array<[Pt, Pt]> {
  const result: Array<[Pt, Pt]> = [];
  for (let i = 1; i < points.length; i += 1) {
    result.push([points[i - 1], points[i]]);
  }
  return result;
}

/** True when two axis-aligned segments cross each other. */
function segmentsCross(
  a: [Pt, Pt],
  b: [Pt, Pt],
): boolean {
  const [a1, a2] = a;
  const [b1, b2] = b;

  const aVertical = a1.x === a2.x;
  const bVertical = b1.x === b2.x;

  // Two parallel segments never cross.
  if (aVertical === bVertical) return false;

  const vertical = aVertical ? a : b;
  const horizontal = aVertical ? b : a;
  const vx = vertical[0].x;
  const vy1 = Math.min(vertical[0].y, vertical[1].y);
  const vy2 = Math.max(vertical[0].y, vertical[1].y);
  const hx1 = Math.min(horizontal[0].x, horizontal[1].x);
  const hx2 = Math.max(horizontal[0].x, horizontal[1].x);
  const hy = horizontal[0].y;

  // Touching at an endpoint is a shared corner, not a crossing.
  const touching =
    (vx === hx1 || vx === hx2) && (vy1 === hy || vy2 === hy);
  if (touching) return false;

  return vx > hx1 && vx < hx2 && hy > vy1 && hy < vy2;
}

/** True when a segment passes through the interior of a card. */
function segmentHitsCard(
  segment: [Pt, Pt],
  card: { x: number; y: number; width: number; height: number },
): boolean {
  const [p1, p2] = segment;
  const left = card.x;
  const right = card.x + card.width;
  const top = card.y;
  const bottom = card.y + card.height;

  // A horizontal segment crosses the card if it is inside the card's height
  // and its span reaches into the card's width.
  if (p1.y === p2.y) {
    const y = p1.y;
    if (y <= top || y >= bottom) return false;
    const spanX = Math.min(p1.x, p2.x);
    const spanX2 = Math.max(p1.x, p2.x);
    return spanX2 > left && spanX < right;
  }

  // A vertical segment crosses the card if it is inside the card's width and
  // its span reaches into the card's height.
  const x = p1.x;
  if (x <= left || x >= right) return false;
  const spanY = Math.min(p1.y, p2.y);
  const spanY2 = Math.max(p1.y, p2.y);
  return spanY2 > top && spanY < bottom;
}

/**
 * Builds a family with eight people: two grandparents, two parents, and four
 * children, plus a second branch with its own family.
 */
function buildEightPersonTree() {
  const grandfather = person("Md. Akhtaruzzaman Mollah", 1900);
  const grandmother = person("Menwarun Nassa", 1905);
  const father = person("Md. Maniruzzaman Bera", 1930);
  const mother = person("Rokeya Begum", 1932);
  const uncle = person("Md. Abdul Karim", 1931);
  const aunt = person("Sahera Khatun", 1934);
  const child1 = person("Md. Sohel Mia", 1955);
  const child2 = person("Nasima Akter", 1958);
  const child3 = person("Md. Rafiqul Islam", 1960);
  const child4 = person("Mehedi Hasan", 1962);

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
  ];

  const marriages = [
    marriage(grandfather.id, grandmother.id),
    marriage(father.id, mother.id),
    marriage(uncle.id, aunt.id),
  ];

  return { people, relationships, marriages };
}

test("the eight person tree produces one connector per family", () => {
  const { people, relationships, marriages } = buildEightPersonTree();
  const result = computeLayout({
    mode: "topdown",
    people,
    relationships,
    marriages,
    width: CANVAS.width,
    height: CANVAS.height,
  });

  const familyEdges = result.edges.filter((e) => e.kind === "family");
  assert.equal(familyEdges.length, 2, "two families, two connectors");
  assert.equal(result.edges.filter((e) => e.kind === "marriage").length, 3);
});

test("no two connectors cross each other", () => {
  const { people, relationships, marriages } = buildEightPersonTree();
  const result = computeLayout({
    mode: "topdown",
    people,
    relationships,
    marriages,
    width: CANVAS.width,
    height: CANVAS.height,
  });

  const familyEdges = result.edges.filter((e) => e.kind === "family");

  for (let i = 0; i < familyEdges.length; i += 1) {
    for (let j = i + 1; j < familyEdges.length; j += 1) {
      const a = familyEdges[i].paths!;
      const b = familyEdges[j].paths!;
      for (const sa of a.flatMap(segments)) {
        for (const sb of b.flatMap(segments)) {
          assert.ok(
            !segmentsCross(sa, sb),
            `two connectors cross: ${JSON.stringify(sa)} against ${JSON.stringify(sb)}`,
          );
        }
      }
    }
  }
});

test("no connector runs through a card", () => {
  const { people, relationships, marriages } = buildEightPersonTree();
  const result = computeLayout({
    mode: "topdown",
    people,
    relationships,
    marriages,
    width: CANVAS.width,
    height: CANVAS.height,
  });

  const cards = result.nodes.map((n) => ({
    x: n.x,
    y: n.y,
    width: n.width,
    height: NODE_HEIGHT,
  }));

  for (const edge of result.edges.filter((e) => e.kind === "family")) {
    for (const stroke of edge.paths!) {
      for (const segment of segments(stroke)) {
        for (const card of cards) {
          // The stub that ends at the top of its own child is allowed to touch
          // that card. It stops at the card's edge, so it never enters it.
          assert.ok(
            !segmentHitsCard(segment, card),
            `a connector runs through a card: ${JSON.stringify(segment)} hits ${JSON.stringify(card)}`,
          );
        }
      }
    }
  }
});

test("the children of a family are all on the same row", () => {
  const { people, relationships, marriages } = buildEightPersonTree();
  const result = computeLayout({
    mode: "topdown",
    people,
    relationships,
    marriages,
    width: CANVAS.width,
    height: CANVAS.height,
  });

  const childIds = people.slice(6).map((p) => p.id);
  const childNodes = result.nodes.filter((n) => childIds.includes(n.id));
  const rows = new Set(childNodes.map((n) => n.y));
  assert.equal(rows.size, 1, "the four children share one row");
});

test("each generation is strictly below the one above it", () => {
  const { people, relationships, marriages } = buildEightPersonTree();
  const result = computeLayout({
    mode: "topdown",
    people,
    relationships,
    marriages,
    width: CANVAS.width,
    height: CANVAS.height,
  });

  const byDepth = new Map<number, number[]>();
  for (const node of result.nodes) {
    const ys = byDepth.get(node.depth) ?? [];
    ys.push(node.y);
    byDepth.set(node.depth, ys);
  }

  const depths = [...byDepth.keys()].sort((a, b) => a - b);
  for (let i = 1; i < depths.length; i += 1) {
    const upper = Math.max(...byDepth.get(depths[i - 1])!);
    const lower = Math.min(...byDepth.get(depths[i])!);
    assert.ok(lower > upper, `generation ${depths[i]} must be below ${depths[i - 1]}`);
  }
});

test("every card is inside the drawing bounds", () => {
  const { people, relationships, marriages } = buildEightPersonTree();
  const result = computeLayout({
    mode: "topdown",
    people,
    relationships,
    marriages,
    width: CANVAS.width,
    height: CANVAS.height,
  });

  for (const node of result.nodes) {
    assert.ok(node.x >= 0, `${node.person.full_name} starts left of the canvas`);
    assert.ok(
      node.x + node.width <= result.bounds.maxX + 0.5,
      `${node.person.full_name} runs past the right edge of the bounds`,
    );
  }
});

test("a wide family of eight children still draws one clean connector", () => {
  // The "parasol" problem: eight children used to produce eight separate
  // lines fanning out from two parents.
  const father = person("Father");
  const mother = person("Mother");
  const children = Array.from({ length: 8 }, (_, i) =>
    person(`Child Number ${i + 1}`, 1950 + i),
  );

  const relationships = children.flatMap((child) => [
    rel(father.id, child.id),
    rel(mother.id, child.id),
  ]);

  const result = computeLayout({
    mode: "topdown",
    people: [father, mother, ...children],
    relationships,
    marriages: [marriage(father.id, mother.id)],
    width: CANVAS.width,
    height: CANVAS.height,
  });

  const familyEdges = result.edges.filter((e) => e.kind === "family");
  assert.equal(familyEdges.length, 1, "one family, one connector");

  // The connector has a descent, a bus, and a stub for each child.
  const strokes = familyEdges[0].paths!;
  assert.equal(strokes.length, 10, "a descent, a bus and eight stubs");

  // The bus reaches from the first child to the last.
  const childXs = result.nodes
    .filter((n) => children.some((c) => c.id === n.id))
    .map((n) => n.x + n.width / 2);
  const bus = strokes[1];
  assert.equal(bus.length, 2, "the bus is a horizontal run");
  assert.equal(bus[0].y, bus[1].y, "the bus is horizontal");
  assert.equal(
    Math.min(...bus.map((p) => p.x)),
    Math.min(...childXs),
    "the bus starts at the leftmost child",
  );
  assert.equal(
    Math.max(...bus.map((p) => p.x)),
    Math.max(...childXs),
    "the bus ends at the rightmost child",
  );
});

test("the bus sits between the parents and the children", () => {
  const { people, relationships, marriages } = buildEightPersonTree();
  const result = computeLayout({
    mode: "topdown",
    people,
    relationships,
    marriages,
    width: CANVAS.width,
    height: CANVAS.height,
  });

  const familyEdges = result.edges.filter((e) => e.kind === "family");
  const parentNodes = result.nodes.filter((n) => n.depth === 0);
  const parentBottom = Math.max(...parentNodes.map((n) => n.y + NODE_HEIGHT));
  const childNodes = result.nodes.filter((n) => n.depth === 2);
  const childTop = Math.min(...childNodes.map((n) => n.y));

  for (const edge of familyEdges) {
    const bus = edge.paths![1];
    assert.ok(bus, "the connector has a bus");
    assert.ok(bus[0].y > parentBottom, "the bus is below the parents");
    assert.ok(bus[0].y < childTop, "the bus is above the children");
  }
});
