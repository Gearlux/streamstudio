/**
 * The parameter pickers, the pure half — the folder and file choosers and the HuggingFace lists the ComfyUI editor gave a
 * node's fields, ported to the ONE widget every surface draws (`canvas/ParamWidget.tsx`: a canvas card, the settings
 * tab, the rerun form, set source…'s form).
 *
 * WHICH field gets which picker is the server's to say: the palette marks the parameter's JSON-schema fragment with
 * `picker` (`GET …/form`, `GET api/palette`), by the ComfyUI editor's rules —
 *
 *     directory     a string named …path / …dir / …root / …folder, or a `pathlib.Path`   the file browser, folder mode
 *     file          a string named …file / …checkpoint / …ckpt (no dir word)            the file browser, any file
 *     hf_dataset    a HuggingFace* class's path / repo_id                               the datasets cached on the
 *                                                                                       editor's machine
 *     hf_feature    its input_feature / target_feature                                  the dataset's columns
 *     hf_split      its split                                                           the dataset's splits
 *     hf_metadata   its metadata_features                                               "add column": `*` (every
 *                                                                                       column but input/target) or
 *                                                                                       a column, appended
 *
 * — and a producer may name a picker of its own (`__streamstudio_widget_params__`); one the page does not know is a plain
 * field. A picker only FILLS the field: the field stays free text (a Hub id that is not cached, a split slice like
 * `train[:90%]`, a folder typed by hand, `$DATA_ROOT/…`), and a pick is committed like a typed value.
 *
 * The lookups go to the editor's server (`api.ts` `hfDatasets` / `hfFeatures` / `hfSplits` — the machine whose cache a
 * source reads, never the browser's), are asked when the person reaches for the list (never as a canvas draws: a column
 * lookup can open a dataset on the editor's machine), and are remembered for the page's life per question
 * (`cachedLookup`); a lookup that fails leaves the field without its list — a convenience, never a requirement.
 */
import type { Json } from "./model";

/** The pickers the page draws, by the server's names (`schema.picker`). */
export const PICKERS = ["directory", "file", "hf_dataset", "hf_feature", "hf_split", "hf_metadata"] as const;

/**
 * A list an installed PLUGIN supplies for a producer's own tag: the server marks such a field `lookup: true` beside the
 * tag (`streamstudio.lookups`), and the page asks `GET api/lookups/<tag>` with the node's current values.
 */
export const PLUGIN_LIST = "plugin";
export type Picker = (typeof PICKERS)[number] | typeof PLUGIN_LIST;

/** The pickers that list what the editor's machine knows about a HuggingFace dataset. */
export type LookupPicker = Exclude<Picker, "directory" | "file">;

/**
 * `metadata_features`' word for "every column but the input and target ones" (`recordstream.sources`'
 * `METADATA_ALL_FEATURES`; `GET api/hf/features` answers it as `all_columns`).
 */
export const ALL_COLUMNS = "*";

/** The picker the server marked the field with, or `undefined` — none, or one the page does not draw. */
export function pickerFor(schema: Record<string, Json>): Picker | undefined {
  const named = schema.picker;
  if (typeof named !== "string") return undefined;
  if ((PICKERS as readonly string[]).includes(named)) return named as Picker;
  return schema.lookup === true ? PLUGIN_LIST : undefined;
}

/** The tag of a producer's own picker a plugin lists (`schema.picker` beside `lookup: true`), else `""`. */
export const pluginTag = (schema: Record<string, Json>): string =>
  pickerFor(schema) === PLUGIN_LIST ? String(schema.picker) : "";

/**
 * What a plugin's list is asked with: the node's values that are text, a number or a switch, as text — a list may
 * depend on the field beside it (the versions of the dataset named there). A container value is not sent.
 */
export function pluginValues(values: Record<string, Json | undefined>): Record<string, string> {
  const sent: Record<string, string> = {};
  for (const [name, value] of Object.entries(values)) {
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") sent[name] = String(value);
  }
  return sent;
}

