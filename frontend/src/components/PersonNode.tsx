"use client";

import { motion } from "motion/react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { memo } from "react";

import { avatarColor, initials } from "@/lib/utils";
import type { Person } from "@/lib/types";

export interface PersonNodeData extends Record<string, unknown> {
  person: Person;
  highlighted?: boolean;
  dimmed?: boolean;
  onSelect?: (id: number) => void;
  onAddRelative?: (id: number) => void;
}

function PersonNodeInner({ data, selected }: NodeProps) {
  const nodeData = data as PersonNodeData;
  const person = nodeData.person;
  const highlighted = nodeData.highlighted ?? false;
  const dimmed = nodeData.dimmed ?? false;

  const birth = person.birth_label;
  const death = person.death_label;

  return (
    <motion.div
      layout
      initial={{ opacity: 0, scale: 0.85 }}
      animate={{
        opacity: dimmed ? 0.35 : 1,
        scale: highlighted ? 1.06 : 1,
      }}
      transition={{ type: "spring", stiffness: 320, damping: 26 }}
      onClick={() => nodeData.onSelect?.(person.id)}
      className="relative w-[180px] cursor-pointer"
      data-testid={`person-node-${person.id}`}
    >
      <motion.div
        animate={{
          boxShadow: highlighted
            ? "0 0 0 3px #349783, 0 10px 24px rgba(52,151,131,0.25)"
            : selected
              ? "0 0 0 2px #6fc3ac, 0 6px 16px rgba(17,24,39,0.10)"
              : "0 2px 8px rgba(17,24,39,0.08)",
        }}
        transition={{ duration: 0.25 }}
        className="flex flex-col overflow-hidden rounded-xl border border-[#e3e5e9] bg-white"
      >
        <div className="flex items-center gap-2.5 px-2.5 py-2">
          <div
            className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full text-[13px] font-semibold text-white"
            style={{ backgroundColor: avatarColor(person.id) }}
          >
            {person.photo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={person.photo}
                alt={person.full_name}
                className="h-full w-full object-cover"
              />
            ) : (
              initials(person.full_name)
            )}
          </div>

          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] font-semibold leading-tight text-[#1f2937]">
              {person.full_name}
            </div>
            <div className="truncate text-[11px] leading-tight text-[#6b7280]">
              {person.nickname ? `“${person.nickname}”` : birth || "—"}
            </div>
          </div>
        </div>

        {(birth || death) && (
          <div className="flex items-center justify-between border-t border-[#e3e5e9] bg-[#e5f5ef] px-2.5 py-1 text-[10.5px] font-medium text-[#256357]">
            <span>{birth || "?"}</span>
            <span className="text-[#6b7280]">–</span>
            <span>{death || "…"}</span>
          </div>
        )}
      </motion.div>

      <Handle
        type="target"
        position={Position.Top}
        id="top"
        style={{ background: "#349783", width: 7, height: 7 }}
      />
      <Handle
        type="source"
        position={Position.Bottom}
        id="bottom"
        style={{ background: "#349783", width: 7, height: 7 }}
      />
      <Handle
        type="source"
        position={Position.Left}
        id="left"
        style={{ background: "#6fc3ac", width: 7, height: 7 }}
      />
      <Handle
        type="target"
        position={Position.Right}
        id="right"
        style={{ background: "#6fc3ac", width: 7, height: 7 }}
      />
    </motion.div>
  );
}

export const PersonNode = memo(PersonNodeInner);
