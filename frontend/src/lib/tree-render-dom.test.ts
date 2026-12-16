/**
 * End to end rendering test for the family tree.
 *
 * This renders the real TreeCanvas with a realistic family and checks the
 * connectors in the resulting DOM: that they are drawn, that they are
 * orthogonal, and that they do not cross each other.
 *
 * It is the closest thing to a browser check that runs without a browser,
 * because it exercises the real components and the real layout.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";

import type { Marriage, Person, Relationship } from "./types";
import { installDom } from "./dom-shim";

const dom = installDom();

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { TreeCanvas } = await import("../components/TreeCanvas");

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

async function renderCanvas(
  people: Person[],
  relationships: Relationship[],
  marriages: Marriage[],
): Promise<HTMLElement> {
  const container = dom.window.document.getElementById("root")!;
  container.innerHTML = "";
  const root = createRoot(container);
  await act(async () => {
    root.render(
      React.createElement(TreeCanvas, {
        people,
        relationships,
        marriages,
        onSelect: () => {},
      } as never),
    );
  });
  // React Flow measures the nodes in an effect, then draws the edges. Give
  // that effect a turn to run.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  return container;
}

/** Reads the `d` attribute of every edge path in the rendered DOM. */
function edgePaths(container: HTMLElement): string[] {
  return Array.from(
    container.querySelectorAll(".react-flow__edge-path"),
  ).map((el) => el.getAttribute("d") ?? "");
}

/** Extracts the points of a simple SVG path made of M and L commands. */
function parsePath(d: string): Array<{ x: number; y: number }> {
  const points: Array<{ x: number; y: number }> = [];
  const pattern = /([ML])\s*(-?[\d.]+)[,\s]+(-?[\d.]+)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(d)) !== null) {
    points.push({ x: Number(match[2]), y: Number(match[3]) });
  }
  return points;
}

test("the canvas draws a person card for everyone", async () => {
  const grandfather = person("Md. Akhtaruzzaman Mollah", 1900);
  const grandmother = person("Menwarun Nassa", 1905);
  const father = person("Md. Maniruzzaman Bera", 1930);
  const mother = person("Rokeya Begum", 1932);
  const child1 = person("Md. Sohel Mia", 1955);
  const child2 = person("Nasima Akter", 1958);

  const container = await renderCanvas(
    [grandfather, grandmother, father, mother, child1, child2],
    [
      rel(grandfather.id, father.id),
      rel(grandfather.id, mother.id),
      rel(father.id, child1.id),
      rel(mother.id, child1.id),
      rel(father.id, child2.id),
      rel(mother.id, child2.id),
    ],
    [marriage(grandfather.id, grandmother.id), marriage(father.id, mother.id)],
  );

  const cards = container.querySelectorAll('[data-testid^="person-node-"]');
  assert.equal(cards.length, 6, "every person is drawn");
});

test("the canvas draws the connectors", async () => {
  const father = person("Father", 1950);
  const mother = person("Mother", 1952);
  const child1 = person("Child One", 1975);
  const child2 = person("Child Two", 1978);

  const container = await renderCanvas(
    [father, mother, child1, child2],
    [
      rel(father.id, child1.id),
      rel(mother.id, child1.id),
      rel(father.id, child2.id),
      rel(mother.id, child2.id),
    ],
    [marriage(father.id, mother.id)],
  );

  const paths = edgePaths(container);
  assert.ok(paths.length > 0, "the canvas draws edge paths");
});

test("the connectors are drawn as straight orthogonal runs", async () => {
  const father = person("Father", 1950);
  const mother = person("Mother", 1952);
  const child1 = person("Child One", 1975);
  const child2 = person("Child Two", 1978);

  const container = await renderCanvas(
    [father, mother, child1, child2],
    [
      rel(father.id, child1.id),
      rel(mother.id, child1.id),
      rel(father.id, child2.id),
      rel(mother.id, child2.id),
    ],
    [marriage(father.id, mother.id)],
  );

  const paths = edgePaths(container);

  // Every point in a connector must share an X with the next point, or a Y
  // with it. A diagonal means the connector is not orthogonal.
  let orthogonalRuns = 0;
  for (const d of paths) {
    const points = parsePath(d);
    if (points.length < 2) continue;
    for (let i = 1; i < points.length; i += 1) {
      const a = points[i - 1];
      const b = points[i];
      const straightV = a.x === b.x;
      const straightH = a.y === b.y;
      assert.ok(
        straightV || straightH,
        `a connector runs diagonally: ${JSON.stringify(a)} to ${JSON.stringify(b)}`,
      );
      orthogonalRuns += 1;
    }
  }

  assert.ok(orthogonalRuns > 0, "the connectors are made of straight runs");
});

test("a family with children draws a horizontal bus", async () => {
  const father = person("Father", 1950);
  const mother = person("Mother", 1952);
  const child1 = person("Child One", 1975);
  const child2 = person("Child Two", 1978);

  const container = await renderCanvas(
    [father, mother, child1, child2],
    [
      rel(father.id, child1.id),
      rel(mother.id, child1.id),
      rel(father.id, child2.id),
      rel(mother.id, child2.id),
    ],
    [marriage(father.id, mother.id)],
  );

  const paths = edgePaths(container);
  const horizontal = paths.filter((d) => {
    const points = parsePath(d);
    return points.length === 2 && points[0].y === points[1].y;
  });

  assert.ok(
    horizontal.length > 0,
    "the family draws a horizontal bus across its children",
  );
});

