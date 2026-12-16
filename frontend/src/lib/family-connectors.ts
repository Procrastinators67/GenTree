/**
 * Family connectors: the orthogonal "bus" lines that link a couple to their
 * children.
 *
 * This is the classic genealogy chart layout, and the same shape that Gramps
 * Web and other family tree tools draw:
 *
 *     (parent A) === (parent B)          <- marriage line
 *            |                            <- descent from the couple
 *            +-------------+------------+ <- horizontal bus
 *            |             |            <- stubs into each child
 *          (child)      (child)      (child)
 *
 * The important part is that a family draws ONE connector, not one line per
 * parent. Two parents feeding a fan of children produce the "parasol" of
 * diagonal lines that crosses neighbouring families and makes it impossible to
 * tell which child belongs to which couple.
 *
 * A person who remarries has one family per partnership, and each of those
 * partnerships draws its own bus. The buses are then staggered so they never
 * run into each other.
 *
 * Every connector here is pure geometry: it takes positions and returns
 * points, so it can be tested without a browser.
 */
import type { Marriage, Person, Relationship } from "./types";

/** A card in the laid-out tree. */
export interface ConnectorNode {
  id: number;
  /** Left edge of the card. */
  x: number;
  /** Top edge of the card. */
  y: number;
  /** Width of the card. */
  width: number;
  /** Height of the card. */
  height: number;
}

/**
 * A family: the parents of a set of children, and where to draw them.
 *
 * A family is identified by the pair of parents that share the children. A
 * single parent with no partner is a family of one.
 */
export interface FamilyUnion {
  /** Stable id, used to name the connector. */
  id: string;
  /** The parents, in the order they should appear. */
  parents: number[];
  /** The children of this family. */
  children: number[];
  /** The X centre of each child, keyed by the child's id. */
  childCentres: Map<number, number>;
  /** The top edge of each child's card, keyed by the child's id. */
  childTops: Map<number, number>;
  /** Where the descent line leaves the parents. */
  originX: number;
  /** Where the descent line leaves the parents. */
  originY: number;
  /** The top of the children's cards. */
  childTop: number;
  /** The Y of the horizontal bus. */
  laneY: number;
  /**
   * The Y of the lane the descent runs along.
   *
   * The descent leaves the couple, drops to this lane, runs sideways to the
   * bus and the bus sits on that same lane, so the descent always lands on
   * the bus. The lane is above the buses of the families to the right, so a
   * sideways run passes under their descents instead of through them.
   */
  dropY: number;
  /** The X where the descent steps down onto the bus. */
  dropX: number;
  /** Left end of the horizontal bus. */
  busLeft: number;
  /** Right end of the horizontal bus. */
  busRight: number;
}

/**
 * The smallest gap between the bottom of the parents and the horizontal bus.
 *
 * The bus has to stay clear of the parents' cards, otherwise it is drawn
 * across them.
 */
export const LANE_CLEARANCE = 12;

/**
 * The smallest length of the horizontal bus.
 *
 * A family with a single child would otherwise get a bus of no length, which
 * shows as a dot instead of a line.
 */
export const MIN_BUS_LENGTH = 44;

/**
 * The smallest gap between the bottom of the parents and the top of the
 * children.
 *
 * The bus sits inside this band, so it is always below the parents and always
 * above the children.
 */
export const MIN_FAMILY_GAP = 60;

/**
 * Groups the parent-child links into families.
 *
 * Two parents are one family when they are married to each other and share a
 * child. A parent who appears with two different partners has two families,
 * one per partner, which is how remarriage is represented.
 *
 * The important rule is that a child hangs from the BUS of the couple, not
 * from a line per parent. A child that only records one parent still belongs
 * to that parent's partnership, so the child is drawn under the couple's bus.
 * When the parent has more than one partner, the partnership that the child's
 * other recorded parent points at wins. A child whose other recorded parent
 * is not a partner of this parent belongs to a partnership of its own, so
 * each partnership keeps only its own children and draws its own bus.
 */
