/**
 * API error message tests. Run with: npm run test
 *
 * The bug: `apiRequest` only looked for a `detail` key when building the
 * error message. Django REST Framework reports field validation errors as
 * `{"username": ["This username is taken."]}`, so every field level error
 * fell through to "Request failed with status 400" and the user was never
 * told what was actually wrong.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { extractErrorMessage } from "./api";

test("a field error reports the server's message", () => {
  assert.equal(
    extractErrorMessage({ username: ["This username is taken."] }, 400),
    "This username is taken.",
  );
});

test("a detail error reports the server's message", () => {
  assert.equal(
    extractErrorMessage({ detail: "Authentication credentials were not provided." }, 401),
    "Authentication credentials were not provided.",
  );
});

test("several field errors are joined", () => {
  assert.equal(
    extractErrorMessage(
      {
        username: ["This username is taken."],
        email: ["An account with this email exists."],
      },
      400,
    ),
    "This username is taken. An account with this email exists.",
  );
});

test("a non-string field value is ignored", () => {
  assert.equal(
    extractErrorMessage({ username: ["Taken."], count: 3 }, 400),
    "Taken.",
  );
});

test("a bare list of errors is reported", () => {
  assert.equal(
    extractErrorMessage(["Something went wrong."], 400),
    "Something went wrong.",
  );
});

test("a plain string body is reported as-is", () => {
  assert.equal(extractErrorMessage("Server exploded", 500), "Server exploded");
});

test("an unusable payload falls back to the status", () => {
  assert.equal(extractErrorMessage(null, 500), "Request failed with status 500");
  assert.equal(extractErrorMessage({}, 502), "Request failed with status 502");
  assert.equal(
    extractErrorMessage({ detail: "" }, 400),
    "Request failed with status 400",
  );
});
