/**
 * Regression tests for the sign-in -> dashboard session handoff.
 *
 * The bug: `LoginPage` mounted an effect that called `logout()` whenever
 * `currentUser` was non-null. Because that effect re-ran as soon as
 * `setSession()` populated the user, it wiped the freshly issued token
 * before the router navigation to /tree finished, so the tree page rendered
 * its "Please sign in" branch.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

/**
 * Minimal stand-in for the zustand store, mirroring `useAppStore`:
 * `logout()` clears the token and the user, and subscribers are notified.
 */
function createStore(initial: { token: string | null; user: unknown } = { token: null, user: null }) {
  let state = { ...initial };
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((l) => l());
  return {
    get: () => state,
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    setSession: (token: string, user: unknown) => {
      state = { ...state, token, user };
      notify();
    },
    logout: () => {
      state = { ...state, token: null, user: null };
      notify();
    },
  };
}

/**
 * Reimplementation of the buggy effect from `LoginPage`:
 * every time `currentUser` becomes truthy, clear the session.
 */
function buggyEffect(store: ReturnType<typeof createStore>) {
  let currentUser = store.get().user;
  const check = () => {
    const nextUser = store.get().user;
    if (nextUser && nextUser !== currentUser) {
      currentUser = nextUser;
      store.logout();
      currentUser = store.get().user;
    }
  };
  const unsubscribe = store.subscribe(check);
  // React runs effects after mount: the initial render is a check too.
  check();
  return unsubscribe;
}

/**
 * The fixed behaviour: the "switch account" reset must only happen for a
 * session that was already established when the page loaded, never for the
 * session this page just created.
 *
 * The guard is a ref holding the user observed at mount time; the reset runs
 * exactly once, on mount, and is never re-armed afterwards.
 */
function fixedEffect(store: ReturnType<typeof createStore>, initialUser: unknown) {
  let mounted = false;
  const check = () => {
    if (!mounted) {
      mounted = true;
      if (initialUser) {
        store.logout();
      }
      return;
    }
    // Later changes are the session this page just created: keep it.
  };
  const unsubscribe = store.subscribe(check);
  check();
  return unsubscribe;
}

test("buggy effect clears the token right after sign-in", () => {
  const store = createStore();
  buggyEffect(store);

  // The login handler: set tokens, fetch profile, setSession, then navigate.
  store.setSession("access-token", { id: 1, username: "ada" });

  assert.equal(store.get().token, null, "token should have been wiped");
  assert.equal(store.get().user, null);
});

test("fixed effect keeps the token across the sign-in navigation", () => {
  const store = createStore();
  // Page loaded with no signed-in user, so there is nothing to reset.
  fixedEffect(store, store.get().user);

  store.setSession("access-token", { id: 1, username: "ada" });

  assert.equal(store.get().token, "access-token");
  assert.deepEqual(store.get().user, { id: 1, username: "ada" });
});

test("fixed effect still resets a session that pre-dates the page load", () => {
  const store = createStore({ token: "old-token", user: { id: 7, username: "old" } });
  // Page loaded while another account was signed in: that one must be dropped.
  fixedEffect(store, store.get().user);

  assert.equal(store.get().token, null);
  assert.equal(store.get().user, null);
});
