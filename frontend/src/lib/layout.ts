/**
 * Layout engines for the family tree.
 *
 * Three views are supported:
 *  - topdown: classic hierarchy, parents above children
 *  - radial:  fan chart around a focal ancestor
 *  - timeline: ordered by birth year
 *
 * Every layout returns normalised positions that are then scaled to fit the
 * available canvas, so the tree auto-scales with member density and height.
 */
import type { LayoutMode, Marriage, Person, Relationship } from "./types";

export interface LayoutOptions {
  mode: LayoutMode;
  /** Person the radial view is centred on. */
  focusId?: number | null;
  /** Nodes to render (already filtered by the caller). */
  people: Person[];
  relationships: Relationship[];
  marriages: Marriage[];
  /** Canvas dimensions used for scaling. */
  width: number;
  height: number;
  /** Horizontal spacing between siblings before scaling. */
  spacing?: number;
  /** Vertical distance between generations before scaling. */
  generationGap?: number;
}

export interface PositionedNode {
  id: number;
  x: number;
  y: number;
  person: Person;
  /** Depth from the root in the layout. */
  depth: number;
}

export interface PositionedEdge {
  id: string;
  source: number;
  target: number;
  kind: "parent" | "marriage";
  relationshipType?: string;
}

export interface LayoutResult {
  nodes: PositionedNode[];
  edges: PositionedEdge[];
  /** Suggested zoom level so the whole tree fits the viewport. */
  suggestedZoom: number;
  /** Bounding box of the laid-out tree. */
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
}

export const NODE_WIDTH = 180;
export const NODE_HEIGHT = 96;
const DEFAULT_SPACING = 230;
const DEFAULT_GENERATION_GAP = 170;

interface Adjacency {
  parents: Map<number, number[]>;
  children: Map<number, number[]>;
}

export function buildAdjacency(relationships: Relationship[]): Adjacency {
  const parents = new Map<number, number[]>();
  const children = new Map<number, number[]>();

  for (const rel of relationships) {
    const parentList = parents.get(rel.child) ?? [];
    if (!parentList.includes(rel.parent)) parentList.push(rel.parent);
    parents.set(rel.child, parentList);

    const childList = children.get(rel.parent) ?? [];
    if (!childList.includes(rel.child)) childList.push(rel.child);
    children.set(rel.parent, childList);
  }

  return { parents, children };
}

/** Find people with no parents in the given set — the roots of the forest. */
export function findRoots(
  people: Person[],
  relationships: Relationship[],
): number[] {
  const present = new Set(people.map((p) => p.id));
  const hasParent = new Set<number>();
  for (const rel of relationships) {
    if (present.has(rel.parent) && present.has(rel.child)) {
      hasParent.add(rel.child);
    }
  }
  return people.filter((p) => !hasParent.has(p.id)).map((p) => p.id);
}

/**
 * Assign each person a depth measured from their nearest root ancestor.
 * Handles DAGs (multiple parents) by taking the shallowest depth.
 */
export function assignDepths(
  people: Person[],
  relationships: Relationship[],
): Map<number, number> {
  const { parents } = buildAdjacency(relationships);
  const ids = new Set(people.map((p) => p.id));
  const roots = findRoots(people, relationships);

  const depth = new Map<number, number>();
  for (const root of roots) depth.set(root, 0);

  // Breadth-first from every root; a node's depth is the minimum reached.
  let frontier = roots.slice();
  let level = 0;
  const visited = new Set<number>(roots);

  while (frontier.length > 0) {
    level += 1;
    const next: number[] = [];
    for (const id of frontier) {
      const kids = (relationships
        .filter((r) => r.parent === id && ids.has(r.child))
        .map((r) => r.child)) as number[];
      for (const child of kids) {
        if (visited.has(child)) continue;
        visited.add(child);
        depth.set(child, level);
        next.push(child);
      }
    }
    frontier = next;
  }

  // Any node not reached (cycles or disconnected) sits at depth 0.
  for (const person of people) {
    if (!depth.has(person.id)) depth.set(person.id, 0);
  }

  // A node with a shallower parent depth should adopt it.
  let changed = true;
  let guard = 0;
  while (changed && guard < 50) {
    changed = false;
    guard += 1;
    for (const person of people) {
      const parentIds = parents.get(person.id) ?? [];
      for (const parentId of parentIds) {
        const parentDepth = depth.get(parentId);
        if (parentDepth === undefined) continue;
        const current = depth.get(person.id) ?? 0;
        if (parentDepth + 1 < current) {
          depth.set(person.id, parentDepth + 1);
          changed = true;
        }
      }
    }
  }

  return depth;
}

