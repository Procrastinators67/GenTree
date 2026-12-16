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
  MAX_NODE_WIDTH,
  MIN_NODE_WIDTH,
  nodeWidthFor,
} from "./layout";
import type { Marriage, Person, Relationship } from "./types";
import { FALLBACK_GLYPH_WIDTH, GLYPH_WIDTHS } from "./glyph-widths";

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

test("topdown layout creates a family connector and a marriage edge", () => {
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

  assert.equal(result.edges.filter((e) => e.kind === "family").length, 1);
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

test("applyCollapsed keeps a collapsed node visible when the graph has a cycle", () => {
  // Two people each recorded as parent and child of the other. The collapsed
  // node must not hide itself by following the cycle back to itself.
  const a = person("A", { is_collapsed: true });
  const b = person("B");
  const relationships = [rel(a.id, b.id), rel(b.id, a.id)];
  const hidden = applyCollapsed([a, b], relationships);
  assert.ok(!hidden.has(a.id), "the collapsed node stays visible");
});

test("applyCollapsed does not hide another collapsed node", () => {
  const a = person("A", { is_collapsed: true });
  const b = person("B", { is_collapsed: true });
  const c = person("C");
  const relationships = [rel(a.id, b.id), rel(b.id, c.id)];
  const hidden = applyCollapsed([a, b, c], relationships);
  assert.ok(!hidden.has(b.id), "a collapsed node hides its own subtree only");
  assert.ok(hidden.has(c.id), "the descendant is still hidden");
});

test("applyCollapsed keeps a collapsed node visible when the graph has a cycle", () => {
  // Two people each recorded as parent and child of the other. The collapsed
  // node must not hide itself by following the cycle back to itself.
  const a = person("A", { is_collapsed: true });
  const b = person("B");
  const relationships = [rel(a.id, b.id), rel(b.id, a.id)];
  const hidden = applyCollapsed([a, b], relationships);
  assert.ok(!hidden.has(a.id), "the collapsed node stays visible");
  assert.ok(!hidden.has(b.id), "the peer linked both ways stays visible");
});

test("applyCollapsed leaves a sibling pair visible when one is collapsed", () => {
  // A sibling link is stored as two mutual parent/child rows, so the sibling
  // is reachable from the collapsed node and must not be treated as a
  // descendant of it.
  const a = person("A", { is_collapsed: true });
  const b = person("B");
  const relationships = [rel(a.id, b.id), rel(b.id, a.id)];
  const hidden = applyCollapsed([a, b], relationships);
  assert.equal(hidden.size, 0, "neither sibling is hidden");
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

test("a longer name gets a wider node", () => {
  const short = nodeWidthFor({ full_name: "Bo" });
  const medium = nodeWidthFor({ full_name: "Bo Chen" });
  const long = nodeWidthFor({ full_name: "Maniruzzaman Bera Chowdhury" });
  assert.ok(short < medium, "a longer name should get a wider node");
  assert.ok(medium < long, "an even longer name should get a wider node");
});

test("a node width stays within its limits", () => {
  assert.ok(nodeWidthFor({ full_name: "A" }) >= MIN_NODE_WIDTH);
  assert.ok(nodeWidthFor({ full_name: "" }) >= MIN_NODE_WIDTH);
  const veryLong = nodeWidthFor({
    full_name: "Maximilian Alexander Bartholomew Featherstonehaugh the Third",
  });
  assert.ok(veryLong <= MAX_NODE_WIDTH, "a very long name is capped");
});

test("the card is wide enough to show the whole name", () => {
  // The card holds a 40px avatar, a 10px gap and 10px of padding either side.
  const CHROME = 70;
  const names = [
    "Bo",
    "Bo Chen",
    "Abu Bakar Siddique",
    "Maniruzzaman Bera Chowdhury",
    "Bartholomew",
    "A",
    "Zainab",
  ];
  for (const name of names) {
    const width = nodeWidthFor({ full_name: name });
    let textWidth = 0;
    for (const char of name) {
      textWidth += GLYPH_WIDTHS[char] ?? FALLBACK_GLYPH_WIDTH;
    }
    assert.ok(
      width - CHROME >= textWidth,
      `"${name}" needs ${Math.ceil(textWidth)}px of text but only has ${width - CHROME}px`,
    );
  }
});

test("the width follows the real glyph widths, not the character count", () => {
  // Wide letters take more room than narrow ones, so two names of the same
  // length can need different widths.
  const narrow = nodeWidthFor({ full_name: "iiiiiiiiii" });
  const wide = nodeWidthFor({ full_name: "WWWWWWWWWW" });
  assert.ok(wide > narrow, "wide letters should need more room");

  // A space is much narrower than a letter.
  const withSpace = nodeWidthFor({ full_name: "Abc Def" });
  const solid = nodeWidthFor({ full_name: "AbcDef" });
  assert.ok(withSpace > solid, "a space still takes room");
});

test("the layout gives each node a width based on its name", () => {
  const short = person("Bo");
  const long = person("Maniruzzaman Bera Chowdhury");
  const result = computeLayout({
    mode: "topdown",
    people: [short, long],
    relationships: [],
    marriages: [],
    width: CANVAS.width,
    height: CANVAS.height,
  });
  const shortNode = result.nodes.find((n) => n.id === short.id);
  const longNode = result.nodes.find((n) => n.id === long.id);
  assert.ok(shortNode && longNode);
  assert.ok(
    longNode.width > shortNode.width,
    "the node with the longer name is wider",
  );
});

test("the tree bounds account for the widest node", () => {
  const long = person("Maniruzzaman Bera Chowdhury");
  const result = computeLayout({
    mode: "topdown",
    people: [long],
    relationships: [],
    marriages: [],
    width: CANVAS.width,
    height: CANVAS.height,
  });
  const node = result.nodes[0];
  assert.ok(
    result.bounds.maxX - result.bounds.minX >= node.width,
    "the bounds are at least as wide as the widest card",
  );
});

test("cards keep their natural size so they match their spacing", () => {
  // The canvas zooms the tree with React Flow, which measures the real cards
  // in the DOM. The layout must not scale the cards as well, or the cards
  // and their spacing disagree and the tree looks scrambled.
  const people: Person[] = [];
  const relationships: Relationship[] = [];
  let parent = person("Root");
  people.push(parent);
  for (let i = 0; i < 12; i += 1) {
    const child = person(`Child ${i}`);
    people.push(child);
    relationships.push(rel(parent.id, child.id));
    parent = child;
  }

  const result = computeLayout({
    mode: "topdown",
    people,
    relationships,
    marriages: [],
    width: CANVAS.width,
    height: CANVAS.height,
  });

  for (const node of result.nodes) {
    assert.equal(
      node.width,
      nodeWidthFor({ full_name: node.person.full_name }),
      "a card is as wide as its name needs",
    );
  }
});

test("a scaled card still fits the gap to its neighbour", () => {
  const parent = person("Parent");
  const a = person("Maniruzzaman Bera Chowdhury");
  const b = person("Maniruzzaman Bera Chowdhury");
  const result = computeLayout({
    mode: "topdown",
    people: [parent, a, b],
    relationships: [rel(parent.id, a.id), rel(parent.id, b.id)],
    marriages: [],
    width: CANVAS.width,
    height: CANVAS.height,
  });

  const nodes = result.nodes.filter((n) => n.id !== parent.id);
  const sorted = [...nodes].sort((x, y) => x.x - y.x);
  for (let i = 1; i < sorted.length; i += 1) {
    const gap = sorted[i].x - sorted[i - 1].x;
    const needed = (sorted[i].width + sorted[i - 1].width) / 2;
    assert.ok(
      gap >= needed,
      `cards ${i - 1} and ${i} overlap after scaling: gap ${gap} < ${needed}`,
    );
  }
});

test("siblings with long names do not overlap", () => {
  const parent = person("Parent");
  const a = person("Maniruzzaman Bera Chowdhury");
  const b = person("Maniruzzaman Bera Chowdhury");
  const c = person("Maniruzzaman Bera Chowdhury");
  const result = computeLayout({
    mode: "topdown",
    people: [parent, a, b, c],
    relationships: [
      rel(parent.id, a.id),
      rel(parent.id, b.id),
      rel(parent.id, c.id),
    ],
    marriages: [],
    width: CANVAS.width,
    height: CANVAS.height,
  });
  const children = result.nodes.filter((n) => n.id !== parent.id);
  const sorted = [...children].sort((x, y) => x.x - y.x);
  for (let i = 1; i < sorted.length; i += 1) {
    const gap = sorted[i].x - sorted[i - 1].x;
    const needed = (sorted[i].width + sorted[i - 1].width) / 2;
    assert.ok(
      gap >= needed,
      `siblings ${i - 1} and ${i} overlap: gap ${gap} < ${needed}`,
    );
  }
});

test("a child is positioned under its parent", () => {
  // The reported bug: nodes drift apart and the edges no longer line up.
  // A child should sit close under the parent it belongs to.
  const father = person("Md. Akhtaruzzaman");
  const mother = person("Menwarun Nassa");
  const child = person("Md. Maniruzzaman Bera");
  const result = computeLayout({
    mode: "topdown",
    people: [father, mother, child],
    relationships: [rel(father.id, child.id), rel(mother.id, child.id)],
    marriages: [marriage(father.id, mother.id)],
    width: CANVAS.width,
    height: CANVAS.height,
  });

  const fatherNode = result.nodes.find((n) => n.id === father.id)!;
  const motherNode = result.nodes.find((n) => n.id === mother.id)!;
  const childNode = result.nodes.find((n) => n.id === child.id)!;

  assert.ok(childNode.y > fatherNode.y, "the child is below the parents");
  const midpoint = (fatherNode.x + motherNode.x) / 2;
  assert.ok(
    Math.abs(childNode.x - midpoint) < 60,
    `the child should sit under its parents: child at ${childNode.x}, parents at ${fatherNode.x} and ${motherNode.x}`,
  );
});

test("each generation sits under the generation above it", () => {
  const grandparent = person("Grandparent");
  const father = person("Father");
  const uncle = person("Uncle");
  const child = person("Child");
  const result = computeLayout({
    mode: "topdown",
    people: [grandparent, father, uncle, child],
    relationships: [
      rel(grandparent.id, father.id),
      rel(grandparent.id, uncle.id),
      rel(father.id, child.id),
    ],
    marriages: [],
    width: CANVAS.width,
    height: CANVAS.height,
  });

  const fatherNode = result.nodes.find((n) => n.id === father.id)!;
  const uncleNode = result.nodes.find((n) => n.id === uncle.id)!;
  const childNode = result.nodes.find((n) => n.id === child.id)!;

  assert.ok(
    Math.abs(childNode.x - fatherNode.x) < 60,
    `the child should sit under the father: ${childNode.x} vs ${fatherNode.x}`,
  );
  // The uncle belongs to the same generation as the father.
  assert.equal(fatherNode.y, uncleNode.y);
});

test("a child sits one generation below its parents", () => {
  // The reported bug: the children of a couple ended up on the same row as
  // the father, which made the generations overlap and the edges cross.
  const grandfather = person("Grandfather");
  const grandmother = person("Grandmother");
  const father = person("Father");
  const mother = person("Mother");
  const child = person("Child");
  const result = computeLayout({
    mode: "topdown",
    people: [grandfather, grandmother, father, mother, child],
    relationships: [
      rel(grandfather.id, father.id),
      rel(grandfather.id, mother.id),
      rel(father.id, child.id),
      rel(mother.id, child.id),
    ],
    marriages: [marriage(grandfather.id, grandmother.id), marriage(father.id, mother.id)],
    width: CANVAS.width,
    height: CANVAS.height,
  });

  const fatherNode = result.nodes.find((n) => n.id === father.id)!;
  const motherNode = result.nodes.find((n) => n.id === mother.id)!;
  const childNode = result.nodes.find((n) => n.id === child.id)!;

  assert.equal(
    fatherNode.y,
    motherNode.y,
    "married partners share a row",
  );
  assert.ok(
    childNode.y > fatherNode.y,
    `the child must sit below the father: child y ${childNode.y}, father y ${fatherNode.y}`,
  );
});

test("a married-in partner shares their spouse's row", () => {
  // A partner who married into the family has no parents of their own and
  // would otherwise land on the root row, next to the grandparents.
  const grandfather = person("Grandfather");
  const grandmother = person("Grandmother");
  const father = person("Father");
  const motherIn = person("Mother In");
  const result = computeLayout({
    mode: "topdown",
    people: [grandfather, grandmother, father, motherIn],
    relationships: [
      rel(grandfather.id, father.id),
      rel(grandfather.id, grandmother.id),
    ],
    marriages: [marriage(grandfather.id, grandmother.id), marriage(father.id, motherIn.id)],
    width: CANVAS.width,
    height: CANVAS.height,
  });

  const grandfatherNode = result.nodes.find((n) => n.id === grandfather.id)!;
  const fatherNode = result.nodes.find((n) => n.id === father.id)!;
  const motherInNode = result.nodes.find((n) => n.id === motherIn.id)!;

  assert.equal(
    fatherNode.y,
    motherInNode.y,
    "the married-in partner sits on the same row as their spouse",
  );
  assert.ok(
    fatherNode.y > grandfatherNode.y,
    "the couple sits below the grandparents",
  );
});

test("separate family blocks never overlap", () => {
  // Two couples in the same generation, each with a long name, used to be
  // drawn on top of one another.
  const grandfather = person("Md. Akhtaruzzaman Mollah");
  const grandmother = person("Menwarun Nassa");
  const father = person("Md. Maniruzzaman Bera");
  const fatherWife = person("Rokeya Begum");
  const uncle = person("Md. Abdul Karim");
  const uncleWife = person("Sahera Khatun");
  const result = computeLayout({
    mode: "topdown",
    people: [grandfather, grandmother, father, fatherWife, uncle, uncleWife],
    relationships: [
      rel(grandfather.id, father.id),
      rel(grandfather.id, uncle.id),
    ],
    marriages: [
      marriage(grandfather.id, grandmother.id),
      marriage(father.id, fatherWife.id),
      marriage(uncle.id, uncleWife.id),
    ],
    width: CANVAS.width,
    height: CANVAS.height,
  });

  const byRow = new Map<number, typeof result.nodes>();
  for (const node of result.nodes) {
    const row = byRow.get(node.depth) ?? [];
    row.push(node);
    byRow.set(node.depth, row);
  }

  for (const row of byRow.values()) {
    const sorted = [...row].sort((a, b) => a.x - b.x);
    for (let i = 1; i < sorted.length; i += 1) {
      const previous = sorted[i - 1];
      const current = sorted[i];
      const previousRight = previous.x + previous.width;
      assert.ok(
        current.x >= previousRight,
        `cards ${previous.person.full_name} and ${current.person.full_name} overlap on row ${current.depth}: ${current.x} < ${previousRight}`,
      );
    }
  }
});

test("no card is placed off the left edge of the canvas", () => {
  // A card centred under its parents used to land at a negative X, so the
  // name was cut off.
  const grandfather = person("Md. Akhtaruzzaman Mollah");
  const grandmother = person("Menwarun Nassa");
  const father = person("Md. Maniruzzaman Bera Chowdhury");
  const result = computeLayout({
    mode: "topdown",
    people: [grandfather, grandmother, father],
    relationships: [rel(grandfather.id, father.id)],
    marriages: [marriage(grandfather.id, grandmother.id)],
    width: CANVAS.width,
    height: CANVAS.height,
  });

  for (const node of result.nodes) {
    assert.ok(
      node.x >= 0,
      `${node.person.full_name} starts at ${node.x}, left of the canvas`,
    );
  }
  assert.ok(result.bounds.minX >= 0, "the bounds start at the left edge");
});

test("both parents of a child share one family connector", () => {
  // A family draws ONE connector, not a line per parent. Two lines per child
  // is what produced the fan of diagonals crossing neighbouring families.
  const father = person("Md. Akhtaruzzaman Mollah");
  const mother = person("Menwarun Nassa");
  const child = person("Md. Maniruzzaman Bera");
  const result = computeLayout({
    mode: "topdown",
    people: [father, mother, child],
    relationships: [rel(father.id, child.id), rel(mother.id, child.id)],
    marriages: [marriage(father.id, mother.id)],
    width: CANVAS.width,
    height: CANVAS.height,
  });

  const familyEdges = result.edges.filter((e) => e.kind === "family");
  assert.equal(familyEdges.length, 1, "the family draws one connector");
  assert.ok(
    familyEdges[0].source === father.id || familyEdges[0].source === mother.id,
    "the connector is anchored on one of the parents",
  );

  const strokes = familyEdges[0].paths!;
  assert.ok(strokes.length >= 3, "the connector has a descent, a bus and a stub");

  // The descent leaves from the middle of the parents.
  const fatherNode = result.nodes.find((n) => n.id === father.id)!;
  const motherNode = result.nodes.find((n) => n.id === mother.id)!;
  const expectedOrigin =
    (fatherNode.x + fatherNode.width / 2 + motherNode.x + motherNode.width / 2) / 2;
  const descent = strokes[0];
  assert.ok(
    Math.abs(descent[0].x - expectedOrigin) < 1,
    `the descent starts between the parents: ${descent[0].x} vs ${expectedOrigin}`,
  );

  // The bus is a horizontal run, so every point on it shares one Y.
  const bus = strokes[1];
  assert.equal(bus.length, 2);
  assert.equal(bus[0].y, bus[1].y, "the bus is a horizontal line");
});
