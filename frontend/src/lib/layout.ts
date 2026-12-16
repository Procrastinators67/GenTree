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
import {
  buildFamilies,
  familyPolylines,
  placeFamilies,
  staggerLanes,
  type ConnectorNode,
} from "./family-connectors";
import { FALLBACK_GLYPH_WIDTH, GLYPH_WIDTHS } from "./glyph-widths";
import { sanitizeRelationships } from "./family-graph";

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
  /** Card width, scaled to the person's name length. */
  width: number;
}

export interface PositionedEdge {
  id: string;
  /** The parent the edge leaves from. */
  source: number;
  /** The child the edge arrives at. */
  target: number;
  kind: "family" | "marriage";
  relationshipType?: string;
  /** The handle the edge leaves from. */
  sourceHandle?: string;
  /** The handle the edge arrives at. */
  targetHandle?: string;
  /**
   * The connector's strokes, in canvas coordinates.
   *
   * A family connector is the orthogonal bus that links a couple to their
   * children: a descent from the parents, a horizontal run, and a stub into
   * each child's card. Each part is a separate stroke, so the bus meets the
   * stubs at right angles instead of running diagonally into them.
   */
  paths?: Array<Array<{ x: number; y: number }>>;
}

export interface LayoutResult {
  nodes: PositionedNode[];
  edges: PositionedEdge[];
  /** Suggested zoom level so the whole tree fits the viewport. */
  suggestedZoom: number;
  /** Bounding box of the laid-out tree. */
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
}

export const NODE_HEIGHT = 96;
const DEFAULT_SPACING = 230;
const DEFAULT_GENERATION_GAP = 170;
/** Gap between two people of the same couple. */
const COUPLE_GAP = 24;
/** Gap between one family block and the next in the same row. */
const BLOCK_GAP = 40;

/** Narrowest a node may get, for a one-character name. */
export const MIN_NODE_WIDTH = 96;
/** Widest a node may get, so one long name cannot dominate the canvas. */
export const MAX_NODE_WIDTH = 340;
/**
 * Horizontal room the card needs besides the name: the 40px avatar, the 10px
 * gap after it, and 10px of padding on each side.
 */
const NODE_CHROME_WIDTH = 70;

/**
 * The name a person who has no name yet is measured against.
 *
 * A person whose name is not filled in yet still gets a card, and the card
 * has to be wide enough for the name that will be typed into it. Measuring
 * an empty name would reserve the narrowest card there is, and the card
 * would then be too small for the name it ends up with.
 *
 * The longest of the placeholder names the app uses is measured, so the
 * reserved room is the same for every placeholder.
 */
const PLACEHOLDER_NAME = "Unknown mother";

/**
 * The width a person's card needs for their full name.
 *
 * Names vary a lot in length, so a fixed width either truncates long names
 * or wastes space on short ones. The card grows with the name instead, with
 * a floor and a ceiling so the tree stays readable.
 *
 * The name is measured with the real glyph widths of the font, so the card
 * fits the name exactly. A name longer than the ceiling wraps onto a second
 * line rather than being cut short.
 */
export function nodeWidthFor(person: Pick<Person, "full_name">): number {
  const name = person.full_name.trim() || PLACEHOLDER_NAME;
  if (!name) return MIN_NODE_WIDTH;

  let textWidth = 0;
  for (const char of name) {
    textWidth += GLYPH_WIDTHS[char] ?? FALLBACK_GLYPH_WIDTH;
  }

  const width = Math.ceil(NODE_CHROME_WIDTH + textWidth);
  return Math.min(MAX_NODE_WIDTH, Math.max(MIN_NODE_WIDTH, width));
}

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

  propagateChildDepths(people, relationships, [], depth);
  return depth;
}

/**
 * Places every child one generation below the deepest parent they have.
 *
 * Taking the shallowest parent would pull a child up onto their own parent's
 * row, which makes the generations overlap and the edges cross.
 */
