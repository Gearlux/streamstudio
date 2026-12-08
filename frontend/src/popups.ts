/**
 * The run panel's POPUPS — the pure half: what one is of, how the page keeps them, and what each reads of a run.
 *
 * A popup is a floating window over the canvas showing ONE entry of ONE traced node: drawn by an installed drawing
 * view (`view`: a signal as its spectrogram — `POST api/runs/<run>/view`), or a mapping / list opened as a tree
 * (`tree`: the trace's own summary of it). It is named by WHERE it looks — node, side, entry — never by a run, so it
 * stays open while the person runs the next record, steps or reruns a node, and shows that run's entry each time:
 * `drawnKey` changes with the run and the node's generation, and the view popup asks again. A view popup also shows
 * the entry's PLOTS — the plot graphs an installed package offers for its type (`POST api/runs/<run>/plot`), drawn by
 * portail's drawer — and switches each on and off (`layerOn`), a series' lines too (`withLines`); the drawing's own
 * picture is one of its layers, beside its boxes and masks (`drawingShown`).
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
 * What a plot pane shows, as one key: the run, the node's generation in it and the plot — a new run, a step or a
 * rerun plots again; a switched line is the page's alone and asks nothing.
 */
export function plotKey(run: Run | null, node: string, plot: string): string {
  return run === null ? "" : JSON.stringify([run.run, run.generations[node] ?? 0, plot]);
}

/** Whether a plot of a view popup is shown: as the person switched it, else shown. */
export const layerOn = (switched: Record<string, boolean>, layer: string): boolean => switched[layer] ?? true;

/**
 * Whether a view popup's drawing is drawn at all: while one of its layers is shown — the picture itself (`picture`,
 * the server lists it first), a set of boxes, a mask — each as the person switched it (`switched`), else as the last
 * drawing listed it. Before the first drawing it is drawn. With every layer off there is nothing to draw: the drawing
 * is hidden and asked for no more until a layer is switched on.
 */
export function drawingShown(layers: { name: string; shown: boolean }[] | undefined, switched: Record<string, boolean>): boolean {
  if (layers === undefined || layers.length === 0) return true;
  return layers.some((layer) => switched[layer.name] ?? layer.shown);
}

/** One row of a drawing's legend: a type of a layer (a mask's class, with its `value`) and the colour it is drawn in. */
export interface LegendRow {
  label: Json;
  value?: number;
  colour: string;
}

/**
 * The drawing's LEGEND, apart from the switches: each layer drawn now — as `switched`, else as the answer says — with
 * what each of its colours stands for; the drawing itself and a layer with no colours are left out.
 */
export function legendOf(
  layers: { name: string; kind: string; shown: boolean; colours?: LegendRow[] }[] | undefined,
  switched: Record<string, boolean>,
): { name: string; rows: LegendRow[] }[] {
  return (layers ?? [])
    .filter((layer) => layer.kind !== "base" && (switched[layer.name] ?? layer.shown) && (layer.colours ?? []).length > 0)
    .map((layer) => ({ name: layer.name, rows: layer.colours ?? [] }));
}

/** What a row of a drawing's legend is named: its type's label, or `no label` for the boxes of a set without one. */
export const swatchName = (label: Json | undefined): string => (label === null || label === undefined ? "no label" : String(label));

/** The names of a plot's lines the person may switch: a series' lines when it has more than one, else none. */
export function switchableLines(payload: Json): string[] {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload) || payload.payload !== "series") return [];
  const lines = Array.isArray(payload.lines) ? payload.lines : [];
  const named = lines.map((line) => (typeof line === "object" && line !== null && !Array.isArray(line) ? String(line.name) : ""));
  return named.length > 1 ? named : [];
}

/**
 * A plot with the lines the person switched off emptied — each value a gap, so the drawer draws the others in the
 * colours they had and spans its axis over them alone. A plot with no line left draws as none: `null`.
 */
export function withLines(payload: Json, off: string[]): Json | null {
  const names = switchableLines(payload);
  if (off.length === 0 || names.length === 0) return payload;
  if (names.every((name) => off.includes(name))) return null;
  const series = payload as Record<string, Json>;
  const lines = (series.lines as Record<string, Json>[]).map((line) =>
    off.includes(String(line.name)) ? { ...line, values: (line.values as Json[]).map(() => null) } : line,
  );
  return { ...series, lines };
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
