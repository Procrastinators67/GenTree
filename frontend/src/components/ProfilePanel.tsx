"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { X, Plus, Heart, Trash2, ChevronDown } from "lucide-react";

import { api, errorMessage } from "@/lib/api";
import {
  CHILD_OPTIONS,
  describePerson,
  partnerCandidates,
  partnersOf,
  UNKNOWN_FATHER_NAME,
  UNKNOWN_MOTHER_NAME,
  type ChildOption,
} from "@/lib/add-relative";
import {
  dateToPartial,
  partialToPayload,
  precisionFor,
  toApiFields,
} from "@/lib/partial-date";
import type { LifeEvent, Marriage, Person } from "@/lib/types";
import { cn } from "@/lib/utils";

import { PartialDateInput } from "@/components/PartialDateInput";

interface ProfilePanelProps {
  person: Person;
  treeId: number;
  canEdit: boolean;
  /** Everybody in the tree, so an existing member can be picked. */
  people?: Person[];
  /** The unions of the tree, so the partners can be found. */
  marriages?: Marriage[];
  onClose: () => void;
  onChanged: () => void;
  onFocus: (id: number) => void;
}

type Relation = "parent" | "child" | "sibling" | "spouse";

const RELATION_LABELS: Record<Relation, string> = {
  parent: "Add Parent",
  child: "Add Child",
  sibling: "Add Sibling",
  spouse: "Add Partner",
};

/** How the new relative is brought into the tree. */
type RelativeMode = "new" | "existing";

