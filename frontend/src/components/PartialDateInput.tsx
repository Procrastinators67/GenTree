"use client";

import { useMemo } from "react";

import { cn } from "@/lib/utils";

export interface PartialDateValue {
  /** Year, as typed by the user. Empty string means "not known". */
  year: string;
  /** Month number 1-12, or empty when unknown. */
  month: string;
  /** Day number 1-31, or empty when unknown. */
  day: string;
}

interface PartialDateInputProps {
  label: string;
  value: PartialDateValue;
  onChange: (value: PartialDateValue) => void;
  /** Shown under the fields when the year is empty. */
  hint?: string;
  className?: string;
}

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

const FIELD_CLASS =
  "w-full rounded-lg border border-[#e3e5e9] px-2.5 py-2 text-[13px] outline-none focus:border-[#349783]";

/**
 * A date field where the year is the only required part.
 *
 * Family histories rarely hold a full date, so the month and day are
 * optional: leaving them blank keeps the year as the known fact and lets
 * the caller record how precise the value is.
 */
export function PartialDateInput({
  label,
  value,
  onChange,
  hint,
  className,
}: PartialDateInputProps) {
  const days = useMemo(() => {
    const month = Number(value.month);
    const year = Number(value.year);
    if (!value.month) return Array.from({ length: 31 }, (_, i) => i + 1);
    // Month lengths, accounting for leap years.
    const length = new Date(year || 2000, month, 0).getDate();
    return Array.from({ length }, (_, i) => i + 1);
  }, [value.month, value.year]);

  const update = (patch: Partial<PartialDateValue>) =>
    onChange({ ...value, ...patch });

  return (
    <div className={className}>
      <span className="text-[12px] font-medium text-[#4b5563]">{label}</span>
      <div className="mt-1 grid grid-cols-[1.4fr_1fr_0.9fr] gap-1.5">
        <input
          type="number"
          inputMode="numeric"
          aria-label={`${label} year`}
          value={value.year}
          onChange={(e) => update({ year: e.target.value })}
          placeholder="Year"
          className={FIELD_CLASS}
        />
        <select
          aria-label={`${label} month`}
          value={value.month}
          onChange={(e) =>
            update({ month: e.target.value, day: "" })
          }
          className={cn(FIELD_CLASS, "bg-white")}
        >
          <option value="">Month</option>
          {MONTHS.map((name, index) => (
            <option key={name} value={String(index + 1)}>
              {name}
            </option>
          ))}
        </select>
        <select
          aria-label={`${label} day`}
          value={value.day}
          disabled={!value.month}
          onChange={(e) => update({ day: e.target.value })}
          className={cn(
            FIELD_CLASS,
            "bg-white",
            !value.month && "cursor-not-allowed bg-[#f7faf9] text-[#b9bec7]",
          )}
        >
          <option value="">Day</option>
          {days.map((day) => (
            <option key={day} value={String(day)}>
              {day}
            </option>
          ))}
        </select>
      </div>
      {hint && <p className="mt-1 text-[11px] text-[#6b7280]">{hint}</p>}
    </div>
  );
}
