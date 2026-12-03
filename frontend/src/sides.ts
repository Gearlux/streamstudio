/**
 * Which side of its card a node's connectors sit on — the sidecar's `sides:` block, never the document's.
 *
 * A node holds a side for its INPUT connectors and one for its OUTPUT connectors, each left, right, top or bottom, or
 * none: then the drawing places them (`layout.runsDown` — top and bottom on a level drawn top to bottom, left and
 * right on any other). A parameter's small handle stays on its row: on the right when the inputs are on the right,
 * else on the left.
 */
export type Side = "left" | "right" | "top" | "bottom";
export type Connectors = "inputs" | "outputs";
export type NodeSides = Partial<Record<Connectors, Side>>;
/** `{node name: its chosen sides}` — only the nodes someone chose a side for. */
export type SidesMap = Record<string, NodeSides>;
/** What one gesture changed, per node: its sides then, or `null` for none chosen. Undo writes the other half back. */
export type SidesPatch = Record<string, NodeSides | null>;

export const SIDES: readonly Side[] = ["left", "right", "top", "bottom"];

export const onEdge = (side: Side): boolean => side === "top" || side === "bottom";

/** Where a card's connectors are drawn: the chosen sides, else the ones the level's direction gives. */
export function drawnSides(chosen: NodeSides | undefined, down: boolean): Record<Connectors, Side> {
  return {
    inputs: chosen?.inputs ?? (down ? "top" : "left"),
    outputs: chosen?.outputs ?? (down ? "bottom" : "right"),
  };
}

/**
 * A socket's place along the top or bottom edge, `undefined` on the left or right (it sits on its row there). Inputs
 * and outputs put on the SAME edge share it, the inputs first, so no two sockets lie on each other.
 */
export function edgePlace(
  sides: Record<Connectors, Side>,
  which: Connectors,
  index: number,
  counts: Record<Connectors, number>,
): { index: number; count: number } | undefined {
  if (!onEdge(sides[which])) return undefined;
  if (sides.inputs !== sides.outputs) return { index, count: counts[which] };
  return { index: which === "inputs" ? index : counts.inputs + index, count: counts.inputs + counts.outputs };
}

/** The side every one of `names` has chosen for `which`: `undefined` when none chose, `"mixed"` when they differ. */
export function commonSide(sides: SidesMap, names: string[], which: Connectors): Side | "mixed" | undefined {
  const found = new Set(names.map((name) => sides[name]?.[which]));
  return found.size > 1 ? "mixed" : [...found][0];
}

/** The change that puts the `which` connectors of `names` on `side` (`undefined`: back to the drawing's own). */
export function sidePatch(sides: SidesMap, names: string[], which: Connectors, side: Side | undefined): SidesPatch {
  return Object.fromEntries(
    names.map((name) => {
      const next: NodeSides = { ...sides[name] };
      if (side === undefined) delete next[which];
      else next[which] = side;
      return [name, Object.keys(next).length === 0 ? null : next];
    }),
  );
}

export function patchSides(sides: SidesMap, patch: SidesPatch): SidesMap {
  const next: SidesMap = { ...sides };
  for (const [name, entry] of Object.entries(patch)) {
    if (entry === null) delete next[name];
    else next[name] = entry;
  }
  return next;
}
