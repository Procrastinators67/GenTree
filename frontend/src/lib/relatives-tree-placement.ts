/**
 * Width-aware placement of a tree the `relatives-tree` library has drawn.
 *
 * The library lays the tree out on a grid where every person occupies the
 * same slot, no matter how wide their card is. That is fine for a chart of
 * names, but this app sizes a card to fit the name it holds, so the cards
 * are not all the same width. Laying the tree out on a fixed slot therefore
 * puts a wide card on top of its neighbour.
 *
 * The library still decides the *shape* of the tree: which people are in a
 * couple, which children belong to which couple, and which generation each
 * person belongs to. That structure is taken from the library's families
 * and re-measured here with the real card widths, using the same rules the
 * library itself uses:
 *
 *  - the units of a family are laid out left to right, each one starting
 *    where the one before it ended;
 *  - a couple is centred over the children it has, so the bus that joins
 *    them runs down from the middle of the couple;
 *  - the row of every person is the row the library gave them, so the
 *    generations stay exactly where the library put them.
 */

/**
 * The gap between two cards that are next to each other.
 *
 * The cards of a couple are close together, so the line that joins them is
 * short, and the cards of two different families are further apart.
 */
const COUPLE_GAP = 24;

/** The gap between two groups of people that are not a couple. */
const BLOCK_GAP = 40;

/**
 * One group of people inside a family.
 *
 * A unit is a couple, a single parent, or a single child. The library has
 * already worked out which people belong together, and that is what this
 * module keeps.
 */
export interface PlacementUnit {
  /** The people of the unit, in the order they are drawn. */
  nodeIds: number[];
  /** Whether the unit holds the children of the family. */
  child: boolean;
  /** The row the unit is drawn in, in the library's own units. */
  row: number;
}

/**
 * One family: a couple and the generation that hangs from them.
 *
 * The library's families are the whole shape of the tree, and this module
 * only re-measures them.
 */
export interface PlacementFamily {
  id: number;
  /** The id of the family above this one, when there is one. */
  parentFamilyId: number | null;
  /** The id of the family below this one, when there is one. */
  childFamilyId: number | null;
  /** The row the family is drawn in, in the library's own units. */
  row: number;
  /** The units that hold the parents of the family. */
  parents: PlacementUnit[];
  /** The units that hold the children of the family. */
  children: PlacementUnit[];
}

/**
 * The width of a unit: the cards of its people, with a gap between them.
 */
function unitWidth(
  unit: PlacementUnit,
  widths: ReadonlyMap<number, number>,
): number {
  return unit.nodeIds.reduce((sum, id, index) => {
    const width = widths.get(id) ?? 0;
    return sum + width + (index > 0 ? COUPLE_GAP : 0);
  }, 0);
}

/**
 * The centre of a unit, relative to the unit's left edge.
 *
 * For a couple this is the middle of the two cards, so the bus that joins
 * the couple to their children comes down from between them.
 */
function unitCentre(
  unit: PlacementUnit,
  widths: ReadonlyMap<number, number>,
): number {
  const total = unitWidth(unit, widths);
  if (total === 0) return 0;
  const first = widths.get(unit.nodeIds[0]) ?? 0;
  return first / 2 + (total - first) / 2;
}

/**
 * The width of a row of units, with a gap between the units.
 */
function rowWidth(
  units: readonly PlacementUnit[],
  widths: ReadonlyMap<number, number>,
): number {
  return units.reduce(
    (sum, unit, index) =>
      sum + unitWidth(unit, widths) + (index > 0 ? BLOCK_GAP : 0),
    0,
  );
}

/**
 * Lays the tree out with the real card widths.
 *
 * Every family of the library is placed with the row the library gave it,
 * so the generations stay where the library put them. Within a row the
 * cards are laid out left to right, each one starting where the one before
 * it ended, and a couple is centred over the children it has.
 *
 * Returns the X of every person and the Y of every person.
 */
