/**
 * The scope a graph runs under and is drawn under, and the chain of workflow steps a config was opened from — the pure
 * half.
 *
 * ONE chooser in the bar holds the scopes the shown graph runs under (Run, Run all's plan and its start); the page
 * keeps a choice per graph for its life. Opening a workflow step's config (a `RunConfig` card, `opens`) pushes an
 * ORIGIN: the graph it was opened from, the step, and what that step hands the config — its scopes and its settings,
 * read off the step built under the graph's own choice (`POST …/config-of`). The config then starts under the scopes
 * the step passes on (those it declares), and the chooser changes them for it alone: a scope the step does not pass on
 * may be ticked there. Every run of the config sends the step's settings as `passed`, so it runs as the workflow would
 * run it. Going back pops the origin; showing any other graph forgets the chain.
 *
 * While a scope is ticked the canvas and the settings tab draw the graph AS IT READS UNDER IT (`GET …/scoped`,
 * `drawnGraph`): the values it sets are marked and read-only, a card it writes is read-only whole, and no card or wire
 * is added, removed, renamed or rewired until the choice is `none` again — an edit is always an edit of the graph
 * without a scope, and by a name drawn under one it could reach another card.
 *
 * A config opened from a step is drawn WITH THE STEP'S SETTINGS the same way: every value they set is marked and
 * read-only, its own colour, whether or not it differs from the file's — a run from here is handed the step's. With no
 * scope ticked, and as long as the settings write and remove no card, cards and wires are still the graph's to change;
 * the strip's `without the step` forgets the step and draws the file alone.
 */
import type { NodeChange, Passed, ScopedGraph } from "./api";
import { allNodeNames } from "./levels";
import { byNameLabel, refLabel, type Graph, type Json, type Param, type Positions } from "./model";

export type { Passed };

/** A config opened from a workflow step: where from, and what the step hands it. */
export interface Origin {
  /** The graph the step is in, and the level it was shown at. */
  from: string;
  fromLevel: string;
  /** The step's node name (`runnable.steps[2]`) and its title (`dataset_a`). */
  node: string;
  title: string;
  /** The config's graph name. */
  graph: string;
  /** The scopes the step passes on, and its settings. */
  scopes: string[];
  settings: Passed;
}

/** The origin the graph `name` was opened through — the chain's last, when it is that graph's — else none. */
export function originOf(origins: readonly Origin[], name: string | undefined): Origin | undefined {
  const last = origins[origins.length - 1];
  return last !== undefined && last.graph === name ? last : undefined;
}

/** The settings a run of the graph `name` sends: its origin's, else none. */
export function passedFor(origins: readonly Origin[], name: string | undefined): Passed {
  return originOf(origins, name)?.settings ?? {};
}

/** The chain after the graph `name` is shown: kept while it ends at that graph, else forgotten. */
export function chainFor(origins: readonly Origin[], name: string | undefined): Origin[] {
  return originOf(origins, name) !== undefined ? [...origins] : [];
}

/** The scopes an opened config starts under: those the step passes on that it declares, in its order. */
export function startingScopes(passed: readonly string[], declared: readonly string[]): string[] {
  return declared.filter((scope) => passed.includes(scope));
}

/** The scopes a step passes on that its config does not declare — said in the strip, never sent. */
export function undeclaredPassed(passed: readonly string[], declared: readonly string[]): string[] {
  return passed.filter((scope) => !declared.includes(scope));
}

/** The chooser's face: `none`, or the ticked scopes joined. */
export function scopeLabel(scopes: readonly string[]): string {
  return scopes.length === 0 ? "none" : scopes.join(" + ");
}

/** Tick or untick `scope`, keeping the graph's declared order. */
export function toggled(scopes: readonly string[], scope: string, on: boolean, declared: readonly string[]): string[] {
  const next = new Set(scopes);
  if (on) next.add(scope);
  else next.delete(scope);
  return declared.filter((each) => next.has(each));
}

/** A passed setting as the strip shows it: `key = value`, a text as it is, anything else as JSON. */
export function settingLine(key: string, value: Json): string {
  return `${key} = ${typeof value === "string" ? value : JSON.stringify(value)}`;
}

/** Whether the graph is drawn otherwise than its own text reads: under scopes, or with a step's settings. */
export const isDrawn = (scopes: readonly string[], passed: Passed): boolean =>
  scopes.length > 0 || Object.keys(passed).length > 0;

