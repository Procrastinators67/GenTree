/**
 * Family connector geometry tests.
 *
 * A family draws ONE connector: a descent from the couple, a horizontal bus,
 * and a stub into each child's card. These tests check the shape of that
 * connector, because it is what stops the lines of neighbouring families from
 * crossing.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  buildFamilies,
  familyPolylines,
  LANE_CLEARANCE,
  placeFamilies,
  staggerLanes,
  type ConnectorNode,
} from "./family-connectors";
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

/** Builds a card at a known position. */
function card(id: number, x: number, y: number, width = 120, height = 96): ConnectorNode {
  return { id, x, y, width, height };
}

test("a couple with children makes one family", () => {
  const father = person("Father");
  const mother = person("Mother");
  const child1 = person("Child One");
  const child2 = person("Child Two");

  const families = buildFamilies(
    [father, mother, child1, child2],
    [rel(father.id, child1.id), rel(mother.id, child1.id), rel(father.id, child2.id), rel(mother.id, child2.id)],
    [marriage(father.id, mother.id)],
  );

  assert.equal(families.length, 1, "one couple is one family");
  assert.deepEqual(families[0].parents.sort(), [father.id, mother.id].sort());
  assert.deepEqual(families[0].children.sort(), [child1.id, child2.id].sort());
});

test("a parent with two partners has two families", () => {
  // Remarriage: the same person is a parent in two different families. Each
  // child is linked to both parents of the partnership they belong to.
  const father = person("Father");
  const wife1 = person("First Wife");
  const wife2 = person("Second Wife");
  const child1 = person("Child One");
  const child2 = person("Child Two");

  const families = buildFamilies(
    [father, wife1, wife2, child1, child2],
    [
      rel(father.id, child1.id),
      rel(wife1.id, child1.id),
      rel(father.id, child2.id),
      rel(wife2.id, child2.id),
    ],
    [marriage(father.id, wife1.id), marriage(father.id, wife2.id)],
  );

  assert.equal(families.length, 2, "each partnership is its own family");

  const withChild1 = families.find((f) => f.children.includes(child1.id))!;
  const withChild2 = families.find((f) => f.children.includes(child2.id))!;
  assert.ok(withChild1, "the first child is in a family");
  assert.ok(withChild2, "the second child is in a family");
  assert.notEqual(
    withChild1.parents.join(","),
    withChild2.parents.join(","),
    "the children are in different families",
  );
  assert.ok(withChild1.parents.includes(wife1.id), "the first family includes the first wife");
  assert.ok(withChild2.parents.includes(wife2.id), "the second family includes the second wife");
  assert.equal(withChild1.children.length, 1, "each family has one child");
  assert.equal(withChild2.children.length, 1, "each family has one child");
});

test("a child with two parents is listed once in the family", () => {
  const father = person("Father");
  const mother = person("Mother");
  const child = person("Child");

  const families = buildFamilies(
    [father, mother, child],
    [rel(father.id, child.id), rel(mother.id, child.id)],
    [marriage(father.id, mother.id)],
  );

  assert.equal(families.length, 1);
  assert.equal(families[0].children.length, 1, "the child is not repeated");
});

test("the descent leaves from the middle of the parents", () => {
  const father = person("Father");
  const mother = person("Mother");
  const child = person("Child");

  const nodes = new Map<number, ConnectorNode>([
    [father.id, card(father.id, 0, 0, 100)],
    [mother.id, card(mother.id, 140, 0, 100)],
    [child.id, card(child.id, 20, 200, 100)],
  ]);

  const families = buildFamilies(
    [father, mother, child],
    [rel(father.id, child.id), rel(mother.id, child.id)],
    [marriage(father.id, mother.id)],
  );

  const placed = placeFamilies(families, nodes, 200, 60);
  assert.equal(placed.length, 1);

  // Father centre is 50, mother centre is 190; the midpoint is 120.
  assert.ok(
    Math.abs(placed[0].originX - 120) < 0.5,
    `the descent starts between the parents: ${placed[0].originX}`,
  );
  assert.equal(placed[0].originY, 96, "the descent leaves the bottom of the parents");
});