/** A plugin list's question as one key — the tag and every value it is asked with, so a changed field asks again. */
export function pluginLookupKey(tag: string, values: Record<string, Json | undefined>): string {
  const sent = pluginValues(values);
  return ["plugin", tag, ...Object.keys(sent).sort().map((name) => `${name}=${sent[name]}`)].join("\u0000");
}

/** Does the picker list a HuggingFace lookup (rather than browse the editor's files). */
export const isLookup = (picker: Picker): picker is LookupPicker => picker !== "directory" && picker !== "file";

/** The text of a value a picker's field shows (`null` / unset is empty). */
const asString = (value: Json | undefined): string => (typeof value === "string" ? value : value === null || value === undefined ? "" : String(value));

/** What the dataset lookups need from the node's own fields: the dataset, its subset (`name`) and its split. */
export interface HfDataset {
  path: string;
  name: string;
  split: string;
}

/** The dataset a HuggingFace node names, from its current values (`path`, else `repo_id`; `name`; `split`). */
export function hfDataset(values: Record<string, Json | undefined>): HfDataset {
  return { path: asString(values.path ?? values.repo_id).trim(), name: asString(values.name).trim(), split: asString(values.split).trim() };
}

/** The question a lookup asks the server, as one key — what its list is cached under; `undefined` while it has none to ask. */
export function lookupKey(picker: Exclude<LookupPicker, typeof PLUGIN_LIST>, dataset: HfDataset): string | undefined {
  if (picker === "hf_dataset") return "datasets";
  if (dataset.path === "") return undefined;
  if (picker === "hf_split") return `splits\u0000${dataset.path}\u0000${dataset.name}`;
  return `features\u0000${dataset.path}\u0000${dataset.name}\u0000${dataset.split}`;
}

const lookups = new Map<string, Promise<unknown>>();

/**
 * `fetch()` asked once per `key` for the page's life: every widget asking the same question shares one answer. A
 * lookup that FAILS is forgotten, so the next widget to ask tries again (the server may have been busy).
 */
export function cachedLookup<T>(key: string, fetch: () => Promise<T>): Promise<T> {
  const known = lookups.get(key) as Promise<T> | undefined;
  if (known !== undefined) return known;
  const asked = fetch().catch((exc: unknown) => {
    lookups.delete(key);
    throw exc;
  });
  lookups.set(key, asked);
  return asked;
}

/** Forget every remembered lookup (a test's isolation). */
export const forgetLookups = (): void => lookups.clear();

/**
 * Forget ONE remembered lookup, so the next ask of `key` asks the editor again — a plugin list's "↻ ask again": what the
 * plugin lists can change while the page is open (a model packaged since, a dataset added on a platform), and a page an
 * embedding host never reloads would otherwise keep its first answer.
 */
export const forgetLookup = (key: string): void => {
  lookups.delete(key);
};

/** The value of a plugin list's "↻ ask again" entry — led by a NUL, so no name a list can hold is mistaken for it. */
export const ASK_AGAIN = "\u0000ask-again";

/** A `metadata_features` value as the columns it lists: `*` → `["*"]`, `"a, b"` → `["a", "b"]`, `null` → `[]`. */
export function metadataList(value: Json | undefined): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");
  return asString(value)
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

/** The text a `metadata_features` field shows: the columns, comma-separated (`*` alone for all of them). */
export const metadataText = (value: Json | undefined): string => metadataList(value).join(", ");

/**
 * The value a typed `metadata_features` text commits: empty → `null` (no metadata columns), `*` → `"*"` (every column
 * but input/target), else the list of columns.
 */
export function parseMetadata(text: string): Json {
  const columns = metadataList(text);
  if (columns.length === 0) return null;
  return columns.length === 1 && columns[0] === ALL_COLUMNS ? ALL_COLUMNS : columns;
}

/**
 * May a `List[str]` value be typed as names separated by commas? — an unset one, or a list of names the text spells
 * back as they are: text only, none empty, none holding a comma or a space at its ends. Any other value (a list of
 * numbers or of lists, a name with a comma, a value that is no list) stays read-only: typed, it would come back changed.
 */
export function textListEditable(value: Json | undefined): boolean {
  if (value === null || value === undefined) return true;
  if (!Array.isArray(value)) return false;
  return value.every((item) => typeof item === "string" && item !== "" && item === item.trim() && !item.includes(","));
}

