/**
 * Interaction test for the profile panel's partial-date fields.
 *
 * Mounts the real ProfilePanel in a DOM, opens the edit form and checks that
 * the birth date accepts a year on its own, a year with a month, and a full
 * date, and that the API receives the right fields.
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

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
g.ResizeObserver = ResizeObserverStub;
dom.window.ResizeObserver = ResizeObserverStub as never;

const calls: Array<{ name: string; args: unknown[] }> = [];

const { api } = await import("./api");
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");

for (const key of Object.keys(api) as Array<keyof typeof api>) {
  const original = api[key] as unknown;
  if (typeof original !== "function") continue;
  (api as Record<string, unknown>)[key] = (...args: unknown[]) => {
    calls.push({ name: key, args });
    if (key === "lifeEvents") return Promise.resolve([]);
    return Promise.resolve(undefined);
  };
}

const { ProfilePanel } = await import("../components/ProfilePanel");

const person: Person = {
  id: 3,
  full_name: "Mridul",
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

function setNativeValue(element: HTMLInputElement | HTMLSelectElement, value: string) {
  const proto =
    element instanceof dom.window.HTMLSelectElement
      ? dom.window.HTMLSelectElement.prototype
      : dom.window.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  setter?.call(element, value);
  element.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
}

/** Open the edit form and return the birth-date controls. */
async function openEditForm(container: HTMLElement) {
  const editButton = Array.from(container.querySelectorAll("button")).find((b) =>
    (b.textContent ?? "").trim().toLowerCase().startsWith("edit"),
  );
  assert.ok(editButton, "the profile should offer an Edit button");
  await act(async () => {
    editButton.dispatchEvent(
      new dom.window.MouseEvent("click", { bubbles: true }),
    );
  });

  const year = container.querySelector<HTMLInputElement>(
    'input[aria-label="Birth year"]',
  );
  const month = container.querySelector<HTMLSelectElement>(
    'select[aria-label="Birth month"]',
  );
  const day = container.querySelector<HTMLSelectElement>(
    'select[aria-label="Birth day"]',
  );
  assert.ok(year, "the birth year input should be present");
  assert.ok(month, "the birth month select should be present");
  assert.ok(day, "the birth day select should be present");
  return { year, month, day };
}

/** Fill the birth date and save. */
async function saveWithBirthDate(
  container: HTMLElement,
  values: { year: string; month: string; day: string },
) {
  const { year, month, day } = await openEditForm(container);

  await act(async () => {
    setNativeValue(year, values.year);
  });
  if (values.month) {
    await act(async () => {
      setNativeValue(month, values.month);
    });
  }
  if (values.day) {
    await act(async () => {
      setNativeValue(day, values.day);
    });
  }

  const saveButton = Array.from(container.querySelectorAll("button")).find((b) =>
    (b.textContent ?? "").trim().toLowerCase().startsWith("save"),
  );
  assert.ok(saveButton, "the profile should offer a Save button");
  await act(async () => {
    saveButton.dispatchEvent(
      new dom.window.MouseEvent("click", { bubbles: true }),
    );
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 10));
  });
}

test("the day field stays disabled until a month is chosen", async () => {
  const container = dom.window.document.getElementById("root")!;
  const root = createRoot(container);
  await act(async () => {
    root.render(
      React.createElement(ProfilePanel, {
        person,
        treeId: 7,
        canEdit: true,
        onClose: () => {},
        onChanged: () => {},
        onFocus: () => {},
      }),
    );
  });

  const { year, month, day } = await openEditForm(container);

  assert.equal(day.disabled, true, "the day needs a month first");
  assert.equal(month.disabled, false, "the month can always be chosen");

  await act(async () => {
    setNativeValue(year, "1945");
  });
  assert.equal(day.disabled, true, "a year alone does not unlock the day");

  await act(async () => {
    setNativeValue(month, "3");
  });
  assert.equal(day.disabled, false, "choosing a month unlocks the day");

  root.unmount();
});

test("a year on its own is saved without a month or day", async () => {
  calls.length = 0;
  const container = dom.window.document.getElementById("root")!;
  const root = createRoot(container);
  await act(async () => {
    root.render(
      React.createElement(ProfilePanel, {
        person,
        treeId: 7,
        canEdit: true,
        onClose: () => {},
        onChanged: () => {},
        onFocus: () => {},
      }),
    );
  });

  await saveWithBirthDate(container, { year: "1950", month: "", day: "" });

  const update = calls.find((c) => c.name === "updatePerson");
  assert.ok(update, "updatePerson should have been called");
  const payload = update.args[1] as Record<string, unknown>;
  assert.equal(payload.birth_year, 1950);
  assert.equal(payload.birth_month, null);
  assert.equal(payload.birth_day, null);
  assert.equal(payload.birth_precision, "year");

  root.unmount();
});

test("a year with a month is saved with month precision", async () => {
  calls.length = 0;
  const container = dom.window.document.getElementById("root")!;
  const root = createRoot(container);
  await act(async () => {
    root.render(
      React.createElement(ProfilePanel, {
        person,
        treeId: 7,
        canEdit: true,
        onClose: () => {},
        onChanged: () => {},
        onFocus: () => {},
      }),
    );
  });

  await saveWithBirthDate(container, { year: "1950", month: "3", day: "" });

  const update = calls.find((c) => c.name === "updatePerson");
  assert.ok(update, "updatePerson should have been called");
  const payload = update.args[1] as Record<string, unknown>;
  assert.equal(payload.birth_year, 1950);
  assert.equal(payload.birth_month, 3);
  assert.equal(payload.birth_day, null);
  assert.equal(payload.birth_precision, "month");

  root.unmount();
});

test("a full date is saved with exact precision", async () => {
  calls.length = 0;
  const container = dom.window.document.getElementById("root")!;
  const root = createRoot(container);
  await act(async () => {
    root.render(
      React.createElement(ProfilePanel, {
        person,
        treeId: 7,
        canEdit: true,
        onClose: () => {},
        onChanged: () => {},
        onFocus: () => {},
      }),
    );
  });

  await saveWithBirthDate(container, { year: "1950", month: "3", day: "12" });

  const update = calls.find((c) => c.name === "updatePerson");
  assert.ok(update, "updatePerson should have been called");
  const payload = update.args[1] as Record<string, unknown>;
  assert.equal(payload.birth_year, 1950);
  assert.equal(payload.birth_month, 3);
  assert.equal(payload.birth_day, 12);
  assert.equal(payload.birth_precision, "exact");

  root.unmount();
});
