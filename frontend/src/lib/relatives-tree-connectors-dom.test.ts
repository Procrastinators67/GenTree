/**
 * DOM test for the connectors the relatives-tree adapter draws.
 *
 * The adapter works out where the cards sit and where the buses go, and the
 * person edge draws them. These tests put the adapter's output through the
 * real edge component and check the SVG that comes out: the bus is a
 * sideways run, the stub is a straight drop, and the stub ends on the top
 * edge of the card it belongs to.
 *
 * The edge is rendered on its own rather than through the whole canvas,
 * because React Flow only draws its edges once it has measured the nodes,
 * and there is no layout engine in the test environment.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";

import { installDom } from "./dom-shim";
import { computeRelativesTreeLayout } from "./relatives-tree-adapter";
import type { PersonEdgeData } from "../components/PersonEdge";
import type { Marriage, Person, Relationship } from "./types";

const dom = installDom();

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ReactFlowProvider } = await import("@xyflow/react");
const { PersonEdge } = await import("../components/PersonEdge");

let nextId = 1;

function person(fullName: string, gender: Person["gender"] = "U"): Person {
  return {
    id: nextId++,
    full_name: fullName,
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
  } as Person;
}

function rel(parent: number, child: number): Relationship {
  return {
    id: nextId++,
    parent,
    child,
    type: "biological",
    start_year: null,
    end_year: null,
  } as Relationship;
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
  } as Marriage;
}

/** The width every card is given in these tests. */
const CARD_WIDTH = 96;

/** The height every card is given in these tests. */
const CARD_HEIGHT = 96;

/** The points of a path, as they were written. */
function pointsOf(path: SVGPathElement): Array<{ x: number; y: number }> {
  const d = path.getAttribute("d") ?? "";
  const points: Array<{ x: number; y: number }> = [];
  const pattern = /([ML])\s*(-?[\d.]+)[,\s]+(-?[\d.]+)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(d)) !== null) {
    points.push({ x: Number(match[2]), y: Number(match[3]) });
  }
  return points;
}

/**
 * Renders one edge the way the canvas does and returns the strokes it drew.
 */
async function renderEdge(data: PersonEdgeData): Promise<SVGPathElement[]> {
  const container = dom.window.document.getElementById("root")!;
  container.innerHTML = "";
  const root = createRoot(container);

  await act(async () => {
    root.render(
      React.createElement(
        ReactFlowProvider,
        null,
        React.createElement(
          "svg",
          null,
          React.createElement(PersonEdge, {
            id: "edge-1",
            source: "1",
            target: "2",
            sourceX: 0,
            sourceY: 0,
            targetX: 0,
            targetY: 0,
            sourcePosition: "bottom",
            targetPosition: "top",
            data,
          } as never),
        ),
      ),
    );
  });

  return [...container.querySelectorAll("path")].filter(
    (node) =>
      !(node.getAttribute("class") ?? "").includes("react-flow__edge-interaction"),
  ) as unknown as SVGPathElement[];
}

test("the bus of a couple is drawn as a sideways run with straight drops", async () => {
  const father = person("Father", "M");
  const mother = person("Mother", "F");
  const childA = person("Child A");
  const childB = person("Child B");
  const people = [father, mother, childA, childB];

  const { edges } = computeRelativesTreeLayout({
    people,
    relationships: [
      rel(father.id, childA.id),
      rel(mother.id, childA.id),
      rel(father.id, childB.id),
      rel(mother.id, childB.id),
    ],
    marriages: [marriage(father.id, mother.id)],
    focusId: null,
    cardWidths: new Map(people.map((p) => [p.id, CARD_WIDTH])),
  });

  const family = edges.find((e) => e.kind === "family");
  assert.ok(family, "the couple has a family edge");

  const strokes = await renderEdge({
    kind: family.kind,
    relationshipType: family.relationshipType,
    paths: family.paths,
  });

  assert.ok(strokes.length > 0, "the bus is drawn");

  const runs = strokes.map(pointsOf).filter((points) => points.length === 2);
  const sideways = runs.filter((p) => p[0].y === p[1].y);
  const drops = runs.filter((p) => p[0].x === p[1].x);

  assert.equal(sideways.length, 1, "the bus is one sideways run");
  assert.ok(drops.length >= 3, "the descent and a stub for each child");

  // No stroke runs diagonally.
  for (const points of runs) {
    assert.ok(
      points[0].y === points[1].y || points[0].x === points[1].x,
      "every stroke is either sideways or straight down",
    );
  }
});