test("the bus spans the children and sits above them", () => {
  const father = person("Father");
  const mother = person("Mother");
  const child1 = person("Child One");
  const child2 = person("Child Two");
  const child3 = person("Child Three");

  const nodes = new Map<number, ConnectorNode>([
    [father.id, card(father.id, 0, 0, 100)],
    [mother.id, card(mother.id, 140, 0, 100)],
    [child1.id, card(child1.id, 0, 200, 100)],
    [child2.id, card(child2.id, 150, 200, 100)],
    [child3.id, card(child3.id, 300, 200, 100)],
  ]);

  const families = buildFamilies(
    [father, mother, child1, child2, child3],
    [
      rel(father.id, child1.id),
      rel(father.id, child2.id),
      rel(father.id, child3.id),
    ],
    [marriage(father.id, mother.id)],
  );

  const placed = placeFamilies(families, nodes, 200, 60);
  const family = placed[0];

  // The bus covers every child, so the stub into each child lands on it.
  assert.ok(family.busLeft <= 50, `the bus reaches the first child: ${family.busLeft}`);
  assert.ok(family.busRight >= 350, `the bus reaches the last child: ${family.busRight}`);
  // The bus also reaches back to the couple, so the descent lands on it
  // instead of stopping in mid-air.
  assert.ok(
    family.busLeft <= family.originX && family.busRight >= family.originX,
    `the bus covers the descent: ${family.busLeft}..${family.busRight} at ${family.originX}`,
  );
  assert.ok(family.laneY < 200, "the bus is above the children");
  assert.ok(family.laneY > 96, "the bus is below the parents");
});

test("the connector draws a descent, a bus and a stub per child", () => {
  const father = person("Father");
  const mother = person("Mother");
  const child1 = person("Child One");
  const child2 = person("Child Two");

  const nodes = new Map<number, ConnectorNode>([
    [father.id, card(father.id, 0, 0, 100)],
    [mother.id, card(mother.id, 140, 0, 100)],
    [child1.id, card(child1.id, 0, 200, 100)],
    [child2.id, card(child2.id, 200, 200, 100)],
  ]);

  const families = buildFamilies(
    [father, mother, child1, child2],
    [rel(father.id, child1.id), rel(father.id, child2.id)],
    [marriage(father.id, mother.id)],
  );

  const placed = placeFamilies(families, nodes, 200, 60);
  const lines = familyPolylines(placed[0], nodes);

  // descent + bus + one stub per child
  assert.equal(lines.length, 4, "descent, bus, and two stubs");

  // The descent is vertical.
  const descent = lines[0];
  assert.equal(descent.length, 2);
  assert.equal(descent[0].x, descent[1].x, "the descent is a vertical line");

  // The bus is horizontal.
  const bus = lines[1];
  assert.equal(bus.length, 2);
  assert.equal(bus[0].y, bus[1].y, "the bus is a horizontal line");
  assert.ok(bus[1].x > bus[0].x, "the bus runs left to right");

  // Each stub drops straight into the top of its child's card.
  for (const stub of lines.slice(2)) {
    assert.equal(stub.length, 2);
    assert.equal(stub[0].x, stub[1].x, "the stub is a vertical line");
  }
});

test("a stub ends exactly at the top of its child's card", () => {
  const father = person("Father");
  const child = person("Child");

  const nodes = new Map<number, ConnectorNode>([
    [father.id, card(father.id, 0, 0, 100)],
    [child.id, card(child.id, 40, 200, 100)],
  ]);

  const families = buildFamilies([father, child], [rel(father.id, child.id)], []);
  const placed = placeFamilies(families, nodes, 200, 60);
  const lines = familyPolylines(placed[0], nodes);

  const stub = lines[lines.length - 1];
  const childNode = nodes.get(child.id)!;
  assert.equal(stub[1].y, childNode.y, "the stub reaches the top of the card");
  assert.equal(stub[1].x, childNode.x + childNode.width / 2, "the stub hits the card centre");
});