export function buildFamilies(
  people: Person[],
  relationships: Relationship[],
  marriages: Marriage[],
): Array<{ parents: number[]; children: number[] }> {
  const present = new Set(people.map((p) => p.id));

  // The partnerships of each person, kept in the order they were recorded so
  // the choice between several partners is stable.
  const partnershipsOf = new Map<number, number[][]>();
  for (const marriage of marriages) {
    if (!present.has(marriage.person_a) || !present.has(marriage.person_b)) continue;
    for (const [a, b] of [
      [marriage.person_a, marriage.person_b],
      [marriage.person_b, marriage.person_a],
    ]) {
      const list = partnershipsOf.get(a) ?? [];
      if (!list.some((pair) => pair.includes(b))) list.push([a, b]);
      partnershipsOf.set(a, list);
    }
  }

  // Key a family by its parents, so the same couple always gets the same
  // family, and a child is only listed once.
  const families = new Map<string, { parents: number[]; children: number[] }>();

  const familyKey = (parents: number[]): string =>
    [...parents].sort((a, b) => a - b).join("-");

  // Every parent of a child, so the right partner can be picked out.
  const parentsOfChild = new Map<number, number[]>();
  for (const r of relationships) {
    if (!present.has(r.parent) || !present.has(r.child)) continue;
    const list = parentsOfChild.get(r.child) ?? [];
    if (!list.includes(r.parent)) list.push(r.parent);
    parentsOfChild.set(r.child, list);
  }

  for (const rel of relationships) {
    if (!present.has(rel.parent) || !present.has(rel.child)) continue;

    const childParents = parentsOfChild.get(rel.child) ?? [];
    const partnerships = partnershipsOf.get(rel.parent);

    let parents: number[];
    if (partnerships && partnerships.length > 0) {
      // The partnership whose other half is also a recorded parent of the
      // child wins: that is the couple the child belongs to.
      const shared = partnerships.find((pair) =>
        pair.some((id) => id !== rel.parent && childParents.includes(id)),
      );

      if (shared) {
        parents = shared;
      } else {
        // The child's other recorded parent is not a partner of this parent,
        // so this child does not belong to any of this parent's partnerships.
        //
        // Falling back to the first partnership would put the children of a
        // second marriage onto the first marriage's bus. Instead the child
        // forms its own family with the parent that it does belong with.
        const otherParent = childParents.find((id) => id !== rel.parent);
        if (otherParent === undefined) {
          // A child that records only this one parent belongs to this
          // parent's first partnership: there is nobody else it could
          // belong to.
          parents = partnerships[0];
        } else {
          const otherPartnerships = partnershipsOf.get(otherParent) ?? [];
          const otherShared = otherPartnerships.find((pair) =>
            pair.some((id) => id !== otherParent && id === rel.parent),
          );
          parents = otherShared ?? [otherParent, rel.parent];
        }
      }
    } else {
      // A parent with no partner is a family of one.
      parents = [rel.parent];
    }

    const key = familyKey(parents);
    let family = families.get(key);
    if (!family) {
      family = { parents: [...parents], children: [] };
      families.set(key, family);
    }
    if (!family.children.includes(rel.child)) {
      family.children.push(rel.child);
    }
  }

  return [...families.values()];
}

/**
 * Places each family in the drawing.
 *
 * The descent line leaves from the middle of the parents, and the horizontal
 * bus spans the children. The bus sits between the two generations, closer to
 * the children than the parents, which is how genealogy charts are drawn.
 *
 * The bus always spans from the LEFTMOST child's centre to the RIGHTMOST
 * child's centre, but it is widened to at least the width of the parents, so
 * a family with a single child still has a bus with visible length instead of
 * collapsing to a point.
 */
