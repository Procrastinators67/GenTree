"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";

import type { LayoutMode, Person, Tree } from "@/lib/types";

interface AppState {
  // --- auth ---
  token: string | null;
  user: { id: number; username: string; email: string } | null;
  setSession: (token: string, user: AppState["user"]) => void;
  logout: () => void;

  // --- trees ---
  trees: Tree[];
  activeTreeId: number | null;
  /** Accepts a list or an updater, so a new tree can be appended. */
  setTrees: (trees: Tree[] | ((current: Tree[]) => Tree[])) => void;
  setActiveTree: (id: number | null) => void;

  // --- graph ---
  people: Person[];
  setPeople: (people: Person[]) => void;

  // --- view ---
  layoutMode: LayoutMode;
  setLayoutMode: (mode: LayoutMode) => void;
  focusId: number | null;
  setFocusId: (id: number | null) => void;
  focusGenerationsUp: number;
  focusGenerationsDown: number;
  setFocusGenerations: (up: number, down: number) => void;

  // --- selection ---
  selectedId: number | null;
  setSelectedId: (id: number | null) => void;
  pathFrom: number | null;
  pathTo: number | null;
  setPathSelection: (from: number | null, to: number | null) => void;

  // --- panels ---
  panel: "none" | "profile" | "search" | "share" | "digest" | "map" | "timeline" | "duplicates";
  setPanel: (panel: AppState["panel"]) => void;
}

export const useAppStore = create<AppState>()(
  persist(
    (set) => ({
      token: null,
      user: null,
      setSession: (token, user) => set({ token, user }),
      logout: () => set({ token: null, user: null, activeTreeId: null }),

      trees: [],
      activeTreeId: null,
      setTrees: (trees) =>
        set((state) => ({
          trees: typeof trees === "function" ? trees(state.trees) : trees,
        })),
      setActiveTree: (id) => set({ activeTreeId: id }),

      people: [],
      setPeople: (people) => set({ people }),

      layoutMode: "topdown",
      setLayoutMode: (mode) => set({ layoutMode: mode }),
      focusId: null,
      setFocusId: (id) => set({ focusId: id }),
      focusGenerationsUp: 2,
      focusGenerationsDown: 2,
      setFocusGenerations: (up, down) =>
        set({ focusGenerationsUp: up, focusGenerationsDown: down }),

      selectedId: null,
      setSelectedId: (id) => set({ selectedId: id }),
      pathFrom: null,
      pathTo: null,
      setPathSelection: (from, to) => set({ pathFrom: from, pathTo: to }),

      panel: "none",
      setPanel: (panel) => set({ panel }),
    }),
    {
      name: "gentree.ui",
      partialize: (state) => ({
        token: state.token,
        user: state.user,
        activeTreeId: state.activeTreeId,
        layoutMode: state.layoutMode,
      }),
    },
  ),
);