function propagateChildDepths(
  people: Person[],
  relationships: Relationship[],
  marriages: Marriage[],
  depth: Map<number, number>,
): void {
  // A parent link between a person and their own spouse describes the couple,
  // not a generation. Counting it would push a spouse below their own partner.
  const spousePairs = new Set<string>();
  for (const marriage of marriages) {
    spousePairs.add(`${marriage.person_a}:${marriage.person_b}`);
    spousePairs.add(`${marriage.person_b}:${marriage.person_a}`);
  }

  let changed = true;
  let guard = 0;
  while (changed && guard < 50) {
    changed = false;
    guard += 1;
    for (const person of people) {
      const parentIds = relationships
        .filter(
          (r) =>
            r.child === person.id &&
            !spousePairs.has(`${r.parent}:${r.child}`),
        )
        .map((r) => r.parent);
      if (parentIds.length === 0) continue;

      const parentDepths = parentIds
        .map((pid) => depth.get(pid))
        .filter((d): d is number => d !== undefined);
      if (parentDepths.length === 0) continue;

      const wanted = Math.max(...parentDepths) + 1;
      const current = depth.get(person.id) ?? 0;
      if (wanted !== current) {
        depth.set(person.id, wanted);
        changed = true;
      }
    }
  }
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

/**
 * Move a spouse into their partner's generation.
 *
 * Generations are worked out from parent links, so someone who married into
 * the family has no parents of their own and would be treated as a root.
 * They belong on the same row as their partner.
 */
function alignSpouseDepths(
  people: Person[],
  relationships: Relationship[],
  marriages: Marriage[],
  depth: Map<number, number>,
): void {
  const { parents } = buildAdjacency(relationships);
  const present = new Set(people.map((p) => p.id));

  const spouseOf = new Map<number, number>();
  const spousePairs = new Set<string>();
  for (const marriage of marriages) {
    if (!present.has(marriage.person_a) || !present.has(marriage.person_b)) continue;
    spouseOf.set(marriage.person_a, marriage.person_b);
    spouseOf.set(marriage.person_b, marriage.person_a);
    spousePairs.add(`${marriage.person_a}:${marriage.person_b}`);
    spousePairs.add(`${marriage.person_b}:${marriage.person_a}`);
  }

  // A parent link between a person and their own spouse describes the couple,
  // not a family line, so it must not count as "has parents".
  const realParents = (id: number): number[] =>
    (parents.get(id) ?? []).filter(
      (pid) => present.has(pid) && !spousePairs.has(`${pid}:${id}`),
    );

  // A couple is placed together when one partner married into the family.
  // The partner that has parents of their own sets the row, and the partner
  // who married in joins them on it.
  for (const marriage of marriages) {
    if (!present.has(marriage.person_a) || !present.has(marriage.person_b)) continue;
    const a = marriage.person_a;
    const b = marriage.person_b;

    const aHasParents = realParents(a).length > 0;
    const bHasParents = realParents(b).length > 0;

    if (!aHasParents && !bHasParents) {
      // Neither partner has a family of their own, so they are both roots.
      // They still belong on the same row.
      const aDepth = depth.get(a);
      const bDepth = depth.get(b);
      if (aDepth === undefined || bDepth === undefined) continue;
      const shared = Math.min(aDepth, bDepth);
      depth.set(a, shared);
      depth.set(b, shared);
      continue;
    }
    if (aHasParents === bHasParents) continue;

    // The partner with a family of their own keeps their own row.
    const withParents = aHasParents ? a : b;
    const withoutParents = withParents === a ? b : a;
    const withParentsDepth = depth.get(withParents);
    if (withParentsDepth === undefined) continue;

    depth.set(withoutParents, withParentsDepth);
  }
}

/** Top-down hierarchical layout: generations on Y, family order on X. */
function layoutTopdown(options: LayoutOptions): LayoutResult {
  const { people, relationships, marriages } = options;
  const spacing = options.spacing ?? DEFAULT_SPACING;
  const generationGap = options.generationGap ?? DEFAULT_GENERATION_GAP;

  const depth = assignDepths(people, relationships);
  // Spouse alignment can move a married-in partner onto a different row, so the
  // children of that couple have to be re-derived from the corrected rows.
  alignSpouseDepths(people, relationships, marriages, depth);
  propagateChildDepths(people, relationships, marriages, depth);
  const order = orderSiblings(people, relationships, marriages);

  const byDepth = new Map<number, Person[]>();
  for (const person of people) {
    const d = depth.get(person.id) ?? 0;
    const bucket = byDepth.get(d) ?? [];
    bucket.push(person);
    byDepth.set(d, bucket);
  }

  const nodes: PositionedNode[] = [];
  // Where each person sits, across every generation. A child's parents live in
  // the previous generation, so this map has to span the whole layout.
  const positions = new Map<number, number>();
  const { parents } = buildAdjacency(relationships);
  const present = new Set(people.map((p) => p.id));
  const personById = new Map(people.map((p) => [p.id, p]));

  // Parent links between married people describe the couple, not a family
  // line, so they must not pull a spouse down into another generation.
  const spousePairs = new Set<string>();
  for (const marriage of marriages) {
    spousePairs.add(`${marriage.person_a}:${marriage.person_b}`);
    spousePairs.add(`${marriage.person_b}:${marriage.person_a}`);
  }
  const realParents = (id: number): number[] =>
    (parents.get(id) ?? []).filter(
      (pid) => present.has(pid) && !spousePairs.has(`${pid}:${id}`),
    );

  // Couples are placed side by side and treated as one block, so a family
  // stays together instead of being split across the row.
  const spouseOf = new Map<number, number>();
  for (const marriage of marriages) {
    if (!present.has(marriage.person_a) || !present.has(marriage.person_b)) continue;
    if (!spouseOf.has(marriage.person_a)) spouseOf.set(marriage.person_a, marriage.person_b);
    if (!spouseOf.has(marriage.person_b)) spouseOf.set(marriage.person_b, marriage.person_a);
  }

  // The children of each couple are kept together as one group. A group's
  // members are placed side by side on the row below their parents, so the
  // bus that links them never reaches across a neighbouring family's
  // children.
  //
  // The group is keyed by the couple, so a remarried parent has one group
  // per partnership and each partnership gets its own bus.
  interface ChildGroup {
    parents: number[];
    children: Person[];
  }
  const childGroups: ChildGroup[] = [];
  for (const family of buildFamilies(people, relationships, marriages)) {
    const group: ChildGroup = { parents: [...family.parents], children: [] };
    for (const childId of family.children) {
      const child = personById.get(childId);
      if (!child) continue;
      group.children.push(child);
    }
    group.children.sort(
      (a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0),
    );
    childGroups.push(group);
  }

  // Generations are laid out from the top down, so each one can be centred
  // under the generation above it.
  const depths = [...byDepth.keys()].sort((a, b) => a - b);

  for (const d of depths) {
    const bucket = byDepth.get(d)!;
    bucket.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));

    // Group the row into blocks: a person together with their spouse.
    interface FamilyBlock {
      members: Person[];
      width: number;
    }
    const blocks: FamilyBlock[] = [];
    const taken = new Set<number>();

    // The children of the couples on the row above are placed as one
    // contiguous group per couple. They are collected here so the block loop
    // below does not scatter them across the row.
    const groupsOnThisRow: { parents: number[]; children: Person[] }[] = [];
    for (const group of childGroups) {
      const childDepths = group.children
        .map((c) => depth.get(c.id))
        .filter((value): value is number => value !== undefined);
      if (childDepths.length === 0) continue;
      if (Math.max(...childDepths) !== d) continue;

      // A person who married into the family sits next to their spouse, not
      // below their own parents, so they are not part of the group. A child
      // whose spouse sits on a later row keeps its place in the group.
      const children = group.children.filter((child) => {
        const spouse = spouseOf.get(child.id);
        if (spouse === undefined) return true;
        return (depth.get(spouse) ?? 0) !== d;
      });
      if (children.length === 0) continue;

      groupsOnThisRow.push({
        parents: group.parents,
        children,
      });
    }
    const groupChildIds = new Set<number>();
    for (const group of groupsOnThisRow) {
      for (const child of group.children) groupChildIds.add(child.id);
    }

    for (const person of bucket) {
      // The children of a group are placed by the group, not on their own.
      if (groupChildIds.has(person.id)) continue;
      if (taken.has(person.id)) continue;
      const members = [person];
      taken.add(person.id);

      const spouse = spouseOf.get(person.id);
      if (spouse !== undefined && present.has(spouse) && !taken.has(spouse)) {
        // Only pair up when the spouse is on this same row.
        if ((depth.get(spouse) ?? 0) === d) {
          members.push(bucket.find((p) => p.id === spouse)!);
          taken.add(spouse);
        }
      }

      const width =
        members.reduce((sum, p) => sum + nodeWidthFor(p), 0) +
        (members.length > 1 ? COUPLE_GAP : 0);
      blocks.push({ members, width });
    }

    // Where each block wants to sit, expressed as a centre point. A block with
    // placed parents centres under the middle of those parents' cards; a block
    // without parents keeps the order it was given in.
    const desired = blocks.map((block, index) => {
      const parentIds = block.members
        .flatMap((p) => realParents(p.id))
        .filter((pid) => positions.has(pid));

      let centre: number;
      if (parentIds.length > 0) {
        // Average the centres of the parent cards, not their left edges: a
 // wider parent card pushes its own centre to the right.
        const parentX =
          parentIds.reduce((sum, pid) => {
            const parent = personById.get(pid);
            const width = parent ? nodeWidthFor(parent) : 0;
            return sum + (positions.get(pid) ?? 0) + width / 2;
          }, 0) / parentIds.length;
        centre = parentX;
      } else {
        centre = index * spacing;
      }

      return { block, centre };
    });

    // Blocks that share a centre (siblings under the same parents) are spread
    // around it so they do not sit on top of one another.
    const resolved = new Map<FamilyBlock, number>();
    for (const entry of desired) {
      const sameCentre = desired.filter((other) => other.centre === entry.centre);
      const positionInGroup = sameCentre.findIndex(
        (other) => other.block === entry.block,
      );
      const offset =
        (positionInGroup - (sameCentre.length - 1) / 2) * (spacing + BLOCK_GAP);
      resolved.set(entry.block, entry.centre + offset);
    }

    // Lay the row out left to right using the real card widths.
    //
    // The row holds two kinds of content:
    //  - a block, which is a couple or a single parent;
    //  - a child group, which is the contiguous set of children of one
    //    couple. The group belongs to the row of its children, and it is
    //    centred under its own parents.
    //
    // The child group is what keeps a bus from reaching across a
    // neighbouring family, so the two kinds are placed together and keep
    // their relative order.
    interface RowItem {
      members: Person[];
      width: number;
      /** The centre the item wants, when it is known. */
      centre: number | null;
      /** The children of this couple, when the item is a child group. */
      childGroup: ChildGroup | null;
    }

    const rowItems: RowItem[] = [];

    for (const entry of desired) {
      // A block whose members are the children of a group is placed by the
      // group, not on its own. The block loop above already skipped the
      // people that belong to a group, so this only guards against a mixed
      // block.
      if (entry.block.members.some((m) => groupChildIds.has(m.id))) continue;
      rowItems.push({
        members: entry.block.members,
        width: entry.block.width,
        centre: resolved.get(entry.block)!,
        childGroup: null,
      });
    }

    // The child groups come after the blocks that are their own parents'
    // neighbours, but they keep their order by their desired centre.
    for (const group of groupsOnThisRow) {
      const childWidths = group.children.map((c) => nodeWidthFor(c));
      const groupWidth =
        childWidths.reduce((sum, w) => sum + w, 0) +
        BLOCK_GAP * (group.children.length - 1);

      // The centre the group wants: under the couple's own midpoint.
      const parentCentres = group.parents
        .map((pid) => {
          const parent = personById.get(pid);
          const width = parent ? nodeWidthFor(parent) : 0;
          return (positions.get(pid) ?? 0) + width / 2;
        })
        .filter((centre) => Number.isFinite(centre));
      const centre =
        parentCentres.length > 0
          ? parentCentres.reduce((sum, c) => sum + c, 0) / parentCentres.length
          : null;

      rowItems.push({
        members: group.children,
        width: groupWidth,
        centre,
        childGroup: {
          parents: group.parents,
          children: group.children,
        },
      });
    }

    // Keep the row in left-to-right order by the centre each item wants.
    rowItems.sort((a, b) => {
      const ac = a.centre ?? Number.POSITIVE_INFINITY;
      const bc = b.centre ?? Number.POSITIVE_INFINITY;
      return ac - bc;
    });

    // `rightEdge` tracks the right edge of the last card that was placed.
    let rightEdge = -Infinity;
    let hasPlaced = false;
    for (const item of rowItems) {
      let x =
        item.centre === null
          ? rightEdge + BLOCK_GAP
          : item.centre - item.width / 2;

      if (hasPlaced) {
        // The gap needed between the previous card's right edge and this
        // item's left edge.
        const needed = rightEdge + BLOCK_GAP - x;
        if (needed > 0) x += needed;
      }

      let cursor = x;
      for (let i = 0; i < item.members.length; i += 1) {
        const member = item.members[i];
        const width = nodeWidthFor(member);
        positions.set(member.id, cursor);

        nodes.push({
          id: member.id,
          x: cursor,
          y: d * generationGap,
          person: member,
          depth: d,
          width,
        });

        cursor += width + (item.childGroup ? BLOCK_GAP : COUPLE_GAP);
      }
      rightEdge = cursor - (item.childGroup ? BLOCK_GAP : COUPLE_GAP);
      hasPlaced = true;
    }
  }

  return finish(
    separateFamilies(nodes, relationships, marriages),
    relationships,
    marriages,
    options,
  );
}

