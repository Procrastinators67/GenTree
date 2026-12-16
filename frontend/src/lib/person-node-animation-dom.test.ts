/**
 * Animation tests for the person card.
 *
 * The card fades in when it first appears, and travels to a new place when
 * the tree is laid out again. These tests mount the real card and check that
 * the animations are set up, and that they are skipped when the user has
 * asked for less movement.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";

import { installDom } from "./dom-shim";
import type { Person } from "./types";

const dom = installDom();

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

/** Renders the card and hands back the element it drew. */
async function renderNode(
  personData: Person,
  position: { x: number; y: number } = { x: 0, y: 0 },
) {
  const container = dom.window.document.getElementById("root")!;
  container.innerHTML = "";
  const root = createRoot(container);

  const element = (at: { x: number; y: number }) =>
    React.createElement(
      ReactFlowProvider,
      null,
      React.createElement(PersonNode, {
        id: String(personData.id),
        type: "person",
        data: { person: personData, position: at },
        selected: false,
        dragging: false,
        zIndex: 0,
        positionAbsoluteX: at.x,
        positionAbsoluteY: at.y,
        position: at,
      } as never),
    );

  await act(async () => {
    root.render(element(position));
  });

  const card = container.querySelector<HTMLElement>(
    `[data-testid="person-node-${personData.id}"]`,
  );
  assert.ok(card, "the person card should render");
  return { card, container, root, element };
}

/** Waits for the animations to finish. */
async function settle(root: ReturnType<typeof createRoot>) {
  await act(async () => {
    await new Promise((resolve) => dom.window.setTimeout(resolve, 600));
  });
  root.unmount();
}

test("the card fades in when it appears", async () => {
  const { card, root } = await renderNode(person("Bo"));

  // The card starts out invisible and is brought back. GSAP writes the
  // starting values straight away, so they are on the element as soon as the
  // card is on the screen.
  assert.ok(
    card.style.opacity !== "" || card.style.transform !== "",
    "the card is animated on the way in",
  );

  // The card ends up showing at its natural size.
  await settle(root);

  assert.ok(
    card.style.opacity === "" || card.style.opacity === "1",
    `the card ends up fully visible: ${card.style.opacity}`,
  );
  assert.ok(
    card.style.transform === "" || !card.style.transform.includes("scale(0.9"),
    `the card ends up at its natural size: ${card.style.transform}`,
  );
});

test("the card fades in over time rather than appearing at once", async () => {
  // The tween is watched from the moment the card is put on the screen, so
  // the card is caught part way through the fade.
  const data = person("Bo");
  const container = dom.window.document.getElementById("root")!;
  container.innerHTML = "";
  const root = createRoot(container);

  const seen: number[] = [];

  await act(async () => {
    root.render(
      React.createElement(
        ReactFlowProvider,
        null,
        React.createElement(PersonNode, {
          id: String(data.id),
          type: "person",
          data: { person: data, position: { x: 0, y: 0 } },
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
    `[data-testid="person-node-${data.id}"]`,
  );
  assert.ok(card, "the person card should render");

  // Watch the card over the next few frames.
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await new Promise((resolve) => dom.window.setTimeout(resolve, 16));
    });
    const opacity = card.style.opacity;
    if (opacity !== "") seen.push(Number(opacity));
  }

  root.unmount();

  assert.ok(seen.length > 0, "the card was given an opacity while it faded in");
  assert.ok(
    seen.some((value) => value > 0 && value < 1),
    `the card was caught part way through the fade: ${seen.join(", ")}`,
  );
});

test("the card travels to a new place when the tree moves", async () => {
  const data = person("Mridul");
  const { card, root, element } = await renderNode(data, { x: 0, y: 0 });

  await act(async () => {
    await new Promise((resolve) => dom.window.setTimeout(resolve, 400));
  });

  // The card moves to a new spot.
  await act(async () => {
    root.render(element({ x: 120, y: 60 }));
  });

  // Part way through the move the card is still short of its new place.
  //
  // The card starts at the old place, which is behind the new one, so the
  // offset is negative and shrinks towards nothing as the card arrives.
  const seen: number[] = [];
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await new Promise((resolve) => dom.window.setTimeout(resolve, 16));
    });
    const transform = card.style.transform;
    const x = Number(transform.match(/translate3d\(([-\d.]+)px/)?.[1] ?? "0");
    if (transform.includes("translate3d(")) seen.push(x);
  }

  assert.ok(seen.length > 0, "the card was moved while it travelled");
  assert.ok(
    seen.some((x) => x < 0 && x > -120),
    `the card was caught between the two places: ${seen.join(", ")}`,
  );

  await settle(root);

  // The card ends up sitting on its new place, with no leftover offset.
  const transform = card.style.transform;
  assert.ok(
    !transform.includes("-120") && !transform.includes("-60"),
    `the card has no leftover offset: ${transform}`,
  );
});

test("the card is not animated when the user has reduced motion set", async () => {
  const original = dom.window.matchMedia;
  dom.window.matchMedia = ((query: string) => ({
    matches: query.includes("prefers-reduced-motion"),
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof dom.window.matchMedia;

  try {
    const { card, root } = await renderNode(person("Anu"));

    // Nothing was animated, so the card was never hidden.
    assert.equal(card.style.opacity, "", "the card is not faded by GSAP");
    assert.equal(card.style.transform, "", "the card is not moved by GSAP");

    await settle(root);
    assert.equal(card.style.opacity, "", "the card stays visible");
  } finally {
    dom.window.matchMedia = original;
  }
});

test("the card keeps its width and its name", async () => {
  const { card, root } = await renderNode(person("Abu Bakar Siddique"));

  assert.ok(card.style.width, "the card has a width");
  assert.ok(
    (card.textContent ?? "").includes("Abu Bakar Siddique"),
    "the name is on the card",
  );

  await settle(root);
});
