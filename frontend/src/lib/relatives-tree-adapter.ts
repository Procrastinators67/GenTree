/**
 * Adapter between our domain model and the `relatives-tree` layout library.
 *
 * The library lays out a family tree from a flat list of nodes, where each
 * node carries its own parents, children, siblings and spouses. Our data
 * keeps those links in two separate arrays — `relationships` for the
 * parent/child links and `marriages` for the couples — so the links have to
 * be inlined onto the nodes before the library can be given anything to
 * work with.
 *
 * The library's own coordinates are absolute pixels, but they are measured in
 * a unit grid where one unit is 2px. The cards in this app are far bigger
 * than that, so the returned positions are scaled up to the card grid and
 * then handed to React Flow as they are. React Flow's `fitView` does the
 * final fitting; the positions are never scaled again on the way out.
 */
import calcTree from "relatives-tree";

import { sanitizeRelationships } from "./family-graph";
import { buildFamilies } from "./family-connectors";
import {
  placeWithRealWidths,
  type PlacementFamily,
  type PlacementUnit,
} from "./relatives-tree-placement";
import type { Marriage, Person, Relationship } from "./types";

/** The two genders the library accepts. */
type LibraryGender = "male" | "female";

/** The relation kinds the library understands. */
type LibraryRelType =
  | "blood"
  | "adopted"
  | "half"
  | "married"
  | "divorced";

/**
 * A node in the library's own shape.
 *
 * The library declares its gender and relation kinds as ambient `const
 * enum`s. Those cannot be used as values while `isolatedModules` is on, and
 * the literal strings are not assignable to the enum types either, so the
 * shape is described here and the nodes are handed over through a cast.
 */
interface TreeNode {
  id: string;
  gender: LibraryGender;
  parents: LibraryRelation[];
  children: LibraryRelation[];
  siblings: LibraryRelation[];
  spouses: LibraryRelation[];
}

/** A position for one person, in canvas pixels. */
export interface PersonPosition {
  id: number;
  x: number;
  y: number;
}

/**
 * The grid the library lays out on.
 *
 * One library unit is 2px, and the library places a node's `left` at the
 * start of its own slot. The rows of the library are in these units, so
 * they are converted into the gap between two generations.
 */
const LIBRARY_UNIT = 2;

/**
 * The vertical distance between two generations.
 *
 * The library puts a generation two units below the previous one. A card is
 * 96px tall, so the gap has to clear the card plus the bus that joins it to
 * its parents.
 */
const GENERATION_GAP = 170;

/**
 * The height of a person's card.
 *
 * The card's height decides where a family's descent leaves the parents and
 * where a couple's line runs, so the connectors need to know it.
 */
const CARD_HEIGHT = 96;

/**
 * The first id used for a family that only the app knows about.
 *
 * The library numbers its own families from zero, so the families the app
 * adds are numbered after them. The number only has to be unique, because it
 * ties a family to the bus that is drawn for it.
 */
const APP_FAMILY_ID_BASE = 100_000;

/**
 * The width of a person's card, when the layout did not say.
 *
 * The real width comes from the layout, which sizes a card to fit its name.
 * This is only the fallback, used when the connectors are built without the
 * layout's widths.
 */
const DEFAULT_CARD_WIDTH = 96;

/**
 * The gap between two separate parts of the tree, in pixels.
 *
 * The library's own gap is in its own units, which are far too small for
 * the cards this app draws.
 */
const GROUP_GAP = 80;

/**
 * Maps our gender codes onto the two genders the library accepts.
 *
 * The library only knows `male` and `female`, so `O` (other) and `U`
 * (unknown) both fall back to `female`.
 */
function toLibraryGender(gender: Person["gender"] | null | undefined): LibraryGender {
  return gender === "M" ? "male" : "female";
}

/**
 * Maps our relationship types onto the library's parent/child kinds.
 *
 * The library distinguishes blood, adopted and half-siblings. A step or
 * foster relationship is not a parent of the blood family, and an unknown
 * one is treated as a blood link, which is the common case.
 */
function toRelationType(type: Relationship["type"]): LibraryRelType {
  switch (type) {
    case "adopted":
      return "adopted";
    case "step":
    case "foster":
      return "half";
    case "biological":
    case "unknown":
    default:
      return "blood";
  }
}

/**
 * Maps our marriage types onto the library's couple kinds.
 *
 * The library knows a married couple and a divorced one. Every other kind of
 * union is treated as a marriage, because it still joins the two partners.
 */
function toSpouseType(type: Marriage["type"]): LibraryRelType {
  return type === "divorce" ? "divorced" : "married";
}

/** A relation as the library wants it. */
interface LibraryRelation {
  id: string;
  type: LibraryRelType;
}

/**
 * The last node list that was built, and the inputs it was built from.
 *
 * The flat node list is the same for as long as the people and the links
 * are the same, so it is kept and reused instead of being rebuilt for
 * every position calculation.
 */
interface NodeCache {
  people: Person[];
  relationships: Relationship[];
  marriages: Marriage[];
  nodes: TreeNode[];
}

let nodeCache: NodeCache | null = null;