/** The text a `List[str]` field shows: its names, comma-separated (nothing for an unset or empty list). */
export const textListText = (value: Json | undefined): string =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string").join(", ") : "";

/** The list a typed `List[str]` text commits: the names between the commas, trimmed, an empty one dropped. */
export const parseTextList = (text: string): string[] =>
  text
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

/** The value after "add column" picked `column`: `*` replaces the list; a column is appended (once; never after `*`). */
export function withColumn(current: Json | undefined, column: string): Json {
  if (column === ALL_COLUMNS) return ALL_COLUMNS;
  const listed = metadataList(current).filter((item) => item !== ALL_COLUMNS);
  return listed.includes(column) ? listed : [...listed, column];
}

/**
 * The "add column" choices of a `metadata_features` field: `*` (every column but the input and target ones) first —
 * unless it is what the field says already — then every column the node does not read as its input or target, nor
 * lists already.
 */
export function metadataChoices(columns: string[], values: Record<string, Json | undefined>): string[] {
  const listed = metadataList(values.metadata_features);
  const taken = new Set([asString(values.input_feature), asString(values.target_feature), ...listed]);
  return [...(listed.includes(ALL_COLUMNS) ? [] : [ALL_COLUMNS]), ...columns.filter((column) => !taken.has(column))];
}

/**
 * Where a file browser opened from a field starts: the folder the field names (a `directory` field) or the folder of the
 * file it names (a `file` field) — absolute, or `$VAR/…`, which the server expands (a variable its machine does not have
 * is named: `DATA_ROOT is not set on the editor's machine ($DATA_ROOT/captures)`, and the browser shows the editor's folder
 * under it); anything else (empty, relative) is the editor's graph folder.
 */
export function browseStart(picker: "directory" | "file", value: string): string | undefined {
  const typed = value.trim();
  if (!typed.startsWith("/") && !typed.startsWith("$") && !typed.startsWith("~")) return undefined;
  if (picker === "directory") return typed;
  const cut = typed.replace(/\/+$/, "").lastIndexOf("/");
  return cut <= 0 ? undefined : typed.slice(0, cut);
}

/**
 * A `(min, max)` pair's two box texts once the value under them changed from `before` to `truth`: a box still showing
 * what the value WAS takes the new value (an undo, the other surface, a graph switch); a box the person changed keeps
 * what they typed. Leaving the min box writes `[min, old max]`, and its answer arrives while the max box is being typed
 * into — measured before: the answer reset BOTH boxes, so the max box went back to 750000 and the next keys were
 * appended to it (`7` → `7500006` → … `75000061000`, refused, or written).
 */
export function followPair<T extends string[]>(draft: T, before: T, truth: T): T {
  return draft.map((text, i) => (text === before[i] ? truth[i] : text)) as T;
}

/**
 * What a pair's boxes ask for once one is left: the numbers to commit, when every box holds one; `"wait"` while a box is
 * still empty and each filled one holds a number — an unset pair is typed one box at a time, and leaving the first box
 * used to put it back to empty, so an unset range could never be filled; `"refuse"` for a box that holds no number of its
 * kind.
 */
export function pairEntry(texts: string[], ends: PairEnd[]): number[] | "wait" | "refuse" {
  const numbers = texts.map((text) => Number(text));
  const fits = (i: number) => Number.isFinite(numbers[i]) && (ends[i].type === "number" || Number.isInteger(numbers[i]));
  if (texts.some((text, i) => text.trim() !== "" && !fits(i))) return "refuse";
  return texts.some((text) => text.trim() === "") ? "wait" : numbers;
}

/** One end of a `(min, max)` pair: its JSON-schema word and bounds. */
export interface PairEnd {
  type: "number" | "integer";
  minimum?: number;
  maximum?: number;
}

const asObject = (value: Json | undefined): Record<string, Json> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? value : undefined;

