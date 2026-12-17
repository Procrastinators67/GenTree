"use client";

import { AnimatePresence, motion } from "motion/react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CalendarHeart,
  GitBranch,
  LogOut,
  Network,
  Plus,
  Route,
  Search,
  Share2,
  Sparkles,
  Timer,
} from "lucide-react";

import { DigestPanel } from "@/components/DigestPanel";
import { BrandMark, BrandWordmark } from "@/components/BrandLogo";
import { PathFinderPanel } from "@/components/PathFinderPanel";
import { ProfilePanel } from "@/components/ProfilePanel";
import { SearchPanel } from "@/components/SearchPanel";
import { SharePanel } from "@/components/SharePanel";
import { TreeCanvas } from "@/components/TreeCanvas";
import {
  api,
  ApiError,
  clearTokens,
  ensureTestSession,
  errorMessage,
  isUnifiedUserEnabled,
} from "@/lib/api";
import type {
  LayoutMode,
  Marriage,
  Person,
  Relationship,
  Tree,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import { useAppStore } from "@/store/useAppStore";

const LAYOUTS: Array<{ id: LayoutMode; label: string; icon: typeof Network }> = [
  { id: "topdown", label: "Hierarchy", icon: Network },
  { id: "radial", label: "Fan", icon: Sparkles },
  { id: "timeline", label: "Timeline", icon: Timer },
];

export default function TreePage() {
  const token = useAppStore((s) => s.token);
  const router = useRouter();
  const user = useAppStore((s) => s.user);
  const trees = useAppStore((s) => s.trees);
  const activeTreeId = useAppStore((s) => s.activeTreeId);
  const setTrees = useAppStore((s) => s.setTrees);
  const setActiveTree = useAppStore((s) => s.setActiveTree);
  const layoutMode = useAppStore((s) => s.layoutMode);
  const setLayoutMode = useAppStore((s) => s.setLayoutMode);
  const selectedId = useAppStore((s) => s.selectedId);
  const setSelectedId = useAppStore((s) => s.setSelectedId);
  const setFocusId = useAppStore((s) => s.setFocusId);
  const pathFrom = useAppStore((s) => s.pathFrom);
  const pathTo = useAppStore((s) => s.pathTo);
  const setPathSelection = useAppStore((s) => s.setPathSelection);
  const panel = useAppStore((s) => s.panel);
  const setPanel = useAppStore((s) => s.setPanel);
  const logout = useAppStore((s) => s.logout);

  const [people, setPeople] = useState<Person[]>([]);
  const [relationships, setRelationships] = useState<Relationship[]>([]);
  const [marriages, setMarriages] = useState<Marriage[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pathResultIds, setPathResultIds] = useState<Set<number> | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [pathMode, setPathMode] = useState(false);
  const [pickTarget, setPickTarget] = useState<"from" | "to">("from");
  const [showAddPerson, setShowAddPerson] = useState(false);
  const [newName, setNewName] = useState("");
  const [creating, setCreating] = useState(false);

  const activeTree: Tree | undefined = useMemo(
    () => trees.find((t) => t.id === activeTreeId),
    [trees, activeTreeId],
  );

  const isOwner = activeTree?.owner === user?.id;

  // Load the user's trees on mount.
  useEffect(() => {
    if (!token) return;
    api
      .me()
      .then((profile) => useAppStore.getState().setSession(token, profile))
      // A failed profile refresh is not proof the session is over. Only sign
      // out when the token itself was rejected; a transient network error
      // must not throw the user back to the login screen mid-session.
      .catch((err) => {
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          logout();
          clearTokens();
        }
      });
    api
      .listTrees()
      .then((data) => {
        setTrees(data);
        // The selected tree is persisted, so it can point at a tree that is
        // no longer reachable: deleted, or shared with this user and then
        // revoked. Keeping that id would make every request target a tree
        // the user cannot access - the canvas would 404 and "Add person"
        // would fail even though the tree picker shows a valid tree.
        // Fall back to the first accessible tree whenever the current
        // selection is not part of the list.
        const selected = useAppStore.getState().activeTreeId;
        const stillAccessible =
          selected !== null && data.some((tree) => tree.id === selected);
        if (!stillAccessible) {
          setActiveTree(data.length > 0 ? data[0].id : null);
        }
      })
      .catch((err) =>
        setError(
          errorMessage(
            err,
            "We could not load your trees. Check your connection and try again.",
          ),
        ),
      );
    // The current selection is read from the store inside the callback
    // rather than from this closure, so `activeTreeId` is not a dependency
    // here: including it would re-fetch the profile and the tree list on
    // every selection change.
  }, [token, setActiveTree, setTrees, logout]);

  const loadGraph = useCallback(async (treeId?: number | null) => {
    // The tree id can be passed in because a tree may have just been created,
    // in which case the state it would be read from has not updated yet.
    const id = treeId ?? activeTreeId;
    if (id === null || id === undefined) return;
    setLoading(true);
    setError(null);
    try {
      const graph = await api.graph(id);
      setPeople(graph.people);
      setRelationships(graph.relationships);
      setMarriages(graph.marriages);
    } catch (err) {
      setError(
        errorMessage(
          err,
          "We could not load this tree. Check your connection and try again.",
        ),
      );
    } finally {
      setLoading(false);
    }
  }, [activeTreeId]);

  useEffect(() => {
    loadGraph();
  }, [loadGraph]);

  // With the development-only flag on, opening /tree directly works too:
  // the fixed test account is signed in before the tree asks for data.
  // The token that lands in the store makes the render below take the
  // normal, signed-in path.
  useEffect(() => {
    if (token) return;
    if (!isUnifiedUserEnabled()) return;
    let cancelled = false;
    ensureTestSession().catch(() => {
      // Without a session there is nothing to show, so the page falls back
      // to the "please sign in" panel below.
      if (!cancelled) setPeople([]);
    });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const selectedPerson = useMemo(
    () => people.find((p) => p.id === selectedId) ?? null,
    [people, selectedId],
  );

  // Highlight the computed relationship path.
  useEffect(() => {
    if (pathFrom === null || pathTo === null) {
      setPathResultIds(null);
      return;
    }
    let cancelled = false;
    api
      .findPath(activeTreeId ?? 0, pathFrom, pathTo)
      .then((result) => {
        if (cancelled) return;
        setPathResultIds(result.found ? new Set(result.path) : new Set());
      })
      .catch((err) => {
        // The panel shows its own message. The reason is kept in the console
        // so a developer can still tell a dead server from a bad query.
        console.error("Could not compute the relationship path.", err);
        if (!cancelled) setPathResultIds(new Set());
      });
    return () => {
      cancelled = true;
    };
  }, [pathFrom, pathTo, activeTreeId]);

  async function createPerson() {
    if (!newName.trim()) return;
    setCreating(true);
    setError(null);
    try {
      let treeId = activeTreeId;
      if (treeId === null) {
        // The account has no tree yet. Adding the first person should start
        // the tree rather than dead-end, so create one and use it.
        const tree = await api.createTree({
          name: `${user?.username ?? "My"} family tree`,
        });
        setTrees((current) => [...current, tree]);
        setActiveTree(tree.id);
        treeId = tree.id;
      }
      await api.createPerson(treeId, { full_name: newName.trim() });
      setNewName("");
      setShowAddPerson(false);
      await loadGraph(treeId);
    } catch (err) {
      setError(
        errorMessage(
          err,
          "We could not add this person. Please check the name and try again.",
        ),
      );
    } finally {
      setCreating(false);
    }
  }

  function handleSelect(id: number) {
    setSelectedId(id);
    setPanel("profile");
  }

  function handleJump(id: number) {
    setSelectedId(id);
    setFocusId(id);
    setPanel("profile");
  }

  function handlePickForPath(id: number) {
    if (pickTarget === "from") {
      setPathSelection(id, pathTo);
    } else {
      setPathSelection(pathFrom, id);
    }
    setPickTarget(pickTarget === "from" ? "to" : "from");
    setSearchOpen(false);
  }

  async function handleLogout() {
    logout();
    clearTokens();
    setPeople([]);
    setRelationships([]);
    setMarriages([]);
    router.push("/login");
  }

  if (!token) {
    return (
      <main className="flex h-screen items-center justify-center bg-[#f7faf9]">
        <div className="rounded-2xl border border-[#e3e5e9] bg-white px-8 py-10 text-center shadow-sm">
          <h1 className="flex justify-center">
            <BrandWordmark height={30} />
          </h1>
          <p className="mt-1.5 text-[13.5px] text-[#6b7280]">
            Please sign in to view your family tree.
          </p>
          <a
            href="/login"
            className="mt-5 inline-block rounded-lg bg-[#349783] px-5 py-2.5 text-[13.5px] font-semibold text-white transition hover:bg-[#2b7c6b]"
          >
            Go to sign in
          </a>
        </div>
      </main>
    );
  }

  return (
    <main className="flex h-screen flex-col bg-white">
      {/* Top bar */}
      <header className="z-30 flex h-14 shrink-0 items-center gap-2 border-b border-[#e3e5e9] bg-white px-3">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-white ring-1 ring-[#e3e5e9]">
            <BrandMark size={26} />
          </div>
          <BrandWordmark height={22} className="hidden sm:inline-flex" />
        </div>

        <select
          value={activeTreeId ?? ""}
          onChange={(e) => {
            setActiveTree(Number(e.target.value));
            setSelectedId(null);
            setFocusId(null);
            setPanel("none");
          }}
          className="ml-2 max-w-[190px] rounded-lg border border-[#e3e5e9] bg-white px-2.5 py-1.5 text-[13px] font-medium outline-none focus:border-[#349783]"
        >
          {trees.length === 0 && <option value="">No trees yet</option>}
          {trees.map((tree) => (
            <option key={tree.id} value={tree.id}>
              {tree.name}
            </option>
          ))}
        </select>

        {/* Layout switcher */}
        <div className="ml-2 hidden items-center gap-0.5 rounded-lg bg-[#f7faf9] p-0.5 md:flex">
          {LAYOUTS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setLayoutMode(id)}
              title={label}
              aria-label={`${label} layout`}
              className={cn(
                "flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[12px] font-medium transition",
                layoutMode === id
                  ? "bg-white text-[#349783] shadow-sm"
                  : "text-[#6b7280] hover:text-[#1f2937]",
              )}
            >
              <Icon size={14} />
              {label}
            </button>
          ))}
        </div>

        <div className="ml-auto flex items-center gap-1.5">
          <button
            onClick={() => {
              setShowAddPerson(true);
              setPanel("none");
            }}
            className="flex items-center gap-1.5 rounded-lg bg-[#349783] px-3 py-1.5 text-[12.5px] font-semibold text-white transition hover:bg-[#2b7c6b]"
          >
            <Plus size={14} />
            <span className="hidden sm:inline">Add person</span>
          </button>

          <button
            onClick={() => {
              setSearchOpen(true);
              setPathMode(false);
            }}
            aria-label="Search people"
            className="rounded-lg border border-[#e3e5e9] p-2 text-[#4b5563] transition hover:bg-[#e5f5ef] hover:text-[#349783]"
          >
            <Search size={15} />
          </button>

          <button
            onClick={() => {
              setPathMode((prev) => !prev);
              setSearchOpen(true);
              setPanel("none");
            }}
            aria-label="Find relationship path"
            title="Relationship path finder"
            className={cn(
              "rounded-lg border p-2 transition",
              pathMode
                ? "border-[#349783] bg-[#e5f5ef] text-[#349783]"
                : "border-[#e3e5e9] text-[#4b5563] hover:bg-[#e5f5ef] hover:text-[#349783]",
            )}
          >
            <Route size={15} />
          </button>

          <button
            onClick={() => setPanel(panel === "digest" ? "none" : "digest")}
            aria-label="On this day"
            title="On this day"
            className={cn(
              "rounded-lg border p-2 transition",
              panel === "digest"
                ? "border-[#349783] bg-[#e5f5ef] text-[#349783]"
                : "border-[#e3e5e9] text-[#4b5563] hover:bg-[#e5f5ef] hover:text-[#349783]",
            )}
          >
            <CalendarHeart size={15} />
          </button>

          <button
            onClick={() => setPanel(panel === "share" ? "none" : "share")}
            aria-label="Share tree"
            title="Share tree"
            className={cn(
              "rounded-lg border p-2 transition",
              panel === "share"
                ? "border-[#349783] bg-[#e5f5ef] text-[#349783]"
                : "border-[#e3e5e9] text-[#4b5563] hover:bg-[#e5f5ef] hover:text-[#349783]",
            )}
          >
            <Share2 size={15} />
          </button>

          <button
            onClick={handleLogout}
            aria-label="Sign out"
            title="Sign out"
            className="rounded-lg border border-[#e3e5e9] p-2 text-[#4b5563] transition hover:bg-red-50 hover:text-red-600"
          >
            <LogOut size={15} />
          </button>
        </div>
      </header>

      {/* Canvas + overlays */}
      <div className="relative flex-1 overflow-hidden">
        {error && (
          <div className="absolute left-1/2 top-4 z-40 -translate-x-1/2 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-[12.5px] text-red-700 shadow-sm">
            {error}
          </div>
        )}

        <TreeCanvas
          people={people}
          relationships={relationships}
          marriages={marriages}
          onSelect={handleSelect}
          pathIds={pathResultIds ?? undefined}
        />

        <AnimatePresence>
          {searchOpen && (
            <SearchPanel
              people={people}
              pathMode={pathMode}
              pathTarget={pickTarget}
              onJump={handleJump}
              onPickPathStart={(id) => handlePickForPath(id)}
              onPickPathEnd={(id) => handlePickForPath(id)}
              onClose={() => {
                setSearchOpen(false);
                setPathMode(false);
              }}
            />
          )}
        </AnimatePresence>

        <AnimatePresence>
          {pathMode && !searchOpen && (
            <PathFinderPanel
              treeId={activeTreeId ?? 0}
              from={pathFrom}
              to={pathTo}
              pickTarget={pickTarget}
              onPickPerson={() => {
                setSearchOpen(true);
              }}
              onClear={() => setPathSelection(null, null)}
              onClose={() => {
                setPathMode(false);
                setPathSelection(null, null);
              }}
            />
          )}
        </AnimatePresence>

        <AnimatePresence>
          {selectedPerson && panel === "profile" && (
            <ProfilePanel
              person={selectedPerson}
              treeId={activeTreeId ?? 0}
              canEdit={Boolean(isOwner) || Boolean(token)}
              people={people}
              marriages={marriages}
              onClose={() => {
                setPanel("none");
                setSelectedId(null);
              }}
              onChanged={loadGraph}
              onFocus={(id) => {
                setFocusId(id);
                setPanel("none");
              }}
            />
          )}
        </AnimatePresence>

        <AnimatePresence>
          {panel === "share" && activeTreeId !== null && (
            <SharePanel
              treeId={activeTreeId}
              people={people}
              isOwner={Boolean(isOwner)}
              onClose={() => setPanel("none")}
            />
          )}
        </AnimatePresence>

        <AnimatePresence>
          {panel === "digest" && activeTreeId !== null && (
            <DigestPanel
              treeId={activeTreeId}
              onClose={() => setPanel("none")}
            />
          )}
        </AnimatePresence>

        {/* Add person modal */}
        <AnimatePresence>
          {showAddPerson && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 z-40 flex items-center justify-center bg-black/25"
              onClick={() => setShowAddPerson(false)}
            >
              <motion.div
                initial={{ scale: 0.94, y: 10 }}
                animate={{ scale: 1, y: 0 }}
                exit={{ scale: 0.94, y: 10 }}
                onClick={(e) => e.stopPropagation()}
                className="w-[340px] rounded-2xl bg-white p-5 shadow-xl"
              >
                <h2 className="text-[15px] font-semibold text-[#1f2937]">
                  Add a family member
                </h2>
                <p className="mt-1 text-[12.5px] text-[#6b7280]">
                  You can link parents, siblings, children or a spouse afterwards.
                </p>
                <input
                  autoFocus
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") createPerson();
                  }}
                  placeholder="Full name"
                  className="mt-3 w-full rounded-lg border border-[#e3e5e9] px-3 py-2 text-[13.5px] outline-none focus:border-[#349783]"
                />
                <div className="mt-4 flex gap-2">
                  <button
                    onClick={createPerson}
                    disabled={!newName.trim() || creating}
                    className="flex-1 rounded-lg bg-[#349783] px-3 py-2 text-[13px] font-semibold text-white transition hover:bg-[#2b7c6b] disabled:opacity-40"
                  >
                    {creating ? "Adding…" : "Add person"}
                  </button>
                  <button
                    onClick={() => setShowAddPerson(false)}
                    className="rounded-lg border border-[#e3e5e9] px-3 py-2 text-[13px] font-medium text-[#4b5563] transition hover:bg-[#f7faf9]"
                  >
                    Cancel
                  </button>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        {loading && people.length === 0 && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="rounded-lg bg-white px-4 py-2 text-[13px] text-[#6b7280] shadow-sm">
              Loading tree…
            </div>
          </div>
        )}

        {/* Status bar */}
        <div className="pointer-events-none absolute bottom-2 left-1/2 z-10 -translate-x-1/2 rounded-full border border-[#e3e5e9] bg-white/95 px-3 py-1.5 text-[11.5px] text-[#6b7280] shadow-sm">
          <span className="inline-flex items-center gap-1.5">
            <GitBranch size={12} className="text-[#349783]" />
            {people.length} people · {relationships.length} links ·{" "}
            {marriages.length} unions
          </span>
        </div>
      </div>
    </main>
  );
}
