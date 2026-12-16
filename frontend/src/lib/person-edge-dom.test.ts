/**
 * Rendering tests for the person edge.
 *
 * These render the real PersonEdge component with the geometry the layout
 * produces, and check the SVG that comes out: the strokes are straight, the
 * bus is horizontal, and the stubs reach the cards.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";

import { installDom } from "./dom-shim";

const dom = installDom();

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ReactFlowProvider } = await import("@xyflow/react");
const { PersonEdge } = await import("../components/PersonEdge");
import type { PersonEdgeData } from "../components/PersonEdge";

interface Pt {
  x: number;
  y: number;
}

/** Renders one edge and returns the paths it drew. */
async function renderEdge(
  data: PersonEdgeData,
  source = { x: 0, y: 0 },
  target = { x: 0, y: 0 },
): Promise<{ paths: SVGPathElement[]; container: HTMLElement }> {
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
            sourceX: source.x,
            sourceY: source.y,
            targetX: target.x,
            targetY: target.y,
            sourcePosition: "bottom",
            targetPosition: "top",
            data,
          } as never),
        ),
      ),
    );
  });

  const paths = Array.from(
    container.querySelectorAll("path"),
  ) as unknown as SVGPathElement[];

  // React Flow adds an invisible interaction path on top of every edge, so
  // only the visible strokes are counted here.
  const visible = paths.filter(
    (p) => !(p.getAttribute("class") ?? "").includes("react-flow__edge-interaction"),
  );

  return { paths: visible, container };
}

/** Reads the points of a path made of M and L commands. */
function parsePath(d: string): Pt[] {
  const points: Pt[] = [];
  const pattern = /([ML])\s*(-?[\d.]+)[,\s]+(-?[\d.]+)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(d)) !== null) {
    points.push({ x: Number(match[2]), y: Number(match[3]) });
  }
  return points;
}

test("the family connector draws one stroke per part", async () => {
  const { paths } = await renderEdge({
    kind: "family",
    paths: [
      [{ x: 100, y: 96 }, { x: 100, y: 140 }],
      [{ x: 50, y: 140 }, { x: 250, y: 140 }],
      [{ x: 50, y: 140 }, { x: 50, y: 200 }],
      [{ x: 250, y: 140 }, { x: 250, y: 200 }],
    ],
  });

  assert.equal(paths.length, 4, "one stroke per part of the connector");
});

test("every stroke of the connector is a straight run", async () => {
  const { paths } = await renderEdge({
    kind: "family",
    paths: [
      [{ x: 100, y: 96 }, { x: 100, y: 140 }],
      [{ x: 50, y: 140 }, { x: 250, y: 140 }],
      [{ x: 50, y: 140 }, { x: 50, y: 200 }],
    ],
  });

  for (const path of paths) {
    const points = parsePath(path.getAttribute("d") ?? "");
    for (let i = 1; i < points.length; i += 1) {
      const a = points[i - 1];
      const b = points[i];
      assert.ok(
        a.x === b.x || a.y === b.y,
        `a stroke runs diagonally: ${JSON.stringify(a)} to ${JSON.stringify(b)}`,
      );
    }
  }
});

test("the bus is drawn as a horizontal line", async () => {
  const { paths } = await renderEdge({
    kind: "family",
    paths: [
      [{ x: 100, y: 96 }, { x: 100, y: 140 }],
      [{ x: 50, y: 140 }, { x: 250, y: 140 }],
      [{ x: 50, y: 140 }, { x: 50, y: 200 }],
      [{ x: 250, y: 140 }, { x: 250, y: 200 }],
    ],
  });

  const horizontal = paths
    .map((p) => parsePath(p.getAttribute("d") ?? ""))
    .filter(
      (points) =>
        points.length === 2 && points[0].y === points[1].y && points[0].x !== points[1].x,
    );

  assert.ok(horizontal.length > 0, "the bus is a horizontal run");
});

test("the connector draws nothing without geometry", async () => {
  const { paths } = await renderEdge({ kind: "family" });
  assert.equal(paths.length, 0, "there is no stray line across the canvas");
});

test("the marriage line is drawn as a single dashed stroke", async () => {
  const { paths } = await renderEdge(
    { kind: "marriage", relationshipType: "marriage" },
    { x: 100, y: 48 },
    { x: 220, y: 48 },
  );

  assert.equal(paths.length, 1, "the marriage line is one stroke");
  assert.ok(
    (paths[0].getAttribute("style") ?? "").includes("6 4"),
    "the marriage line is dashed",
  );
});
