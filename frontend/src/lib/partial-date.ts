import type { PartialDateValue } from "@/components/PartialDateInput";

export interface PartialDatePayload {
  year: number | null;
  month: number | null;
  day: number | null;
}

/**
 * Split a stored `YYYY-MM-DD` date into the partial-date input's fields.
 *
 * The API stores a known month as the first day of that month, so the day is
 * only reported when the person is recorded as an exact date.
 *
 * The month and day are returned without a leading zero, because the input
 * builds its options as plain numbers ("7", not "07"). A zero-padded value
 * would match no option and the dropdown would silently show nothing.
 */
export function dateToPartial(
  dateValue: string | null | undefined,
  year: number | null | undefined,
  precision: string | undefined,
): PartialDateValue {
  if (!dateValue) {
    return { year: year != null ? String(year) : "", month: "", day: "" };
  }

  const [yearPart, monthPart, dayPart] = dateValue.split("-");
  const isExact = precision === "exact";
  const plain = (part: string | undefined): string => {
    if (part === undefined) return "";
    const trimmed = part.replace(/^0+(?=\d)/, "");
    return trimmed === "" ? part : trimmed;
  };

  return {
    year: yearPart ?? (year != null ? String(year) : ""),
    month: plain(monthPart),
    day: isExact ? plain(dayPart) : "",
  };
}

/**
 * Build the API payload for a partially known date.
 *
 * The year is sent on its own; the month and day are only sent when they are
 * known, so the server can tell "only the year" from "the year and month".
 */
export function partialToPayload(value: PartialDateValue): PartialDatePayload {
  const year = value.year.trim() ? Number(value.year) : null;
  const month = value.month ? Number(value.month) : null;
  const day = value.day ? Number(value.day) : null;

  return { year, month, day };
}

/**
 * The precision to store for a partially known date.
 *
 * A full date is "exact"; a year and month is "month"; a lone year keeps the
 * precision the user already chose (year, about, before, after, decade).
 *
 * A fallback of "exact" or "month" describes a date that has a month or a
 * day, so it cannot survive the user clearing those fields: a lone year falls
 * back to "year" instead.
 */
export function precisionFor(value: PartialDateValue, fallback: string): string {
  if (!value.year.trim()) return "unknown";
  if (value.month && value.day) return "exact";
  if (value.month) return "month";
  const yearLevel = ["year", "about", "before", "after", "decade"];
  return yearLevel.includes(fallback) ? fallback : "year";
}

/** Flatten a payload for a date into the API's flat field names. */
export function toApiFields(
  prefix: "birth" | "death",
  payload: PartialDatePayload,
): Record<string, number | null> {
  return {
    [`${prefix}_year`]: payload.year,
    [`${prefix}_month`]: payload.month,
    [`${prefix}_day`]: payload.day,
  };
}