test("neighbouring families get different lane heights", () => {
  // Two families in the same generation would draw their buses at the same
  // height, and the lines would run into each other.
  const gf = person("Grandfather");
  const gm = person("Grandmother");
  const father = person("Father");
  const fatherWife = person("Father Wife");
  const uncle = person("Uncle");
  const uncleWife = person("Uncle Wife");
  const c1 = person("Child One");
  const c2 = person("Child Two");

  const nodes = new Map<number, ConnectorNode>([
    [gf.id, card(gf.id, 0, 0, 100)],
    [gm.id, card(gm.id, 140, 0, 100)],
    [father.id, card(father.id, 0, 200, 100)],
    [fatherWife.id, card(fatherWife.id, 140, 200, 100)],
    [uncle.id, card(uncle.id, 400, 200, 100)],
    [uncleWife.id, card(uncleWife.id, 540, 200, 100)],
    [c1.id, card(c1.id, 0, 400, 100)],
    [c2.id, card(c2.id, 400, 400, 100)],
  ]);

  const families = buildFamilies(
    [gf, gm, father, fatherWife, uncle, uncleWife, c1, c2],
    [rel(gf.id, father.id), rel(gf.id, uncle.id)],
    [
      marriage(gf.id, gm.id),
      marriage(father.id, fatherWife.id),
      marriage(uncle.id, uncleWife.id),
    ],
  );

  const placed = placeFamilies(families, nodes, 200, 60);
  const staggered = staggerLanes(placed);

  const laneYs = staggered.map((f) => f.laneY);
  assert.equal(new Set(laneYs).size, laneYs.length, "each family gets its own lane height");
});

test("a staggered lane never rises into the parents' cards", () => {
  // Several families in one generation would all want the same lane height,
  // so the lanes are staggered. A lane that rises above the bottom of the
  // parents would be drawn across their cards.
  const people = [
    person("Grandfather"),
    person("Grandmother"),
    person("Father"),
    person("FatherWife"),
    person("Uncle"),
    person("UncleWife"),
    person("ChildA"),
    person("ChildB"),
    person("ChildC"),
  ];
  const gf = people[0];
  const gm = people[1];
  const father = people[2];
  const fatherWife = people[3];
  const uncle = people[4];
  const uncleWife = people[5];
  const childA = people[6];
  const childB = people[7];
  const childC = people[8];

  const nodes = new Map<number, ConnectorNode>([
    [gf.id, card(gf.id, 0, 0, 100)],
    [gm.id, card(gm.id, 110, 0, 100)],
    [father.id, card(father.id, 0, 200, 100)],
    [fatherWife.id, card(fatherWife.id, 110, 200, 100)],
    [uncle.id, card(uncle.id, 400, 200, 100)],
    [uncleWife.id, card(uncleWife.id, 510, 200, 100)],
    [childA.id, card(childA.id, 0, 400, 100)],
    [childB.id, card(childB.id, 110, 400, 100)],
    [childC.id, card(childC.id, 400, 400, 100)],
  ]);

  const families = buildFamilies(
    people,
    [
      rel(gf.id, father.id),
      rel(gf.id, uncle.id),
      rel(father.id, childA.id),
      rel(father.id, childB.id),
      rel(uncle.id, childC.id),
    ],
    [
      marriage(gf.id, gm.id),
      marriage(father.id, fatherWife.id),
      marriage(uncle.id, uncleWife.id),
    ],
  );

  const placed = placeFamilies(families, nodes, 200, 60);
  const staggered = staggerLanes(placed);

  for (const family of staggered) {
    assert.ok(
      family.laneY >= family.originY + LANE_CLEARANCE,
      `the lane at ${family.laneY} stays below the parents' bottom at ${family.originY}`,
    );
  }
});

test("a child with one recorded parent still hangs from the couple's bus", () => {
  // A and B are married. C records only A as a parent and D records only B.
  // Both children belong to the A-B family, so they share one bus.
  const a = person("A");
  const b = person("B");
  const c = person("C");
  const d = person("D");

  const families = buildFamilies(
    [a, b, c, d],
    [rel(a.id, c.id), rel(b.id, d.id)],
    [marriage(a.id, b.id)],
  );

  assert.equal(families.length, 1, "the couple makes one family");
  assert.deepEqual(families[0].parents.slice().sort((x, y) => x - y), [a.id, b.id]);
  assert.deepEqual(families[0].children.slice().sort((x, y) => x - y), [c.id, d.id]);
});