/**
 * Pushes families apart so that no family's bus reaches into a neighbouring
 * family's descent.
 *
 * A bus spans the children of one couple, and the descent of a couple comes
 * straight down from the couple's midpoint. When two families in the same
 * generation overlap horizontally, the descent of one cuts through the bus
 * of the other.
 *
 * Each family owns a horizontal span: the range from the left edge of its
 * leftmost child to the right edge of its rightmost child, widened to
 * include the couple's own midpoint when that midpoint falls outside it.
 * The families of a generation are then laid out so those spans never
 * overlap, which keeps every descent clear of every neighbouring bus.
 */
function separateFamilies(
  nodes: PositionedNode[],
  relationships: Relationship[],
  marriages: Marriage[],
): PositionedNode[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const present = new Set(nodes.map((n) => n.id));

  const spouseOf = new Map<number, number>();
  for (const marriage of marriages) {
    if (!present.has(marriage.person_a) || !present.has(marriage.person_b)) continue;
    if (!spouseOf.has(marriage.person_a)) spouseOf.set(marriage.person_a, marriage.person_b);
    if (!spouseOf.has(marriage.person_b)) spouseOf.set(marriage.person_b, marriage.person_a);
  }

  const realParents = new Map<number, number[]>();
  for (const relationship of relationships) {
    const list = realParents.get(relationship.child) ?? [];
    list.push(relationship.parent);
    realParents.set(relationship.child, list);
  }

  interface FamilySpan {
    /** The people whose position moves when this family is moved. */
    members: number[];
    /** The children that make up the bus. */
    children: number[];
    /** The couple the descent comes down from. */
    parents: number[];
    left: number;
    right: number;
    depth: number;
  }

  const spans: FamilySpan[] = [];

  // Every couple is one family.
  const couples = new Map<string, number[]>();
  for (const node of nodes) {
    const spouse = spouseOf.get(node.id);
    if (spouse === undefined || !present.has(spouse)) continue;
    const key = [node.id, spouse].sort((a, b) => a - b).join("-");
    const list = couples.get(key) ?? [];
    list.push(node.id);
    couples.set(key, list);
  }

  for (const [, parents] of couples) {
    const children = nodes
      .filter((n) => {
        const ps = realParents.get(n.id) ?? [];
        return ps.some((p) => parents.includes(p));
      })
      .map((n) => n.id);

    const parentNodes = parents
      .map((p) => byId.get(p))
      .filter((n): n is PositionedNode => n !== undefined);
    if (parentNodes.length === 0) continue;

    const depth = parentNodes[0].depth;
    const coupleCentre =
      parentNodes.reduce((sum, p) => sum + p.x + p.width / 2, 0) /
      parentNodes.length;

    const childNodes = children
      .map((c) => byId.get(c))
      .filter((n): n is PositionedNode => n !== undefined && n.depth === depth + 1);

    let left = coupleCentre;
    let right = coupleCentre;
    for (const child of childNodes) {
      left = Math.min(left, child.x);
      right = Math.max(right, child.x + child.width);
    }

    spans.push({
      members: [...parents, ...childNodes.map((c) => c.id)],
      children: childNodes.map((c) => c.id),
      parents,
      left,
      right,
      depth,
    });
  }

  // Families that share a generation compete for the same horizontal band.
  const byDepth = new Map<number, FamilySpan[]>();
  for (const span of spans) {
    const list = byDepth.get(span.depth) ?? [];
    list.push(span);
    byDepth.set(span.depth, list);
  }

  for (const group of byDepth.values()) {
    group.sort((a, b) => a.left - b.left);

    // Walk from left to right and push each family clear of the previous one.
    for (let i = 1; i < group.length; i += 1) {
      const previous = group[i - 1];
      const current = group[i];
      if (current.left >= previous.right) continue;

      const shift = previous.right - current.left;
      // Move the family and everything that hangs from it.
      for (const id of current.members) {
        const node = byId.get(id);
        if (node) node.x += shift;
      }
      current.left += shift;
      current.right += shift;
    }
  }

  return nodes;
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

  // A partner who married into the family is not reached by walking the
  // parent and child links, so they would end up on the focus ring while their
  // spouse sits further out. Put them on their spouse's ring instead.
  for (const [id, spouseId] of spouseOf) {
    const spouseRing = ring.get(spouseId);
    if (spouseRing === undefined) continue;
    const ownRing = ring.get(id);
    if (ownRing === undefined || ownRing !== spouseRing) {
      ring.set(id, spouseRing);
    }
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

    const count = bucket.length;
    // Cards grow with the name, so a ring needs more room when the people on
    // it have long names.
    const widestOnRing = Math.max(
      ...bucket.map((p) => nodeWidthFor(p)),
      MIN_NODE_WIDTH,
    );
    const radius = Math.abs(r) * baseRadius + (widestOnRing - MIN_NODE_WIDTH) / 2;
    // The focal ancestor occupies the centre, not a ring position.
    const angleStep = count > 0 ? (Math.PI * 2) / count : 0;
    const angleOffset = r < 0 ? Math.PI : 0;

    bucket.forEach((person, index) => {
      if (person.id === focusId) {
        nodes.push({
          id: person.id,
          x: 0,
          y: 0,
          person,
          depth: 0,
          width: nodeWidthFor(person),
        });
        return;
      }
      const angle = angleOffset + index * angleStep;
      nodes.push({
        id: person.id,
        x: Math.cos(angle) * radius,
        y: Math.sin(angle) * radius,
        person,
        depth: r,
        width: nodeWidthFor(person),
      });
    });
  }

  return finish(nodes, relationships, marriages, options);
}

