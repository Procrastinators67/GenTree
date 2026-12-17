"use client";

import { motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { Search, X } from "lucide-react";

import { api, errorMessage } from "@/lib/api";
import type { Person } from "@/lib/types";

interface SearchPanelProps {
  people: Person[];
  onJump: (id: number) => void;
  onClose: () => void;
  onPickPathStart: (id: number) => void;
  onPickPathEnd: (id: number) => void;
  pathMode: boolean;
  /** Which path slot the next pick should fill. */
  pathTarget: "from" | "to";
}

export function SearchPanel({
  people,
  onJump,
  onClose,
  onPickPathStart,
  onPickPathEnd,
  pathMode,
  pathTarget,
}: SearchPanelProps) {
  const [query, setQuery] = useState("");
  const [remote, setRemote] = useState<
    Array<{ id: number; full_name: string; tree_name: string; birth_label: string }>
  >([]);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    if (query.trim().length < 2) {
      setRemote([]);
      setError(null);
      return;
    }
    const handle = window.setTimeout(() => {
      api
        .searchPeople(query.trim())
        .then((results) => {
          setRemote(results);
          setError(null);
        })
        .catch((err) => {
          // A search that could not run must not look like a search that
          // found nothing, so the reason is shown instead.
          console.error("Could not run the search.", err);
          setRemote([]);
          setError(
            errorMessage(
              err,
              "We could not search just now. Check your connection and try again.",
            ),
          );
        });
    }, 250);
    return () => window.clearTimeout(handle);
  }, [query]);

  const local = people.filter((person) => {
    if (!query.trim()) return false;
    const q = query.trim().toLowerCase();
    return (
      person.full_name.toLowerCase().includes(q) ||
      person.nickname.toLowerCase().includes(q) ||
      person.birthplace.toLowerCase().includes(q)
    );
  });

  const handlePick = (id: number) => {
    if (pathMode) {
      // The parent decides which slot this pick fills.
      if (pathTarget === "from") {
        onPickPathStart(id);
      } else {
        onPickPathEnd(id);
      }
    } else {
      onJump(id);
      onClose();
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: -8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8 }}
      className="absolute left-1/2 top-4 z-30 w-[440px] max-w-[92vw] -translate-x-1/2 rounded-2xl border border-[#e3e5e9] bg-white shadow-xl"
      data-testid="search-panel"
    >
      <div className="flex items-center gap-2 border-b border-[#e3e5e9] px-3.5 py-2.5">
        <Search size={15} className="text-[#949aa6]" />
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={pathMode ? "Pick a person…" : "Search people by name or place…"}
          className="flex-1 bg-transparent text-[13.5px] outline-none placeholder:text-[#949aa6]"
        />
        <button
          onClick={onClose}
          aria-label="Close search"
          className="rounded-md p-1 text-[#6b7280] transition hover:bg-[#e3e5e9]"
        >
          <X size={15} />
        </button>
      </div>

      <div className="panel-scroll max-h-[340px] overflow-y-auto p-1.5">
        {query.trim().length < 2 ? (
          <p className="px-3 py-6 text-center text-[12.5px] text-[#949aa6]">
            Type at least two characters to search.
          </p>
        ) : error ? (
          <p className="px-3 py-6 text-center text-[12.5px] text-[#949aa6]">
            {error}
          </p>
        ) : local.length === 0 && remote.length === 0 ? (
          <p className="px-3 py-6 text-center text-[12.5px] text-[#949aa6]">
            No people found for “{query}”.
          </p>
        ) : (
          <>
            {local.length > 0 && (
              <>
                <p className="px-2.5 pb-1 pt-2 text-[10.5px] font-semibold uppercase tracking-wide text-[#949aa6]">
                  In this tree
                </p>
                {local.map((person) => (
                  <ResultRow
                    key={person.id}
                    name={person.full_name}
                    subtitle={person.birth_label || person.birthplace || "—"}
                    onClick={() => handlePick(person.id)}
                  />
                ))}
              </>
            )}
            {remote.length > 0 && (
              <>
                <p className="px-2.5 pb-1 pt-2 text-[10.5px] font-semibold uppercase tracking-wide text-[#949aa6]">
                  Across your trees
                </p>
                {remote.map((person) => (
                  <ResultRow
                    key={`r-${person.id}`}
                    name={person.full_name}
                    subtitle={`${person.tree_name} · ${person.birth_label || "—"}`}
                    onClick={() => handlePick(person.id)}
                  />
                ))}
              </>
            )}
          </>
        )}
      </div>
    </motion.div>
  );
}

function ResultRow({
  name,
  subtitle,
  onClick,
}: {
  name: string;
  subtitle: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className="flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left transition hover:bg-[#e5f5ef]"
    >
      <span className="min-w-0">
        <span className="block truncate text-[13px] font-medium text-[#1f2937]">
          {name}
        </span>
        <span className="block truncate text-[11.5px] text-[#6b7280]">{subtitle}</span>
      </span>
    </button>
  );
}