test("a remarried parent's children hang from one bus, not one per parent", () => {
  // A is married to B and to E. C and D belong to the A-B partnership, so
  // they share a single bus instead of drawing a line per parent.
  const a = person("A");
  const b = person("B");
  const e = person("E");
  const c = person("C");
  const d = person("D");

  const families = buildFamilies(
    [a, b, e, c, d],
    [rel(a.id, c.id), rel(b.id, d.id)],
    [marriage(a.id, b.id), marriage(a.id, e.id)],
  );

  assert.equal(families.length, 1, "the children share one family");
  assert.deepEqual(families[0].parents.slice().sort((x, y) => x - y), [a.id, b.id]);
  assert.deepEqual(families[0].children.slice().sort((x, y) => x - y), [c.id, d.id]);
});

test("each partnership keeps its own bus when the children are split", () => {
  // A is married to B and to E. C is A and B's child and F is A and E's
  // child, so the two partnerships need two separate buses.
  const a = person("A");
  const b = person("B");
  const e = person("E");
  const c = person("C");
  const f = person("F");

  const families = buildFamilies(
    [a, b, e, c, f],
    [rel(a.id, c.id), rel(b.id, c.id), rel(a.id, f.id), rel(e.id, f.id)],
    [marriage(a.id, b.id), marriage(a.id, e.id)],
  );

  assert.equal(families.length, 2, "each partnership has its own family");
  const withChild = families.filter((f) => f.children.length > 0);
  assert.equal(withChild.length, 2);
  const abFamily = withChild.find((f) => f.parents.includes(b.id));
  const aeFamily = withChild.find((f) => f.parents.includes(e.id));
  assert.ok(abFamily && aeFamily, "both partnerships are represented");
  assert.deepEqual(abFamily.children, [c.id]);
  assert.deepEqual(aeFamily.children, [f.id]);
});

test("the bus spans every child of the family", () => {
  const a = person("A");
  const b = person("B");
  const c = person("C");
  const d = person("D");

  const nodes = new Map<number, ConnectorNode>([
    [a.id, card(a.id, 0, 0, 120)],
    [b.id, card(b.id, 130, 0, 120)],
    [c.id, card(c.id, 0, 200, 120)],
    [d.id, card(d.id, 300, 200, 120)],
  ]);

  const families = buildFamilies(
    [a, b, c, d],
    [rel(a.id, c.id), rel(b.id, d.id)],
    [marriage(a.id, b.id)],
  );

  const placed = placeFamilies(families, nodes, 200, 60);
  assert.equal(placed.length, 1);

  const family = placed[0];
  assert.deepEqual(family.children.slice().sort((x, y) => x - y), [c.id, d.id]);

  // The bus has to reach both children, and the stubs have to come down into
  // the top of each child's card.
  const childC = nodes.get(c.id)!;
  const childD = nodes.get(d.id)!;
  assert.ok(
    family.busLeft <= childC.x + childC.width / 2,
    `the bus reaches the first child: ${family.busLeft}`,
  );
  assert.ok(
    family.busRight >= childD.x + childD.width / 2,
    `the bus reaches the last child: ${family.busRight}`,
  );
  // The bus reaches back to the couple, so the descent lands on it.
  assert.ok(
    family.busLeft <= family.originX && family.busRight >= family.originX,
    "the bus covers the descent",
  );

  const lines = familyPolylines(family, nodes);
  const stubs = lines.filter((line) => line[0].x === line[1].x && line[0].y !== line[1].y);
  assert.equal(stubs.length, 3, "one descent and one stub per child");
  for (const stub of stubs) {
    const x = stub[0].x;
    const bottom = stub[1].y;
    const isChildTop =
      (x === childC.x + childC.width / 2 && bottom === childC.y) ||
      (x === childD.x + childD.width / 2 && bottom === childD.y);
    const isDescent = stub[0].y === family.originY;
    assert.ok(isChildTop || isDescent, "every stub ends on a card or at the parents");
  }
});

