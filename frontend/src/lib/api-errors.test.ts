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

import { extractErrorMessage, statusFallbackMessage } from "./api";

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
  assert.equal(
    extractErrorMessage(null, 500),
    "Something went wrong on our end. Your work was not saved. Please try again.",
  );
  assert.equal(
    extractErrorMessage({}, 502),
    "Something went wrong on our end. Your work was not saved. Please try again.",
  );
  assert.equal(
    extractErrorMessage({ detail: "" }, 400),
    "Those details do not look right. Please check them and try again.",
  );
});

test("a single field with a bare string is reported", () => {
  assert.equal(
    extractErrorMessage(
      { password: "This password is too short." },
      400,
    ),
    "This password is too short.",
  );
});

test("a detail holding a list of messages is joined", () => {
  assert.equal(
    extractErrorMessage({ detail: ["First problem.", "Second problem."] }, 400),
    "First problem. Second problem.",
  );
});

test("an HTML error page is never shown to the person", () => {
  const page =
    "<!DOCTYPE html><html><head><title>Server Error (500)</title></head>" +
    "<body><h1>Server Error (500)</h1></body></html>";
  const message = extractErrorMessage(page, 500);
  assert.equal(
    message,
    "Something went wrong on our end. Your work was not saved. Please try again.",
  );
  assert.ok(!message.includes("<"), "the HTML must not reach the interface");
});

test("a body that is not text at all falls back to the status", () => {
  assert.equal(
    extractErrorMessage(42, 400),
    "Those details do not look right. Please check them and try again.",
  );
  assert.equal(
    extractErrorMessage(true, 403),
    "You do not have permission to do that.",
  );
});

// --- the message for each status code ---

test("a 400 asks the person to check the details", () => {
  assert.equal(
    statusFallbackMessage(400),
    "Those details do not look right. Please check them and try again.",
  );
});

test("a 401 says the session has expired", () => {
  assert.equal(
    statusFallbackMessage(401),
    "Your session has expired. Please sign in again.",
  );
});

test("a 403 says there is no permission", () => {
  assert.equal(
    statusFallbackMessage(403),
    "You do not have permission to do that.",
  );
});

test("a 404 says the thing could not be found", () => {
  assert.equal(
    statusFallbackMessage(404),
    "We could not find what you were looking for.",
  );
});

test("a 409 says it clashes with something that exists", () => {
  assert.equal(
    statusFallbackMessage(409),
    "That conflicts with something that already exists.",
  );
});

test("a 413 says the file is too large", () => {
  assert.equal(statusFallbackMessage(413), "That file is too large.");
});

test("a 429 asks the person to wait", () => {
  assert.equal(
    statusFallbackMessage(429),
    "Too many attempts. Please wait a moment and try again.",
  );
});

test("a 500 blames our side and says the work was not saved", () => {
  assert.equal(
    statusFallbackMessage(500),
    "Something went wrong on our end. Your work was not saved. Please try again.",
  );
  assert.equal(
    statusFallbackMessage(503),
    "Something went wrong on our end. Your work was not saved. Please try again.",
  );
});

test("no message names a status code", () => {
  for (const status of [400, 401, 403, 404, 409, 413, 429, 500, 502, 503]) {
    const message = statusFallbackMessage(status);
    assert.ok(
      !message.includes(String(status)),
      `the message for ${status} must not name the status code`,
    );
    assert.ok(
      !/Request failed/i.test(message),
      `the message for ${status} must not read like a status report`,
    );
    assert.ok(
      !message.startsWith("Error"),
      `the message for ${status} must not start with "Error"`,
    );
  }
});
