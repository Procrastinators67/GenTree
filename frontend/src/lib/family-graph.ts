/**
 * Cleans the parent-child graph before it is laid out.
 *
 * Real family trees contain bad data: a person recorded as their own parent,
 * or a cycle where A is a parent of B and B is a parent of A. The layout
 * cannot draw a cycle — the generation of the two people would have to be
 * both above and below the other — so those links are removed first.
 *
 * Without this, a child can end up above its own parents, which turns the
 * family connector into a line that runs back up the canvas.
 */
import type { Person, Relationship } from "./types";

/**
 * Removes the links that make the family graph impossible to draw.
 *
 *  - a person who is their own parent is not a parent of themselves;
 *  - a link that closes a cycle is dropped, keeping the earlier link, so the
 *    family tree stays a forest that can be laid out by generation.
 */
export function sanitizeRelationships(
  people: Person[],
  relationships: Relationship[],
): Relationship[] {
  const present = new Set(people.map((p) => p.id));

  const usable = relationships.filter(
    (rel) =>
      present.has(rel.parent) &&
      present.has(rel.child) &&
      // A person cannot be their own parent.
      rel.parent !== rel.child,
  );

  // The parent links of each child, in the order they were recorded.
  const parentsOf = new Map<number, number[]>();
  for (const rel of usable) {
    const list = parentsOf.get(rel.child) ?? [];
    list.push(rel.parent);
    parentsOf.set(rel.child, list);
  }

  // True when `target` is reachable by walking up from `from` through the
  // parent links.
  const reaches = (from: number, target: number): boolean => {
    if (from === target) return true;
    const stack = [from];
    const seen = new Set<number>([from]);
    while (stack.length > 0) {
      const current = stack.pop()!;
      for (const parent of parentsOf.get(current) ?? []) {
        if (parent === target) return true;
        if (!seen.has(parent)) {
          seen.add(parent);
          stack.push(parent);
        }
      }
    }
    return false;
  };

  // The links that survive, keyed by the parent/child pair.
  const keptKeys = new Set<string>();

  // The children are checked in a fixed order, so a person always keeps the
  // same parents and the result is stable across runs.
  for (const childId of [...parentsOf.keys()].sort((a, b) => a - b)) {
    for (const parentId of parentsOf.get(childId)!) {
      // The link closes a cycle when the child can already be reached by
      // walking up from the parent.
      if (reaches(parentId, childId)) continue;
      keptKeys.add(`${parentId}:${childId}`);
    }
  }

  // The original records are kept, in their original order, so ids and
  // relationship types survive.
  return usable.filter((rel) => keptKeys.has(`${rel.parent}:${rel.child}`));
}