/** The answer that draws the graph `name` under `scopes` with `passed`, when `answer` is that one; else `null`. */
export function viewFor(
  answer: ScopedGraph | null,
  name: string | undefined,
  scopes: readonly string[],
  passed: Passed = {},
): ScopedGraph | null {
  if (answer === null || !isDrawn(scopes, passed) || answer.name !== name) return null;
  if (answer.scopes.join(",") !== scopes.join(",")) return null;
  return JSON.stringify(answer.passed ?? {}) === JSON.stringify(passed) ? answer : null;
}

/**
 * The graph the page draws: itself, or — with `view` — its drawing under the scopes. A card of both keeps the graph's
 * own place (a move is drawn at once); a card only the scopes draw sits where the person moved it (`moved`, kept for
 * the page's life, never saved) or where the server laid it out.
 */
export function drawnGraph(graph: Graph, view: ScopedGraph | null, moved: Positions = {}): Graph {
  if (view === null) return graph;
  const places: Positions = { ...view.positions };
  for (const [name, at] of Object.entries(moved)) if (name in places) places[name] = at;
  for (const [name, at] of Object.entries(graph.positions)) if (name in places) places[name] = at;
  return { ...graph, model: view.model, positions: places };
}

/** Moved places split into those the graph can save (its own cards) and those only the scopes draw. */
export function splitMoves(positions: Positions, graph: Graph): { saved: Positions; own: Positions } {
  const known = new Set(allNodeNames(graph.model));
  const saved: Positions = {};
  const own: Positions = {};
  for (const [name, at] of Object.entries(positions)) (known.has(name) ? saved : own)[name] = at;
  return { saved, own };
}

/** What the cards and the settings tab need of such a drawing: the scopes' face, the step's name and the changes. */
export interface ScopeMarks {
  label: string;
  step: string;
  changes: Record<string, NodeChange>;
}

export const marksOf = (view: ScopedGraph | null, step = ""): ScopeMarks | null =>
  view === null ? null : { label: scopeLabel(view.scopes), step, changes: view.changes };

/** A card's mark: `new` (the scopes or the step write it), `changed` (they set some of its values), or none. */
export function nodeMark(marks: ScopeMarks | null, node: string): "new" | "changed" | "" {
  const change = marks?.changes[node];
  return change === undefined ? "" : change.new ? "new" : "changed";
}

/** Who marks a card: `step` when everything marked on it is the step's, else `scope` (`""`: not marked). */
export function nodeBy(marks: ScopeMarks | null, node: string): "scope" | "step" | "" {
  const change = marks?.changes[node];
  if (change === undefined) return "";
  if (change.new) return change.step ? "step" : "scope";
  const params = Object.values(change.params);
  return params.length > 0 && params.every((each) => each.step) ? "step" : "scope";
}

const asWords = (value: Json): string => (typeof value === "string" && value !== "" ? value : JSON.stringify(value));

/** Who set this parameter's value, so its row is marked: the scopes, the step, or nobody (`""`). */
export function setBy(marks: ScopeMarks | null, node: string, param: string): "scope" | "step" | "" {
  const found = marks?.changes[node]?.params[param];
  return found === undefined ? "" : found.step ? "step" : "scope";
}

/** Why the parameter cannot be edited in this drawing, in words — `""` when it can. */
export function paramLock(marks: ScopeMarks | null, node: string, param: string): string {
  const change = marks?.changes[node];
  if (marks === null || change === undefined) return "";
  const leaveScope = "choose scope: none to edit the graph";
  const leaveStep = "a run from here uses the step's; choose without the step to edit the file's own";
  if (change.new)
    return change.step
      ? `${node} is written by the settings of the step ${marks.step} — choose without the step to edit the graph`
      : `${node} is written by the scope ${marks.label} — ${leaveScope}`;
  const found = change.params[param];
  if (found === undefined) return "";
  const without = found.was === undefined ? "" : ` (without it: ${asWords(found.was)})`;
  return found.step
    ? `${node}.${param} is set by the step ${marks.step}${without} — ${leaveStep}`
    : `${node}.${param} is set by the scope ${marks.label}${without} — ${leaveScope}`;
}

/** About what a card's row shows of a value: its box is one narrow line (96 px of 11 px text). */
const ROW_SHOWS = 14;

/**
 * A value a read-only row cuts off, in full, for the box the row shows while it is hovered. `""` for a row that can be
 * edited (typing in it scrolls it) and for a value the row shows whole. `param` is the one the row's widget draws.
 */
export function fullValue(lock: string, param: Param): string {
  if (lock === "") return "";
  const text = param.ref ? refLabel(param) : param.by_name ? byNameLabel(param) : asWords(param.value);
  return text.length > ROW_SHOWS ? text : "";
}

