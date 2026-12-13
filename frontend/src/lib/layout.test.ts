/**
 * Layout engine tests. Run with: npx tsx --test src/lib/layout.test.ts
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  applyCollapsed,
  assignDepths,
  buildAdjacency,
  computeFocusScope,
  computeLayout,
  findRoots,
} from "./layout";
import type { Marriage, Person, Relationship } from "./types";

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

function rel(parent: number, child: number, type: Relationship["type"] = "biological"): Relationship {
  return { id: nextId++, parent, child, type, start_year: null, end_year: null };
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

const CANVAS = { width: 1200, height: 800 };

test("buildAdjacency links parents and children", () => {
  const p1 = person("A");
  const p2 = person("B");
  const p3 = person("C");
  const { parents, children } = buildAdjacency([rel(p1.id, p2.id), rel(p1.id, p3.id)]);
  assert.deepEqual(parents.get(p2.id), [p1.id]);
  assert.deepEqual(children.get(p1.id), [p2.id, p3.id]);
});

test("findRoots returns people with no parents", () => {
  const root = person("Root");
  const child = person("Child");
  const relationships = [rel(root.id, child.id)];
  assert.deepEqual(findRoots([root, child], relationships), [root.id]);
});

test("assignDepths measures generations from roots", () => {
  const a = person("A");
  const b = person("B");
  const c = person("C");
  const relationships = [rel(a.id, b.id), rel(b.id, c.id)];
  const depths = assignDepths([a, b, c], relationships);
  assert.equal(depths.get(a.id), 0);
  assert.equal(depths.get(b.id), 1);
  assert.equal(depths.get(c.id), 2);
});

test("assignDepths handles a DAG where a child has two parents", () => {
  const a = person("A");
  const b = person("B");
  const c = person("C");
  // C has both A and B as parents.
  const relationships = [rel(a.id, c.id), rel(b.id, c.id)];
  const depths = assignDepths([a, b, c], relationships);
  assert.equal(depths.get(a.id), 0);
  assert.equal(depths.get(b.id), 0);
  assert.equal(depths.get(c.id), 1);
});

test("assignDepths does not loop forever on a cycle", () => {
  const a = person("A");
  const b = person("B");
  const relationships = [rel(a.id, b.id), rel(b.id, a.id)];
  const depths = assignDepths([a, b], relationships);
  assert.ok(depths.has(a.id));
  assert.ok(depths.has(b.id));
});

test("topdown layout places parents above children", () => {
  const a = person("A");
  const b = person("B");
  const people = [a, b];
  const relationships = [rel(a.id, b.id)];
  const result = computeLayout({
    mode: "topdown",
    people,
    relationships,
    marriages: [],
    width: CANVAS.width,
    height: CANVAS.height,
  });

  const nodeA = result.nodes.find((n) => n.id === a.id)!;
  const nodeB = result.nodes.find((n) => n.id === b.id)!;
  assert.ok(nodeB.y > nodeA.y, "child should be below the parent");
});

test("topdown layout creates edges for parent-child and marriages", () => {
  const a = person("A");
  const b = person("B");
  const result = computeLayout({
    mode: "topdown",
    people: [a, b],
    relationships: [rel(a.id, b.id)],
    marriages: [marriage(a.id, b.id)],
    width: CANVAS.width,
    height: CANVAS.height,
  });

  assert.equal(result.edges.filter((e) => e.kind === "parent").length, 1);
  assert.equal(result.edges.filter((e) => e.kind === "marriage").length, 1);
});

test("topdown layout keeps siblings apart so nodes do not overlap", () => {
  const parent = person("Parent");
  const c1 = person("Child1");
  const c2 = person("Child2");
  const people = [parent, c1, c2];
  const relationships = [rel(parent.id, c1.id), rel(parent.id, c2.id)];
  const result = computeLayout({
    mode: "topdown",
    people,
    relationships,
    marriages: [],
    width: CANVAS.width,
    height: CANVAS.height,
  });

  const n1 = result.nodes.find((n) => n.id === c1.id)!;
  const n2 = result.nodes.find((n) => n.id === c2.id)!;
  assert.ok(Math.abs(n1.x - n2.x) >= 100, "siblings should be spaced apart");
});

test("layout scales down for very large trees", () => {
  const people: Person[] = [];
  const relationships: Relationship[] = [];
  const root = person("Root");
  people.push(root);
  let previous = root.id;
  for (let i = 0; i < 60; i += 1) {
    const child = person(`Gen${i}`);
    people.push(child);
    relationships.push(rel(previous, child.id));
    previous = child.id;
  }

  const result = computeLayout({
    mode: "topdown",
    people,
    relationships,
    marriages: [],
    width: CANVAS.width,
    height: CANVAS.height,
  });
  assert.ok(result.suggestedZoom < 1, "large trees should zoom out");
  assert.equal(result.nodes.length, 61);
});

test("radial layout centres the focus person at the origin", () => {
  const focus = person("Focus");
  const child = person("Child");
  const result = computeLayout({
    mode: "radial",
    focusId: focus.id,
    people: [focus, child],
    relationships: [rel(focus.id, child.id)],
    marriages: [],
    width: CANVAS.width,
    height: CANVAS.height,
  });

  const focusNode = result.nodes.find((n) => n.id === focus.id)!;
  const childNode = result.nodes.find((n) => n.id === child.id)!;
  const focusCentreX = focusNode.x + 90;
  const focusCentreY = focusNode.y + 48;
  const childCentreX = childNode.x + 90;
  const childCentreY = childNode.y + 48;
  const dx = focusCentreX - childCentreX;
  const dy = focusCentreY - childCentreY;
  assert.ok(Math.abs(dx) > 10 || Math.abs(dy) > 10, "child should be off-centre");
});

test("radial layout places descendants on outer rings", () => {
  const focus = person("Focus");
  const child = person("Child");
  const grandchild = person("Grandchild");
  const result = computeLayout({
    mode: "radial",
    focusId: focus.id,
    people: [focus, child, grandchild],
    relationships: [rel(focus.id, child.id), rel(child.id, grandchild.id)],
    marriages: [],
    width: CANVAS.width,
    height: CANVAS.height,
  });

  const childNode = result.nodes.find((n) => n.id === child.id)!;
  const grandNode = result.nodes.find((n) => n.id === grandchild.id)!;
  const childR = Math.hypot(childNode.x, childNode.y);
  const grandR = Math.hypot(grandNode.x, grandNode.y);
  assert.ok(grandR > childR, "grandchild should be on a larger ring");
});

test("timeline layout orders people by birth year", () => {
  const older = person("Older", { birth_year: 1900 });
  const younger = person("Younger", { birth_year: 1950 });
  const result = computeLayout({
    mode: "timeline",
    people: [older, younger],
    relationships: [],
    marriages: [],
    width: CANVAS.width,
    height: CANVAS.height,
  });

  const olderNode = result.nodes.find((n) => n.id === older.id)!;
  const youngerNode = result.nodes.find((n) => n.id === younger.id)!;
  assert.ok(olderNode.x < youngerNode.x, "older person should be further left");
});

test("timeline layout handles people without birth years", () => {
  const a = person("A");
  const b = person("B");
  const result = computeLayout({
    mode: "timeline",
    people: [a, b],
    relationships: [],
    marriages: [],
    width: CANVAS.width,
    height: CANVAS.height,
  });
  assert.equal(result.nodes.length, 2);
  assert.ok(result.nodes[0].x !== result.nodes[1].x, "nodes should be spaced");
});

test("computeFocusScope includes ancestors, descendants and spouses", () => {
  const gp = person("GP");
  const parent = person("Parent");
  const me = person("Me");
  const child = person("Child");
  const spouse = person("Spouse");
  const relationships = [
    rel(gp.id, parent.id),
    rel(parent.id, me.id),
    rel(me.id, child.id),
  ];
  const marriages = [marriage(me.id, spouse.id)];

  const scope = computeFocusScope(me.id, relationships, marriages, 2, 2);
  assert.ok(scope.has(me.id));
  assert.ok(scope.has(parent.id));
  assert.ok(scope.has(gp.id));
  assert.ok(scope.has(child.id));
  assert.ok(scope.has(spouse.id), "spouse should be included");
});

test("computeFocusScope respects the generation limits", () => {
  const gp = person("GP");
  const parent = person("Parent");
  const me = person("Me");
  const relationships = [rel(gp.id, parent.id), rel(parent.id, me.id)];
  const scope = computeFocusScope(me.id, relationships, [], 1, 1);
  assert.ok(scope.has(parent.id));
  assert.ok(!scope.has(gp.id), "grandparent is beyond one generation up");
});

test("applyCollapsed hides descendants of collapsed people", () => {
  const parent = person("Parent", { is_collapsed: true });
  const child = person("Child");
  const grandchild = person("Grandchild");
  const relationships = [rel(parent.id, child.id), rel(child.id, grandchild.id)];
  const hidden = applyCollapsed([parent, child, grandchild], relationships);
  assert.ok(hidden.has(child.id));
  assert.ok(hidden.has(grandchild.id));
  assert.ok(!hidden.has(parent.id));
});

test("applyCollapsed hides nothing when nobody is collapsed", () => {
  const a = person("A");
  const b = person("B");
  const hidden = applyCollapsed([a, b], [rel(a.id, b.id)]);
  assert.equal(hidden.size, 0);
});

test("empty graph produces an empty layout", () => {
  const result = computeLayout({
    mode: "topdown",
    people: [],
    relationships: [],
    marriages: [],
    width: CANVAS.width,
    height: CANVAS.height,
  });
  assert.equal(result.nodes.length, 0);
  assert.equal(result.edges.length, 0);
  assert.equal(result.suggestedZoom, 1);
});

test("layout edges omit people that are filtered out", () => {
  const a = person("A");
  const b = person("B");
  const c = person("C");
  const result = computeLayout({
    mode: "topdown",
    people: [a, b], // c excluded
    relationships: [rel(a.id, b.id), rel(b.id, c.id)],
    marriages: [],
    width: CANVAS.width,
    height: CANVAS.height,
  });
  assert.ok(result.edges.every((e) => e.source !== c.id && e.target !== c.id));
});
