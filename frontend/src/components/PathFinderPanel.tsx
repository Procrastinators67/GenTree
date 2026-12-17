"use client";

import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { Route, X } from "lucide-react";

import { api, errorMessage } from "@/lib/api";
import type { KinshipResult } from "@/lib/types";
import { cn } from "@/lib/utils";

interface PathFinderPanelProps {
  treeId: number;
  from: number | null;
  to: number | null;
  onClose: () => void;
  onClear: () => void;
  onPickPerson: () => void;
  pickTarget: "from" | "to";
}

export function PathFinderPanel({
  treeId,
  from,
  to,
  onClose,
  onClear,
  onPickPerson,
  pickTarget,
}: PathFinderPanelProps) {
  const [result, setResult] = useState<KinshipResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function compute() {
    if (from === null || to === null) return;
    setLoading(true);
    setError(null);
    try {
      const data = await api.findPath(treeId, from, to);
      setResult(data);
    } catch (err) {
      setError(
        errorMessage(
          err,
          "We could not work out the relationship between these two people. Please try again.",
        ),
      );
      setResult(null);
    } finally {
      setLoading(false);
    }
  }

  return (
    <motion.div
      initial={{ opacity: 0, x: -24 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: -24 }}
      className="absolute left-4 top-4 z-20 w-[320px] rounded-2xl border border-[#e3e5e9] bg-white p-4 shadow-xl"
      data-testid="path-finder-panel"
    >
      <header className="mb-3 flex items-center justify-between">
        <h2 className="flex items-center gap-1.5 text-[13.5px] font-semibold text-[#1f2937]">
          <Route size={15} className="text-[#349783]" />
          Relationship path
        </h2>
        <button
          onClick={onClose}
          aria-label="Close path finder"
          className="rounded-md p-1 text-[#6b7280] transition hover:bg-[#e3e5e9]"
        >
          <X size={15} />
        </button>
      </header>

      <div className="space-y-2">
        <SlotButton
          label="From"
          value={from}
          people={result?.people}
          active={pickTarget === "from"}
          onPick={() => onPickPerson()}
        />
        <SlotButton
          label="To"
          value={to}
          people={result?.people}
          active={pickTarget === "to"}
          onPick={() => onPickPerson()}
        />
      </div>

      <div className="mt-3 flex gap-2">
        <button
          onClick={compute}
          disabled={from === null || to === null || loading}
          className="flex-1 rounded-lg bg-[#349783] px-3 py-2 text-[12.5px] font-semibold text-white transition hover:bg-[#2b7c6b] disabled:opacity-40"
        >
          {loading ? "Computing…" : "Find relationship"}
        </button>
        <button
          onClick={onClear}
          className="rounded-lg border border-[#e3e5e9] px-3 py-2 text-[12.5px] font-medium text-[#4b5563] transition hover:bg-[#f7faf9]"
        >
          Clear
        </button>
      </div>

      <AnimatePresence>
        {error && (
          <motion.p
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="mt-3 rounded-lg bg-red-50 px-2.5 py-2 text-[12px] text-red-700"
          >
            {error}
          </motion.p>
        )}

        {result && result.found && (
          <motion.div
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="mt-3 rounded-xl border border-[#a3dbc9] bg-[#e5f5ef] p-3"
          >
            <p className="text-[11px] font-medium uppercase tracking-wide text-[#256357]">
              Relationship
            </p>
            <p className="mt-0.5 text-[16px] font-bold capitalize text-[#1e423c]">
              {result.title}
            </p>
            <p className="mt-1.5 text-[11.5px] text-[#256357]">
              {result.path_length} step{result.path_length === 1 ? "" : "s"} apart ·{" "}
              {result.relationship}
            </p>
            {result.path && result.path.length > 1 && (
              <ol className="mt-2 space-y-1 border-t border-[#a3dbc9] pt-2">
                {result.path.map((id, index) => (
                  <li
                    key={id}
                    className="flex items-center gap-1.5 text-[11.5px] text-[#256357]"
                  >
                    <span className="flex h-4 w-4 items-center justify-center rounded-full bg-white text-[9px] font-bold">
                      {index + 1}
                    </span>
                    {result.people?.[String(id)]?.full_name ?? `#${id}`}
                  </li>
                ))}
              </ol>
            )}
          </motion.div>
        )}

        {result && !result.found && (
          <motion.p
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="mt-3 rounded-lg bg-[#f7faf9] px-2.5 py-2 text-[12px] text-[#6b7280]"
          >
            No connection found between these two people.
          </motion.p>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

function SlotButton({
  label,
  value,
  people,
  active,
  onPick,
}: {
  label: string;
  value: number | null;
  people?: Record<string, { id: number; full_name: string }>;
  active: boolean;
  onPick: () => void;
}) {
  const name = value !== null ? people?.[String(value)]?.full_name : undefined;
  return (
    <button
      onClick={onPick}
      className={cn(
        "flex w-full items-center justify-between rounded-lg border px-2.5 py-2 text-left transition",
        active
          ? "border-[#349783] bg-[#e5f5ef]"
          : "border-[#e3e5e9] hover:border-[#349783] hover:bg-[#f7faf9]",
      )}
    >
      <span className="text-[12px] font-medium text-[#6b7280]">{label}</span>
      <span className="max-w-[190px] truncate text-[12.5px] font-medium text-[#1f2937]">
        {name ?? (value !== null ? `#${value}` : "Select a person")}
      </span>
    </button>
  );
}