test("the connectors of two branches do not cross", async () => {
  const grandfather = person("Grandfather", 1900);
  const grandmother = person("Grandmother", 1905);
  const father = person("Father", 1930);
  const fatherWife = person("Father Wife", 1932);
  const uncle = person("Uncle", 1931);
  const uncleWife = person("Uncle Wife", 1934);
  const child1 = person("Child One", 1955);
  const child2 = person("Child Two", 1958);
  const child3 = person("Child Three", 1960);

  const container = await renderCanvas(
    [
      grandfather,
      grandmother,
      father,
      fatherWife,
      uncle,
      uncleWife,
      child1,
      child2,
      child3,
    ],
    [
      rel(grandfather.id, father.id),
      rel(grandfather.id, uncle.id),
      rel(father.id, child1.id),
      rel(fatherWife.id, child1.id),
      rel(father.id, child2.id),
      rel(fatherWife.id, child2.id),
      rel(uncle.id, child3.id),
      rel(uncleWife.id, child3.id),
    ],
    [
      marriage(grandfather.id, grandmother.id),
      marriage(father.id, fatherWife.id),
      marriage(uncle.id, uncleWife.id),
    ],
  );

  const paths = edgePaths(container).map(parsePath).filter((p) => p.length >= 2);

  // Every pair of segments must not cross.
  const segments: Array<[{ x: number; y: number }, { x: number; y: number }]> = [];
  for (const points of paths) {
    for (let i = 1; i < points.length; i += 1) {
      segments.push([points[i - 1], points[i]]);
    }
  }

  for (let i = 0; i < segments.length; i += 1) {
    for (let j = i + 1; j < segments.length; j += 1) {
      const [a1, a2] = segments[i];
      const [b1, b2] = segments[j];
      const aVertical = a1.x === a2.x;
      const bVertical = b1.x === b2.x;
      if (aVertical === bVertical) continue;

      const vertical = aVertical ? segments[i] : segments[j];
      const horizontal = aVertical ? segments[j] : segments[i];
      const vx = vertical[0].x;
      const vy1 = Math.min(vertical[0].y, vertical[1].y);
      const vy2 = Math.max(vertical[0].y, vertical[1].y);
      const hx1 = Math.min(horizontal[0].x, horizontal[1].x);
      const hx2 = Math.max(horizontal[0].x, horizontal[1].x);
      const hy = horizontal[0].y;

      // Sharing an endpoint is a join, not a crossing.
      const touching =
        (vx === hx1 || vx === hx2) && (vy1 === hy || vy2 === hy);
      if (touching) continue;

      assert.ok(
        !(vx > hx1 && vx < hx2 && hy > vy1 && hy < vy2),
        `two connectors cross: ${JSON.stringify(segments[i])} against ${JSON.stringify(segments[j])}`,
      );
    }
  }
});

test("every person card has all four connection handles", async () => {
  const father = person("Father", 1950);
  const child = person("Child", 1975);

  const container = await renderCanvas(
    [father, child],
    [rel(father.id, child.id)],
    [],
  );

  const cards = container.querySelectorAll('[data-testid^="person-node-"]');
  assert.equal(cards.length, 2);

  for (const card of cards) {
    for (const handleId of ["top", "bottom", "left", "right"]) {
      const handle = card.querySelector(
        `.react-flow__handle[data-handleid="${handleId}"]`,
      );
      assert.ok(handle, `the card has a ${handleId} handle`);
    }
  }
});

test("the tree renders with a wide family of eight children", async () => {
  const father = person("Md. Akhtaruzzaman Mollah", 1900);
  const mother = person("Menwarun Nassa", 1905);
  const children = Array.from({ length: 8 }, (_, i) =>
    person(`Md. Child Number ${i + 1} With A Long Name`, 1950 + i),
  );

  const relationships = children.flatMap((child) => [
    rel(father.id, child.id),
    rel(mother.id, child.id),
  ]);

  const container = await renderCanvas(
    [father, mother, ...children],
    relationships,
    [marriage(father.id, mother.id)],
  );

  const cards = container.querySelectorAll('[data-testid^="person-node-"]');
  assert.equal(cards.length, 10, "the father, the mother and eight children");

  const paths = edgePaths(container);
  assert.ok(paths.length > 0, "the family draws its connectors");

  // Every connector is a straight run.
  for (const d of paths) {
    const points = parsePath(d);
    for (let i = 1; i < points.length; i += 1) {
      const a = points[i - 1];
      const b = points[i];
      assert.ok(
        a.x === b.x || a.y === b.y,
        `a connector runs diagonally: ${JSON.stringify(a)} to ${JSON.stringify(b)}`,
      );
    }
  }
});

test("the canvas does not show an empty message", async () => {
  const father = person("Father", 1950);
  const child = person("Child", 1975);

  const container = await renderCanvas(
    [father, child],
    [rel(father.id, child.id)],
    [],
  );

  const text = container.textContent ?? "";
  assert.ok(
    !text.includes("No people to display"),
    `the canvas should not be empty: ${text.slice(0, 120)}`,
  );
});