/**
 * Order siblings so that spouses and adjacent families stay together.
 * Uses a depth-first traversal which naturally keeps families contiguous.
 */
function orderSiblings(
  people: Person[],
  relationships: Relationship[],
  marriages: Marriage[],
): Map<number, number> {
  const { children } = buildAdjacency(relationships);
  const present = new Set(people.map((p) => p.id));
  const spouseOf = new Map<number, number>();
  for (const marriage of marriages) {
    if (!present.has(marriage.person_a) || !present.has(marriage.person_b)) continue;
    if (!spouseOf.has(marriage.person_a)) spouseOf.set(marriage.person_a, marriage.person_b);
    if (!spouseOf.has(marriage.person_b)) spouseOf.set(marriage.person_b, marriage.person_a);
  }

  const order = new Map<number, number>();
  const roots = findRoots(people, relationships);
  let counter = 0;

  const visit = (id: number, seen: Set<number>) => {
    if (seen.has(id)) return;
    seen.add(id);
    order.set(id, counter);
    counter += 1;

    // Place the spouse immediately after this person.
    const spouse = spouseOf.get(id);
    if (spouse !== undefined && present.has(spouse) && !seen.has(spouse)) {
      order.set(spouse, counter);
      counter += 1;
      seen.add(spouse);
    }

    for (const child of children.get(id) ?? []) {
      if (present.has(child)) visit(child, seen);
    }
  };

  const seen = new Set<number>();
  for (const root of roots) visit(root, seen);
  for (const person of people) visit(person.id, seen);

  return order;
}

/** Top-down hierarchical layout: generations on Y, family order on X. */
function layoutTopdown(options: LayoutOptions): LayoutResult {
  const { people, relationships, marriages } = options;
  const spacing = options.spacing ?? DEFAULT_SPACING;
  const generationGap = options.generationGap ?? DEFAULT_GENERATION_GAP;

  const depth = assignDepths(people, relationships);
  const order = orderSiblings(people, relationships, marriages);

  const byDepth = new Map<number, Person[]>();
  for (const person of people) {
    const d = depth.get(person.id) ?? 0;
    const bucket = byDepth.get(d) ?? [];
    bucket.push(person);
    byDepth.set(d, bucket);
  }

  const nodes: PositionedNode[] = [];

  for (const [d, bucket] of byDepth) {
    bucket.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));

    // Centre each generation horizontally under its parents where possible.
    const { parents } = buildAdjacency(relationships);
    const positions = new Map<number, number>();

    bucket.forEach((person, index) => {
      const parentIds = (parents.get(person.id) ?? []).filter((pid) =>
        positions.has(pid) || bucket.some((p) => p.id === pid),
      );
      let x: number;
      if (parentIds.length > 0) {
        const parentX =
          parentIds.reduce((sum, pid) => sum + (positions.get(pid) ?? 0), 0) /
          parentIds.length;
        x = parentX;
      } else {
        x = index * spacing;
      }

      // Nudge apart siblings that would overlap.
      const previous = positions.get(person.id);
      if (previous !== undefined && Math.abs(previous - x) < spacing * 0.9) {
        x = previous + spacing * 0.9;
      }
      positions.set(person.id, x);

      nodes.push({
        id: person.id,
        x,
        y: d * generationGap,
        person,
        depth: d,
      });
    });
  }

  return finish(nodes, relationships, marriages, options);
}