/** Timeline layout ordered by birth year along the X axis. */
function layoutTimeline(options: LayoutOptions): LayoutResult {
  const { people, relationships, marriages } = options;
  const generationGap = options.generationGap ?? DEFAULT_GENERATION_GAP;

  const depth = assignDepths(people, relationships);
  // A partner who married into the family has no parents of their own, so
  // their row is worked out from their spouse.
  alignSpouseDepths(people, relationships, marriages, depth);
  propagateChildDepths(people, relationships, marriages, depth);
  const sorted = [...people].sort((a, b) => {
    const yearA = a.birth_year ?? 9999;
    const yearB = b.birth_year ?? 9999;
    if (yearA !== yearB) return yearA - yearB;
    return a.full_name.localeCompare(b.full_name);
  });

  const minYear = Math.min(...sorted.map((p) => p.birth_year ?? 0), 0);
  const maxYear = Math.max(...sorted.map((p) => p.birth_year ?? 0), minYear + 1);
  const yearSpan = Math.max(1, maxYear - minYear);

  /**
   * The X of every person.
   *
   * A year only says *where* along the timeline a person belongs, not how
   * much room to leave them. Two people born in the same year would land
   * on the same spot, and a person with no year at all would land on the
   * first year of the timeline together with everybody else who has no
   * year. So the years are turned into a starting point and every person
   * is then given the room their card needs.
   *
   * People are placed in the order they were sorted in, and each one is put
   * in the first free slot of its row that is wide enough for it. The
   * result is the same every time, because the order is fixed.
   */
  const spacing = options.spacing ?? DEFAULT_SPACING;
  const xs = new Map<number, number>();
  /** The right edge of the cards already placed in each row. */
  const rowRight = new Map<number, number>();

  for (const person of sorted) {
    const year = person.birth_year ?? minYear;
    const t = (year - minYear) / yearSpan;
    const d = depth.get(person.id) ?? 0;
    const width = nodeWidthFor(person);

    // Where the year says the card belongs.
    const wanted = t * sorted.length * spacing;

    // The first free slot of the row that is wide enough for the card.
    const right = rowRight.get(d) ?? 0;
    const x = Math.max(wanted, right);

    xs.set(person.id, x);
    rowRight.set(d, x + width + BLOCK_GAP);
  }

  const nodes: PositionedNode[] = sorted.map((person) => {
    const d = depth.get(person.id) ?? 0;
    return {
      id: person.id,
      x: xs.get(person.id) ?? 0,
      y: d * generationGap,
      person,
      depth: d,
      width: nodeWidthFor(person),
    };
  });

  return finish(nodes, relationships, marriagesOf(options), options);
}

