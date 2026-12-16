"use client";

import { BaseEdge, type EdgeProps } from "@xyflow/react";
import { memo } from "react";

import { MARRIAGE_COLORS, RELATIONSHIP_COLORS } from "@/lib/utils";

export interface PersonEdgeData extends Record<string, unknown> {
  kind: "family" | "marriage";
  relationshipType?: string;
  highlighted?: boolean;
  /**
   * The connector's strokes, in canvas coordinates.
   *
   * A family connector is the orthogonal bus that links a couple to their
   * children: a descent from the parents, a horizontal run, and a stub into
   * each child's card. Each part is a separate stroke so the bus meets the
   * stubs at right angles.
   */
  paths?: Array<Array<{ x: number; y: number }>>;
}

/** Turns a list of points into an SVG path. */
function toPath(points: Array<{ x: number; y: number }>): string {
  return points
    .map((point, index) =>
      index === 0 ? `M ${point.x} ${point.y}` : `L ${point.x} ${point.y}`,
    )
    .join(" ");
}

/**
 * Draws the family bus connector and the marriage line.
 *
 * The family connector is the classic genealogy shape: one descent from the
 * couple, a horizontal bus, and a short stub into each child's card. Drawing
 * it from explicit points is what keeps the lines of neighbouring families
 * from crossing.
 */
function PersonEdgeInner({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  data,
  markerEnd,
}: EdgeProps) {
  const edgeData = (data ?? {}) as PersonEdgeData;
  const kind = edgeData.kind ?? "family";
  const highlighted = edgeData.highlighted ?? false;

  const isMarriage = kind === "marriage";

  // The connector's strokes, in canvas coordinates.
  //
  // A family connector is the orthogonal bus that links a couple to their
  // children: a descent from the parents, a horizontal run, and a stub into
  // each child's card. Each part is a separate stroke so the bus meets the
  // stubs at right angles.
  const strokes = (edgeData.paths ?? [])
    .filter((points) => points.length > 1)
    .map(toPath);

  // A couple line is a single run between the two partners. It is drawn from
  // the same geometry as the family connector, so it can step around cards
  // when the two partners are on different rows.
  const marriagePath = strokes.length > 0 ? strokes[0] : `M ${sourceX} ${sourceY} L ${targetX} ${targetY}`;

  if (!isMarriage && strokes.length === 0) {
    // Nothing to draw without geometry. A stray edge would otherwise show up
    // as a line across the canvas.
    return null;
  }

  const color = isMarriage
    ? (MARRIAGE_COLORS[edgeData.relationshipType ?? "marriage"] ?? "#349783")
    : (RELATIONSHIP_COLORS[edgeData.relationshipType ?? "biological"] ?? "#349783");

  if (isMarriage) {
    return (
      <BaseEdge
        id={id}
        path={marriagePath}
        markerEnd={markerEnd}
        style={{
          stroke: color,
          strokeWidth: highlighted ? 3 : 1.6,
          strokeDasharray: "6 4",
          opacity: highlighted ? 1 : 0.75,
        }}
      />
    );
  }

  return (
    <>
      {strokes.map((stroke, index) => (
        <BaseEdge
          key={`${id}-stroke-${index}`}
          id={`${id}-stroke-${index}`}
          path={stroke}
          style={{
            stroke: color,
            strokeWidth: highlighted ? 3 : 2,
            strokeLinecap: "round",
            strokeLinejoin: "round",
            opacity: highlighted ? 1 : 0.85,
          }}
        />
      ))}
    </>
  );
}

export const PersonEdge = memo(PersonEdgeInner);