/** Radial fan chart centred on a focal ancestor. */
function layoutRadial(options: LayoutOptions): LayoutResult {
  const { people, relationships, marriages } = options;
  const focusId =
    options.focusId ?? findRoots(people, relationships)[0] ?? people[0]?.id;

  if (focusId === undefined) {
    return {
      nodes: [],
      edges: [],
      suggestedZoom: 1,
      bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0 },
    };
  }

  const { children, parents } = buildAdjacency(relationships);
  const present = new Set(people.map((p) => p.id));

  // Walk outward from the focus assigning a ring per generation.
  const ring = new Map<number, number>();
  ring.set(focusId, 0);

  // Ancestors go to the inner rings (negative depth).
  let ancestorFrontier = [focusId];
  let ancestorRing = -1;
  const seen = new Set<number>([focusId]);
  while (ancestorFrontier.length > 0) {
    ancestorRing -= 1;
    const next: number[] = [];
    for (const id of ancestorFrontier) {
      for (const parentId of parents.get(id) ?? []) {
        if (!present.has(parentId) || seen.has(parentId)) continue;
        seen.add(parentId);
        ring.set(parentId, ancestorRing);
        next.push(parentId);
      }
    }
    ancestorFrontier = next;
  }

  // Descendants occupy positive rings.
  let descendantFrontier = [focusId];
  let descendantRing = 0;
  const seenDesc = new Set<number>([focusId]);
  while (descendantFrontier.length > 0) {
    descendantRing += 1;
    const next: number[] = [];
    for (const id of descendantFrontier) {
      for (const childId of children.get(id) ?? []) {
        if (!present.has(childId) || seenDesc.has(childId)) continue;
        seenDesc.add(childId);
        ring.set(childId, descendantRing);
        next.push(childId);
      }
    }
    descendantFrontier = next;
  }

  // Group nodes by ring and spread them around the circle.
  const byRing = new Map<number, Person[]>();
  for (const person of people) {
    const r = ring.get(person.id) ?? 0;
    const bucket = byRing.get(r) ?? [];
    bucket.push(person);
    byRing.set(r, bucket);
  }

  const spouseOf = new Map<number, number>();
  for (const marriage of marriages) {
    if (!present.has(marriage.person_a) || !present.has(marriage.person_b)) continue;
    if (!spouseOf.has(marriage.person_a)) spouseOf.set(marriage.person_a, marriage.person_b);
    if (!spouseOf.has(marriage.person_b)) spouseOf.set(marriage.person_b, marriage.person_a);
  }

  const baseRadius = options.spacing ?? DEFAULT_SPACING;
  const nodes: PositionedNode[] = [];

  for (const [r, bucket] of byRing) {
    // Keep spouses adjacent on the same ring.
    bucket.sort((a, b) => {
      const aSpouse = spouseOf.get(a.id);
      const bSpouse = spouseOf.get(b.id);
      if (aSpouse !== undefined && aSpouse === b.id) return -1;
      if (bSpouse !== undefined && bSpouse === a.id) return 1;
      return 0;
    });

    const radius = Math.abs(r) * baseRadius;
    const count = bucket.length;
    // The focal ancestor occupies the centre, not a ring position.
    const angleStep = count > 0 ? (Math.PI * 2) / count : 0;
    const angleOffset = r < 0 ? Math.PI : 0;

    bucket.forEach((person, index) => {
      if (person.id === focusId) {
        nodes.push({ id: person.id, x: 0, y: 0, person, depth: 0 });
        return;
      }
      const angle = angleOffset + index * angleStep;
      nodes.push({
        id: person.id,
        x: Math.cos(angle) * radius,
        y: Math.sin(angle) * radius,
        person,
        depth: r,
      });
    });
  }

  return finish(nodes, relationships, marriages, options);
}

/** Timeline layout ordered by birth year along the X axis. */
function layoutTimeline(options: LayoutOptions): LayoutResult {
  const { people, relationships } = options;
  const generationGap = options.generationGap ?? DEFAULT_GENERATION_GAP;

  const depth = assignDepths(people, relationships);
  const sorted = [...people].sort((a, b) => {
    const yearA = a.birth_year ?? 9999;
    const yearB = b.birth_year ?? 9999;
    if (yearA !== yearB) return yearA - yearB;
    return a.full_name.localeCompare(b.full_name);
  });

  const minYear = Math.min(...sorted.map((p) => p.birth_year ?? 0), 0);
  const maxYear = Math.max(...sorted.map((p) => p.birth_year ?? 0), minYear + 1);
  const yearSpan = Math.max(1, maxYear - minYear);

  const nodes: PositionedNode[] = sorted.map((person, index) => {
    const year = person.birth_year ?? minYear;
    const t = (year - minYear) / yearSpan;
    const d = depth.get(person.id) ?? 0;
    return {
      id: person.id,
      // Spread evenly when no usable years exist so nodes never overlap.
      x:
        sorted.every((p) => p.birth_year === null)
          ? index * (options.spacing ?? DEFAULT_SPACING)
          : t * sorted.length * (options.spacing ?? DEFAULT_SPACING),
      y: d * generationGap,
      person,
      depth: d,
    };
  });

  return finish(nodes, relationships, marriagesOf(options), options);
}

function marriagesOf(options: LayoutOptions): Marriage[] {
  return options.marriages;
}

/**
 * Scale the laid-out nodes to fit the viewport and compute the suggested
 * zoom level. Node spacing grows with member density so that a crowded tree
 * does not overlap itself.
 */
