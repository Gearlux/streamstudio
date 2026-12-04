/**
 * The map editor's rules (`dialogs/MapDialog.tsx`): which parameter it edits, and the rows it sends. A map is edited as
 * the graph's TEXT spells it — each value YAML text, so `"${standardize.workers}"` and `!ref:knobs.stop` stay what they
 * are — and the server writes it (`POST …/map`, `Document.set_map`), entry by entry.
 */
import type { Json, ModelNode, Param } from "./model";
import { isValuesCard, parseHandle } from "./model";

/** One row of the map editor: a name, its value as YAML text, and whether it is written over several lines. */
export interface MapRow {
  key: string;
  text: string;
  lines: boolean;
}

/** Does a JSON-schema fragment accept a map (`type: object`, alone or among `anyOf`)? */
function takesObject(schema: Record<string, unknown>): boolean {
  if (schema.type === "object") return true;
  const members = schema.anyOf;
  return Array.isArray(members) && members.some((member) => typeof member === "object" && member !== null && takesObject(member as Record<string, unknown>));
}

/** A plain map (never a list, never null). */
const isMap = (value: Json | undefined): boolean => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Is `param` a map the editor edits: its schema takes one, it holds a map or nothing, and it is not read from a key
 * (`!ref:` — that is changed where it is set)?
 */
export function editsAsMap(param: Param, schema: Record<string, unknown>): boolean {
  if (param.ref || param.by_name) return false;
  const value = param.value as Json | undefined;
  return (takesObject(schema) || isMap(value)) && (value === null || value === undefined || isMap(value));
}

/** The rows sent on OK: a row with neither a name nor a value is no entry; every other row is, as typed. */
export const rowsToSend = (rows: MapRow[]): { key: string; text: string }[] =>
  rows.filter((row) => row.key.trim() !== "" || row.text.trim() !== "").map((row) => ({ key: row.key.trim(), text: row.text }));

/** What the dialog refuses before asking the server: a row without a name, a value left empty, a name twice. */
export function rowsProblem(rows: { key: string; text: string }[]): string {
  if (rows.some((row) => row.key === "")) return "every entry needs a name";
  const empty = rows.find((row) => row.text.trim() === "");
  if (empty) return `${empty.key} has no value`;
  const seen = new Set<string>();
  for (const row of rows) {
    if (seen.has(row.key)) return `${row.key} is written twice`;
    seen.add(row.key);
  }
  return "";
}

/**
 * The map parameter a wire from a `values` card's output is dropped on (`settings`), or `undefined`. A map's entries
 * take any value, so such a drop meets no type: it asks for the ENTRY's name, and the server writes
 * `<entry>: "${<card>.<key>}"` into the map (`POST …/wires` with the input `<map>.<entry>`).
 */
export function entryDropMap(
  source: ModelNode | undefined,
  sourceHandle: string | null | undefined,
  target: ModelNode | undefined,
  targetHandle: string | null | undefined,
): string | undefined {
  if (!source || !target || !isValuesCard(source) || isValuesCard(target) || target.kind === "contract") return undefined;
  if (parseHandle(sourceHandle)?.kind !== "out") return undefined;
  const into = parseHandle(targetHandle);
  const param = into?.kind === "in" ? target.params[into.socket] : undefined;
  return param && editsAsMap(param, param.schema as Record<string, unknown>) ? param.name : undefined;
}

/** The names a map parameter holds now — the entries a drop's name would replace. */
export const entryNames = (param: Param | undefined): string[] =>
  isMap(param?.value as Json | undefined) ? Object.keys(param?.value as Record<string, Json>) : [];
