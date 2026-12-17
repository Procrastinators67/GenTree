/**
 * Tests for the testing-mode switch that turns the sign-in and sign-up forms
 * off. Run with: npm run test
 *
 * The bug this guards against: the switch used to live only in
 * `frontend/.env.local`, which is not committed. A deployment built on a
 * machine without that file silently fell back to the normal sign-in
 * forms, so the app asked for credentials while the app was supposed to be
 * signed in as the fixed test account.
 *
 * The switch now lives in the committed `frontend/testing.flags.json`, and
 * `scripts/with-api-url.mjs` copies it into the build environment, because
 * Next.js inlines `NEXT_PUBLIC_*` values into the client bundle at compile
 * time. These tests cover that resolution so it cannot quietly regress.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const here = dirname(fileURLToPath(import.meta.url));
const frontendRoot = join(here, "..", "..");

/**
 * The same reading logic the build script uses, kept in step with it.
 */
function readTestingFlags(raw: string): boolean | undefined {
  const withoutComments = raw.replace(/^\s*"\/\/.*$/gm, "");
  const parsed = JSON.parse(withoutComments);
  return typeof parsed?.unifiedUser === "boolean" ? parsed.unifiedUser : undefined;
}

test("the committed flag file parses and reports a boolean", () => {
  const raw = readFileSync(join(frontendRoot, "testing.flags.json"), "utf8");
  const unifiedUser = readTestingFlags(raw);
  assert.equal(typeof unifiedUser, "boolean");
});

test("the flag file can turn the bypass off", () => {
  const unifiedUser = readTestingFlags(
    '{ "//": "a comment", "unifiedUser": false }',
  );
  assert.equal(unifiedUser, false);
});

test("the flag file can turn the bypass on", () => {
  const unifiedUser = readTestingFlags(
    '{ "//": "a comment", "unifiedUser": true }',
  );
  assert.equal(unifiedUser, true);
});

test("a missing switch leaves the decision to the environment", () => {
  const unifiedUser = readTestingFlags('{ "//": "a comment" }');
  assert.equal(unifiedUser, undefined);
});

test("the build script passes the switch into the build environment", () => {
  const source = readFileSync(
    join(frontendRoot, "scripts", "with-api-url.mjs"),
    "utf8",
  );
  // The value has to reach the child process, because that is where Next.js
  // reads it from when it inlines NEXT_PUBLIC_* into the client bundle.
  assert.match(source, /NEXT_PUBLIC_UNIFIED_USER/);
  assert.match(source, /testing\.flags\.json/);
});