function marriagesOf(options: LayoutOptions): Marriage[] {
  return options.marriages;
}

/**
 * Work out the tree's bounding box and the zoom level that fits it.
 *
 * The positions and card sizes are left at their natural size on purpose.
 * The canvas zooms the whole tree with React Flow, which measures the real
 * cards in the DOM to fit the view. Scaling the geometry here as well would
 * make the cards and their spacing disagree, and the tree would look
 * scrambled.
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

  // Blocks are centred under their parents, which can push the leftmost card
  // past the origin. Shift everything right so no card sits off the canvas.
  const rawMinX = Math.min(...nodes.map((n) => n.x));
  if (rawMinX < 0) {
    const shift = -rawMinX;
    for (const node of nodes) {
      node.x += shift;
    }
  }

  const minX = Math.min(...nodes.map((n) => n.x));
  const maxX = Math.max(...nodes.map((n) => n.x));
  const minY = Math.min(...nodes.map((n) => n.y));
  const maxY = Math.max(...nodes.map((n) => n.y));

  // Cards vary in width, so the widest one sets the edge of the tree.
  const widest = Math.max(...nodes.map((n) => n.width));
  const width = Math.max(1, maxX - minX) + widest;
  const height = Math.max(1, maxY - minY) + NODE_HEIGHT;

  // The zoom that would fit the tree in the viewport. The canvas applies
  // this itself; it is reported so callers can match it.
  const scale = Math.min(
    1.6,
    Math.max(0.18, Math.min(options.width / width, options.height / height)),
  );

  const bounds = {
    minX,
    minY,
    maxX: maxX + widest,
    maxY: maxY + NODE_HEIGHT,
  };

  const present = new Set(nodes.map((n) => n.id));
  const edges: PositionedEdge[] = [];

  const spouseOf = new Map<number, number>();
  for (const marriage of marriages) {
    if (!present.has(marriage.person_a) || !present.has(marriage.person_b)) continue;
    spouseOf.set(marriage.person_a, marriage.person_b);
    spouseOf.set(marriage.person_b, marriage.person_a);
  }

  // A family draws ONE connector: a descent from the couple down to a lane,
  // a horizontal bus, and a stub into each child's card. Drawing a separate
  // line per parent produces the fan of diagonals that crosses the lines of
  // neighbouring families.
  const connectorNodes = new Map<number, ConnectorNode>();
  for (const node of nodes) {
    connectorNodes.set(node.id, {
      id: node.id,
      x: node.x,
      y: node.y,
      width: node.width,
      height: NODE_HEIGHT,
    });
  }

  const families = buildFamilies(
    nodes.map((n) => n.person),
    relationships.filter((r) => present.has(r.parent) && present.has(r.child)),
    marriages,
  );

  const generationGap = options.generationGap ?? DEFAULT_GENERATION_GAP;
  // The bus sits this far above the children, leaving room for the stub down
  // into their cards.
  const laneOffset = Math.max(28, Math.round(generationGap * 0.32));

  const placed = placeFamilies(families, connectorNodes, generationGap, laneOffset);
  const staggered = staggerLanes(placed);

  for (const family of staggered) {
    const polylines = familyPolylines(family, connectorNodes);
    if (polylines.length === 0) continue;

    // Each part of the connector is its own stroke: the descent, the
    // horizontal bus, and a stub into each child. Drawing them as one
    // polyline would draw a diagonal where the bus meets a stub.
    edges.push({
      id: family.id,
      source: family.parents[0],
      target: family.children[0],
      kind: "family",
      relationshipType: "biological",
      paths: polylines,
      // The family connector leaves the parents from below and enters the
      // first child from above.
      sourceHandle: "bottom",
      targetHandle: "top",
    });
  }

  for (const marriage of marriages) {
    if (!present.has(marriage.person_a) || !present.has(marriage.person_b)) continue;

    // The couple line joins two cards. When the two partners sit on the same
    // row it is a short horizontal run between them. When they do not — which
    // happens when one of them is a partner who married into the family and
    // was placed on their own row — the line is routed down the side and
    // across, so it never cuts diagonally through the other cards.
    const a = connectorNodes.get(marriage.person_a);
    const b = connectorNodes.get(marriage.person_b);
    if (!a || !b) continue;

    const aCentreY = a.y + a.height / 2;
    const bCentreY = b.y + b.height / 2;
    const sameRow = Math.abs(aCentreY - bCentreY) < 2;

    let marriagePaths: Array<Array<{ x: number; y: number }>> | undefined;

    if (sameRow) {
      // The straight run between the two cards.
      marriagePaths = [
        [
          { x: a.x + a.width, y: aCentreY },
          { x: b.x, y: bCentreY },
        ],
      ];
    } else {
      // A step down the middle: from the first partner, across the gap, and
      // into the second partner's row.
      const gapX = (a.x + a.width + b.x) / 2;
      marriagePaths = [
        [
          { x: a.x + a.width, y: aCentreY },
          { x: gapX, y: aCentreY },
          { x: gapX, y: bCentreY },
          { x: b.x, y: bCentreY },
        ],
      ];
    }

    edges.push({
      id: `mar-${marriage.id}`,
      source: marriage.person_a,
      target: marriage.person_b,
      kind: "marriage",
      relationshipType: marriage.type,
      paths: marriagePaths,
      // The couple line leaves the right handle of the first partner and
      // enters the left handle of the second.
      sourceHandle: "right",
      targetHandle: "left",
    });
  }

  return {
    nodes,
    edges,
    suggestedZoom: Math.min(1, scale * 0.92),
    bounds,
  };
}

export function computeLayout(options: LayoutOptions): LayoutResult {
  // The raw data can contain a person who is their own parent, or a cycle of
  // parents. Those links cannot be drawn, so they are removed before any mode
  // lays the tree out.
  const clean: LayoutOptions = {
    ...options,
    relationships: sanitizeRelationships(options.people, options.relationships),
  };

  switch (clean.mode) {
    case "radial":
      return layoutRadial(clean);
    case "timeline":
      return layoutTimeline(clean);
    case "topdown":
    default:
      return layoutTopdown(clean);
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
 *
 * A collapsed node always stays visible; it only hides what sits below it.
 * The relationship graph can contain cycles (two people each recorded as
 * parent and child of the other), so the walk must not follow a path back to
 * the node that started it. Other collapsed nodes are also left alone, since
 * each of them hides its own subtree.
 */
