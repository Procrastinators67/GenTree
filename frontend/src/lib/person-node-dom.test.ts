/**
 * Interaction test for the person node card width.
 *
 * Mounts the real PersonNode in a DOM and checks that the card is rendered
 * at a width that fits the person's full name, so long names are not cut
 * short.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import React from "react";

import type { Person } from "./types";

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

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ReactFlowProvider } = await import("@xyflow/react");
const { PersonNode } = await import("../components/PersonNode");
const { nodeWidthFor } = await import("./layout");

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

async function renderNode(fullName: string) {
  const container = dom.window.document.getElementById("root")!;
  const root = createRoot(container);
  await act(async () => {
    root.render(
      React.createElement(
        ReactFlowProvider,
        null,
        React.createElement(PersonNode, {
          id: "1",
          type: "person",
          data: { person: person(fullName) },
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
    '[data-testid="person-node-1"]',
  );
  assert.ok(card, "the person node should render");
  const name = card.textContent ?? "";
  root.unmount();
  return { card, name };
}

test("the card is rendered wider for a longer name", async () => {
  const short = await renderNode("Bo");
  const long = await renderNode("Maniruzzaman Bera Chowdhury");

  const shortWidth = Number(short.card.style.width.replace("px", ""));
  const longWidth = Number(long.card.style.width.replace("px", ""));

  assert.ok(
    longWidth > shortWidth,
    `the longer name should get a wider card: ${longWidth} vs ${shortWidth}`,
  );
});

test("the rendered card width matches the computed width", async () => {
  const { card } = await renderNode("Abu Bakar Siddique");
  const expected = nodeWidthFor({ full_name: "Abu Bakar Siddique" });
  assert.equal(card.style.width, `${expected}px`);
});

test("the whole name is shown on the card", async () => {
  const { name } = await renderNode("Maniruzzaman Bera Chowdhury");
  assert.ok(
    name.includes("Maniruzzaman Bera Chowdhury"),
    "the full name should be rendered, not cut short",
  );
});

test("the name is not marked as truncated", async () => {
  const { card } = await renderNode("Maniruzzaman Bera Chowdhury");
  const nameElement = card.querySelector(".font-semibold");
  assert.ok(nameElement, "the name element should exist");
  assert.ok(
    !nameElement.className.includes("truncate"),
    "the name should not be truncated now that the card fits it",
  );
});