const counted = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

/** What the drawing makes different, in a line: values set (by the scopes, by the step), cards written and left out. */
export function changeSummary(view: ScopedGraph): string {
  const changes = Object.values(view.changes);
  const written = changes.filter((change) => change.new).length;
  const params = changes.flatMap((change) => Object.values(change.params));
  const byStep = params.filter((each) => each.step).length;
  const byScope = params.length - byStep;
  const parts: string[] = [];
  if (byScope > 0) parts.push(counted(byScope, "value set", "values set"));
  if (byStep > 0) parts.push(counted(byStep, "value set by the step", "values set by the step"));
  if (written > 0) parts.push(counted(written, "card written", "cards written"));
  if (view.removed.length > 0) parts.push(`${counted(view.removed.length, "card", "cards")} left out (${view.removed.join(", ")})`);
  if (parts.length > 0) return parts.join(" · ");
  if (Object.keys(view.values).length > 0) return "sets no value a card shows";
  return view.scopes.length > 0 ? "changes nothing in this graph" : "sets no value a card shows";
}

/**
 * Whether cards and wires are not the graph's to change in this drawing: always under a scope; with a step's settings
 * alone, only when they write or leave out a card.
 */
export const structureLocked = (scopes: readonly string[], view: ScopedGraph | null): boolean =>
  scopes.length > 0 ||
  (view !== null && (view.removed.length > 0 || Object.values(view.changes).some((change) => change.new)));

/** The refusal of a gesture that would add, remove, rename or rewire in such a drawing. */
export const structureRefusal = (file: string, scopes: readonly string[]): string =>
  scopes.length > 0
    ? `${file}: the canvas shows the graph under scope ${scopeLabel(scopes)} — choose scope: none to add, remove, rename or wire cards`
    : `${file}: the step's settings write or leave out cards here — choose without the step to add, remove, rename or wire cards`;

/** The refusal of an edit made before the drawing is in: what it sets is not known yet. */
export const stillReading = (file: string, scopes: readonly string[]): string =>
  scopes.length > 0
    ? `${file}: the graph under scope ${scopeLabel(scopes)} is still being read — try again`
    : `${file}: the graph with the step's settings is still being read — try again`;

/**
 * Where Escape goes from `level`: up one subgraph level inside one; at the top of a config opened from a workflow step
 * (`fromStep`), back to the step's graph (as its strip's ← does); else nowhere.
 */
export function escapeGoesTo(level: string, fromStep: boolean): "level" | "origin" | "nowhere" {
  if (level !== "") return "level";
  return fromStep ? "origin" : "nowhere";
}

/**
 * What a tab keeps across a reload: the bar's scopes per graph and the chain of steps the shown config was opened
 * through. It lives in the tab's `sessionStorage` (`REMEMBERED_KEY`) — never in a file, never shared by another tab —
 * so a reload of a config opened from a step still runs and draws it with the step's scopes and settings.
 */
export interface Remembered {
  scopesOf: Record<string, string[]>;
  origins: Origin[];
}

export const REMEMBERED_KEY = "streamstudio.scopes";

const NOTHING_REMEMBERED: Remembered = { scopesOf: {}, origins: [] };

const isTexts = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((each) => typeof each === "string");

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function isOrigin(value: unknown): value is Origin {
  if (!isRecord(value)) return false;
  const texts = ["from", "fromLevel", "node", "title", "graph"].every((key) => typeof value[key] === "string");
  return texts && isTexts(value.scopes) && isRecord(value.settings);
}

/**
 * What `text` (the stored value, `null` when none) remembers. Anything it cannot read is forgotten, never half read:
 * a scope list that is not texts drops that graph's choice, a chain with one step it cannot read drops the chain.
 */
export function readRemembered(text: string | null): Remembered {
  if (text === null) return NOTHING_REMEMBERED;
  let held: unknown;
  try {
    held = JSON.parse(text);
  } catch {
    return NOTHING_REMEMBERED;
  }
  if (!isRecord(held)) return NOTHING_REMEMBERED;
  const scopesOf: Record<string, string[]> = {};
  if (isRecord(held.scopesOf))
    for (const [graph, scopes] of Object.entries(held.scopesOf)) if (isTexts(scopes)) scopesOf[graph] = scopes;
  const origins = Array.isArray(held.origins) && held.origins.every(isOrigin) ? held.origins : [];
  return { scopesOf, origins };
}

/** The stored value for `remembered`. */
export const rememberedText = (remembered: Remembered): string => JSON.stringify(remembered);