export function ProfilePanel({
  person,
  treeId,
  canEdit,
  people,
  marriages,
  onClose,
  onChanged,
  onFocus,
}: ProfilePanelProps) {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [addingRelation, setAddingRelation] = useState<Relation | null>(null);
  const [relativeName, setRelativeName] = useState("");
  /** Whether the relative is somebody new or somebody already in the tree. */
  const [relativeMode, setRelativeMode] = useState<RelativeMode>("new");
  /** The person already in the tree that was picked. */
  const [existingRelativeId, setExistingRelativeId] = useState<number | null>(null);
  /** The way the child is added, when a child is being added. */
  const [childOption, setChildOption] = useState<ChildOption | null>(null);
  /** The other parent of the child, when one is picked. */
  const [otherParentId, setOtherParentId] = useState<number | null>(null);
  /** The message shown when a relative was linked to somebody already there. */
  const [mergeNotice, setMergeNotice] = useState<string | null>(null);
  const [events, setEvents] = useState<LifeEvent[]>([]);
  const [showEvents, setShowEvents] = useState(false);

  /** The partners of this person, in the order they were recorded. */
  const partnerIds = useMemo(
    () => partnersOf(person.id, marriages ?? []),
    [person.id, marriages],
  );

  /** Everybody in the tree who could be picked as a relative. */
  const existingCandidates = useMemo(
    () => partnerCandidates(person, people ?? [], marriages ?? []),
    [person, people, marriages],
  );

  /** Everybody in the tree who could be the other parent of a child. */
  const otherParentCandidates = useMemo(
    () => existingCandidates,
    [existingCandidates],
  );

  const [form, setForm] = useState({
    full_name: person.full_name,
    nickname: person.nickname,
    gender: person.gender,
    birth: dateToPartial(
      person.birth_date,
      person.birth_year,
      person.birth_precision,
    ),
    birth_precision: person.birth_precision,
    death: dateToPartial(
      person.death_date,
      person.death_year,
      person.death_precision,
    ),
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
      birth: dateToPartial(
        person.birth_date,
        person.birth_year,
        person.birth_precision,
      ),
      birth_precision: person.birth_precision,
      death: dateToPartial(
        person.death_date,
        person.death_year,
        person.death_precision,
      ),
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
      .catch((err) => {
        // The list is simply empty when it cannot be loaded. The reason is
        // kept in the console so it is not lost.
        console.error("Could not load the life events for this person.", err);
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
        ...toApiFields("birth", partialToPayload(form.birth)),
        birth_precision: precisionFor(form.birth, form.birth_precision),
        ...toApiFields("death", partialToPayload(form.death)),
        death_precision: precisionFor(form.death, form.death_precision),
        birthplace: form.birthplace,
        residence: form.residence,
        bio: form.bio,
      });
      setEditing(false);
      onChanged();
    } catch (err) {
      setError(
        errorMessage(
          err,
          "We could not save your changes. Please check the details and try again.",
        ),
      );
    } finally {
      setSaving(false);
    }
  }

  /**
   * Adds the relative the user has picked.
   *
   * Each relation is added in its own way:
   *
   *  - a parent is added as a pair, a father and a mother who are married
   *    to each other, so the family is drawn with one bus;
   *  - a partner is either somebody who is already in the tree or a new
   *    person;
   *  - a child is added with the couple it belongs to;
   *  - a sibling is a new person, or somebody already in the tree.
   */
  async function handleAddRelative() {
    if (!addingRelation) return;
    setSaving(true);
    setError(null);
    setMergeNotice(null);
    try {
      const response = await buildRelativeRequest();
      if (!response) {
        setSaving(false);
        return;
      }

      const result = await api.addRelative(treeId, response);
      setRelativeName("");
      setAddingRelation(null);
      setRelativeMode("new");
      setExistingRelativeId(null);
      setChildOption(null);
      setOtherParentId(null);

      // A person who was already in the tree is linked rather than copied,
      // and the user is told about it.
      if (result.merged) {
        setMergeNotice(result.message || "Linked to an existing person.");
      }

      onChanged();
    } catch (err) {
      setError(
        errorMessage(
          err,
          "We could not add this relative. The name may already be taken, or the dates may not make sense.",
        ),
      );
    } finally {
      setSaving(false);
    }
  }

  /**
   * The request that adds the relative.
   *
   * Returns `null` when the user has not filled in enough to go on.
   */
  function buildRelativeRequest(): Parameters<typeof api.addRelative>[1] | null {
    if (!addingRelation) return null;

    const anchorId = person.id;

    if (addingRelation === "parent") {
      // The two parents are added at once. The names are placeholders that
      // the user fills in later, so the tree shows where the parents go.
      return {
        relation: "parent",
        anchor_id: anchorId,
        parents: [
          { full_name: UNKNOWN_FATHER_NAME, gender: "M" },
          { full_name: UNKNOWN_MOTHER_NAME, gender: "F" },
        ],
      };
    }

    if (addingRelation === "spouse") {
      if (relativeMode === "existing") {
        if (existingRelativeId === null) return null;
        return {
          relation: "spouse",
          anchor_id: anchorId,
          relative_id: existingRelativeId,
        };
      }
      if (!relativeName.trim()) return null;
      return {
        relation: "spouse",
        anchor_id: anchorId,
        new_person: { full_name: relativeName.trim() },
      };
    }

    if (addingRelation === "child") {
      if (!relativeName.trim()) return null;

      // The child is linked to the couple it belongs to, so the family bus
      // is drawn from the right parents.
      const option = childOption ?? "with_partner";
      const partnerIds = partnersOf(anchorId, marriages ?? []);

      if (option === "with_partner") {
        // The child belongs to this person and their partner.
        const partnerId = partnerIds[0];
        if (partnerId === undefined) return null;
        return {
          relation: "child",
          anchor_id: anchorId,
          new_person: { full_name: relativeName.trim() },
          shared_parent_id: partnerId,
        };
      }

      if (option === "on_own") {
        // The child belongs to this person alone.
        return {
          relation: "child",
          anchor_id: anchorId,
          new_person: { full_name: relativeName.trim() },
        };
      }

      if (option === "with_other") {
        // The child belongs to this person and somebody else who is picked.
        if (otherParentId === null) return null;
        return {
          relation: "child",
          anchor_id: anchorId,
          new_person: { full_name: relativeName.trim() },
          shared_parent_id: otherParentId,
        };
      }

      // The other parent is not known yet, so a placeholder is added for
      // them and the child hangs from that couple.
      return {
        relation: "child",
        anchor_id: anchorId,
        new_person: { full_name: relativeName.trim() },
        new_parents: [
          { full_name: UNKNOWN_FATHER_NAME, gender: "M" },
          { full_name: UNKNOWN_MOTHER_NAME, gender: "F" },
        ],
      };
    }

    // A sibling.
    if (relativeMode === "existing") {
      if (existingRelativeId === null) return null;
      return {
        relation: "sibling",
        anchor_id: anchorId,
        relative_id: existingRelativeId,
      };
    }
    if (!relativeName.trim()) return null;
    return {
      relation: "sibling",
      anchor_id: anchorId,
      new_person: { full_name: relativeName.trim() },
    };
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
      setError(
        errorMessage(
          err,
          "We could not delete this person. Please try again.",
        ),
      );
      setSaving(false);
    }
  }

  async function handleCollapse() {
    try {
      await api.toggleCollapse(person.id);
      onChanged();
    } catch (err) {
      setError(
        errorMessage(
          err,
          "We could not collapse this branch. Please try again.",
        ),
      );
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
            </div>

            <div className="grid grid-cols-2 gap-2">
              <PartialDateInput
                label="Birth"
                value={form.birth}
                onChange={(birth) => setForm({ ...form, birth })}
                hint="Year only is fine."
              />

              <PartialDateInput
                label="Death"
                value={form.death}
                onChange={(death) => setForm({ ...form, death })}
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="text-[12px] font-medium text-[#4b5563]">
                  Birth precision
                </span>
                <select
                  value={form.birth_precision}
                  disabled={Boolean(form.birth.month)}
                  onChange={(e) =>
                    setForm({ ...form, birth_precision: e.target.value as never })
                  }
                  className="mt-1 w-full rounded-lg border border-[#e3e5e9] bg-white px-2 py-2 text-[13px] outline-none focus:border-[#349783] disabled:cursor-not-allowed disabled:bg-[#f7faf9] disabled:text-[#b9bec7]"
                >
                  <option value="year">Year</option>
                  <option value="about">About (c.)</option>
                  <option value="before">Before</option>
                  <option value="after">After</option>
                  <option value="decade">Decade</option>
                  <option value="unknown">Unknown</option>
                </select>
              </label>

              <label className="block">
                <span className="text-[12px] font-medium text-[#4b5563]">
                  Death precision
                </span>
                <select
                  value={form.death_precision}
                  disabled={Boolean(form.death.month)}
                  onChange={(e) =>
                    setForm({ ...form, death_precision: e.target.value as never })
                  }
                  className="mt-1 w-full rounded-lg border border-[#e3e5e9] bg-white px-2 py-2 text-[13px] outline-none focus:border-[#349783] disabled:cursor-not-allowed disabled:bg-[#f7faf9] disabled:text-[#b9bec7]"
                >
                  <option value="year">Year</option>
                  <option value="about">About (c.)</option>
                  <option value="before">Before</option>
                  <option value="after">After</option>
                  <option value="decade">Decade</option>
                  <option value="unknown">Unknown</option>
                </select>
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
                        setRelativeMode("new");
                        setExistingRelativeId(null);
                        setChildOption(null);
                        setOtherParentId(null);
                        setMergeNotice(null);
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
                      {addingRelation === "parent" ? (
                        /* A parent is added as a pair: a father and a mother
                           who are married to each other, so the family is
                           drawn with one bus and both parents are shown. */
                        <div className="mt-2.5">
                          <p className="text-[11.5px] leading-relaxed text-[#6b7280]">
                            Adds a father and a mother as the parents of{" "}
                            {person.full_name}. Their names are placeholders
                            that you can change by clicking their card and
                            choosing Edit.
                          </p>
                          <button
                            onClick={handleAddRelative}
                            disabled={saving}
                            className="mt-2 w-full rounded-lg bg-[#349783] px-3 py-1.5 text-[12.5px] font-semibold text-white transition hover:bg-[#2b7c6b] disabled:opacity-40"
                          >
                            {saving ? "Adding…" : "Add both parents"}
                          </button>
                        </div>
                      ) : addingRelation === "child" ? (
                        /* A child is added with the couple it belongs to, so
                           the family bus is drawn from the right parents. */
                        <div className="mt-2.5">
                          <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#949aa6]">
                            Whose child?
                          </p>
                          <div className="flex flex-col gap-1.5">
                            {CHILD_OPTIONS.map((option) => {
                              const needsPartner =
                                option.id === "with_partner" &&
                                partnerIds.length === 0;
                              const needsOther =
                                option.id === "with_other" &&
                                otherParentCandidates.length === 0;
                              return (
                                <button
                                  key={option.id}
                                  onClick={() => setChildOption(option.id)}
                                  disabled={needsPartner || needsOther}
                                  className={cn(
                                    "rounded-lg border px-2.5 py-1.5 text-left transition disabled:opacity-40",
                                    childOption === option.id
                                      ? "border-[#349783] bg-[#e5f5ef]"
                                      : "border-[#e3e5e9] hover:bg-[#f7faf9]",
                                  )}
                                >
                                  <span className="block text-[12px] font-medium text-[#1f2937]">
                                    {option.label}
                                  </span>
                                  <span className="block text-[10.5px] text-[#6b7280]">
                                    {needsPartner
                                      ? "This person has no partner yet."
                                      : needsOther
                                        ? "There is nobody else to pick."
                                        : option.hint}
                                  </span>
                                </button>
                              );
                            })}
                          </div>

                          {childOption === "with_other" && (
                            <select
                              value={otherParentId ?? ""}
                              onChange={(e) =>
                                setOtherParentId(
                                  e.target.value === ""
                                    ? null
                                    : Number(e.target.value),
                                )
                              }
                              className="mt-2 w-full rounded-lg border border-[#e3e5e9] bg-white px-2.5 py-1.5 text-[12.5px] outline-none focus:border-[#349783]"
                            >
                              <option value="">Pick the other parent…</option>
                              {otherParentCandidates.map((candidate) => (
                                <option key={candidate.id} value={candidate.id}>
                                  {describePerson(candidate)}
                                </option>
                              ))}
                            </select>
                          )}

                          <div className="mt-2 flex gap-2">
                            <input
                              autoFocus
                              value={relativeName}
                              onChange={(e) => setRelativeName(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") handleAddRelative();
                              }}
                              placeholder="Full name of the child"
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
                        </div>
                      ) : (
                        /* A partner or a sibling is either somebody who is
                           already in the tree, or a new person. */
                        <div className="mt-2.5">
                          <div className="flex gap-1.5">
                            <button
                              onClick={() => {
                                setRelativeMode("new");
                                setExistingRelativeId(null);
                              }}
                              className={cn(
                                "flex-1 rounded-lg border px-2.5 py-1.5 text-[12px] font-medium transition",
                                relativeMode === "new"
                                  ? "border-[#349783] bg-[#e5f5ef] text-[#256357]"
                                  : "border-[#e3e5e9] text-[#4b5563] hover:bg-[#f7faf9]",
                              )}
                            >
                              {addingRelation === "spouse"
                                ? "New partner"
                                : "New sibling"}
                            </button>
                            <button
                              onClick={() => {
                                setRelativeMode("existing");
                                setRelativeName("");
                              }}
                              className={cn(
                                "flex-1 rounded-lg border px-2.5 py-1.5 text-[12px] font-medium transition",
                                relativeMode === "existing"
                                  ? "border-[#349783] bg-[#e5f5ef] text-[#256357]"
                                  : "border-[#e3e5e9] text-[#4b5563] hover:bg-[#f7faf9]",
                              )}
                            >
                              Existing member
                            </button>
                          </div>

                          {relativeMode === "existing" ? (
                            existingCandidates.length === 0 ? (
                              <p className="mt-2 text-[11.5px] text-[#6b7280]">
                                There is nobody else in the tree to pick.
                              </p>
                            ) : (
                              <select
                                autoFocus
                                value={existingRelativeId ?? ""}
                                onChange={(e) =>
                                  setExistingRelativeId(
                                    e.target.value === ""
                                      ? null
                                      : Number(e.target.value),
                                  )
                                }
                                className="mt-2 w-full rounded-lg border border-[#e3e5e9] bg-white px-2.5 py-1.5 text-[12.5px] outline-none focus:border-[#349783]"
                              >
                                <option value="">Pick a person…</option>
                                {existingCandidates.map((candidate) => (
                                  <option
                                    key={candidate.id}
                                    value={candidate.id}
                                  >
                                    {describePerson(candidate)}
                                  </option>
                                ))}
                              </select>
                            )
                          ) : (
                            <div className="mt-2 flex gap-2">
                              <input
                                autoFocus
                                value={relativeName}
                                onChange={(e) =>
                                  setRelativeName(e.target.value)
                                }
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
                          )}

                          {relativeMode === "existing" &&
                            existingCandidates.length > 0 && (
                              <button
                                onClick={handleAddRelative}
                                disabled={saving || existingRelativeId === null}
                                className="mt-2 w-full rounded-lg bg-[#349783] px-3 py-1.5 text-[12.5px] font-semibold text-white transition hover:bg-[#2b7c6b] disabled:opacity-40"
                              >
                                {saving ? "Linking…" : "Link this person"}
                              </button>
                            )}
                        </div>
                      )}
                    </motion.div>
                  )}
                </AnimatePresence>

                {mergeNotice && (
                  <p className="mt-2 rounded-lg border border-[#a3dbc9] bg-[#e5f5ef] px-2.5 py-1.5 text-[11.5px] text-[#256357]">
                    {mergeNotice}
                  </p>
                )}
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