test("the stub of a child ends on the top edge of that child's card", async () => {
  const father = person("Father", "M");
  const mother = person("Mother", "F");
  const child = person("Child");
  const people = [father, mother, child];

  const { positions, edges } = computeRelativesTreeLayout({
    people,
    relationships: [rel(father.id, child.id), rel(mother.id, child.id)],
    marriages: [marriage(father.id, mother.id)],
    focusId: null,
    cardWidths: new Map(people.map((p) => [p.id, CARD_WIDTH])),
  });

  const family = edges.find((e) => e.kind === "family");
  assert.ok(family, "the couple has a family edge");

  const strokes = await renderEdge({
    kind: family.kind,
    relationshipType: family.relationshipType,
    paths: family.paths,
  });

  const card = positions.get(child.id)!;
  const cardTop = card.y;
  const cardCentreX = card.x + CARD_WIDTH / 2;

  // The stub that comes down into the child.
  const stub = strokes
    .map(pointsOf)
    .find(
      (points) =>
        points.length === 2 &&
        points[0].x === points[1].x &&
        points[1].y > points[0].y &&
        Math.abs(points[1].y - cardTop) < 0.01 &&
        Math.abs(points[0].x - cardCentreX) < 0.01,
    );
  assert.ok(stub, "a stub comes down into the top of the child's card");

  // The bus is above the child, so the stub has room to run.
  const bus = strokes
    .map(pointsOf)
    .find((points) => points.length === 2 && points[0].y === points[1].y);
  assert.ok(bus, "the bus is drawn");
  assert.ok(bus![0].y < cardTop, "the bus is above the child's card");

  // The stub starts on the bus, so it never floats in mid-air.
  assert.equal(stub![0].y, bus![0].y, "the stub starts on the bus");
  assert.ok(
    stub![0].x >= Math.min(bus![0].x, bus![1].x) - 0.01 &&
      stub![0].x <= Math.max(bus![0].x, bus![1].x) + 0.01,
    "the stub starts on the bus",
  );
});

test("the couple line is drawn as one run between the two cards", async () => {
  const husband = person("Husband", "M");
  const wife = person("Wife", "F");
  const people = [husband, wife];

  const { positions, edges } = computeRelativesTreeLayout({
    people,
    relationships: [],
    marriages: [marriage(husband.id, wife.id)],
    focusId: null,
    cardWidths: new Map(people.map((p) => [p.id, CARD_WIDTH])),
  });

  const couple = edges.find((e) => e.kind === "marriage");
  assert.ok(couple, "the couple has a marriage edge");

  const strokes = await renderEdge({
    kind: couple.kind,
    relationshipType: couple.relationshipType,
    paths: couple.paths,
  });

  assert.equal(strokes.length, 1, "the couple line is one stroke");

  const points = pointsOf(strokes[0]);
  const a = positions.get(husband.id)!;
  const b = positions.get(wife.id)!;
  const left = a.x <= b.x ? a : b;
  const right = a.x <= b.x ? b : a;

  assert.ok(
    points.some((p) => Math.abs(p.x - (left.x + CARD_WIDTH)) < 0.01),
    "the couple line starts at the right edge of the left card",
  );
  assert.ok(
    points.some((p) => Math.abs(p.x - right.x) < 0.01),
    "the couple line ends at the left edge of the right card",
  );
  assert.ok(
    points.every((p) => Math.abs(p.y - (left.y + CARD_HEIGHT / 2)) < 0.01),
    "the couple line runs along the middle of the cards",
  );
});

test("a person with two partners gets a bus for each partnership", async () => {
  const husband = person("Husband", "M");
  const wifeOne = person("Wife One", "F");
  const wifeTwo = person("Wife Two", "F");
  const son = person("Son", "M");
  const daughter = person("Daughter", "F");
  const people = [husband, wifeOne, wifeTwo, son, daughter];

  const { edges } = computeRelativesTreeLayout({
    people,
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
    cardWidths: new Map(people.map((p) => [p.id, CARD_WIDTH])),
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

  // Both buses are drawn, and neither one is a copy of the other.
  const first = edges.find((e) => e.id === `family-${husband.id}-${wifeOne.id}`)!;
  const second = edges.find((e) => e.id === `family-${husband.id}-${wifeTwo.id}`)!;
  assert.ok(first.paths.length > 0 && second.paths.length > 0, "both buses have strokes");

  const firstStrokes = first.paths.map((p) => p.map((q) => `${q.x},${q.y}`).join(" "));
  const secondStrokes = second.paths.map((p) => p.map((q) => `${q.x},${q.y}`).join(" "));
  for (const stroke of firstStrokes) {
    assert.ok(!secondStrokes.includes(stroke), "the two buses do not share a stroke");
  }
});

test("the connectors of a tree with no people are empty", async () => {
  const { positions, edges } = computeRelativesTreeLayout({
    people: [],
    relationships: [],
    marriages: [],
    focusId: null,
  });
  assert.equal(positions.size, 0);
  assert.equal(edges.length, 0);
});
