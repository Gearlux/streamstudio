/**
 * Which way a sequence's or a stream's box runs (`sequences.ts`) — the sidecar's `directions:` block, never the
 * document's. A box runs left to right unless someone turned it to run top to bottom; the block holds only the turned
 * ones, by the box's holder.
 */
export type BoxDirection = "left-to-right" | "top-to-bottom";
/** `{holder node name: its box's direction}` — only the boxes someone turned. */
export type DirectionsMap = Record<string, BoxDirection>;
/** What one gesture changed, per holder: its direction then, or `null` for left to right. Undo writes the other half. */
export type DirectionsPatch = Record<string, BoxDirection | null>;

export const ACROSS: BoxDirection = "left-to-right";
export const DOWNWARDS: BoxDirection = "top-to-bottom";

export const runsTopToBottom = (directions: DirectionsMap, holder: string): boolean => directions[holder] === DOWNWARDS;

/** The way every one of the boxes of `holders` runs, `"mixed"` when they differ. */
export function commonDirection(directions: DirectionsMap, holders: string[]): BoxDirection | "mixed" {
  const found = new Set(holders.map((holder) => directions[holder] ?? ACROSS));
  return found.size > 1 ? "mixed" : ([...found][0] ?? ACROSS);
}

/** The change that turns the boxes of `holders` to run `direction`: only the ones that run otherwise. */
export function directionPatch(directions: DirectionsMap, holders: string[], direction: BoxDirection): DirectionsPatch {
  const changed = holders.filter((holder) => (directions[holder] ?? ACROSS) !== direction);
  return Object.fromEntries(changed.map((holder) => [holder, direction === ACROSS ? null : direction]));
}

/** `directions` with `patch` applied: a `null` takes the entry away (left to right). */
export function patchDirections(directions: DirectionsMap, patch: DirectionsPatch): DirectionsMap {
  const next: DirectionsMap = { ...directions };
  for (const [holder, direction] of Object.entries(patch)) {
    if (direction === null) delete next[holder];
    else next[holder] = direction;
  }
  return next;
}
