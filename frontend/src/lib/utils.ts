"use client";

import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export const THEME = {
  brand: "#349783",
  brandSoft: "#e5f5ef",
  muted: "#e3e5e9",
  canvas: "#ffffff",
} as const;

export const RELATIONSHIP_COLORS: Record<string, string> = {
  biological: "#349783",
  adopted: "#6fc3ac",
  step: "#b9bec7",
  foster: "#c9ebe0",
  unknown: "#949aa6",
};

export const MARRIAGE_COLORS: Record<string, string> = {
  marriage: "#349783",
  partnership: "#6fc3ac",
  engagement: "#a3dbc9",
  separation: "#b9bec7",
  divorce: "#949aa6",
  affairs: "#c9ebe0",
};

export function formatYearLabel(
  year: number | null | undefined,
  precision?: string,
): string {
  if (year === null || year === undefined) return "";
  switch (precision) {
    case "about":
      return `c. ${year}`;
    case "before":
      return `before ${year}`;
    case "after":
      return `after ${year}`;
    case "decade":
      return `${year}s`;
    default:
      return `${year}`;
  }
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/** Deterministic pastel shade for avatars without a photo. */
export function avatarColor(id: number): string {
  const palette = [
    "#349783",
    "#6fc3ac",
    "#a3dbc9",
    "#256357",
    "#4b5563",
    "#6b7280",
    "#2b7c6b",
    "#1e423c",
  ];
  return palette[id % palette.length];
}
