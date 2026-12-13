"use client";

import {
  BaseEdge,
  getBezierPath,
  getSmoothStepPath,
  type EdgeProps,
} from "@xyflow/react";
import { motion } from "motion/react";
import { memo } from "react";

import { MARRIAGE_COLORS, RELATIONSHIP_COLORS } from "@/lib/utils";

export interface PersonEdgeData extends Record<string, unknown> {
  kind: "parent" | "marriage";
  relationshipType?: string;
  highlighted?: boolean;
}

/**
 * Draws parent/child and marriage edges. Parent edges animate their stroke
 * offset on mount so a newly linked relative visibly "flows" into place.
 */
function PersonEdgeInner({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  markerEnd,
}: EdgeProps) {
  const edgeData = (data ?? {}) as PersonEdgeData;
  const kind = edgeData.kind ?? "parent";
  const highlighted = edgeData.highlighted ?? false;

  const [edgePath] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    curvature: 0.28,
  });

  const [stepPath] = getSmoothStepPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    borderRadius: 14,
    offset: 22,
  });

  const isMarriage = kind === "marriage";
  const path = isMarriage ? stepPath : edgePath;

  const color = isMarriage
    ? (MARRIAGE_COLORS[edgeData.relationshipType ?? "marriage"] ?? "#349783")
    : (RELATIONSHIP_COLORS[edgeData.relationshipType ?? "biological"] ?? "#349783");

  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        markerEnd={markerEnd}
        style={{
          stroke: color,
          strokeWidth: highlighted ? 3 : isMarriage ? 1.6 : 2,
          strokeDasharray: isMarriage ? "6 4" : undefined,
          opacity: highlighted ? 1 : 0.75,
        }}
      />
      {/* Animated flow overlay for parent relationships. */}
      {!isMarriage && (
        <motion.path
          d={path}
          fill="none"
          stroke={color}
          strokeWidth={highlighted ? 2.4 : 1.6}
          strokeLinecap="round"
          strokeDasharray="10 14"
          initial={{ strokeDashoffset: 0, opacity: 0 }}
          animate={{
            strokeDashoffset: -24,
            opacity: highlighted ? 0.95 : 0.5,
          }}
          transition={{
            strokeDashoffset: { repeat: Infinity, duration: 1.6, ease: "linear" },
            opacity: { duration: 0.3 },
          }}
        />
      )}
    </>
  );
}

export const PersonEdge = memo(PersonEdgeInner);
