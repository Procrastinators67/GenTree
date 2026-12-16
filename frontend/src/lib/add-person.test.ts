/**
 * Interaction test for the "Add person" flow on the tree page.
 *
 * Mounts the real TreePage component in a DOM, opens the Add person modal,
 * types a name and clicks the modal's "Add person" button. It records every
 * call the page makes to the API so we can assert what actually happened.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>", {
  url: "http://localhost:3000/tree",
  pretendToBeVisual: true,
});

const g = globalThis as unknown as Record<string, unknown>;
g.window = dom.window;
g.document = dom.window.document;
// Node 26 exposes globalThis.navigator as a getter-only property.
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

// ReactFlow (the tree canvas) observes its container for size changes.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
g.ResizeObserver = ResizeObserverStub;
dom.window.ResizeObserver = ResizeObserverStub as never;

const calls: Array<{ name: string; args: unknown[] }> = [];

const { api } = await import("./api");

/** How many trees `listTrees` should return. */
let treeCount = 1;

/**
 * Record and stub every API method the page uses.
 *
 * `listTrees` resolves after a delay so we can observe what the page does
 * while the tree list is still loading.
 */
for (const key of Object.keys(api) as Array<keyof typeof api>) {
  (api as unknown as Record<string, unknown>)[key] = (...args: unknown[]) => {
    calls.push({ name: String(key), args });
    switch (String(key)) {
      case "me":
        return Promise.resolve({
          id: 1,
          username: "ada",
          email: "a@example.com",
          locale: "en",
          first_name: "",
          last_name: "",
          is_superuser: false,
        });
      case "listTrees":
        return Promise.resolve(
          Array.from({ length: treeCount }, (_, i) => ({
            id: 7 + i,
            name: `Tree ${i}`,
            description: "",
            owner: 1,
            owner_username: "ada",
          })),
        );
      case "createTree":
        return Promise.resolve({
          id: 42,
          name: (args[0] as { name: string })?.name ?? "New tree",
          description: "",
          owner: 1,
          owner_username: "ada",
        });
      case "graph":
        return Promise.resolve({
          tree: { id: 7, name: "My Tree", description: "" },
          people: [],
          relationships: [],
          marriages: [],
        });
      default:
        return Promise.resolve(undefined);
    }
  };
}

const { useAppStore } = await import("@/store/useAppStore");
const React = (await import("react")).default;
const { createRoot } = await import("react-dom/client");
const { act } = await import("react");

const { default: TreePage } = await import("../app/tree/page");

/** Sign in a user and select a tree. */
function signIn(activeTreeId: number | null) {
  useAppStore.getState().setSession("test-token", {
    id: 1,
    username: "ada",
    email: "a@example.com",
  });
  useAppStore.getState().setActiveTree(activeTreeId);
}

/** Mount the page, open the modal, type a name and click "Add person". */
async function submitNewPerson(container: HTMLElement, name: string) {
  const headerButton = Array.from(container.querySelectorAll("button")).find((b) =>
    b.textContent?.includes("Add person"),
  );
  assert.ok(headerButton, "header 'Add person' button should exist");

  await act(async () => {
    headerButton!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  });

  const input = container.querySelector('input[placeholder="Full name"]');
  assert.ok(input, "the Add person modal should be open with a name input");

  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      dom.window.HTMLInputElement.prototype,
      "value",
    )!.set!;
    setter.call(input, name);
    input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });

  const submit = Array.from(container.querySelectorAll("button")).find(
    (b) => b.textContent?.trim() === "Add person" && b !== headerButton,
  );
  assert.ok(submit, "the modal should have its own 'Add person' submit button");

  await act(async () => {
    submit!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
}

test("Add person creates a person in the active tree", async () => {
  calls.length = 0;
  treeCount = 1;
  signIn(7);

  const container = dom.window.document.getElementById("root")!;
  const root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(TreePage));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });

  await submitNewPerson(container, "Mridul");

  const createCalls = calls.filter((c) => c.name === "createPerson");
  assert.equal(createCalls.length, 1, "createPerson should have been called once");
  assert.deepEqual(createCalls[0].args, [7, { full_name: "Mridul" }]);

  root.unmount();
});

test("a stale selected tree falls back to an accessible one", async () => {
  calls.length = 0;
  treeCount = 1;
  // The persisted activeTreeId points at a tree the user cannot see any more
  // (deleted, or shared with them and then removed).
  signIn(999);

  const container = dom.window.document.getElementById("root")!;
  const root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(TreePage));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });

  const select = container.querySelector("select") as HTMLSelectElement;
  console.log("select value:", select?.value);
  console.log("store activeTreeId:", useAppStore.getState().activeTreeId);

  const graphCalls = calls.filter((c) => c.name === "graph");
  console.log("graph calls:", JSON.stringify(graphCalls.map((c) => c.args)));

  // The stale id must be replaced by a tree the user actually has.
  assert.equal(
    useAppStore.getState().activeTreeId,
    7,
    "a stale selection should fall back to the first accessible tree",
  );

  await submitNewPerson(container, "Mridul");

  const createCalls = calls.filter((c) => c.name === "createPerson");
  console.log("createPerson args:", JSON.stringify(createCalls[0]?.args));
  assert.equal(createCalls.length, 1, "createPerson should have been called once");
  assert.deepEqual(
    createCalls[0].args,
    [7, { full_name: "Mridul" }],
    "the person should be created in the accessible tree",
  );

  root.unmount();
});

test("Add person still works when the page picks the first tree itself", async () => {
  calls.length = 0;
  treeCount = 1;
  // No tree selected yet: the page should auto-select the first one.
  signIn(null);

  const container = dom.window.document.getElementById("root")!;
  const root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(TreePage));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });

  assert.equal(
    useAppStore.getState().activeTreeId,
    7,
    "the page should auto-select the first tree",
  );

  await submitNewPerson(container, "Mridul");

  const createCalls = calls.filter((c) => c.name === "createPerson");
  assert.equal(createCalls.length, 1, "createPerson should have been called once");
  assert.deepEqual(createCalls[0].args, [7, { full_name: "Mridul" }]);

  root.unmount();
});

test("Add person creates the first tree when the account has none", async () => {
  calls.length = 0;
  treeCount = 0;
  // A brand new account: no trees at all, so there is nothing to select.
  signIn(null);

  const container = dom.window.document.getElementById("root")!;
  const root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(TreePage));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });

  assert.equal(
    useAppStore.getState().activeTreeId,
    null,
    "no tree is selected for a fresh account",
  );

  await submitNewPerson(container, "Mridul");

  // The tree is created first...
  const treeCalls = calls.filter((c) => c.name === "createTree");
  console.log("createTree args:", JSON.stringify(treeCalls[0]?.args));
  assert.equal(treeCalls.length, 1, "a tree should have been created");

  // ...and the person goes into that new tree.
  const createCalls = calls.filter((c) => c.name === "createPerson");
  console.log("createPerson args:", JSON.stringify(createCalls[0]?.args));
  assert.equal(createCalls.length, 1, "createPerson should have been called once");
  assert.deepEqual(
    createCalls[0].args,
    [42, { full_name: "Mridul" }],
    "the person should land in the newly created tree",
  );

  // The new tree becomes the active one, and its graph is loaded.
  assert.equal(
    useAppStore.getState().activeTreeId,
    42,
    "the new tree should become the active tree",
  );
  const graphCalls = calls.filter((c) => c.name === "graph");
  assert.ok(
    graphCalls.some((c) => c.args[0] === 42),
    "the new tree's graph should be loaded",
  );

  root.unmount();
});
