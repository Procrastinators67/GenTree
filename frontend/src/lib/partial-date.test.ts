import assert from "node:assert/strict";
import { test } from "node:test";

import {
  dateToPartial,
  partialToPayload,
  precisionFor,
  toApiFields,
} from "./partial-date";

test("a person with only a year shows that year and no month or day", () => {
  const value = dateToPartial(null, 1945, "year");
  assert.deepEqual(value, { year: "1945", month: "", day: "" });
});

test("a person with no date at all shows empty fields", () => {
  const value = dateToPartial(null, null, "unknown");
  assert.deepEqual(value, { year: "", month: "", day: "" });
});

test("a month-precision date shows the month but not the day", () => {
  // The API stores a known month as the first day of that month.
  const value = dateToPartial("1945-03-01", 1945, "month");
  assert.deepEqual(value, { year: "1945", month: "3", day: "" });
});

test("an exact date shows the month and the day", () => {
  const value = dateToPartial("1945-03-12", 1945, "exact");
  assert.deepEqual(value, { year: "1945", month: "3", day: "12" });
});

test("a zero-padded day is reported without the padding", () => {
  // The dropdown options are plain numbers, so "09" would match nothing.
  const value = dateToPartial("1945-09-09", 1945, "exact");
  assert.deepEqual(value, { year: "1945", month: "9", day: "9" });
});

test("a zero-padded month is reported without the padding", () => {
  const value = dateToPartial("1945-01-01", 1945, "month");
  assert.deepEqual(value, { year: "1945", month: "1", day: "" });
});

test("a year alone produces a payload with only the year", () => {
  const payload = partialToPayload({ year: "1945", month: "", day: "" });
  assert.deepEqual(payload, { year: 1945, month: null, day: null });
});

test("a year and month produces a payload with the month and no day", () => {
  const payload = partialToPayload({ year: "1945", month: "3", day: "" });
  assert.deepEqual(payload, { year: 1945, month: 3, day: null });
});

test("a full date produces a payload with every part", () => {
  const payload = partialToPayload({ year: "1945", month: "3", day: "12" });
  assert.deepEqual(payload, { year: 1945, month: 3, day: 12 });
});

test("blank fields become null rather than zero", () => {
  const payload = partialToPayload({ year: "", month: "", day: "" });
  assert.deepEqual(payload, { year: null, month: null, day: null });
});

test("a year and month is stored with month precision", () => {
  const precision = precisionFor({ year: "1945", month: "3", day: "" }, "year");
  assert.equal(precision, "month");
});

test("a full date is stored with exact precision", () => {
  const precision = precisionFor({ year: "1945", month: "3", day: "12" }, "year");
  assert.equal(precision, "exact");
});

test("a lone year keeps the precision the user chose", () => {
  assert.equal(
    precisionFor({ year: "1945", month: "", day: "" }, "about"),
    "about",
  );
  assert.equal(
    precisionFor({ year: "1945", month: "", day: "" }, "before"),
    "before",
  );
});

test("a lone year defaults to year precision when none was chosen", () => {
  assert.equal(
    precisionFor({ year: "1945", month: "", day: "" }, "unknown"),
    "year",
  );
});

test("a lone year drops an exact or month precision", () => {
  // "exact" and "month" describe a date that has a month or a day, so they
  // cannot survive the user clearing those fields.
  assert.equal(
    precisionFor({ year: "1945", month: "", day: "" }, "exact"),
    "year",
  );
  assert.equal(
    precisionFor({ year: "1945", month: "", day: "" }, "month"),
    "year",
  );
});

test("no date at all is unknown", () => {
  const precision = precisionFor({ year: "", month: "", day: "" }, "year");
  assert.equal(precision, "unknown");
});

test("the payload is flattened into the API's field names", () => {
  const fields = toApiFields("birth", { year: 1945, month: 3, day: null });
  assert.deepEqual(fields, {
    birth_year: 1945,
    birth_month: 3,
    birth_day: null,
  });
});

test("the death date uses its own field names", () => {
  const fields = toApiFields("death", { year: null, month: null, day: null });
  assert.deepEqual(fields, {
    death_year: null,
    death_month: null,
    death_day: null,
  });
});
