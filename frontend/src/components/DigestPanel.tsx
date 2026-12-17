"use client";

import { motion } from "motion/react";
import { useEffect, useState } from "react";
import { CalendarHeart, X } from "lucide-react";

import { api, errorMessage } from "@/lib/api";
import type { Digest } from "@/lib/types";

interface DigestPanelProps {
  treeId: number;
  onClose: () => void;
}

const KIND_LABELS: Record<string, string> = {
  birthday: "Birthday",
  anniversary: "Anniversary",
  memorial: "Memorial",
  milestone: "Milestone",
};

export function DigestPanel({ treeId, onClose }: DigestPanelProps) {
  const [digest, setDigest] = useState<Digest | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    api
      .digest(treeId)
      .then((data) => {
        if (!cancelled) setDigest(data);
      })
      .catch((err) => {
        console.error("Could not load the digest.", err);
        if (!cancelled) {
          setDigest(null);
          setError(
            errorMessage(
              err,
              "We could not load this digest. Check your connection and try again.",
            ),
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [treeId]);

  return (
    <motion.aside
      initial={{ x: 40, opacity: 0 }}
      animate={{ x: 0, opacity: 1 }}
      exit={{ x: 40, opacity: 0 }}
      transition={{ type: "spring", stiffness: 280, damping: 30 }}
      className="panel-scroll absolute right-0 top-0 z-20 flex h-full w-[360px] flex-col overflow-y-auto border-l border-[#e3e5e9] bg-white shadow-xl"
      data-testid="digest-panel"
    >
      <header className="sticky top-0 z-10 flex items-center justify-between border-b border-[#e3e5e9] bg-white px-4 py-3">
        <h2 className="flex items-center gap-1.5 text-[14px] font-semibold text-[#1f2937]">
          <CalendarHeart size={16} className="text-[#349783]" />
          On this day
        </h2>
        <button
          onClick={onClose}
          aria-label="Close digest"
          className="rounded-md p-1 text-[#6b7280] transition hover:bg-[#e3e5e9]"
        >
          <X size={16} />
        </button>
      </header>

      <div className="px-4 py-4">
        {error ? (
          <div className="rounded-xl border border-dashed border-[#e3e5e9] px-4 py-8 text-center">
            <p className="text-[13px] font-medium text-[#4b5563]">
              We could not load this digest
            </p>
            <p className="mt-1 text-[12px] text-[#949aa6]">{error}</p>
          </div>
        ) : !digest ? (
          <p className="text-[12.5px] text-[#949aa6]">Loading…</p>
        ) : digest.entries.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#e3e5e9] px-4 py-8 text-center">
            <p className="text-[13px] font-medium text-[#4b5563]">
              Nothing this week
            </p>
            <p className="mt-1 text-[12px] text-[#949aa6]">
              Birthdays, anniversaries and milestones will show up here.
            </p>
          </div>
        ) : (
          <ul className="space-y-2">
            {digest.entries.map((entry, index) => (
              <motion.li
                key={`${entry.person_id}-${entry.kind}-${index}`}
                initial={{ opacity: 0, x: 12 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: index * 0.04 }}
                className="rounded-xl border border-[#e3e5e9] p-3"
              >
                <div className="mb-1 flex items-center justify-between">
                  <span className="rounded-full bg-[#e5f5ef] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[#256357]">
                    {KIND_LABELS[entry.kind] ?? entry.kind}
                  </span>
                  <span className="text-[11px] text-[#949aa6]">{entry.date}</span>
                </div>
                <p className="text-[13px] font-medium text-[#1f2937]">
                  {entry.label}
                </p>
                {entry.detail && (
                  <p className="mt-0.5 text-[11.5px] text-[#6b7280]">
                    {entry.detail}
                  </p>
                )}
              </motion.li>
            ))}
          </ul>
        )}
      </div>
    </motion.aside>
  );
}
