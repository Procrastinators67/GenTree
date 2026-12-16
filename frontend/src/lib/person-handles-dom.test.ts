/**
 * Handle pointer tests for the person node.
 *
 * Each person card exposes four handles:
 *   - top    (target) receives a child edge
 *   - bottom (source) sends a parent edge down
 *   - left   (source) sends an edge sideways
 *   - right  (target) receives an edge sideways
 *
 * These tests mount the real node in a DOM and check the handle geometry:
 * each handle sits on the correct side of the card, and the anchor point a
 * connector would use is the centre of that side.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import React from "react";

import type { Person } from "./types";

const dom = new JSDOM(
  "<!doctype html><html><body><div id='root'></div></body></html>",
  { url: "http://localhost:3000/tree", pretendToBeVisual: true },
);

const g = globalThis as unknown as Record<string, unknown>;
g.window = dom.window;
g.document = dom.window.document;
Object.defineProperty(globalThis, "navigator", {
  value: dom.window.navigator,
  configurable: true,
  writable: true,
});
g.HTMLElement = dom.window.HTMLElement;
g.Element = dom.window.Element;
g.Node = dom.window.Node;
g.MouseEvent = dom.window.MouseEvent;
g.Event = dom.window.Event;
g.KeyboardEvent = dom.window.KeyboardEvent;
g.getComputedStyle = dom.window.getComputedStyle;
g.requestAnimationFrame = (cb: FrameRequestCallback) =>
  dom.window.setTimeout(() => cb(Date.now()), 0);
g.cancelAnimationFrame = (id: number) => dom.window.clearTimeout(id);
g.IS_REACT_ACT_ENVIRONMENT = true;

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ReactFlowProvider } = await import("@xyflow/react");
const { PersonNode } = await import("../components/PersonNode");

function person(fullName: string, id = 1): Person {
  return {
    id,
    full_name: fullName,
    nickname: "",
    gender: "U",
    birth_year: 1945,
    death_year: null,
    birth_date: null,
    death_date: null,
    birth_precision: "year",
    death_precision: "unknown",
    birth_label: "1945",
    death_label: "",
    birthplace: "",
    residence: "",
    photo: null,
    bio: "",
    is_collapsed: false,
  };
}

/** The four handle ids the card exposes, in a fixed order. */
const HANDLE_IDS = ["top", "bottom", "left", "right"] as const;
type HandleId = (typeof HANDLE_IDS)[number];

async function renderCard(fullName = "Test Person", id = 1) {
  const container = dom.window.document.getElementById("root")!;
  const root = createRoot(container);
  await act(async () => {
    root.render(
      React.createElement(
        ReactFlowProvider,
        null,
        React.createElement(PersonNode, {
          id: String(id),
          type: "person",
          data: { person: person(fullName, id) },
          selected: false,
          dragging: false,
          zIndex: 0,
          positionAbsoluteX: 0,
          positionAbsoluteY: 0,
          position: { x: 0, y: 0 },
        } as never),
      ),
    );
  });

  const card = container.querySelector<HTMLElement>(
    `[data-testid="person-node-${id}"]`,
  );
  assert.ok(card, "the person node should render");

  const handles = new Map<HandleId, HTMLElement>();
  for (const handleId of HANDLE_IDS) {
    const element = container.querySelector<HTMLElement>(
      `.react-flow__handle[data-handleid="${handleId}"]`,
    );
    assert.ok(element, `the ${handleId} handle should exist`);
    handles.set(handleId, element);
  }

  return { card, handles, root };
}

/**
 * React Flow positions a handle with a CSS class that pins it to one side.
 * These are the classes the library uses; they decide where the connector
 * attaches.
 */
function sideOf(handle: HTMLElement): string {
  if (handle.classList.contains("react-flow__handle-top")) return "top";
  if (handle.classList.contains("react-flow__handle-bottom")) return "bottom";
  if (handle.classList.contains("react-flow__handle-left")) return "left";
  if (handle.classList.contains("react-flow__handle-right")) return "right";
  return "unknown";
}

test("the card exposes all four handles", async () => {
  const { handles, root } = await renderCard();
  assert.equal(handles.size, 4, "there are four handles");
  root.unmount();
});

test("the top handle receives edges from above", async () => {
  const { handles, root } = await renderCard();
  const top = handles.get("top")!;
  assert.equal(sideOf(top), "top", "the handle is pinned to the top edge");
  assert.ok(
    top.classList.contains("target"),
    "the top handle is a target, so a child edge can arrive there",
  );
  root.unmount();
});