test("a family with a single parent still draws a connector", () => {
  const parent = person("Parent");
  const child = person("Child");

  const nodes = new Map<number, ConnectorNode>([
    [parent.id, card(parent.id, 0, 0, 100)],
    [child.id, card(child.id, 20, 200, 100)],
  ]);

  const families = buildFamilies([parent, child], [rel(parent.id, child.id)], []);
  const placed = placeFamilies(families, nodes, 200, 60);

  assert.equal(placed.length, 1);
  const lines = familyPolylines(placed[0], nodes);
  assert.equal(lines.length, 3, "descent, bus and one stub");
});

test("a parent link with no child produces no connector", () => {
  const parent = person("Parent");
  const nodes = new Map<number, ConnectorNode>([
    [parent.id, card(parent.id, 0, 0, 100)],
  ]);

  const families = buildFamilies([parent], [], []);
  const placed = placeFamilies(families, nodes, 200, 60);
  assert.equal(placed.length, 0, "there is nothing to connect");
});

test("a second marriage keeps its children off the first marriage's bus", () => {
  // A man with two partners. Each partnership has to keep its own children,
  // otherwise the children of the second marriage are drawn on the bus of the
  // first marriage.
  const man = person("Man");
  const firstWife = person("First Wife");
  const secondWife = person("Second Wife");
  const firstChild = person("First Child");
  const secondChild = person("Second Child");

  const families = buildFamilies(
    [man, firstWife, secondWife, firstChild, secondChild],
    [
      rel(man.id, firstChild.id),
      rel(firstWife.id, firstChild.id),
      rel(man.id, secondChild.id),
      rel(secondWife.id, secondChild.id),
    ],
    [marriage(man.id, firstWife.id), marriage(man.id, secondWife.id)],
  );

  assert.equal(families.length, 2, "two partnerships, two families");

  const withFirst = families.find((f) =>
    f.children.includes(firstChild.id),
  )!;
  const withSecond = families.find((f) =>
    f.children.includes(secondChild.id),
  )!;

  assert.ok(withFirst, "the first partnership has its own family");
  assert.ok(withSecond, "the second partnership has its own family");
  assert.ok(
    !withFirst.children.includes(secondChild.id),
    "the children of the second marriage are not on the first bus",
  );
  assert.ok(
    !withSecond.children.includes(firstChild.id),
    "the children of the first marriage are not on the second bus",
  );
});

test("the bus always reaches the descent and every one of its own children", () => {
  // The bus is never truncated. A bus that stops short of a child leaves a
  // stub floating in mid-air, and a bus that stops short of the descent
  // leaves the descent hanging above nothing.
  const father = person("Father");
  const mother = person("Mother");
  const first = person("First Child");
  const second = person("Second Child");

  const nodes = new Map<number, ConnectorNode>([
    [father.id, card(father.id, 0, 0, 100)],
    [mother.id, card(mother.id, 110, 0, 100)],
    [first.id, card(first.id, 0, 200, 100)],
    [second.id, card(second.id, 400, 200, 100)],
  ]);

  const families = buildFamilies(
    [father, mother, first, second],
    [
      rel(father.id, first.id),
      rel(mother.id, first.id),
      rel(father.id, second.id),
      rel(mother.id, second.id),
    ],
    [marriage(father.id, mother.id)],
  );

  const placed = placeFamilies(families, nodes, 200, 60);
  const staggered = staggerLanes(placed);

  assert.equal(staggered.length, 1);
  const family = staggered[0];

  for (const childId of family.children) {
    const centre = family.childCentres.get(childId);
    assert.ok(centre !== undefined, "the child has a centre");
    assert.ok(
      centre! >= family.busLeft && centre! <= family.busRight,
      `the bus reaches the child at ${centre}`,
    );
  }

  assert.ok(
    family.originX >= family.busLeft && family.originX <= family.busRight,
    "the bus reaches the descent",
  );

  // The descent has to land on the bus.
  const lines = familyPolylines(family, nodes);
  const descent = lines[0];
  assert.equal(descent.length, 2, "the descent is a straight drop");
  assert.equal(descent[0].x, family.originX, "the descent leaves the couple");
  assert.equal(
    descent[1].y,
    family.laneY,
    "the descent lands on the height of the bus",
  );
});