export function applyCollapsed(
  people: Person[],
  relationships: Relationship[],
): Set<number> {
  const { children } = buildAdjacency(relationships);
  const hidden = new Set<number>();
  const collapsed = people.filter((p) => p.is_collapsed).map((p) => p.id);
  const collapsedSet = new Set(collapsed);

  for (const collapsedId of collapsed) {
    const frontier = [...(children.get(collapsedId) ?? [])];
    // `visited` marks nodes whose descendants have been walked. The collapsed
    // node starts out visited so a cycle cannot walk back into it.
    const visited = new Set<number>([collapsedId]);
    // People linked to the collapsed node in both directions are peers (a
    // sibling or spouse pair is stored as two mutual rows), not descendants,
    // so they stay visible.
    const peers = new Set<number>();
    for (const [parent, kids] of children) {
      if (kids.includes(collapsedId) && parent !== collapsedId) {
        peers.add(parent);
        for (const kid of kids) {
          if (kid !== collapsedId) peers.add(kid);
        }
      }
    }
    while (frontier.length > 0) {
      const current = frontier.pop()!;
      if (visited.has(current)) continue;
      visited.add(current);
      // A collapsed node stays visible and keeps its own subtree, so it is
      // never hidden by another collapsed node. Its descendants are still
      // walked, otherwise they would reappear.
      if (!collapsedSet.has(current) && !peers.has(current)) {
        hidden.add(current);
      }
      for (const childId of children.get(current) ?? []) {
        if (!visited.has(childId)) {
          frontier.push(childId);
        }
      }
    }
  }

  return hidden;
}
