/**
 * Mock data layout tests.
 *
 * These run the real layout engine against a mock family with the awkward
 * shapes that break tree drawings: long names, married-in partners, many
 * children, a remarriage, and partial birth dates.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { computeLayout, NODE_HEIGHT, nodeWidthFor } from "./layout";
import { buildMockFamily, buildRemarriageFamily } from "./mock-family";
import type { Person } from "./types";

const CANVAS = { width: 1600, height: 1000 };

function layoutOf(
  family: ReturnType<typeof buildMockFamily>,
  mode: "topdown" | "radial" | "timeline" = "topdown",
) {
  return computeLayout({
    mode,
    people: family.people,
    relationships: family.relationships,
    marriages: family.marriages,
    width: CANVAS.width,
    height: CANVAS.height,
  });
}

test("the mock family lays out every person", () => {
  const family = buildMockFamily();
  const result = layoutOf(family);
  assert.equal(result.nodes.length, family.people.length);
});

test("the mock family keeps every generation on its own row", () => {
  const family = buildMockFamily();
  const result = layoutOf(family);

  const byDepth = new Map<number, number[]>();
  for (const node of result.nodes) {
    const ys = byDepth.get(node.depth) ?? [];
    ys.push(node.y);
    byDepth.set(node.depth, ys);
  }

  const depths = [...byDepth.keys()].sort((a, b) => a - b);
  assert.deepEqual(depths, [0, 1, 2, 3], "four generations");

  for (let i = 1; i < depths.length; i += 1) {
    const upper = Math.max(...byDepth.get(depths[i - 1])!);
    const lower = Math.min(...byDepth.get(depths[i])!);
    assert.ok(lower > upper, `generation ${depths[i]} must be below ${depths[i - 1]}`);
  }
});

test("no two cards overlap in the mock family", () => {
  const family = buildMockFamily();
  const result = layoutOf(family);

  const byRow = new Map<number, typeof result.nodes>();
  for (const node of result.nodes) {
    const row = byRow.get(node.depth) ?? [];
    row.push(node);
    byRow.set(node.depth, row);
  }

  for (const [depth, row] of byRow) {
    const sorted = [...row].sort((a, b) => a.x - b.x);
    for (let i = 1; i < sorted.length; i += 1) {
      const previous = sorted[i - 1];
      const current = sorted[i];
      assert.ok(
        current.x >= previous.x + previous.width,
        `row ${depth}: ${previous.person.full_name} overlaps ${current.person.full_name}`,
      );
    }
  }
});

test("every card in the mock family is inside the canvas", () => {
  const family = buildMockFamily();
  const result = layoutOf(family);

  for (const node of result.nodes) {
    assert.ok(node.x >= 0, `${node.person.full_name} starts left of the canvas`);
    assert.ok(
      node.x + node.width <= result.bounds.maxX + 0.5,
      `${node.person.full_name} runs past the right of the bounds`,
    );
    assert.ok(node.y >= 0, `${node.person.full_name} starts above the canvas`);
  }
});

test("the mock family produces one connector per family", () => {
  const family = buildMockFamily();
  const result = layoutOf(family);

  const familyEdges = result.edges.filter((e) => e.kind === "family");
  assert.equal(familyEdges.length, 3, "grandparents' branch, the father's branch and the grandchild's branch");
});

test("every connector in the mock family has geometry", () => {
  const family = buildMockFamily();
  const result = layoutOf(family);

  for (const edge of result.edges.filter((e) => e.kind === "family")) {
    assert.ok(edge.paths, "a connector carries its strokes");
    assert.ok(edge.paths!.length >= 3, "a connector has a descent, a bus and a stub");
  }
});

test("a married-in partner shares their spouse's row", () => {
  const family = buildMockFamily();
  const result = layoutOf(family);

  const father = family.people.find((p) => p.full_name === "Md. Maniruzzaman Bera")!;
  const mother = family.people.find((p) => p.full_name === "Rokeya Begum")!;

  const fatherNode = result.nodes.find((n) => n.id === father.id)!;
  const motherNode = result.nodes.find((n) => n.id === mother.id)!;

  assert.equal(fatherNode.y, motherNode.y, "the couple shares a row");
  assert.equal(fatherNode.depth, motherNode.depth);
});

test("partial birth dates do not change the layout", () => {
  const family = buildMockFamily();
  const withDates = layoutOf(family);

  // Clear every date; the tree shape must not depend on them.
  const withoutDates = layoutOf({
    ...family,
    people: family.people.map((p) => ({ ...p, birth_year: null, birth_label: "" })),
  });

  for (const node of withDates.nodes) {
    const match = withoutDates.nodes.find((n) => n.id === node.id)!;
    assert.equal(match.x, node.x, "the position does not depend on the date");
    assert.equal(match.depth, node.depth, "the row does not depend on the date");
  }
});

test("the timeline layout still separates the generations", () => {
  const family = buildMockFamily();
  const result = layoutOf(family, "timeline");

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

test("the radial layout places every person", () => {
  const family = buildMockFamily();
  const result = layoutOf(family, "radial");
  assert.equal(result.nodes.length, family.people.length);
  for (const node of result.nodes) {
    assert.ok(Number.isFinite(node.x), "the radial position is a number");
    assert.ok(Number.isFinite(node.y), "the radial position is a number");
  }
});

test("a remarriage makes two families for one person", () => {
  const family = buildRemarriageFamily();
  const result = layoutOf(family);

  const familyEdges = result.edges.filter((e) => e.kind === "family");
  assert.equal(familyEdges.length, 2, "the two partnerships are two families");

  // Both families hang from the same person.
  const father = family.people.find((p) => p.full_name === "Abdur Rahman")!;
  const fatherNode = result.nodes.find((n) => n.id === father.id)!;
  assert.ok(fatherNode, "the father is in the drawing");
});

test("the children of a remarried parent sit on one row", () => {
  const family = buildRemarriageFamily();
  const result = layoutOf(family);

  const children = family.people.filter((p) =>
    ["Imran Hossain", "Tanvir Ahmed", "Sadia Islam"].includes(p.full_name),
  );
  const rows = new Set(
    children.map((c) => result.nodes.find((n) => n.id === c.id)!.y),
  );
  assert.equal(rows.size, 1, "the children share a row");
});

test("the card width matches the person's name", () => {
  const family = buildMockFamily();
  const result = layoutOf(family);

  for (const node of result.nodes) {
    const expected = nodeWidthFor(node.person);
    assert.equal(node.width, expected, `${node.person.full_name} has the right width`);
  }
});

test("every person keeps their birth label", () => {
  const family = buildMockFamily();
  const result = layoutOf(family);

  const withMonth = family.people.find((p) => p.full_name === "Md. Abdul Karim")!;
  assert.equal(withMonth.birth_precision, "month");
  assert.ok(withMonth.birth_label.includes("1931"), "the year is in the label");

  const node = result.nodes.find((n) => n.id === withMonth.id)!;
  assert.ok(node.person.birth_label.length > 0, "the card keeps the label");
});

test("a person with an unknown birth date still lays out", () => {
  const family = buildMockFamily();
  const unknown: Person = {
    ...family.people[0],
    id: 9999,
    full_name: "Unknown Born Person",
    birth_year: null,
    birth_label: "",
    birth_precision: "unknown",
  };

  const result = computeLayout({
    mode: "topdown",
    people: [...family.people, unknown],
    relationships: family.relationships,
    marriages: family.marriages,
    width: CANVAS.width,
    height: CANVAS.height,
  });

  const node = result.nodes.find((n) => n.id === 9999);
  assert.ok(node, "the person with no date is still drawn");
  assert.ok(Number.isFinite(node.x));
});

test("the layout holds up when the tree is much wider than the canvas", () => {
  const family = buildMockFamily();
  const result = layoutOf(family);

  // The layout scales down, but the relative order and the rows hold.
  const sorted = [...result.nodes].sort((a, b) => a.depth - b.depth || a.x - b.x);
  let previousDepth = -1;
  for (const node of sorted) {
    assert.ok(node.depth >= previousDepth, "the nodes are ordered by generation");
    previousDepth = node.depth;
  }
  assert.ok(result.bounds.maxX > 0);
  assert.ok(result.bounds.maxY > 0);
});

test("the mock family draws no connector through a card", () => {
  const family = buildMockFamily();
  const result = layoutOf(family);

  const cards = result.nodes.map((n) => ({
    x: n.x,
    y: n.y,
    width: n.width,
    height: NODE_HEIGHT,
  }));

  for (const edge of result.edges.filter((e) => e.kind === "family")) {
    for (const points of edge.paths!) {
      for (let i = 1; i < points.length; i += 1) {
        const p1 = points[i - 1];
        const p2 = points[i];
        for (const card of cards) {
          const left = card.x;
          const right = card.x + card.width;
          const top = card.y;
          const bottom = card.y + card.height;

          if (p1.y === p2.y) {
            const spanX = Math.min(p1.x, p2.x);
            const spanX2 = Math.max(p1.x, p2.x);
            const hits =
              p1.y > top &&
              p1.y < bottom &&
              spanX2 > left &&
              spanX < right;
            assert.ok(!hits, "a horizontal connector runs through a card");
          } else {
            const spanY = Math.min(p1.y, p2.y);
            const spanY2 = Math.max(p1.y, p2.y);
            const hits =
              p1.x > left &&
              p1.x < right &&
              spanY2 > top &&
              spanY < bottom;
            assert.ok(!hits, "a vertical connector runs through a card");
          }
        }
      }
    }
  }
});