function finish(
  nodes: PositionedNode[],
  relationships: Relationship[],
  marriages: Marriage[],
  options: LayoutOptions,
): LayoutResult {
  if (nodes.length === 0) {
    return {
      nodes: [],
      edges: [],
      suggestedZoom: 1,
      bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0 },
    };
  }

  const minX = Math.min(...nodes.map((n) => n.x));
  const maxX = Math.max(...nodes.map((n) => n.x));
  const minY = Math.min(...nodes.map((n) => n.y));
  const maxY = Math.max(...nodes.map((n) => n.y));

  // Increase spacing proportionally to density so nodes never overlap.
  const density = nodes.length;
  const densityBoost = 1 + Math.min(1.2, density / 60);

  const width = Math.max(1, maxX - minX) + NODE_WIDTH;
  const height = Math.max(1, maxY - minY) + NODE_HEIGHT;

  const scale = Math.min(
    1.6,
    Math.max(0.18, Math.min(options.width / width, options.height / height)),
  );

  const offsetX = (options.width - width * scale) / 2;
  const offsetY = (options.height - height * scale) / 2;

  const scaled = nodes.map((node) => ({
    ...node,
    x: (node.x - minX) * scale * densityBoost + offsetX,
    y: (node.y - minY) * scale * densityBoost + offsetY,
  }));

  const scaledBounds = {
    minX: Math.min(...scaled.map((n) => n.x)),
    minY: Math.min(...scaled.map((n) => n.y)),
    maxX: Math.max(...scaled.map((n) => n.x)) + NODE_WIDTH,
    maxY: Math.max(...scaled.map((n) => n.y)) + NODE_HEIGHT,
  };

  const present = new Set(scaled.map((n) => n.id));
  const edges: PositionedEdge[] = [];

  for (const rel of relationships) {
    if (!present.has(rel.parent) || !present.has(rel.child)) continue;
    edges.push({
      id: `rel-${rel.id}`,
      source: rel.parent,
      target: rel.child,
      kind: "parent",
      relationshipType: rel.type,
    });
  }

  for (const marriage of marriages) {
    if (!present.has(marriage.person_a) || !present.has(marriage.person_b)) continue;
    edges.push({
      id: `mar-${marriage.id}`,
      source: marriage.person_a,
      target: marriage.person_b,
      kind: "marriage",
      relationshipType: marriage.type,
    });
  }

  return {
    nodes: scaled,
    edges,
    suggestedZoom: Math.min(1, scale * densityBoost * 0.92),
    bounds: scaledBounds,
  };
}

export function computeLayout(options: LayoutOptions): LayoutResult {
  switch (options.mode) {
    case "radial":
      return layoutRadial(options);
    case "timeline":
      return layoutTimeline(options);
    case "topdown":
    default:
      return layoutTopdown(options);
  }
}

/**
 * Compute the set of person ids to show when focusing on a node:
 * N generations of ancestors and descendants, plus their spouses.
 */
export function computeFocusScope(
  focusId: number,
  relationships: Relationship[],
  marriages: Marriage[],
  generationsUp = 2,
  generationsDown = 2,
): Set<number> {
  const { parents, children } = buildAdjacency(relationships);
  const scope = new Set<number>([focusId]);

  let frontier = [focusId];
  for (let g = 0; g < generationsUp; g += 1) {
    const next: number[] = [];
    for (const id of frontier) {
      for (const parentId of parents.get(id) ?? []) {
        if (!scope.has(parentId)) {
          scope.add(parentId);
          next.push(parentId);
        }
      }
    }
    frontier = next;
    if (frontier.length === 0) break;
  }

  frontier = [focusId];
  for (let g = 0; g < generationsDown; g += 1) {
    const next: number[] = [];
    for (const id of frontier) {
      for (const childId of children.get(id) ?? []) {
        if (!scope.has(childId)) {
          scope.add(childId);
          next.push(childId);
        }
      }
    }
    frontier = next;
    if (frontier.length === 0) break;
  }

  // Include spouses of everyone in scope.
  for (const marriage of marriages) {
    if (scope.has(marriage.person_a)) scope.add(marriage.person_b);
    if (scope.has(marriage.person_b)) scope.add(marriage.person_a);
  }

  return scope;
}

/**
 * Hide the descendants of nodes marked as collapsed.
 */
export function applyCollapsed(
  people: Person[],
  relationships: Relationship[],
): Set<number> {
  const { children } = buildAdjacency(relationships);
  const hidden = new Set<number>();
  const collapsed = people.filter((p) => p.is_collapsed).map((p) => p.id);

  for (const collapsedId of collapsed) {
    const frontier = [...(children.get(collapsedId) ?? [])];
    const seen = new Set(frontier);
    while (frontier.length > 0) {
      const current = frontier.pop()!;
      hidden.add(current);
      for (const childId of children.get(current) ?? []) {
        if (!seen.has(childId)) {
          seen.add(childId);
          frontier.push(childId);
        }
      }
    }
  }

  return hidden;
}
