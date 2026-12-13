"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { X, Plus, Heart, Trash2, ChevronDown } from "lucide-react";

import { api, ApiError } from "@/lib/api";
import type { LifeEvent, Person } from "@/lib/types";
import { cn } from "@/lib/utils";

interface ProfilePanelProps {
  person: Person;
  treeId: number;
  canEdit: boolean;
  onClose: () => void;
  onChanged: () => void;
  onFocus: (id: number) => void;
}

type Relation = "parent" | "child" | "sibling" | "spouse";

const RELATION_LABELS: Record<Relation, string> = {
  parent: "Add Parent",
  child: "Add Child",
  sibling: "Add Sibling",
  spouse: "Add Spouse",
};

export function ProfilePanel({
  person,
  treeId,
  canEdit,
  onClose,
  onChanged,
  onFocus,
}: ProfilePanelProps) {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [addingRelation, setAddingRelation] = useState<Relation | null>(null);
  const [relativeName, setRelativeName] = useState("");
  const [events, setEvents] = useState<LifeEvent[]>([]);
  const [showEvents, setShowEvents] = useState(false);

  const [form, setForm] = useState({
    full_name: person.full_name,
    nickname: person.nickname,
    gender: person.gender,
    birth_year: person.birth_year?.toString() ?? "",
    birth_precision: person.birth_precision,
    death_year: person.death_year?.toString() ?? "",
    death_precision: person.death_precision,
    birthplace: person.birthplace,
    residence: person.residence,
    bio: person.bio,
  });

  useEffect(() => {
    setForm({
      full_name: person.full_name,
      nickname: person.nickname,
      gender: person.gender,
      birth_year: person.birth_year?.toString() ?? "",
      birth_precision: person.birth_precision,
      death_year: person.death_year?.toString() ?? "",
      death_precision: person.death_precision,
      birthplace: person.birthplace,
      residence: person.residence,
      bio: person.bio,
    });
    setEditing(false);
    setError(null);
  }, [person]);

  useEffect(() => {
    let cancelled = false;
    api
      .lifeEvents(person.id)
      .then((data) => {
        if (!cancelled) setEvents(data);
      })
      .catch(() => {
        if (!cancelled) setEvents([]);
      });
    return () => {
      cancelled = true;
    };
  }, [person.id]);

  async function handleSave() {
    setSaving(true);
    setError(null);
    try {
      await api.updatePerson(person.id, {
        full_name: form.full_name,
        nickname: form.nickname,
        gender: form.gender,
        birth_year: form.birth_year ? Number(form.birth_year) : null,
        birth_precision: form.birth_precision,
        death_year: form.death_year ? Number(form.death_year) : null,
        death_precision: form.death_precision,
        birthplace: form.birthplace,
        residence: form.residence,
        bio: form.bio,
      });
      setEditing(false);
      onChanged();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Could not save changes.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleAddRelative() {
    if (!addingRelation || !relativeName.trim()) return;
    setSaving(true);
    setError(null);
    try {
      await api.addRelative(treeId, {
        relation: addingRelation,
        anchor_id: person.id,
        new_person: { full_name: relativeName.trim() },
      });
      setRelativeName("");
      setAddingRelation(null);
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not add relative.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!window.confirm(`Delete ${person.full_name}? This cannot be undone.`)) {
      return;
    }
    setSaving(true);
    try {
      await api.deletePerson(person.id);
      onChanged();
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not delete person.");
      setSaving(false);
    }
  }

  async function handleCollapse() {
    try {
      await api.toggleCollapse(person.id);
      onChanged();
    } catch {
      setError("Could not toggle collapse.");
    }
  }

  return (
    <motion.aside
      initial={{ x: 40, opacity: 0 }}
      animate={{ x: 0, opacity: 1 }}
      exit={{ x: 40, opacity: 0 }}
      transition={{ type: "spring", stiffness: 280, damping: 30 }}
      className="panel-scroll absolute right-0 top-0 z-20 flex h-full w-[380px] flex-col overflow-y-auto border-l border-[#e3e5e9] bg-white shadow-xl"
      data-testid="profile-panel"
    >
      <header className="sticky top-0 z-10 flex items-start justify-between gap-2 border-b border-[#e3e5e9] bg-white px-4 py-3">
        <div className="min-w-0">
          <h2 className="truncate text-[15px] font-semibold text-[#1f2937]">
            {person.full_name}
          </h2>
          <p className="truncate text-[12px] text-[#6b7280]">
            {[person.birth_label, person.death_label].filter(Boolean).join(" – ") ||
              "No dates recorded"}
          </p>
        </div>
        <button
          onClick={onClose}
          aria-label="Close profile"
          className="rounded-md p-1 text-[#6b7280] transition hover:bg-[#e3e5e9] hover:text-[#1f2937]"
        >
          <X size={16} />
        </button>
      </header>

      <div className="space-y-4 px-4 py-4">
        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[12.5px] text-red-700">
            {error}
          </div>
        )}

        {editing ? (
          <div className="space-y-3">
            <label className="block">
              <span className="text-[12px] font-medium text-[#4b5563]">Full name</span>
              <input
                value={form.full_name}
                onChange={(e) => setForm({ ...form, full_name: e.target.value })}
                className="mt-1 w-full rounded-lg border border-[#e3e5e9] px-3 py-2 text-[13px] outline-none focus:border-[#349783]"
              />
            </label>

            <label className="block">
              <span className="text-[12px] font-medium text-[#4b5563]">Nickname</span>
              <input
                value={form.nickname}
                onChange={(e) => setForm({ ...form, nickname: e.target.value })}
                className="mt-1 w-full rounded-lg border border-[#e3e5e9] px-3 py-2 text-[13px] outline-none focus:border-[#349783]"
              />
            </label>

            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="text-[12px] font-medium text-[#4b5563]">Gender</span>
                <select
                  value={form.gender}
                  onChange={(e) =>
                    setForm({ ...form, gender: e.target.value as Person["gender"] })
                  }
                  className="mt-1 w-full rounded-lg border border-[#e3e5e9] bg-white px-2 py-2 text-[13px] outline-none focus:border-[#349783]"
                >
                  <option value="M">Male</option>
                  <option value="F">Female</option>
                  <option value="O">Other</option>
                  <option value="U">Unknown</option>
                </select>
              </label>

              <label className="block">
                <span className="text-[12px] font-medium text-[#4b5563]">
                  Birth precision
                </span>
                <select
                  value={form.birth_precision}
                  onChange={(e) =>
                    setForm({ ...form, birth_precision: e.target.value as never })
                  }
                  className="mt-1 w-full rounded-lg border border-[#e3e5e9] bg-white px-2 py-2 text-[13px] outline-none focus:border-[#349783]"
                >
                  <option value="exact">Exact</option>
                  <option value="year">Year</option>
                  <option value="about">About (c.)</option>
                  <option value="before">Before</option>
                  <option value="after">After</option>
                  <option value="decade">Decade</option>
                  <option value="unknown">Unknown</option>
                </select>
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="text-[12px] font-medium text-[#4b5563]">Birth year</span>
                <input
                  type="number"
                  value={form.birth_year}
                  onChange={(e) => setForm({ ...form, birth_year: e.target.value })}
                  placeholder="e.g. 1945"
                  className="mt-1 w-full rounded-lg border border-[#e3e5e9] px-3 py-2 text-[13px] outline-none focus:border-[#349783]"
                />
              </label>

              <label className="block">
                <span className="text-[12px] font-medium text-[#4b5563]">Death year</span>
                <input
                  type="number"
                  value={form.death_year}
                  onChange={(e) => setForm({ ...form, death_year: e.target.value })}
                  placeholder="e.g. 2010"
                  className="mt-1 w-full rounded-lg border border-[#e3e5e9] px-3 py-2 text-[13px] outline-none focus:border-[#349783]"
                />
              </label>
            </div>

            <label className="block">
              <span className="text-[12px] font-medium text-[#4b5563]">Birthplace</span>
              <input
                value={form.birthplace}
                onChange={(e) => setForm({ ...form, birthplace: e.target.value })}
                className="mt-1 w-full rounded-lg border border-[#e3e5e9] px-3 py-2 text-[13px] outline-none focus:border-[#349783]"
              />
            </label>

            <label className="block">
              <span className="text-[12px] font-medium text-[#4b5563]">Bio</span>
              <textarea
                value={form.bio}
                onChange={(e) => setForm({ ...form, bio: e.target.value })}
                rows={3}
                className="mt-1 w-full resize-none rounded-lg border border-[#e3e5e9] px-3 py-2 text-[13px] outline-none focus:border-[#349783]"
              />
            </label>

            <div className="flex gap-2">
              <button
                onClick={handleSave}
                disabled={saving}
                className="flex-1 rounded-lg bg-[#349783] px-3 py-2 text-[13px] font-semibold text-white transition hover:bg-[#2b7c6b] disabled:opacity-50"
              >
                {saving ? "Saving…" : "Save"}
              </button>
              <button
                onClick={() => setEditing(false)}
                className="rounded-lg border border-[#e3e5e9] px-3 py-2 text-[13px] font-medium text-[#4b5563] transition hover:bg-[#f7faf9]"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <>
            <dl className="space-y-2 text-[13px]">
              <Row label="Nickname" value={person.nickname || "—"} />
              <Row label="Gender" value={genderLabel(person.gender)} />
              <Row label="Born" value={person.birth_label || "—"} />
              <Row label="Died" value={person.death_label || "—"} />
              <Row label="Birthplace" value={person.birthplace || "—"} />
              <Row label="Residence" value={person.residence || "—"} />
              <Row label="Bio" value={person.bio || "—"} />
            </dl>

            {canEdit && (
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() => setEditing(true)}
                  className="rounded-lg bg-[#349783] px-3 py-1.5 text-[12.5px] font-semibold text-white transition hover:bg-[#2b7c6b]"
                >
                  Edit
                </button>
                <button
                  onClick={handleCollapse}
                  className="rounded-lg border border-[#e3e5e9] px-3 py-1.5 text-[12.5px] font-medium text-[#4b5563] transition hover:bg-[#e5f5ef]"
                >
                  {person.is_collapsed ? "Expand branch" : "Collapse branch"}
                </button>
                <button
                  onClick={() => onFocus(person.id)}
                  className="rounded-lg border border-[#e3e5e9] px-3 py-1.5 text-[12.5px] font-medium text-[#4b5563] transition hover:bg-[#e5f5ef]"
                >
                  Focus
                </button>
                <button
                  onClick={handleDelete}
                  className="ml-auto rounded-lg border border-red-200 px-3 py-1.5 text-[12.5px] font-medium text-red-600 transition hover:bg-red-50"
                >
                  <Trash2 size={13} className="mr-1 inline" />
                  Delete
                </button>
              </div>
            )}

            {/* Add relative actions */}
            {canEdit && (
              <div className="rounded-xl border border-[#e3e5e9] p-3">
                <div className="mb-2 flex items-center gap-1.5 text-[12px] font-semibold text-[#4b5563]">
                  <Plus size={14} className="text-[#349783]" />
                  Add a relative
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {(Object.keys(RELATION_LABELS) as Relation[]).map((relation) => (
                    <button
                      key={relation}
                      onClick={() => {
                        setAddingRelation(
                          addingRelation === relation ? null : relation,
                        );
                        setRelativeName("");
                      }}
                      className={cn(
                        "rounded-lg border px-2.5 py-2 text-[12px] font-medium transition",
                        addingRelation === relation
                          ? "border-[#349783] bg-[#e5f5ef] text-[#256357]"
                          : "border-[#e3e5e9] text-[#4b5563] hover:bg-[#f7faf9]",
                      )}
                    >
                      {RELATION_LABELS[relation]}
                    </button>
                  ))}
                </div>

                <AnimatePresence>
                  {addingRelation && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: "auto", opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      className="overflow-hidden"
                    >
                      <div className="mt-2.5 flex gap-2">
                        <input
                          autoFocus
                          value={relativeName}
                          onChange={(e) => setRelativeName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") handleAddRelative();
                          }}
                          placeholder="Full name of the relative"
                          className="flex-1 rounded-lg border border-[#e3e5e9] px-2.5 py-1.5 text-[12.5px] outline-none focus:border-[#349783]"
                        />
                        <button
                          onClick={handleAddRelative}
                          disabled={saving || !relativeName.trim()}
                          className="rounded-lg bg-[#349783] px-3 py-1.5 text-[12.5px] font-semibold text-white transition hover:bg-[#2b7c6b] disabled:opacity-40"
                        >
                          Add
                        </button>
                      </div>
                      <p className="mt-1.5 text-[11px] text-[#6b7280]">
                        Creates the person and links them without disturbing the
                        layout.
                      </p>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            )}

            {/* Life events */}
            <div className="rounded-xl border border-[#e3e5e9]">
              <button
                onClick={() => setShowEvents(!showEvents)}
                className="flex w-full items-center justify-between px-3 py-2.5 text-[12.5px] font-semibold text-[#4b5563]"
              >
                <span className="flex items-center gap-1.5">
                  <Heart size={13} className="text-[#349783]" />
                  Life events ({events.length})
                </span>
                <ChevronDown
                  size={14}
                  className={cn(
                    "transition-transform",
                    showEvents && "rotate-180",
                  )}
                />
              </button>
              <AnimatePresence initial={false}>
                {showEvents && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: "auto", opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    className="overflow-hidden"
                  >
                    <ul className="space-y-1.5 px-3 pb-3">
                      {events.length === 0 && (
                        <li className="text-[12px] text-[#6b7280]">
                          No milestones recorded yet.
                        </li>
                      )}
                      {events.map((event) => (
                        <li
                          key={event.id}
                          className="rounded-lg bg-[#f7faf9] px-2.5 py-2 text-[12px]"
                        >
                          <div className="font-medium text-[#1f2937]">
                            {event.title}
                          </div>
                          <div className="text-[11px] text-[#6b7280]">
                            {event.event_year ?? event.event_date ?? "—"} ·{" "}
                            {event.category}
                          </div>
                        </li>
                      ))}
                    </ul>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </>
        )}
      </div>
    </motion.aside>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="shrink-0 text-[#6b7280]">{label}</dt>
      <dd className="truncate text-right font-medium text-[#1f2937]">{value}</dd>
    </div>
  );
}

function genderLabel(gender: Person["gender"]): string {
  switch (gender) {
    case "M":
      return "Male";
    case "F":
      return "Female";
    case "O":
      return "Other";
    default:
      return "Unknown";
  }
}