/** Whether two lists hold the same entries in the same order. */
function sameList<T>(a: T[], b: T[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  return a.every((item, index) => item === b[index]);
}

/**
 * Builds the flat node list the library expects.
 *
 * Every link is only kept when both of its people are in the given set. The
 * library looks its relations up in the node list, and a link to a person
 * who is not there makes it fail.
 *
 * The list is kept for as long as the inputs stay the same, so it is built
 * once instead of being rebuilt for every calculation.
 */
function buildLibraryNodes(
  people: Person[],
  relationships: Relationship[],
  marriages: Marriage[],
): TreeNode[] {
  if (
    nodeCache &&
    sameList(nodeCache.people, people) &&
    sameList(nodeCache.relationships, relationships) &&
    sameList(nodeCache.marriages, marriages)
  ) {
    return nodeCache.nodes;
  }

  const nodes = buildNodes(people, relationships, marriages);
  nodeCache = { people, relationships, marriages, nodes };
  return nodes;
}

/** Builds the node list from the people and their links. */
function buildNodes(
  people: Person[],
  relationships: Relationship[],
  marriages: Marriage[],
): TreeNode[] {
  const present = new Set(people.map((person) => person.id));

  const parents = new Map<number, LibraryRelation[]>();
  const children = new Map<number, LibraryRelation[]>();
  const spouses = new Map<number, LibraryRelation[]>();

  const add = (
    map: Map<number, LibraryRelation[]>,
    key: number,
    relation: LibraryRelation,
  ): void => {
    const list = map.get(key) ?? [];
    if (!list.some((existing) => existing.id === relation.id)) list.push(relation);
    map.set(key, list);
  };

  for (const relationship of relationships) {
    if (!present.has(relationship.parent) || !present.has(relationship.child)) continue;
    const type = toRelationType(relationship.type);
    add(parents, relationship.child, { id: String(relationship.parent), type });
    add(children, relationship.parent, { id: String(relationship.child), type });
  }

  for (const marriage of marriages) {
    if (!present.has(marriage.person_a) || !present.has(marriage.person_b)) continue;
    const type = toSpouseType(marriage.type);
    add(spouses, marriage.person_a, { id: String(marriage.person_b), type });
    add(spouses, marriage.person_b, { id: String(marriage.person_a), type });
  }

  // The library only keeps a child of a couple when BOTH partners list that
  // child. Our data allows one partner to be recorded as the parent of a
  // child while the other is not, and the library would then drop that child
  // from the drawing altogether.
  //
  // So the children of a couple are made the same on both sides first: a
  // child that either partner has becomes a child of both. The partner who
  // is not actually recorded as the parent keeps the link in the drawing,
  // because the couple's children hang from the couple.
  //
  // A person with more than one partner is the exception. Their first
  // marriage's children are not copied to the second marriage, because that
  // would make the second partner the parent of children they never had, and
  // the library would then draw those children a second time, under the
  // wrong couple.
  const partners = new Map<number, number[]>();
  for (const marriage of marriages) {
    if (!present.has(marriage.person_a) || !present.has(marriage.person_b)) continue;
    for (const [a, b] of [
      [marriage.person_a, marriage.person_b],
      [marriage.person_b, marriage.person_a],
    ]) {
      const list = partners.get(a) ?? [];
      if (!list.includes(b)) list.push(b);
      partners.set(a, list);
    }
  }

  for (const [personId, partnerIds] of partners) {
    const ownChildren = children.get(personId) ?? [];
    for (const partnerId of partnerIds) {
      // A child that names another partner of this person as a parent
      // belongs to that other partnership, and is not copied over.
      //
      // The check is always made against the partners of the person the
      // child is copied FROM, so the copy is the same whichever way round
      // it is made.
      const belongsToAnotherPartnership = (
        sourceId: number,
        childId: string,
      ): boolean => {
        const sourcePartners = partners.get(sourceId) ?? [];
        if (sourcePartners.length <= 1) return false;
        const childParents = parents.get(Number(childId)) ?? [];
        return childParents.some((relation) =>
          sourcePartners.includes(Number(relation.id)),
        );
      };

      const partnerChildren = children.get(partnerId) ?? [];
      for (const child of ownChildren) {
        if (partnerChildren.some((existing) => existing.id === child.id)) continue;
        if (belongsToAnotherPartnership(personId, child.id)) continue;
        add(children, partnerId, { ...child });
      }
      for (const child of partnerChildren) {
        if (ownChildren.some((existing) => existing.id === child.id)) continue;
        if (belongsToAnotherPartnership(partnerId, child.id)) continue;
        add(children, personId, { ...child });
      }
    }
  }

  // The siblings of a person are the other children of their parents.
  const childrenOf = new Map<number, number[]>();
  for (const relationship of relationships) {
    if (!present.has(relationship.parent) || !present.has(relationship.child)) continue;
    const list = childrenOf.get(relationship.parent) ?? [];
    if (!list.includes(relationship.child)) list.push(relationship.child);
    childrenOf.set(relationship.parent, list);
  }

  const parentsOf = new Map<number, number[]>();
  for (const relationship of relationships) {
    if (!present.has(relationship.parent) || !present.has(relationship.child)) continue;
    const list = parentsOf.get(relationship.child) ?? [];
    if (!list.includes(relationship.parent)) list.push(relationship.parent);
    parentsOf.set(relationship.child, list);
  }

  const siblings = new Map<number, LibraryRelation[]>();
  for (const person of people) {
    const family = parentsOf.get(person.id) ?? [];
    const list: LibraryRelation[] = [];
    for (const parentId of family) {
      for (const siblingId of childrenOf.get(parentId) ?? []) {
        if (siblingId === person.id) continue;
        const relation: LibraryRelation = {
          id: String(siblingId),
          type: "blood",
        };
        if (!list.some((existing) => existing.id === relation.id)) list.push(relation);
      }
    }
    siblings.set(person.id, list);
  }

  return people.map((person) => ({
    id: String(person.id),
    gender: toLibraryGender(person.gender),
    parents: parents.get(person.id) ?? [],
    children: children.get(person.id) ?? [],
    siblings: siblings.get(person.id) ?? [],
    spouses: spouses.get(person.id) ?? [],
  }));
}

/**
 * Picks the person the library lays the tree out around.
 *
 * The library insists on a root that is in the tree, and it draws that root
 * in the middle of the drawing with its ancestors above it. The focus person
 * is the natural root when there is one. Without a focus, the oldest visible
 * person who has children is used, because a tree grows downwards from there.
 */
export function pickRootId(
  people: Person[],
  relationships: Relationship[],
  focusId: number | null,
): number | null {
  if (people.length === 0) return null;

  const present = new Set(people.map((person) => person.id));

  if (focusId !== null && present.has(focusId)) return focusId;

  const hasChildren = new Set<number>();
  for (const relationship of relationships) {
    if (!present.has(relationship.parent) || !present.has(relationship.child)) continue;
    hasChildren.add(relationship.parent);
  }

  // The oldest visible person who has children. An unknown birth year counts
  // as the oldest, because a date we do not have is no reason to skip them.
  const withChildren = people.filter((person) => hasChildren.has(person.id));
  const candidates = withChildren.length > 0 ? withChildren : people;

  const oldest = candidates.reduce((best, person) => {
    const bestYear = best.birth_year;
    const year = person.birth_year;
    if (bestYear === null) return person;
    if (year === null) return best;
    return year < bestYear ? person : best;
  });

  return oldest.id;
}

/**
 * Turns the library's families into the shape the placement needs.
 *
 * The library's own ids are strings, so the people are matched back to
 * their number ids here. A unit that holds nobody is dropped, because it
 * would only take up space in the drawing.
 */
function toPlacementFamilies(
  families: readonly LibraryFamily[],
  rows: ReadonlyMap<number, number>,
  appFamilies: readonly AppFamily[],
): PlacementFamily[] {
  const toUnit = (unit: LibraryUnit, child: boolean): PlacementUnit | null => {
    const nodeIds = unit.nodes
      .map((node) => Number(node.id))
      .filter((id) => Number.isFinite(id));
    if (nodeIds.length === 0) return null;
    // The row of the unit is the row the library drew its people in. A unit
    // of children sits one generation below the parents of the family, so
    // the row comes from the library's own positions rather than from the
    // family's own coordinate.
    const row = nodeIds.reduce(
      (highest, id) => Math.max(highest, rows.get(id) ?? 0),
      0,
    );
    return { nodeIds, child, row };
  };

  const libraryFamilies = families
    .map((family) => {
      const parents = family.parents
        .map((unit) => toUnit(unit, false))
        .filter((unit): unit is PlacementUnit => unit !== null);
      const children = family.children
        .map((unit) => toUnit(unit, true))
        .filter((unit): unit is PlacementUnit => unit !== null);
      // The row of the family is the row of the people in it.
      const row = [...parents, ...children].reduce(
        (highest, unit) => Math.max(highest, unit.row),
        0,
      );
      return {
        id: family.id,
        parentFamilyId: family.pid ?? null,
        childFamilyId: family.cid ?? null,
        row,
        parents,
        children,
      };
    })
    .filter(
      (family) => family.parents.length > 0 || family.children.length > 0,
    );

  // The families of the app.
  //
  // The app's own grouping is the authority on which people form a couple
  // and which children hang from them: it knows about a child with two
  // parent couples, and about a person who has a family of their own, which
  // the library leaves out because it only draws the descent of the root.
  //
  // The library's own families are used where they exist, because the
  // library decided who belongs together inside a family. A family the
  // library did not draw is taken from the app's grouping instead.
  const libraryKeys = new Set(
    libraryFamilies.map((family) =>
      family.parents
        .flatMap((unit) => unit.nodeIds)
        .sort((a, b) => a - b)
        .join("-"),
    ),
  );

  const appPlacementFamilies: PlacementFamily[] = [];

  for (const family of appFamilies) {
    const key = family.parents.slice().sort((a, b) => a - b).join("-");
    const libraryFamily = libraryFamilies.find(
      (candidate) =>
        candidate.parents
          .flatMap((unit) => unit.nodeIds)
          .sort((a, b) => a - b)
          .join("-") === key,
    );

    // The library's family is used when it drew this one, because it knows
    // how the children of the family are grouped.
    if (libraryFamily && libraryKeys.has(key)) {
      appPlacementFamilies.push(libraryFamily);
      continue;
    }

    const parentIds = family.parents.filter((id) => rows.has(id));
    if (parentIds.length === 0) continue;

    appPlacementFamilies.push({
      id: APP_FAMILY_ID_BASE + appPlacementFamilies.length,
      parentFamilyId: null,
      childFamilyId: null,
      row: 0,
      // The parents of a family are a couple, so they are one unit, the way
      // the library groups a married pair.
      parents: [
        {
          nodeIds: parentIds,
          child: false,
          row: rows.get(parentIds[0]) ?? 0,
        },
      ],
      children: family.children
        .filter((id) => rows.has(id))
        .map((id) => ({ nodeIds: [id], child: true, row: rows.get(id) ?? 0 })),
    });
  }

  return appPlacementFamilies;
}

/**
 * The generation every person of a group belongs to.
 *
 * The generation of a person is the number of steps from the top of the
 * tree down to them. A person with no parents is in the first generation,
 * and a child is one generation below the parents they have.
 *
 * A person with two parents is in the generation of the deeper of them, so
 * that a child of two couples stays with the tree. The same holds in the
 * other direction: a parent is always at least one generation above the
 * child they have, so a person who has no parents of their own but whose
 * child is further down is moved up to sit with the other parents.
 *
 * The generations are worked out with a walk that keeps a count of how many
 * times each person has been seen, so a person who is their own ancestor
 * cannot make the walk go round for ever.
 *
 * The result is the same every time: the parents are always visited before
 * their children, and the people are visited in the order they are given.
 */
function generationOf(
  people: readonly Person[],
  relationships: readonly Relationship[],
): Map<number, number> {
  /** The parents of each person. */
  const parentsOf = new Map<number, number[]>();
  /** The children of each person. */
  const childrenOf = new Map<number, number[]>();

  for (const relation of relationships) {
    const parents = parentsOf.get(relation.child) ?? [];
    if (!parents.includes(relation.parent)) parents.push(relation.parent);
    parentsOf.set(relation.child, parents);

    const children = childrenOf.get(relation.parent) ?? [];
    if (!children.includes(relation.child)) children.push(relation.child);
    childrenOf.set(relation.parent, children);
  }

  /** How many times each person has been seen on the way down. */
  const seen = new Map<number, number>();
  /** The deepest generation each person has been reached at. */
  const generation = new Map<number, number>();

  /**
   * Walks down from a person to the people below them.
   *
   * `depth` is the generation the person is in, and `visits` is how many
   * paths have arrived at them. A person is only walked again when a new
   * path reaches them, so a loop in the tree ends.
   */
  const walk = (id: number, depth: number, visits: number, path: Set<number>): void => {
    const reached = seen.get(id) ?? 0;

    // A person that has been reached again by a path that is deeper than
    // the one they were reached at moves down to the deeper generation.
    const known = generation.get(id);
    if (known !== undefined && known >= depth && reached > 0) {
      // The person has already been placed at least this deep. The walk
      // continues only if there is a reason to believe they are deeper.
      if (visits <= reached) return;
    }

    seen.set(id, visits);
    generation.set(id, Math.max(known ?? 0, depth));

    if (path.has(id)) return;

    const next = new Set(path);
    next.add(id);

    for (const child of childrenOf.get(id) ?? []) {
      walk(child, depth + 1, visits + 1, next);
    }
  };

  // The walk starts at every person who has no parents, so that every part
  // of the tree is reached. The people are visited in the order they are
  // given, so the result does not change.
  for (const p of people) {
    const parents = parentsOf.get(p.id);
    if (!parents || parents.length === 0) {
      walk(p.id, 0, 1, new Set());
    }
  }

  // A person who is their own ancestor, or who is only reachable through
  // one, is still given a place.
  for (const p of people) {
    if (!generation.has(p.id)) generation.set(p.id, 0);
  }

  // A parent is one generation above the child they have.
  //
  // The walk puts a parent in the generation above their own parents, but
  // a parent who has no parents of their own starts at the top of the tree.
  // The child decides how deep the parent really is, so the parents are
  // moved up until they sit one generation above their child.
  //
  // The generations are worked out from the deepest child, so the walk is
  // repeated until nothing moves. The number of steps is bounded by the
  // number of people, so it always ends.
  for (let step = 0; step < people.length; step++) {
    let moved = false;

    for (const p of people) {
      const depth = generation.get(p.id) ?? 0;
      const children = childrenOf.get(p.id) ?? [];
      if (children.length === 0) continue;

      // The parent has to be at least one generation above the deepest of
      // their children.
      const deepestChild = children.reduce(
        (deepest, child) => Math.max(deepest, generation.get(child) ?? 0),
        0,
      );
      const wanted = deepestChild - 1;

      if (wanted > depth) {
        generation.set(p.id, wanted);
        moved = true;
      }
    }

    if (!moved) break;
  }

  const rows = new Map<number, number>();
  for (const [id, depth] of generation) rows.set(id, depth);

  return rows;
}

/**
 * Merges the families of a generation into one band.
 * Two families of the same generation are drawn side by side, so they have
 * to be laid out together: the couples of a generation share one row and
 * their children share the row below.
 *
 * The families are grouped by the row their children are in, because that is
 * what decides whether they are in the same generation. A child with two
 * parent couples therefore puts both couples in the same band, which is
 * what the tree looks like: two sets of parents above one child.
 *
 * The band keeps the order of the families it is made of, so the same tree
 * always gives the same result.
 */
function mergeIntoBands(families: readonly PlacementFamily[]): PlacementFamily[] {
  /** The band each family belongs to, keyed by the row of its children. */
  const bandByKey = new Map<string, PlacementFamily>();
  const bands: PlacementFamily[] = [];

  /**
   * The people that are already in a band.
   *
   * A person can be in more than one family — a child with two parent
   * couples is in both — but the card is only drawn once.
   */
  const peopleInBand = new Map<string, Set<number>>();

  for (const family of families) {
    const childRow = family.children.reduce(
      (row, unit) => Math.max(row, unit.row),
      family.row,
    );
    const key = String(childRow);

    const band = bandByKey.get(key);
    if (!band) {
      const taken = new Set<number>();
      for (const unit of family.parents) {
        for (const id of unit.nodeIds) taken.add(id);
      }
      for (const unit of family.children) {
        for (const id of unit.nodeIds) taken.add(id);
      }
      peopleInBand.set(key, taken);

      const created: PlacementFamily = {
        id: family.id,
        parentFamilyId: null,
        childFamilyId: null,
        row: family.row,
        parents: [...family.parents],
        children: [...family.children],
      };
      bandByKey.set(key, created);
      bands.push(created);
      continue;
    }

    const taken = peopleInBand.get(key)!;

    // The couple of a family joins the row of the band, and so do its
    // children. A person that is already in the band is left out, so that a
    // child with two parent couples is only drawn once.
    for (const unit of family.parents) {
      const fresh = unit.nodeIds.filter((id) => !taken.has(id));
      if (fresh.length === 0) continue;
      for (const id of fresh) taken.add(id);
      band.parents.push({ ...unit, nodeIds: fresh });
    }
    for (const unit of family.children) {
      const fresh = unit.nodeIds.filter((id) => !taken.has(id));
      if (fresh.length === 0) continue;
      for (const id of fresh) taken.add(id);
      band.children.push({ ...unit, nodeIds: fresh });
    }
  }

  return bands;
}

/**
 * Ties the bands of a group to each other.
 *
 * A band hangs from the band that holds its parents, so that the couple of
 * a band is centred over the children it has. A band is found by the people
 * in it: the band that holds the parents of a band is the one whose children
 * include those parents.
 *
 * When several bands hold the same person — a child with two parent couples
 * is in one band, but that band has two couples in it — the first one wins,
 * so the result is the same every time.
 */
function linkBands(bands: PlacementFamily[]): void {
  /** The band that holds each person as a child. */
  const bandOfChild = new Map<number, PlacementFamily>();

  for (const band of bands) {
    for (const unit of band.children) {
      for (const id of unit.nodeIds) {
        if (!bandOfChild.has(id)) bandOfChild.set(id, band);
      }
    }
  }

  for (const band of bands) {
    // The band above this one is the band that holds its parents.
    const above = band.parents
      .flatMap((unit) => unit.nodeIds.map((id) => bandOfChild.get(id)))
      .find((found): found is PlacementFamily => found !== undefined);

    if (above && above.id !== band.id) {
      band.parentFamilyId = above.id;
      if (above.childFamilyId === null) above.childFamilyId = band.id;
    }
  }
}

/**
 * The library's own view of a node, as it comes back from `calcTree`.
 *
 * Only the position of a node is read, so this is all that is needed.
 */
interface PositionedLibraryNode {
  id: string;
  left: number;
  top: number;
}

/**
 * The library's own view of a unit, which is one group of people inside a
 * family.
 */
interface LibraryUnit {
  fid: number;
  child: boolean;
  nodes: readonly LibraryUnitNode[];
  pos: number;
}

/**
 * The library's own view of a person inside a unit.
 *
 * A unit holds the person together with their partner, so the list of
 * parents is what tells the person apart from their partner.
 */
interface LibraryUnitNode {
  id: string;
  parents: readonly { id: string; type: string }[];
  spouses: readonly { id: string; type: string }[];
}

/**
 * The library's own view of a family, which is one couple together with
 * their children.
 */
interface LibraryFamily {
  id: number;
  type: string;
  X: number;
  Y: number;
  /** The id of the family above this one, when there is one. */
  pid?: number;
  /** The id of the family below this one, when there is one. */
  cid?: number;
  parents: readonly LibraryUnit[];
  children: readonly LibraryUnit[];
}

/** A connector of the library: one straight line segment. */
type LibraryConnector = readonly [number, number, number, number];

/** The whole of what the library produced for one tree. */
interface LibraryTree {
  families: readonly LibraryFamily[];
  connectors: readonly LibraryConnector[];
  nodes: readonly PositionedLibraryNode[];
}

/**
 * Runs the library over a set of nodes.
 *
 * The library throws when the data does not describe a tree it can draw, so
 * a failure is turned into `null` and the caller keeps whatever it had.
 */
function calcLibraryTree(
  nodes: TreeNode[],
  rootId: number,
): LibraryTree | null {
  try {
    // The nodes are cast because the library's `const enum` types do not
    // accept the plain strings that the same values stand for.
    return calcTree(nodes as never, {
      rootId: String(rootId),
      placeholders: false,
    }) as unknown as LibraryTree;
  } catch (err) {
    // The layout cannot be built from this data. The reason is kept in the
    // console, because there is nowhere in the interface to show it.
    console.error("Could not build the tree layout from this data.", err);
    return null;
  }
}

/**
 * The bus of one family.
 *
 * A family in the library is one couple together with their children. A
 * person with two partners has two families, each with its own children and
 * its own bus, which is how the app already draws multiple wives.
 */
export interface FamilyBus {
  /** The app's id of the family. */
  familyId: string;
  /** The people who are the parents of the family. */
  parents: number[];
  /** The people who are the children of the family. */
  children: number[];
  /** The strokes of the bus, in the canvas's own pixels. */
  strokes: Array<Array<{ x: number; y: number }>>;
}

/**
 * A card in the canvas, as the connectors need to see it.
 *
 * The connectors are drawn around the cards, so they need the card's own box
 * and not the library's slot: the card's centre is where a stub comes down
 * into, and the card's top edge is where the stub stops.
 */
export interface ConnectorCard {
  id: number;
  /** The left edge of the card. */
  x: number;
  /** The top edge of the card. */
  y: number;
  /** The width of the card. */
  width: number;
  /** The height of the card. */
  height: number;
}

/**
 * How far above the children the horizontal bus sits.
 *
 * The bus has to leave room for the stub that drops into each child's card,
 * so it sits inside the gap between the two generations.
 */
const LANE_OFFSET = Math.max(28, Math.round(GENERATION_GAP * 0.32));

/**
 * The smallest gap between the bottom of the parents and the horizontal bus.
 *
 * The bus has to stay clear of the parents' cards, otherwise it is drawn
 * across them.
 */
const LANE_CLEARANCE = 12;

/**
 * The smallest length of the horizontal bus.
 *
 * A family with a single child would otherwise get a bus of no length, which
 * shows as a dot instead of a line.
 */
const MIN_BUS_LENGTH = 44;

/**
 * One family of the app: a couple and the children that hang from them.
 *
 * The grouping comes from the app's own `buildFamilies`, which knows which
 * couple owns which children.
 */
export interface AppFamily {
  /** A stable id, used to name the connector. */
  id: string;
  /** The parents of the family. */
  parents: number[];
  /** The children of the family. */
  children: number[];
}

/**
 * Collects the bus of every family.
 *
 * The families come from the app's own grouping, which knows which couple
 * owns which children. The library cannot be used for this: it only draws
 * the family of the root and the chain below it, and it leaves out a child
 * that has more than one pair of parents. A person who is given a second
 * pair of parents would then have no bus at all.
 *
 * The shape is the orthogonal bus the app already draws: a descent from the
 * couple down to the bus, the horizontal bus itself, and a short stub down
 * into the top of each child's card.
 */
export function collectFamilyBuses(
  families: readonly AppFamily[],
  cards: ReadonlyMap<number, ConnectorCard>,
): FamilyBus[] {
  const buses: FamilyBus[] = [];

  for (const family of families) {
    // A family with no children has no bus to draw.
    if (family.children.length === 0) continue;

    const parentIds = [...family.parents];
    if (parentIds.length === 0) continue;

    // Only the children that are actually on the canvas get a stub.
    const children = family.children.filter((id) => cards.has(id));
    if (children.length === 0) continue;

    const strokes = buildFamilyStrokes(parentIds, children, cards);
    if (strokes.length === 0) continue;

    buses.push({
      familyId: family.id,
      parents: parentIds,
      children,
      strokes,
    });
  }

  return buses;
}

/**
 * Draws the bus of one family around its cards.
 *
 * The shape is the one the app has always drawn: a descent from the couple
 * down to the bus, the horizontal bus itself, and a short stub down into the
 * top of each child's card.
 *
 * The library's own connectors are not used, because they are drawn in the
 * library's small grid: their bus sits exactly on the child's row, which
 * leaves no room for the stub. The bus is placed here instead, in the gap
 * between the two generations, using the cards' own boxes.
 */
function buildFamilyStrokes(
  parentIds: number[],
  children: number[],
  cards: ReadonlyMap<number, ConnectorCard>,
): Array<Array<{ x: number; y: number }>> {
  const parentCards = parentIds
    .map((id) => cards.get(id))
    .filter((card): card is ConnectorCard => card !== undefined);
  const childCards = children
    .map((id) => cards.get(id))
    .filter((card): card is ConnectorCard => card !== undefined);

  if (parentCards.length === 0 || childCards.length === 0) return [];

  // The descent leaves the couple at the midpoint of their cards.
  const originX =
    parentCards.reduce((sum, card) => sum + card.x + card.width / 2, 0) /
    parentCards.length;
  const parentsBottom = Math.max(...parentCards.map((card) => card.y + card.height));

  // The bus sits above the children, leaving room for the stub down into
  // their cards. When a child ends up level with its own parents — which
  // happens with a married-in partner or a single parent — the bus is pushed
  // into the gap between the two rows instead.
  const childTop = Math.min(...childCards.map((card) => card.y));
  let laneY = childTop - LANE_OFFSET;
  if (laneY <= parentsBottom + LANE_CLEARANCE) {
    laneY = Math.min(
      parentsBottom + LANE_CLEARANCE,
      childTop - LANE_CLEARANCE,
    );
  }

  // The bus spans the centres of the children, and also reaches the descent,
  // so the descent always lands on it.
  const childCentres = childCards.map((card) => card.x + card.width / 2);
  let busLeft = Math.min(...childCentres, originX);
  let busRight = Math.max(...childCentres, originX);

  // A family with a single child would otherwise get a bus of no length,
  // which shows as a dot instead of a line.
  if (busRight - busLeft < MIN_BUS_LENGTH) {
    const middle = (busLeft + busRight) / 2;
    busLeft = middle - MIN_BUS_LENGTH / 2;
    busRight = middle + MIN_BUS_LENGTH / 2;
  }

  const strokes: Array<Array<{ x: number; y: number }>> = [];

  // The descent from the couple down to the bus.
  strokes.push([
    { x: originX, y: parentsBottom },
    { x: originX, y: laneY },
  ]);

  // The horizontal bus across the children.
  strokes.push([
    { x: busLeft, y: laneY },
    { x: busRight, y: laneY },
  ]);

  // A stub down into the top of each child's card. The stub starts on the
  // bus, so it never floats in mid-air.
  for (const childCard of childCards) {
    const centreX = childCard.x + childCard.width / 2;
    strokes.push([
      { x: centreX, y: laneY },
      { x: centreX, y: childCard.y },
    ]);
  }

  return strokes;
}

/**
 * The line that joins a couple.
 *
 * The library joins the two partners of a couple with a short horizontal
 * run. The app draws that as its own edge, so it is collected separately from
 * the buses.
 */
export interface SpouseLine {
  /** The two people of the couple. */
  people: [number, number];
  /** The run between them. */
  stroke: Array<{ x: number; y: number }>;
}

/**
 * Collects the line that joins each couple.
 *
 * The couples come from the marriage records and not from the library's
 * families, because a couple without any children has no family in the
 * library, and the app still draws the line between the two partners.
 */
export function collectSpouseLines(
  marriages: readonly Marriage[],
  cards: ReadonlyMap<number, ConnectorCard>,
): SpouseLine[] {
  const lines: SpouseLine[] = [];

  for (const marriage of marriages) {
    const a = cards.get(marriage.person_a);
    const b = cards.get(marriage.person_b);
    if (!a || !b) continue;

    // The line joins the two cards. When they sit on the same row it is a
    // straight run between their facing edges. When they do not — which
    // happens when one of them married into the family and was placed on
    // their own row — the line steps down the middle, so it never cuts
    // diagonally through the other cards.
    const aCentreY = a.y + a.height / 2;
    const bCentreY = b.y + b.height / 2;
    const sameRow = Math.abs(aCentreY - bCentreY) < 2;

    // The pair is ordered so the line always runs from left to right.
    const [left, right] = a.x <= b.x ? [a, b] : [b, a];
    const leftCentreY = left.y + left.height / 2;
    const rightCentreY = right.y + right.height / 2;

    let stroke: Array<{ x: number; y: number }>;
    if (sameRow) {
      stroke = [
        { x: left.x + left.width, y: leftCentreY },
        { x: right.x, y: rightCentreY },
      ];
    } else {
      const gapX = (left.x + left.width + right.x) / 2;
      stroke = [
        { x: left.x + left.width, y: leftCentreY },
        { x: gapX, y: leftCentreY },
        { x: gapX, y: rightCentreY },
        { x: right.x, y: rightCentreY },
      ];
    }

    lines.push({
      people: [marriage.person_a, marriage.person_b],
      stroke,
    });
  }

  return lines;
}

/**
 * Splits the people into groups that are connected to each other.
 *
 * The library only draws the group that holds the root, so people who are
 * not linked to it would be left without a position. A family tree can hold
 * several separate groups — a marriage that was never recorded, or a person
 * who was added on their own — and each of them is laid out on its own and
 * then placed next to the others.
 */
function splitIntoGroups(
  people: Person[],
  relationships: Relationship[],
  marriages: Marriage[],
): number[][] {
  const present = new Set(people.map((person) => person.id));
  const neighbour = new Map<number, Set<number>>();

  const link = (a: number, b: number): void => {
    if (!present.has(a) || !present.has(b)) return;
    const set = neighbour.get(a) ?? new Set<number>();
    set.add(b);
    neighbour.set(a, set);
  };

  for (const relationship of relationships) {
    link(relationship.parent, relationship.child);
    link(relationship.child, relationship.parent);
  }
  for (const marriage of marriages) {
    link(marriage.person_a, marriage.person_b);
    link(marriage.person_b, marriage.person_a);
  }

  const groups: number[][] = [];
  const seen = new Set<number>();

  for (const person of people) {
    if (seen.has(person.id)) continue;

    const group: number[] = [];
    const stack = [person.id];
    seen.add(person.id);

    while (stack.length > 0) {
      const current = stack.pop()!;
      group.push(current);
      for (const other of neighbour.get(current) ?? []) {
        if (seen.has(other)) continue;
        seen.add(other);
        stack.push(other);
      }
    }

    groups.push(group);
  }

  return groups;
}

/**
 * The positions and the connectors of the tree, worked out together.
 *
 * The two have to come from the same drawing: the buses are drawn around
 * the cards, so a bus that was placed in a different frame from the cards
 * would not land on them.
 */
export interface RelativeTreeLayout {
 /** Where each person sits, in canvas pixels. */
  positions: Map<number, PersonPosition>;
 /** The connectors of the tree, in the shape the canvas draws. */
  edges: TreeEdge[];
}

/**
 * An edge in the shape the canvas draws.
 *
 * The `paths` are the strokes of the edge, one inner array per stroke.
 */
export interface TreeEdge {
  id: string;
  /** The person the edge leaves from. */
  source: number;
  /** The person the edge arrives at. */
  target: number;
  kind: "family" | "marriage";
  relationshipType?: string;
  /** The strokes of the edge, one inner array per stroke. */
  paths: Array<Array<{ x: number; y: number }>>;
  sourceHandle?: string;
  targetHandle?: string;
}

/**
 * The id a family edge has always had.
 *
 * The path finder, the search and the highlighting all work off these ids,
 * so the library's own family ids are mapped back onto this scheme rather
 * than replacing it.
 */
function familyEdgeId(parents: number[]): string {
  return `family-${[...parents].sort((a, b) => a - b).join("-")}`;
}

/**
 * Works out where every visible person sits, and how the tree is joined up.
 *
 * The library's positions are absolute pixels in its own small grid, so they
 * are scaled up onto the card grid here. The result is not scaled again: the
 * canvas fits the tree with React Flow, which measures the real cards in the
 * DOM.
 *
 * The connectors come out of the same drawing as the positions, so a bus
 * always lands on the cards it joins.
 */
export function computeRelativesTreeLayout(options: {  people: Person[];
  relationships: Relationship[];
  marriages: Marriage[];
  focusId: number | null;
  /** The width of each person's card, keyed by the person's id. */
  cardWidths?: ReadonlyMap<number, number>;
}): RelativeTreeLayout {
  const { people, relationships, marriages, focusId } = options;
  const positions = new Map<number, PersonPosition>();
  const edges: TreeEdge[] = [];
  if (people.length === 0) return { positions, edges };

  // Links that cannot be drawn — a person who is their own parent, or a
  // cycle — are removed before anything is laid out.
  const clean = sanitizeRelationships(people, relationships);

  const rootId = pickRootId(people, clean, focusId);
  if (rootId === null) return { positions, edges };

  const personById = new Map(people.map((person) => [person.id, person]));
  const groups = splitIntoGroups(people, clean, marriages);

  // The group that holds the root is laid out first, and every other group
  // is placed to the right of the groups before it.
  const ordered = [
    ...groups.filter((group) => group.includes(rootId)),
    ...groups.filter((group) => !group.includes(rootId)),
  ];

  // The marriage of each couple, so a couple line can keep the id it
  // always had.
  const marriageByPair = new Map<string, Marriage>();
  for (const marriage of marriages) {
    const key = [marriage.person_a, marriage.person_b].sort((a, b) => a - b).join("-");
    marriageByPair.set(key, marriage);
  }

  // The card of every person, which is what the connectors are drawn
  // around. The card's width comes from the layout, so the connectors always
  // meet the card that is actually drawn.
  const cardWidths = options.cardWidths;
  const cards = new Map<number, ConnectorCard>();

  // The left edge of the group that was laid out last, so the next one can
  // be placed after it.
  let nextLeft = 0;

  for (const group of ordered) {
    const groupPeople = group
      .map((id) => personById.get(id))
      .filter((person): person is Person => person !== undefined);

    // The group is laid out on its own, so the library only sees the people
    // that belong to it.
    const groupNodes = buildLibraryNodes(groupPeople, clean, marriages);
    const groupRoot = pickRootId(groupPeople, clean, rootId);
    if (groupRoot === null) continue;

    const tree = calcLibraryTree(groupNodes, groupRoot);
    if (!tree) continue;

    // The width of each card in this group, so the group can be measured
    // with the cards that are really drawn.
    const groupWidths = new Map<number, number>();
    for (const person of groupPeople) {
      groupWidths.set(
        person.id,
        cardWidths?.get(person.id) ?? DEFAULT_CARD_WIDTH,
      );
    }

    // The row every person was drawn in by the library, so the generations
    // stay exactly where the library put them.
    const libraryRows = new Map<number, number>();
    for (const node of tree.nodes) {
      const id = Number(node.id);
      if (Number.isFinite(id)) libraryRows.set(id, node.top);
    }

    const appFamiliesForGroup = buildFamilies(groupPeople, clean, marriages).map(
      (family) => ({
        id: `family-${family.parents.slice().sort((a, b) => a - b).join("-")}`,
        parents: [...family.parents],
        children: [...family.children],
      }),
    );

    // How far apart two generations are, in the library's own units.
    //
    // The library does not use one unit per generation: it puts a
    // generation two units below the one above it. The step is taken from
    // the rows the library actually used, so a family the library left out
    // still lands one whole generation above its children.
    const usedRows = [...new Set(libraryRows.values())].sort((a, b) => a - b);
    const generationStep =
      usedRows.length >= 2 ? usedRows[1] - usedRows[0] : 1;

    // The row of every person of the group.
    //
    // The library only draws the descent of the person it picked as the
    // root, so it leaves most of the tree out, and the rows of the people
    // it did draw do not cover every generation. The rows of the tree are
    // therefore worked out from the app's own families, which know about
    // every parent and every child.
    const rows = new Map<number, number>();

    /**
     * The generation of every person of the group.
     *
     * The generation of a person is the number of steps from the top of the
     * tree down to them: a person with no parents is in the first
     * generation, and a child is one generation below the parents they have.
     *
     * A person with two parents is in the generation of the deeper of them,
     * so that a child of two couples stays with the tree.
     *
     * The graph is worked out with a walk that keeps a count of how many
     * times a person has been seen, so a person who is their own ancestor
     * cannot make the walk go round for ever.
     */
    const generations = generationOf(groupPeople, clean);

    for (const [id, generation] of generations) {
      rows.set(id, generation * generationStep);
    }

    // The families of the app, in the shape the placement needs.
    //
    // The app's own grouping is the authority on which people form a
    // couple and which children hang from them: it knows about a second
    // pair of parents and about a child with two parent couples, which the
    // library leaves out because it only draws the descent of the root.
    //
    // The library's own families are used where they exist, because the
    // library decided who belongs together inside a family. A family the
    // library did not draw is taken from the app's grouping instead.
    const placementFamilies = toPlacementFamilies(
      tree.families,
      rows,
      appFamiliesForGroup,
    );

    // The families of a generation are laid out side by side, so they are
    // merged into one band first. A child with two parent couples therefore
    // puts both couples in the same row, and a child that is in two families
    // is only drawn once.
    const bands = mergeIntoBands(
      placementFamilies.map((family) => ({
        ...family,
        parents: family.parents.map((unit) => ({
          ...unit,
          row: rows.get(unit.nodeIds[0]) ?? unit.row,
        })),
        children: family.children.map((unit) => ({
          ...unit,
          row: rows.get(unit.nodeIds[0]) ?? unit.row,
        })),
      })),
    );

    // The bands are tied to each other, so that a band hangs from the band
    // that holds its parents. Without this every band would be treated as
    // the top of the tree and pushed to one side.
    linkBands(bands);

    // The group is measured with the real card widths, so a card that is
    // wider than the others still has room for itself.
    //
    // The library's rows are in its own units, so they are converted into
    // the gap between two generations.
    const placement = placeWithRealWidths(
      bands,
      groupWidths,
      GENERATION_GAP / LIBRARY_UNIT,
    );

    // The positions of the people in this group.
    let groupRight = -Infinity;
    let groupLeft = Infinity;
    for (const [id, x] of placement.x) {
      const y = placement.y.get(id);
      if (y === undefined) continue;
      const width = groupWidths.get(id) ?? DEFAULT_CARD_WIDTH;
      positions.set(id, { id, x, y });
      cards.set(id, { id, x, y, width, height: CARD_HEIGHT });
      groupLeft = Math.min(groupLeft, x);
      groupRight = Math.max(groupRight, x + width);
    }

    // The group is moved so it starts where the group before it ended, so
    // two separate parts of the tree never sit on top of each other.
    if (Number.isFinite(groupLeft)) {
      const shift = nextLeft - groupLeft;
      for (const id of placement.x.keys()) {
        const position = positions.get(id);
        const card = cards.get(id);
        if (position) positions.set(id, { id, x: position.x + shift, y: position.y });
        if (card) cards.set(id, { ...card, x: card.x + shift });
      }
      groupRight += shift;
    }

    // The next group starts after this one, with a gap between them.
    nextLeft = (Number.isFinite(groupRight) ? groupRight : nextLeft) + GROUP_GAP;
  }

  // A person the library did not draw — one with no family of their own,
  // who the library leaves out — still gets a place, so that no card is
  // ever missing from the tree.
  for (const person of people) {
    if (positions.has(person.id)) continue;
    const width = cardWidths?.get(person.id) ?? DEFAULT_CARD_WIDTH;
    const x = nextLeft;
    positions.set(person.id, { id: person.id, x, y: 0 });
    cards.set(person.id, { id: person.id, x, y: 0, width, height: CARD_HEIGHT });
    nextLeft = x + width + GROUP_GAP;
  }

  // The connectors are drawn around the cards, so they are built once every
  // card is in place.
  //
  // The families come from the app's own grouping. The library cannot be
  // used for this: it only draws the family of the root and the chain
  // below it, and it leaves out a child that has more than one pair of
  // parents. A person who is given a second pair of parents would then have
  // no bus at all.
  const appFamilies: AppFamily[] = buildFamilies(people, clean, marriages).map(
    (family) => ({
      id: `family-${family.parents.slice().sort((a, b) => a - b).join("-")}`,
      parents: [...family.parents],
      children: [...family.children],
    }),
  );

  const familyBuses = collectFamilyBuses(appFamilies, cards);
  const seenFamilyIds = new Set<string>();
  for (const bus of familyBuses) {
    const id = familyEdgeId(bus.parents);
    // The same couple can be reached from more than one family of the
    // library, but it is only one family in the app and only one edge.
    if (seenFamilyIds.has(id)) continue;
    seenFamilyIds.add(id);
    if (bus.strokes.length === 0) continue;

    edges.push({
      id,
      source: bus.parents[0],
      target: bus.children[0],
      kind: "family",
      relationshipType: "biological",
      paths: bus.strokes,
      // The family connector leaves the parents from below and enters the
      // first child from above.
      sourceHandle: "bottom",
      targetHandle: "top",
    });
  }

  // The couple lines come from the marriage records, so every couple is
  // joined, even one that has no children and so no family in the library.
  for (const line of collectSpouseLines(marriages, cards)) {
    const [a, b] = line.people;
    const marriage = marriageByPair.get([a, b].sort((x, y) => x - y).join("-"));
    if (!marriage) continue;
    const id = `mar-${marriage.id}`;

    edges.push({
      id,
      source: marriage.person_a,
      target: marriage.person_b,
      kind: "marriage",
      relationshipType: marriage.type,
      paths: [line.stroke],
      // The couple line leaves the right handle of the first partner and
      // enters the left handle of the second.
      sourceHandle: "right",
      targetHandle: "left",
    });
  }

  return { positions, edges };
}
