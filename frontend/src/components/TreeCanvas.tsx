"use client";

import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
  type Node,
  type NodeTypes,
  type EdgeTypes,
} from "@xyflow/react";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { PersonEdge, type PersonEdgeData } from "@/components/PersonEdge";
import { PersonNode, type PersonNodeData } from "@/components/PersonNode";
import {
  applyCollapsed,
  computeFocusScope,
  computeLayout,
  NODE_HEIGHT,
} from "@/lib/layout";
import { computeRelativesTreeLayout } from "@/lib/relatives-tree-adapter";
import { useAppStore } from "@/store/useAppStore";
import type { Person } from "@/lib/types";

import "@xyflow/react/dist/style.css";

const nodeTypes: NodeTypes = { person: PersonNode };
const edgeTypes: EdgeTypes = { person: PersonEdge };

interface TreeCanvasProps {
  people: Person[];
  relationships: import("@/lib/types").Relationship[];
  marriages: import("@/lib/types").Marriage[];
  onSelect: (id: number) => void;
  highlightedIds?: Set<number>;
  pathIds?: Set<number>;
}

function CanvasInner({
  people,
  relationships,
  marriages,
  onSelect,
  highlightedIds,
  pathIds,
}: TreeCanvasProps) {
  const layoutMode = useAppStore((s) => s.layoutMode);
  const focusId = useAppStore((s) => s.focusId);
  const focusGenerationsUp = useAppStore((s) => s.focusGenerationsUp);
  const focusGenerationsDown = useAppStore((s) => s.focusGenerationsDown);
  const setFocusId = useAppStore((s) => s.setFocusId);

  const { fitView, setCenter } = useReactFlow();
  const [viewport, setViewport] = useState({ width: 1200, height: 800 });

  // Track the canvas size so the layout can scale to fit.
  useEffect(() => {
    const handleResize = () => {
      setViewport({
        width: window.innerWidth,
        height: window.innerHeight - 56,
      });
    };
    handleResize();
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  /** People hidden because an ancestor is collapsed. */
  const hiddenIds = useMemo(
    () => applyCollapsed(people, relationships),
    [people, relationships],
  );

  /** People shown when a focus is active. */
  const focusScope = useMemo(() => {
    if (focusId === null) return null;
    return computeFocusScope(
      focusId,
      relationships,
      marriages,
      focusGenerationsUp,
      focusGenerationsDown,
    );
  }, [focusId, relationships, marriages, focusGenerationsUp, focusGenerationsDown]);

  const visiblePeople = useMemo(() => {
    return people.filter((person) => {
      if (hiddenIds.has(person.id)) return false;
      if (focusScope && !focusScope.has(person.id)) return false;
      return true;
    });
  }, [people, hiddenIds, focusScope]);

  const layout = useMemo(
    () =>
      computeLayout({
        mode: layoutMode,
        focusId,
        people: visiblePeople,
        relationships,
        marriages,
        width: viewport.width,
        height: viewport.height,
      }),
    [layoutMode, focusId, visiblePeople, relationships, marriages, viewport],
  );

  // The positions of the people and the connectors of the tree come from the
  // relatives-tree library. The layout still provides the card sizes, but it
  // no longer decides where a card sits or how the tree is joined up.
  const { positions, edges } = useMemo(
    () =>
      computeRelativesTreeLayout({
        people: visiblePeople,
        relationships,
        marriages,
        focusId,
        // The connectors are drawn around the cards, so they need to know
        // how wide each card is.
        cardWidths: new Map(layout.nodes.map((node) => [node.id, node.width])),
      }),
    [visiblePeople, relationships, marriages, focusId, layout.nodes],
  );

  const flowNodes = useMemo<Node[]>(
    () =>
      layout.nodes.map((node) => {
        // The library's position is used when it has one for this person.
        // A person the library could not place keeps the layout's position,
        // so no card is ever dropped off the canvas.
        const position = positions.get(node.id);
        return {
          id: String(node.id),
          type: "person",
          position: position ? { x: position.x, y: position.y } : { x: node.x, y: node.y },
          data: {
            person: node.person,
            highlighted: highlightedIds?.has(node.id) ?? false,
            dimmed: pathIds ? !pathIds.has(node.id) : false,
            onSelect,
            // The layout's width is the single source of truth for the card
            // size, so the card and its spacing always agree.
            width: node.width,
            // Where the card sits. The card is told about this so it can
            // travel to its new place when the tree is laid out again.
            position: position ? { x: position.x, y: position.y } : { x: node.x, y: node.y },
          } satisfies PersonNodeData,
          // The layout knows the card size, so React Flow can place the edges
          // straight away instead of waiting for a measurement pass.
          width: node.width,
          height: NODE_HEIGHT,
        };
      }),
    [layout.nodes, positions, highlightedIds, pathIds, onSelect],
  );

  // The connectors of the tree come from the relatives-tree library too. The
  // edges keep the ids they have always had, so the path finder, the search
  // and the highlighting are unaffected.
  const flowEdges = useMemo<Edge[]>(
    () =>
      edges.map((edge) => ({
        id: edge.id,
        source: String(edge.source),
        target: String(edge.target),
        type: "person",
        sourceHandle: edge.sourceHandle,
        targetHandle: edge.targetHandle,
        data: {
          kind: edge.kind,
          relationshipType: edge.relationshipType,
          highlighted: pathIds?.has(edge.source) && pathIds?.has(edge.target),
          paths: edge.paths,
        } satisfies PersonEdgeData,
      })),
    [edges, pathIds],
  );

  /** Re-centre the viewport when the layout changes. */
  const handleFit = useCallback(() => {
    window.setTimeout(() => fitView({ padding: 0.18, duration: 400 }), 60);
  }, [fitView]);

  useEffect(() => {
    handleFit();
  }, [handleFit, layoutMode, visiblePeople.length]);

  // Centre on the focused person when a focus is applied.
  useEffect(() => {
    if (focusId === null) return;
    const node = layout.nodes.find((n) => n.id === focusId);
    if (!node) return;
    // The person is centred on where the card actually sits, which is the
    // position the library gave it.
    const position = positions.get(focusId);
    const x = position ? position.x : node.x;
    const y = position ? position.y : node.y;
    setCenter(x + node.width / 2, y + NODE_HEIGHT / 2, {
      zoom: 1.1,
      duration: 500,
    });
  }, [focusId, layout.nodes, positions, setCenter]);

  const handleNodeDoubleClick = useCallback(
    (_event: React.MouseEvent, node: Node) => {
      const id = Number(node.id);
      setFocusId(focusId === id ? null : id);
    },
    [focusId, setFocusId],
  );

  return (
    <div className="relative h-full w-full">
      <ReactFlow
        nodes={flowNodes}
        edges={flowEdges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodeDoubleClick={handleNodeDoubleClick}
        fitView
        minZoom={0.08}
        maxZoom={2.4}
        proOptions={{ hideAttribution: true }}
        defaultEdgeOptions={{ type: "person" }}
      >
        <Background
          variant={BackgroundVariant.Dots}
          gap={22}
          size={1.4}
          color="#d3d6dc"
        />
        <Controls showInteractive={false} position="bottom-right" />
        <MiniMap
          pannable
          zoomable
          position="bottom-left"
          nodeColor="#349783"
          maskColor="rgba(255,255,255,0.72)"
          style={{ borderRadius: 10, border: "1px solid #e3e5e9" }}
        />
      </ReactFlow>

      {/* Focus mode banner */}
      <AnimatePresence>
        {focusId !== null && (
          <motion.div
            initial={{ opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ duration: 0.22 }}
            className="pointer-events-auto absolute left-1/2 top-4 z-10 -translate-x-1/2"
          >
            <div className="flex items-center gap-3 rounded-full border border-[#a3dbc9] bg-[#e5f5ef] px-4 py-2 text-[13px] font-medium text-[#256357] shadow-sm">
              <span>
                Focus mode · {focusGenerationsUp}↑ {focusGenerationsDown}↓
              </span>
              <button
                onClick={() => setFocusId(null)}
                className="rounded-full bg-white px-2.5 py-0.5 text-[12px] font-semibold text-[#349783] transition hover:bg-[#c9ebe0]"
              >
                Exit
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {visiblePeople.length === 0 && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="rounded-xl border border-[#e3e5e9] bg-white/90 px-6 py-4 text-center shadow-sm">
            <p className="text-[15px] font-semibold text-[#1f2937]">
              No people to display
            </p>
            <p className="mt-1 text-[13px] text-[#6b7280]">
              Add a family member to start building your tree.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

export function TreeCanvas(props: TreeCanvasProps) {
  return (
    <ReactFlowProvider>
      <CanvasInner {...props} />
    </ReactFlowProvider>
  );
}