export function placeFamilies(
  families: Array<{ parents: number[]; children: number[] }>,
  nodes: Map<number, ConnectorNode>,
  generationGap: number,
  laneOffset: number,
): FamilyUnion[] {
  const placed: FamilyUnion[] = [];

  for (const family of families) {
    const parentNodes = family.parents
      .map((id) => nodes.get(id))
      .filter((n): n is ConnectorNode => n !== undefined);
    const childNodes = family.children
      .map((id) => nodes.get(id))
      .filter((n): n is ConnectorNode => n !== undefined);

    if (parentNodes.length === 0 || childNodes.length === 0) continue;

    // The descent starts at the middle of the parents.
    const originX =
      parentNodes.reduce((sum, n) => sum + n.x + n.width / 2, 0) /
      parentNodes.length;
    const originY =
      Math.max(...parentNodes.map((n) => n.y + n.height));

    // The bus spans the children, from the centre of the leftmost child to
    // the centre of the rightmost one, and it also reaches the couple's
    // centre, because the descent line lands on the bus.
    //
    // The bus reaches the couple's CENTRE, not their full width. A bus that
    // ran the whole width of the parents would reach under the neighbouring
    // family and cross the line that comes down from it.
    let busLeft = Math.min(...childNodes.map((n) => n.x + n.width / 2));
    let busRight = Math.max(...childNodes.map((n) => n.x + n.width / 2));
    busLeft = Math.min(busLeft, originX);
    busRight = Math.max(busRight, originX);

    // A family with one child would otherwise get a bus of zero length, which
    // shows as a single dot instead of a line. The bus is widened to the
    // minimum length, centred on the descent, so the descent still lands on
    // it and it still reaches the child.
    if (busRight - busLeft < MIN_BUS_LENGTH) {
      const middle = (busLeft + busRight) / 2;
      busLeft = middle - MIN_BUS_LENGTH / 2;
      busRight = middle + MIN_BUS_LENGTH / 2;
    }

    // The bus sits above the children by a lane's worth, so there is room for
    // the stub down into each child's card.
    const childTop = Math.min(...childNodes.map((n) => n.y));
    let laneY = childTop - laneOffset;

    // The bus must also stay below the parents. When a child ends up level
    // with its own parents (which happens with a married-in partner or a
    // single parent), the bus is pushed into the gap between the two rows.
    const lowestParent = Math.max(...parentNodes.map((n) => n.y + n.height));
    const highestChild = Math.min(...childNodes.map((n) => n.y));
    if (laneY <= lowestParent + LANE_CLEARANCE) {
      laneY = Math.min(
        lowestParent + LANE_CLEARANCE,
        highestChild - LANE_CLEARANCE,
      );
    }

    // The X centre of each child, so the bus can be checked against the
    // neighbouring family's children.
    const childCentres = new Map<number, number>();
    // The top edge of each child's card, so the bus can be checked against
    // the neighbouring family's stubs.
    const childTops = new Map<number, number>();
    for (const child of childNodes) {
      childCentres.set(child.id, child.x + child.width / 2);
      childTops.set(child.id, child.y);
    }

    placed.push({
      id: `family-${family.parents.slice().sort((a, b) => a - b).join("-")}`,
      parents: family.parents,
      children: family.children,
      childCentres,
      childTops,
      originX,
      originY,
      childTop,
      laneY,
      // The descent runs along a lane above the buses. It is given a value
      // here so the shape is complete; `staggerLanes` sets the real lane for
      // the whole generation.
      dropY: lowestParent + LANE_CLEARANCE,
      dropX: (busLeft + busRight) / 2,
      busLeft,
      busRight,
    });
  }

  return placed;
}

/**
 * The points of the descent and bus for one family.
 *
 * Returned as a list of polylines so the renderer can draw them without
 * knowing how the shape is built.
 */
export function familyPolylines(
  family: FamilyUnion,
  nodes: Map<number, ConnectorNode>,
): Array<Array<{ x: number; y: number }>> {
  const lines: Array<Array<{ x: number; y: number }>> = [];

  // The descent from the parents down to the bus.
  //
  // The descent leaves the couple's midpoint and drops straight down onto
  // the bus. The bus always reaches that midpoint, so the descent always
  // lands on the bus and never on a child's card.
  lines.push([
    { x: family.originX, y: family.originY },
    { x: family.originX, y: family.laneY },
  ]);

  // The horizontal bus across the children. It is drawn even when there is
  // only one child, so every family has the same shape.
  lines.push([
    { x: family.busLeft, y: family.laneY },
    { x: family.busRight, y: family.laneY },
  ]);

  // A stub down into the top of each child's card.
  for (const childId of family.children) {
    const child = nodes.get(childId);
    if (!child) continue;
    const childCentreX = child.x + child.width / 2;
    lines.push([
      { x: childCentreX, y: family.laneY },
      { x: childCentreX, y: child.y },
    ]);
  }

  return lines;
}

/**
 * Gives each family its own lane so neighbouring buses do not overlap.
 *
 * Two families in the same generation would otherwise draw their horizontal
 * buses at exactly the same height, and the lines would run into each other.
 * Families are staggered across a few lane heights instead.
 *
 * A lane never rises above the bottom of the parents it hangs from: a bus
 * that crossed the parents' cards would cut straight through them.
 */