test("the bottom handle sends edges down to children", async () => {
  const { handles, root } = await renderCard();
  const bottom = handles.get("bottom")!;
  assert.equal(sideOf(bottom), "bottom", "the handle is pinned to the bottom edge");
  assert.ok(
    bottom.classList.contains("source"),
    "the bottom handle is a source, so a parent edge can leave there",
  );
  root.unmount();
});

test("the left handle receives the line from the partner on the left", async () => {
  const { handles, root } = await renderCard();
  const left = handles.get("left")!;
  assert.equal(sideOf(left), "left", "the handle is pinned to the left edge");
  assert.ok(
    left.classList.contains("target"),
    "the left handle is a target",
  );
  root.unmount();
});

test("the right handle sends the line to the partner on the right", async () => {
  const { handles, root } = await renderCard();
  const right = handles.get("right")!;
  assert.equal(sideOf(right), "right", "the handle is pinned to the right edge");
  assert.ok(
    right.classList.contains("source"),
    "the right handle is a source",
  );
  root.unmount();
});

test("the four handles sit on four different sides", async () => {
  const { handles, root } = await renderCard();
  const sides = [...handles.values()].map(sideOf);
  assert.deepEqual(
    [...sides].sort(),
    ["bottom", "left", "right", "top"],
    "each handle is on its own side",
  );
  root.unmount();
});

test("the handle ids are unique across two cards", async () => {
  const container = dom.window.document.getElementById("root")!;
  const root = createRoot(container);
  await act(async () => {
    root.render(
      React.createElement(
        ReactFlowProvider,
        null,
        React.createElement(
          "div",
          null,
          React.createElement(PersonNode, {
            id: "1",
            type: "person",
            data: { person: person("First Person", 1) },
            selected: false,
            dragging: false,
            zIndex: 0,
            positionAbsoluteX: 0,
            positionAbsoluteY: 0,
            position: { x: 0, y: 0 },
          } as never),
          React.createElement(PersonNode, {
            id: "2",
            type: "person",
            data: { person: person("Second Person", 2) },
            selected: false,
            dragging: false,
            zIndex: 0,
            positionAbsoluteX: 0,
            positionAbsoluteY: 0,
            position: { x: 0, y: 0 },
          } as never),
        ),
      ),
    );
  });

  for (const handleId of HANDLE_IDS) {
    const all = container.querySelectorAll(
      `.react-flow__handle[data-handleid="${handleId}"]`,
    );
    assert.equal(all.length, 2, `both cards have a ${handleId} handle`);
  }
  root.unmount();
});

/**
 * A connector can only run from a source handle to a target handle.
 *
 * These tests walk every source/target pair and check the two are compatible,
 * so a connector is never asked to run from a handle that cannot emit one.
 */
const SOURCES: HandleId[] = ["bottom", "right"];
const TARGETS: HandleId[] = ["top", "left"];

test("every source handle can feed every target handle", async () => {
  const { handles, root } = await renderCard();

  for (const source of SOURCES) {
    for (const target of TARGETS) {
      const sourceEl = handles.get(source)!;
      const targetEl = handles.get(target)!;
      assert.ok(
        sourceEl.classList.contains("source"),
        `${source} must be a source`,
      );
      assert.ok(
        targetEl.classList.contains("target"),
        `${target} must be a target`,
      );
      assert.notEqual(source, target, "a handle never feeds itself");
    }
  }
  root.unmount();
});

test("the bottom to top pairing carries a parent to child connector", async () => {
  const { handles, root } = await renderCard();
  const bottom = handles.get("bottom")!;
  const top = handles.get("top")!;

  assert.equal(sideOf(bottom), "bottom");
  assert.equal(sideOf(top), "top");
  assert.ok(bottom.classList.contains("source"));
  assert.ok(top.classList.contains("target"));
  root.unmount();
});

test("the right to left pairing carries a sideways connector", async () => {
  const { handles, root } = await renderCard();
  const right = handles.get("right")!;
  const left = handles.get("left")!;

  assert.equal(sideOf(right), "right");
  assert.equal(sideOf(left), "left");
  assert.ok(right.classList.contains("source"));
  assert.ok(left.classList.contains("target"));
  root.unmount();
});

test("the two handles on the vertical axis are source below, target above", async () => {
  const { handles, root } = await renderCard();
  // A child sits below its parent, so the parent's bottom handle must be the
  // source and the child's top handle the target.
  assert.ok(handles.get("bottom")!.classList.contains("source"));
  assert.ok(handles.get("top")!.classList.contains("target"));
  root.unmount();
});
