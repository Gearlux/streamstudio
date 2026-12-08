/**
 * The run panel's POPUPS — the pure half: what one is of, how the page keeps them, and what each reads of a run.
 *
 * A popup is a floating window over the canvas showing ONE entry of ONE traced node: drawn by an installed drawing
 * view (`view`: a signal as its spectrogram — `POST api/runs/<run>/view`), or a mapping / list opened as a tree
 * (`tree`: the trace's own summary of it). It is named by WHERE it looks — node, side, entry — never by a run, so it
 * stays open while the person runs the next record, steps or reruns a node, and shows that run's entry each time:
 * `drawnKey` changes with the run and the node's generation, and the view popup asks again.
 */
import type { DrawnAxis, Run } from "./api";
import type { Json } from "./model";
import type { Side } from "./run";

export type PopupKind = "view" | "tree";

/** One open popup: where it looks, and for a view popup the view first chosen (the popup may switch it). */
export interface Popup {
  id: string;
  kind: PopupKind;
  node: string;
  side: Side;
  entry: string;
  view?: string;
}

/** A popup's id: one popup per kind, node, side and entry — opening it again brings it to the front. */
export const popupId = (kind: PopupKind, node: string, side: Side, entry: string): string =>
  JSON.stringify([kind, node, side, entry]);

/** `popups` with the one asked for open and LAST (drawn on top): an open one is moved there, never doubled. */
export function opened(popups: Popup[], asked: Omit<Popup, "id">): Popup[] {
  const id = popupId(asked.kind, asked.node, asked.side, asked.entry);
  const was = popups.find((popup) => popup.id === id);
  return [...popups.filter((popup) => popup.id !== id), was ?? { ...asked, id }];
}

/** `popups` without the one closed. */
export const closed = (popups: Popup[], id: string): Popup[] => popups.filter((popup) => popup.id !== id);

/** `popups` with `id` brought to the front (last), the rest in their order. */
export function raised(popups: Popup[], id: string): Popup[] {
  const popup = popups.find((one) => one.id === id);
  return popup === undefined || popups[popups.length - 1] === popup ? popups : [...closed(popups, id), popup];
}

/** The trace's summary of `entry` on `side` of `node` in `run`, or `undefined` when this run has none. */
export function summaryIn(run: Run | null, node: string, side: Side, entry: string): Record<string, unknown> | undefined {
  const traced = run?.trace.nodes.find((one) => one.node === node);
  const summaries = traced?.[side];
  if (typeof summaries !== "object" || summaries === null) return undefined;
  const summary = (summaries as Record<string, unknown>)[entry];
  return typeof summary === "object" && summary !== null ? (summary as Record<string, unknown>) : undefined;
}

/** Whether a summary is of a MAPPING or a LIST — a value a tree shows: its `value` is a JSON object or array. */
export function isTree(summary: unknown): boolean {
  if (typeof summary !== "object" || summary === null) return false;
  const value = (summary as Record<string, unknown>).value;
  return typeof value === "object" && value !== null;
}

/**
 * What a view popup draws, as one key: the run, the node's generation in it (a rerun recomputes the node under the
 * same run), the view, its settings, the layers switched and the size — a change of any asks again.
 */
export function drawnKey(
  run: Run | null,
  node: string,
  view: string,
  settings: Record<string, Json>,
  layers: Record<string, boolean>,
  size: [number, number],
): string {
  if (run === null) return "";
  const switched = Object.entries(layers).sort(([one], [other]) => (one < other ? -1 : one > other ? 1 : 0));
  return JSON.stringify([run.run, run.generations[node] ?? 0, view, settings, switched, size]);
}

/**
 * A setting typed into a view popup as the value sent: a whole number for a setting whose default is one, a number
 * for a float, `true` / `false` for a flag — else the text as typed (a quantity with its unit, `30kHz`). A blank
 * field is no setting at all (the view's default).
 */
export function settingValue(text: string, type: string): Json | undefined {
  const typed = text.trim();
  if (typed === "") return undefined;
  if (type === "bool") return typed === "true" ? true : typed === "false" ? false : typed;
  if (type === "int" && /^-?\d+$/.test(typed)) return Number(typed);
  if ((type === "float" || type === "int") && typed !== "" && Number.isFinite(Number(typed))) return Number(typed);
  return typed;
}

const PREFIXES: [number, string][] = [
  [1e9, "G"],
  [1e6, "M"],
  [1e3, "k"],
  [1, ""],
  [1e-3, "m"],
  [1e-6, "µ"],
  [1e-9, "n"],
];

/** `value` in `unit` with the SI prefix that keeps it readable: 1934950000 Hz → `1.935 GHz`, 0.0005 s → `500 µs`. */
export function withPrefix(value: number, unit: string): string {
  if (!Number.isFinite(value)) return `${value}${unit ? ` ${unit}` : ""}`;
  if (unit === "" || unit === "px") return `${Number(value.toPrecision(5))}${unit ? ` ${unit}` : ""}`;
  const size = Math.abs(value);
  const [scale, prefix] = PREFIXES.find(([step]) => size >= step) ?? (size === 0 ? [1, ""] : PREFIXES[PREFIXES.length - 1]);
  return `${Number((value / scale).toPrecision(5))} ${prefix}${unit}`;
}

/** An axis as a line under the drawing: `frequency 1.93 GHz … 1.94 GHz` — the first and last cell's edges. */
export const axisLine = (axis: DrawnAxis): string =>
  `${axis.label || "axis"} ${withPrefix(axis.start, axis.unit)} … ${withPrefix(axis.end, axis.unit)}`;

/** Where the `index`-th popup opens: cascaded from the top right, so a new one never hides the one before. */
export function startingPlace(index: number, viewport: { width: number; height: number }): { x: number; y: number } {
  const step = (index % 6) * 48;
  return { x: Math.max(8, viewport.width - 560 - 40 - step), y: 60 + step };
}