export function staggerLanes(families: FamilyUnion[]): FamilyUnion[] {
  // Group the families by the generation they hang from, so only families
  // that would compete for the same height are staggered against each other.
  const byGeneration = new Map<number, FamilyUnion[]>();
  for (const family of families) {
    const generation = Math.round(family.originY);
    const group = byGeneration.get(generation) ?? [];
    group.push(family);
    byGeneration.set(generation, group);
  }

  const staggered: FamilyUnion[] = [];
  for (const group of byGeneration.values()) {
    group.sort((a, b) => a.busLeft - b.busLeft);

    // The band between the parents' row and the children's row has to hold
    // the buses and the stubs that drop into the children.
    //
    // A bus reaches from the couple's centre to the centre of its outermost
    // child, so a bus of a family on the left can reach under the descent of
    // the family to its right. What keeps them apart is their height: the
    // bus of the family on the left has to sit BELOW the bus of the family on
    // its right, so the descent that comes down on the right passes above the
    // bus on the left instead of through it.
    //
    // The bus that reaches furthest to the left is the one that has to sit
    // lowest, so the narrowest bus is placed highest and the widest bus
    // lowest. A bus that reaches left over the descent of the family to its
    // right is a wide one, so it is the wide buses that sink.
    const parentsBottom = Math.max(...group.map((f) => f.originY));
    const childrenTop = Math.min(...group.map((f) => f.childTop));

    const laneFloor = parentsBottom + LANE_CLEARANCE;
    const laneCeiling = childrenTop - LANE_CLEARANCE;

    // The families are ordered by how far their bus reaches to the right.
    //
    // A bus runs from the couple's centre to the centre of its outermost
    // child, so it can pass under the descent of the family to its right. The
    // bus that reaches furthest right has to be the LOWEST one, because the
    // descent that comes down on the family to its right has to pass above
    // that bus instead of through it.
    const byReach = [...group].sort((a, b) => {
      if (a.busRight !== b.busRight) return b.busRight - a.busRight;
      return a.originX - b.originX;
    });

    const dropOf = new Map<FamilyUnion, number>();
    const laneOf = new Map<FamilyUnion, number>();
    const count = byReach.length;
    byReach.forEach((family, index) => {
      // The first family has the lowest line, the last the highest.
      const slot = count > 1 ? index / (count - 1) : 0;
      const lane = Math.round(laneFloor + slot * (laneCeiling - laneFloor));
      dropOf.set(family, lane);
      laneOf.set(family, lane);
    });
    for (const family of group) {
      const laneY = laneOf.get(family)!;
      const dropY = dropOf.get(family)!;

      // The bus is never truncated.
      //
      // The bus has to reach two things: the couple's centre, where the
      // descent lands on it, and the centre of every one of its own children,
      // where the stubs come down from it. A bus that stops short of either
      // leaves a stub floating in mid-air, so the bus always spans all of
      // them.
      //
      // Two families whose buses would overlap are kept apart by their
      // lanes, not by shortening a bus.
      let busLeft = family.busLeft;
      let busRight = family.busRight;

      for (const childId of family.children) {
        const centre = family.childCentres.get(childId);
        if (centre === undefined) continue;
        busLeft = Math.min(busLeft, centre);
        busRight = Math.max(busRight, centre);
      }

      // The descent lands on the bus, so the bus always reaches it.
      busLeft = Math.min(busLeft, family.originX);
      busRight = Math.max(busRight, family.originX);

      // The descent lands on the bus at the middle of the bus, so the drop
      // is in the middle of the bus and not beside it.
      const dropX = (busLeft + busRight) / 2;

      // The bus keeps a minimum length, so a family with a single child still
      // shows a horizontal run instead of a single dot.
      //
      // The extra length is added symmetrically around the descent, so the
      // descent still lands in the middle of the bus.
      const minLength = MIN_BUS_LENGTH;
      if (busRight - busLeft < minLength) {
        const middle = (busLeft + busRight) / 2;
        busLeft = middle - minLength / 2;
        busRight = middle + minLength / 2;
      }

      staggered.push({
        ...family,
        laneY,
        dropY,
        dropX,
        busLeft,
        busRight,
      });
    }
  }

  return staggered;
}