/**
 * A `(min, max)` numeric pair's two ends, when the schema is one (`Tuple[float, float]`: `{type: array, prefixItems:
 * [{type: number, …}, {type: number, …}]}`, also as one arm of an `anyOf` with `null`); `undefined` for anything else.
 * The ComfyUI editor drew such a pair as two widgets, `deviation_hz__lo` / `__hi`; here it is one field of two numbers.
 */
export function rangePair(schema: Record<string, Json>): [PairEnd, PairEnd] | undefined {
  const ends = tupleEnds(schema, 2);
  return ends ? [ends[0], ends[1]] : undefined;
}

/** A schema's arms: the members of its `anyOf`, else the schema itself. */
const armsOf = (schema: Record<string, Json>): Record<string, Json>[] =>
  Array.isArray(schema.anyOf) ? schema.anyOf.map(asObject).filter((arm): arm is Record<string, Json> => arm !== undefined) : [schema];

/**
 * Whether the schema takes `null` (`Optional[int]`: `{anyOf: [{type: integer}, {type: null}]}`): an emptied field of
 * it is `null` — the parameter's "none", such as a writer's `stop` that writes every record —, never the old value.
 */
export const allowsNull = (schema: Record<string, Json>): boolean => armsOf(schema).some((arm) => arm.type === "null");

/** A schema's ONE arm beside `null`; `undefined` when it has none or several (a number OR a list of them). */
function oneArm(schema: Record<string, Json>): Record<string, Json> | undefined {
  const arms = armsOf(schema).filter((arm) => arm.type !== "null");
  return arms.length === 1 ? arms[0] : undefined;
}

const numeric = (word: Json | undefined): word is "number" | "integer" => word === "number" || word === "integer";

/**
 * A fixed count of numbers' ends, when the schema is one (`Tuple[int, int, int]`: `{type: array, prefixItems: [{type:
 * integer}, …]}`, also as one arm of an `anyOf`); `undefined` for anything else — a member that is no number, an open
 * list. `count` asks for exactly that many (a `(min, max)` pair is two).
 */
export function tupleEnds(schema: Record<string, Json>, count?: number): PairEnd[] | undefined {
  for (const arm of armsOf(schema)) {
    if (arm.type !== "array" || !Array.isArray(arm.prefixItems) || arm.prefixItems.length === 0) continue;
    if (count !== undefined && arm.prefixItems.length !== count) continue;
    const ends = arm.prefixItems.map(asObject);
    if (ends.some((end) => end === undefined || !numeric(end.type))) continue;
    return ends.map((end) => ({
      type: end!.type as "number" | "integer",
      ...(typeof end!.minimum === "number" ? { minimum: end!.minimum } : {}),
      ...(typeof end!.maximum === "number" ? { maximum: end!.maximum } : {}),
    }));
  }
  return undefined;
}

/**
 * The number a field that takes a number OR text holds (`Union[float, str]`: `{anyOf: [{type: number}, {type:
 * string}]}`, a number written with its unit — `2.5 MSa/s`, `30kHz` — beside a plain one), when the schema is one:
 * `"number"` or `"integer"`, the number arm's word; `undefined` for anything else. Such a field is a TEXT box — a number
 * box drops the unit, so `200 kSa/s` was saved as `200`.
 */
export function numberOrText(schema: Record<string, Json>): "number" | "integer" | undefined {
  if (!Array.isArray(schema.anyOf)) return undefined;
  const words = schema.anyOf.map(asObject).map((arm) => arm?.type);
  if (!words.includes("string")) return undefined;
  if (words.includes("number")) return "number";
  return words.includes("integer") ? "integer" : undefined;
}

/** What a number-or-text field's typed text is sent as: the number when it is one its number arm takes, else the text. */
export function numberOrTextValue(draft: string, kind: "number" | "integer"): Json {
  const text = draft.trim();
  const value = Number(text);
  if (text === "" || !Number.isFinite(value) || (kind === "integer" && !Number.isInteger(value))) return draft;
  return value;
}

/** A fixed count of numbers' value (two, a pair, unless told): the value when it is one, else the schema's default when that is one, else none. */
export function pairValue(value: Json | undefined, fallback: Json | undefined, count = 2): number[] | undefined {
  for (const candidate of [value, fallback]) {
    if (Array.isArray(candidate) && candidate.length === count && candidate.every((end) => typeof end === "number"))
      return candidate as number[];
  }
  return undefined;
}

