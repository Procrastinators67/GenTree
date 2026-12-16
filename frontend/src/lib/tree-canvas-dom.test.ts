/**
 * Regression test for the empty tree canvas.
 *
 * A tree whose people are linked to each other in both directions (which is
 * how a sibling pair or a parent/child pair is stored) used to hide every
 * person when one of them was collapsed, so the canvas showed "No people to
 * display" even though the graph contained people.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import React from "react";

import type { Person, Relationship } from "./types";

const dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>", {
  url: "http://localhost:3000/tree",
  pretendToBeVisual: true,
});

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

// React Flow measures its container with a ResizeObserver, which jsdom does
// not implement.
g.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
g.DOMMatrixReadOnly = class {
  m22 = 1;
  constructor(_transform?: string) {}
};

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { TreeCanvas } = await import("../components/TreeCanvas");

function person(id: number, fullName: string, collapsed = false): Person {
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
    is_collapsed: collapsed,
  } as Person;
}

function rel(parent: number, child: number): Relationship {
  return {
    id: parent * 100 + child,
    parent,
    child,
    type: "biological",
    start_year: null,
    end_year: null,
  } as Relationship;
}

async function renderCanvas(
  people: Person[],
  relationships: Relationship[],
): Promise<HTMLElement> {
  const container = dom.window.document.getElementById("root")!;
  container.innerHTML = "";
  const root = createRoot(container);
  await act(async () => {
    root.render(
      React.createElement(TreeCanvas, {
        people,
        relationships,
        marriages: [],
        onSelect: () => {},
      } as never),
    );
  });
  return container;
}

test("the canvas does not claim there are no people when people exist", async () => {
  const container = await renderCanvas(
    [person(19, "Md. Maniruzzaman Mridul", true), person(22, "Mst. Rukaiya Zaman")],
    [rel(19, 22), rel(22, 19)],
  );
  const text = container.textContent ?? "";
  assert.ok(
    !text.includes("No people to display"),
    `the canvas should not be empty: ${text.slice(0, 200)}`,
  );
});

test("the canvas shows both people of a mutually linked pair", async () => {
  const container = await renderCanvas(
    [person(23, "Mridul"), person(24, "Anu")],
    [],
  );
  const text = container.textContent ?? "";
  assert.ok(!text.includes("No people to display"), "the canvas should not be empty");
  assert.ok(text.includes("Mridul"), "Mridul should be on the canvas");
  assert.ok(text.includes("Anu"), "Anu should be on the canvas");
});
