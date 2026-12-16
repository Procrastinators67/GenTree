"use client";

import gsap from "gsap";
import { motion } from "motion/react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { memo, useEffect, useRef } from "react";

import { avatarColor, initials } from "@/lib/utils";
import type { Person } from "@/lib/types";
import { nodeWidthFor } from "@/lib/layout";

/** How long a card takes to fade in when it first appears. */
const ENTER_DURATION = 0.25;

/** How long a card takes to travel to a new place. */
const MOVE_DURATION = 0.35;

/**
 * Whether the user has asked for less movement.
 *
 * The cards are decoration, so when the user has reduced motion set they
 * appear without any animation at all.
 */
function prefersReducedMotion(): boolean {
  if (typeof window === "undefined") return false;
  if (typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export interface PersonNodeData extends Record<string, unknown> {
  person: Person;
  highlighted?: boolean;
  dimmed?: boolean;
  onSelect?: (id: number) => void;
  onAddRelative?: (id: number) => void;
  /** Card width from the layout, so the card matches its spacing. */
  width?: number;
  /** Where the card sits, so the card can travel when the tree moves. */
  position?: { x: number; y: number };
}

function PersonNodeInner({ data, selected, positionAbsoluteX, positionAbsoluteY }: NodeProps) {
  const nodeData = data as PersonNodeData;
  const person = nodeData.person;
  const highlighted = nodeData.highlighted ?? false;
  const dimmed = nodeData.dimmed ?? false;

  // Where the card sits now.
  //
  // The layout's own position is used when there is one, because it changes
  // with every new layout. React Flow's position is the fallback, and is
  // the same thing for a tree without nested branches.
  const position = nodeData.position ?? {
    x: positionAbsoluteX,
    y: positionAbsoluteY,
  };

  // The card that GSAP animates. It sits inside the element React Flow
  // positions, so the two never fight over the same transform.
  const cardRef = useRef<HTMLDivElement | null>(null);

  // Where the card was the last time it moved, so the move can be animated
  // from the old spot to the new one.
  const lastPosition = useRef<{ x: number; y: number } | null>(null);

  // Whether the card has already faded in.
  //
  // React runs effects twice in development, and the same card is faded in
  // only once. Without this the card would fade in, be put back by the
  // cleanup, and fade in again, which shows as a flicker.
  const entered = useRef(false);

  // The card fades in when it first appears.
  //
  // The tween is built inside a GSAP context, so it is reverted when the
  // card goes away.
  useEffect(() => {
    if (entered.current) return;
    entered.current = true;

    const card = cardRef.current;
    if (!card || prefersReducedMotion()) return;

    const context = gsap.context(() => {
      gsap.fromTo(
        card,
        { opacity: 0, scale: 0.92, y: 8 },
        {
          opacity: 1,
          scale: 1,
          y: 0,
          duration: ENTER_DURATION,
          ease: "power2.out",
          // The card may already be on screen, so there is nothing to wait
          // for. Fading it in from nothing is what the animation is.
          overwrite: "auto",
        },
      );
    }, cardRef);

    return () => {
      context.revert();
    };
  }, []);

  // The card travels to its new place when the tree is laid out again.
  //
  // React Flow has already moved the node element by the time this runs, so
  // the tween starts the card back at where it used to be and brings it
  // forward to where React Flow has put it. Only the card's own transform is
  // touched, so the two never fight over the same thing.
  useEffect(() => {
    const card = cardRef.current;
    if (!card || prefersReducedMotion()) return;

    const previous = lastPosition.current;
    lastPosition.current = { x: position.x, y: position.y };

    // The card has just appeared, so there is nowhere for it to come from.
    if (!previous) return;

    const dx = previous.x - position.x;
    const dy = previous.y - position.y;
    if (dx === 0 && dy === 0) return;

    const context = gsap.context(() => {
      gsap.fromTo(
        card,
        { x: dx, y: dy },
        {
          x: 0,
          y: 0,
          duration: MOVE_DURATION,
          ease: "power2.out",
          overwrite: "auto",
        },
      );
    }, cardRef);

    return () => {
      context.revert();
    };
  }, [position.x, position.y]);

  const birth = person.birth_label;
  const death = person.death_label;
  // The layout decides the card width so the card and its spacing agree.
  // Fall back to measuring the name when there is no layout width.
  const width = nodeData.width ?? nodeWidthFor(person);

  return (
    <div
      ref={cardRef}
      onClick={() => nodeData.onSelect?.(person.id)}
      className="relative cursor-pointer"
      style={{ width }}
      data-testid={`person-node-${person.id}`}
    >
      <motion.div
        animate={{
          opacity: dimmed ? 0.35 : 1,
          scale: highlighted ? 1.06 : 1,
          boxShadow: highlighted
            ? "0 0 0 3px #349783, 0 10px 24px rgba(52,151,131,0.25)"
            : selected
              ? "0 0 0 2px #6fc3ac, 0 6px 16px rgba(17,24,39,0.10)"
              : "0 2px 8px rgba(17,24,39,0.08)",
        }}
        transition={{ type: "spring", stiffness: 320, damping: 26 }}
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
            {/* The card is sized to the name, so it shows in full; a very long
                name wraps to a second line rather than being cut short. */}
            <div className="text-[13px] font-semibold leading-tight text-[#1f2937]">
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
      {/* The side handles join two partners. The left one receives the line
          from the partner on the left, and the right one sends it to the
          partner on the right. */}
      <Handle
        type="target"
        position={Position.Left}
        id="left"
        style={{ background: "#6fc3ac", width: 7, height: 7 }}
      />
      <Handle
        type="source"
        position={Position.Right}
        id="right"
        style={{ background: "#6fc3ac", width: 7, height: 7 }}
      />
    </div>
  );
}

export const PersonNode = memo(PersonNodeInner);