export function placeWithRealWidths(
  families: readonly PlacementFamily[],
  widths: ReadonlyMap<number, number>,
  generationGap: number,
): { x: Map<number, number>; y: Map<number, number> } {
  const x = new Map<number, number>();
  const y = new Map<number, number>();

  if (families.length === 0) return { x, y };

  const byId = new Map<number, PlacementFamily>();
  for (const family of families) byId.set(family.id, family);

  /**
   * The families in the order they are placed.
   *
   * A family is placed after the family it hangs from, so that the couple
   * of a family can be centred over the children of the family below.
   */
  const ordered: PlacementFamily[] = [];
  const seen = new Set<number>();

  const visit = (family: PlacementFamily): void => {
    if (seen.has(family.id)) return;
    seen.add(family.id);
    ordered.push(family);
    if (family.childFamilyId !== null) {
      const child = byId.get(family.childFamilyId);
      if (child) visit(child);
    }
  };

  for (const family of families) {
    if (family.parentFamilyId === null) visit(family);
  }
  for (const family of families) visit(family);

  /**
   * Where each unit of each family starts.
   *
   * The key is the family's id, whether the unit holds the parents or the
   * children, and the unit's index within that group. The two groups are
   * kept apart, because a family has both a first parent and a first child,
   * and they are not the same unit.
   */
  const unitStarts = new Map<string, number>();

  /**
   * The left edge of the families that are at the top of the tree.
   *
   * A tree can have more than one top — two people with no parents of their
   * own, for instance — and each of them gets its own place.
   */
  const familyLeftById = new Map<number, number>();
  let nextFreeLeft = 0;

  /** The start of a unit of a family. */
  const startOf = (family: PlacementFamily, index: number, child: boolean): number =>
    unitStarts.get(`${family.id}:${child ? "c" : "p"}:${index}`) ?? 0;

  for (const family of ordered) {
    /**
     * The centre the family hangs from.
     *
     * A family below another one hangs from the unit of the family above
     * that holds its parents, and the bus comes down from the middle of
     * that unit.
     */
    let anchorCentre: number | null = null;
    if (family.parentFamilyId !== null) {
      const above = byId.get(family.parentFamilyId);
      if (above) {
        const parentIds = new Set(
          family.parents.flatMap((unit) => unit.nodeIds),
        );
        const index = above.children.findIndex((unit) =>
          unit.nodeIds.some((id) => parentIds.has(id)),
        );
        if (index >= 0) {
          anchorCentre =
            startOf(above, index, true) +
            unitCentre(above.children[index], widths);
        }
      }
    }

    // The parents of the family are placed first, so that the children can
    // be centred under them.
    const parentsWidth = rowWidth(family.parents, widths);
    const childrenWidth = rowWidth(family.children, widths);

    // The family is as wide as its widest row.
    const familyWidth = Math.max(parentsWidth, childrenWidth);

    // The centre of the family: where it hangs from, or its own centre when
    // it is at the top of the tree.
    const centre =
      anchorCentre !== null
        ? anchorCentre
        : (familyLeftById.get(family.id) ?? nextFreeLeft) + familyWidth / 2;

    // The row of the family starts so that its centre sits on that point.
    const familyLeft = centre - familyWidth / 2;

    // A family at the top of the tree is placed after the other top
    // families, so two separate parts of the tree do not sit on top of
    // each other.
    if (family.parentFamilyId === null) {
      familyLeftById.set(family.id, familyLeft);
      nextFreeLeft = familyLeft + familyWidth + BLOCK_GAP;
    }

    // The parents are placed along the row.
    let cursor = familyLeft;
    for (const unit of family.parents) {
      unitStarts.set(`${family.id}:p:${family.parents.indexOf(unit)}`, cursor);
      cursor += unitWidth(unit, widths) + BLOCK_GAP;
    }

    // The children are centred under the couple.
    const childrenStart =
      family.parents.length > 0
        ? centre - childrenWidth / 2
        : familyLeft;
    cursor = childrenStart;
    for (const unit of family.children) {
      unitStarts.set(`${family.id}:c:${family.children.indexOf(unit)}`, cursor);
      cursor += unitWidth(unit, widths) + BLOCK_GAP;
    }

    // The people of the family get their places.
    for (const unit of family.parents) {
      let personX = startOf(family, family.parents.indexOf(unit), false);
      for (const id of unit.nodeIds) {
        x.set(id, personX);
        y.set(id, unit.row * generationGap);
        personX += (widths.get(id) ?? 0) + COUPLE_GAP;
      }
    }
    for (const unit of family.children) {
      let personX = startOf(family, family.children.indexOf(unit), true);
      for (const id of unit.nodeIds) {
        x.set(id, personX);
        y.set(id, unit.row * generationGap);
        personX += (widths.get(id) ?? 0) + COUPLE_GAP;
      }
    }
  }

  return { x, y };
}