/**
 * The kind of number a list holds (`List[float]`, `List[int]`: `{type: array, items: {type: number}}`, also beside
 * `null`), when the schema is one; `undefined` for anything else — names, a fixed count (:func:`tupleEnds`), a list of
 * lists, a number OR a list of them.
 */
export function numberList(schema: Record<string, Json>): "number" | "integer" | undefined {
  const arm = oneArm(schema);
  if (arm?.type !== "array" || arm.prefixItems !== undefined) return undefined;
  const word = asObject(arm.items)?.type;
  return numeric(word) ? word : undefined;
}

/** May a list of numbers be typed as numbers separated by commas? — an unset one, or a list of plain numbers. */
export function numberListEditable(value: Json | undefined): boolean {
  if (value === null || value === undefined) return true;
  return Array.isArray(value) && value.every((item) => typeof item === "number" && Number.isFinite(item));
}

/** The text a list-of-numbers field shows: its numbers, comma-separated (nothing for an unset or empty list). */
export const numberListText = (value: Json | undefined): string => (Array.isArray(value) ? value.join(", ") : "");

/** One typed number of `kind`, or `undefined` when the text is none. */
function typedNumber(text: string, kind: "number" | "integer"): number | undefined {
  const value = Number(text);
  return text.trim() === "" || !Number.isFinite(value) || (kind === "integer" && !Number.isInteger(value)) ? undefined : value;
}

/**
 * The list a typed list-of-numbers text commits: the numbers between the commas; an empty box is an empty list.
 * `undefined` when a piece is no number of `kind` (`1, two`, `1,,2`, a fraction among whole numbers): no list.
 */
export function parseNumberList(text: string, kind: "number" | "integer"): number[] | undefined {
  if (text.trim() === "") return [];
  const numbers = text.split(",").map((piece) => typedNumber(piece, kind));
  return numbers.every((value): value is number => value !== undefined) ? numbers : undefined;
}

/** The kind of value a map of names holds: a number, a whole number or text. */
export type MapKind = "number" | "integer" | "string";

/**
 * The kind of value each name of a map has (`Dict[str, int]`: `{type: object, additionalProperties: {type:
 * integer}}`, also beside `null`), when the schema is one; `undefined` for anything else — an open map, a map of lists
 * or of maps, a model with fields of its own.
 */
export function scalarMap(schema: Record<string, Json>): MapKind | undefined {
  const arm = oneArm(schema);
  if (arm?.type !== "object" || arm.properties !== undefined) return undefined;
  const word = asObject(arm.additionalProperties)?.type;
  return numeric(word) || word === "string" ? word : undefined;
}

/** May a map be edited as rows? — an unset one, or a map whose every value is of its one kind. */
export function mapEditable(value: Json | undefined, kind: MapKind): boolean {
  if (value === null || value === undefined) return true;
  const map = asObject(value);
  return map !== undefined && Object.values(map).every((item) => typeof item === (kind === "string" ? "string" : "number"));
}

/** A map's rows, a name and its value's text each, in the order written. */
export const mapRows = (value: Json | undefined): [string, string][] =>
  Object.entries(asObject(value) ?? {}).map(([name, item]) => [name, String(item)]);

/**
 * The map the rows commit: each name (trimmed) with its value of `kind`; a row left empty is no row. `undefined`
 * while the rows are no map yet — a name without a value or a value without a name, a name twice, a value that is no
 * number of `kind`.
 */
export function parseMapRows(rows: [string, string][], kind: MapKind): Record<string, Json> | undefined {
  const map: Record<string, Json> = {};
  for (const [typedName, typedValue] of rows) {
    const name = typedName.trim();
    const text = typedValue.trim();
    if (name === "" && text === "") continue;
    if (name === "" || text === "" || Object.prototype.hasOwnProperty.call(map, name)) return undefined;
    const value = kind === "string" ? text : typedNumber(text, kind);
    if (value === undefined) return undefined;
    map[name] = value;
  }
  return map;
}
