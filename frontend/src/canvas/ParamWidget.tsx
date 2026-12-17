/**
 * One parameter's widget — the ONE widget every surface uses (a node on the canvas, the settings form, the run
 * panel's rerun form, set source…'s form), so they can never disagree about what a value looks like or how it is typed.
 *
 * The widget comes from the parameter's own JSON-schema fragment (`Param.schema`, from `confluid.to_pydantic`)
 * merged with the settings form (`GET …/form`): an `enum` is a select, `boolean` a checkbox, `number` / `integer`
 * a number input carrying the schema's `minimum` / `maximum` — but a number OR text (`Union[float, str]`, a number
 * written with its unit) a text input sending a plain number as a number (`pickers.numberOrText`) —, a `(min, max)` pair two such inputs (`pickers.rangePair` —
 * the ComfyUI editor's `__lo` / `__hi` widgets) and any other fixed count of numbers that many (`pickers.tupleEnds`),
 * `string` a text input, a list of text (`List[str]`) ONE text input of names separated by commas
 * (`pickers.parseTextList`), a list of numbers ONE text input of numbers separated by commas
 * (`pickers.parseNumberList`), names with a number or a text each (`Dict[str, int]`) one row per name
 * (`pickers.parseMapRows`; on a card, which has one row per parameter, read-only), and anything else the document
 * spells as a container (`object`, a list or a map those fields cannot spell) is shown read-only — the graph's YAML
 * file is where that is edited.
 *
 * A fragment the server marked with a `picker` (`pickers.ts`) adds the ComfyUI editor's chooser beside the field: a
 * `directory` or `file` field a `…` button opening the editor's file browser (`data-browse`), a HuggingFace source's
 * dataset, column and split fields a list of what the editor's machine knows (`data-picker`), its
 * `metadata_features` an "add column" list, and a producer's own tag that an installed plugin lists (`lookup: true`) the
 * plugin's list, asked with the node's current values (`data-picker="plugin"`). A pick commits like a typed value; the
 * field stays free text.
 *
 * A change commits on blur (Enter blurs); `onCommit` answers whether it was taken, and a refusal reverts the widget to
 * `param.value`, which is the truth the caller holds (the model's value, or a trial value).
 *
 * An emptied number field is `null` where the parameter takes it (`Optional[int]`, shown as `none` while it holds
 * nothing) — a writer's `stop` cleared writes every record; where it does not, the field goes back to its value.
 */
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { errorMessage, hfDatasets, hfFeatures, hfSplits, pluginLookup, type Listed } from "../api";
import { useEditor } from "../context";
import { byNameLabel, byNameTitle, refLabel, refTitle, type Json, type Param } from "../model";
import {
  browseStart,
  cachedLookup,
  followPair,
  hfDataset,
  isLookup,
  lookupKey,
  mapEditable,
  mapRows,
  metadataChoices,
  metadataText,
  numberList,
  numberListEditable,
  numberListText,
  numberOrText,
  numberOrTextValue,
  allowsNull,
  pairEntry,
  pairValue,
  parseMapRows,
  parseMetadata,
  parseNumberList,
  parseTextList,
  pickerFor,
  pluginLookupKey,
  forgetLookup,
  ASK_AGAIN,
  pluginTag,
  pluginValues,
  scalarMap,
  textListEditable,
  textListText,
  tupleEnds,
  withColumn,
  type LookupPicker as LookupKind,
  type MapKind,
  type PairEnd,
} from "../pickers";

export const asText = (value: Json): string =>
  value === null || value === undefined ? "" : typeof value === "string" ? value : JSON.stringify(value);

const same = (a: Json, b: Json): boolean => JSON.stringify(a) === JSON.stringify(b);

const blurOnEnter = (event: KeyboardEvent<HTMLInputElement>) => {
  if (event.key === "Enter") event.currentTarget.blur();
};

/**
 * A field's text: what is being typed, and the caller's value as soon as that value changes (an accepted edit, an
 * undo, the other surface, a scope left). It follows in the SAME render — an effect would follow one render late,
 * and the field would show the old value for a frame.
 */
function useDraft(truth: string): [string, (text: string) => void] {
  const [draft, setDraft] = useState(truth);
  const [followed, setFollowed] = useState(truth);
  if (followed !== truth) {
    setFollowed(truth);
    setDraft(truth);
    return [truth, setDraft];
  }
  return [draft, setDraft];
}

export interface ParamWidgetProps {
  param: Param;
  schema: Record<string, Json>;
  /** Take the value; `false` (a refusal, already shown) reverts the widget. */
  onCommit: (value: Json) => Promise<boolean>;
  /** The node's current values — what a HuggingFace list is asked about (the dataset its `path` names). */
  values?: Record<string, Json | undefined>;
  /** The widget has ONE row to draw in (a card on the canvas): a field of several rows is shown read-only there. */
  oneRow?: boolean;
}

/** The values a node's fields hold now: what its widgets' `values` are on the canvas and in the settings tab. */
export const valuesOf = (params: Record<string, Param>): Record<string, Json> =>
  Object.fromEntries(Object.values(params).map((param) => [param.name, param.value]));

const NO_VALUES: Record<string, Json | undefined> = {};

export function ParamWidget({ param, schema, onCommit, values = NO_VALUES, oneRow = false }: ParamWidgetProps) {
  const truth = asText(param.value);
  // The caller's value is the truth: when it changes (an accepted edit, an undo, the other surface), follow it.
  const [draft, setDraft] = useDraft(truth);

  /** Send a value the caller does not hold yet; answers whether it was taken (a refusal reverts the field). */
  const commit = async (value: Json): Promise<boolean> => {
    if (same(value, param.value)) return true;
    const taken = await onCommit(value);
    if (!taken) setDraft(truth);
    return taken;
  };
  const revert = () => setDraft(truth);
  // An emptied number field: `null` where the parameter takes it (`Optional[int]` — its "none", a writer's `stop` that
  // writes every record), else no value at all — the field shows what it held.
  const nullable = allowsNull(schema);
  const emptied = () => (nullable ? void commit(null) : revert());
  const picker = pickerFor(schema);

  // a value the document reads from a top-level key (`stop: !ref:limit`): the key and its value, never typed here
  if (param.ref) {
    return (
      <code className="ro" data-param={param.name} data-ref={param.ref} title={refTitle(param)}>
        {refLabel(param)}
      </code>
    );
  }
  // a value confluid hands over from a top-level key of the same name: shown as the run reads it, changed at the key
  if (param.by_name) {
    return (
      <code className="ro by-name" data-param={param.name} data-by-name={param.by_name} title={byNameTitle(param)}>
        {byNameLabel(param)}
      </code>
    );
  }

  const options = Array.isArray(schema.enum) ? (schema.enum as Json[]) : undefined;
  if (options) {
    const index = options.findIndex((option) => same(option, param.value));
    return (
      <select
        className="nodrag"
        data-param={param.name}
        value={index < 0 ? "" : String(index)}
        onChange={(event) => void commit(options[Number(event.target.value)])}
      >
        {index < 0 && <option value="">{truth || "(unset)"}</option>}
        {options.map((option, i) => (
          <option key={i} value={String(i)}>
            {asText(option)}
          </option>
        ))}
      </select>
    );
  }
  if (param.type === "boolean") {
    return (
      <input
        type="checkbox"
        className="nodrag"
        data-param={param.name}
        checked={param.value === true}
        onChange={(event) => void commit(event.target.checked)}
      />
    );
  }
  const either = numberOrText(schema);
  if (either) {
    return (
      <input
        type="text"
        className="nodrag"
        data-param={param.name}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={blurOnEnter}
        placeholder={nullable ? "none" : undefined}
        onBlur={() => {
          if (draft.trim() === "") return emptied();
          void commit(numberOrTextValue(draft, either));
        }}
      />
    );
  }
  if (param.type === "number" || param.type === "integer") {
    const integer = param.type === "integer";
    return (
      <input
        type="number"
        className="nodrag"
        data-param={param.name}
        value={draft}
        step={integer ? 1 : "any"}
        min={typeof schema.minimum === "number" ? schema.minimum : undefined}
        max={typeof schema.maximum === "number" ? schema.maximum : undefined}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={blurOnEnter}
        placeholder={nullable ? "none" : undefined}
        onBlur={() => {
          if (draft.trim() === "") return emptied();
          const value = Number(draft);
          if (!Number.isFinite(value) || (integer && !Number.isInteger(value))) return revert();
          void commit(value);
        }}
      />
    );
  }
  const ends = tupleEnds(schema);
  if (ends) return <PairWidget param={param} ends={ends} fallback={schema.default} commit={commit} />;
  if (picker === "hf_metadata") return <MetadataField param={param} values={values} commit={commit} />;
  if (param.type === "string") {
    const field = (
      <input
        type="text"
        className="nodrag"
        data-param={param.name}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={blurOnEnter}
        onBlur={() => void commit(draft)}
      />
    );
    if (picker === undefined) return field;
    const pick = (value: string) => {
      setDraft(value);
      void commit(value);
    };
    return (
      <span className="picked" data-picked={picker}>
        {field}
        {isLookup(picker) ? (
          <LookupPicker
            picker={picker}
            tag={pluginTag(schema)}
            param={param.name}
            values={values}
            label={LOOKUP_LABELS[picker]}
            onPick={pick}
          />
        ) : (
          <BrowseButton picker={picker} param={param.name} draft={draft} onPick={pick} />
        )}
      </span>
    );
  }
  if (param.type === LIST_STR && textListEditable(param.value)) return <TextListField param={param} commit={commit} />;
  const numbers = numberList(schema);
  if (numbers && numberListEditable(param.value)) return <NumberListField param={param} kind={numbers} commit={commit} />;
  const map = scalarMap(schema);
  const rows = map !== undefined && mapEditable(param.value, map);
  if (map && rows && !oneRow) return <MapField param={param} kind={map} commit={commit} />;
  // a container (`object`, a list or a map no field can spell) or an unspelled default: shown as the document
  // would spell it
  const where = rows ? "edit it in the settings tab" : "edit it in the graph's YAML file";
  return (
    <code className="ro" data-param={param.name} title={`${param.type} — ${where}`}>
      {truth || "∅"}
    </code>
  );
}

/** The socket type of a list of text, as the model names it (`streamstudio.document.LIST_STR`). */
const LIST_STR = "List[str]";

/**
 * A list of text as ONE text field, its names separated by commas (`cat, dog` → `[cat, dog]`). An emptied box is an
 * empty list — but a box left empty on a list the document never set commits nothing, so a click through the field
 * writes no `names: []`.
 */
function TextListField({ param, commit }: { param: Param; commit: (value: Json) => Promise<boolean> }) {
  const truth = textListText(param.value);
  const [draft, setDraft] = useDraft(truth);
  return (
    <input
      type="text"
      className="nodrag"
      data-param={param.name}
      data-list="text"
      placeholder="a, b, …"
      title="names separated by commas"
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onKeyDown={blurOnEnter}
      onBlur={() => {
        const names = parseTextList(draft);
        if (names.length === 0 && !Array.isArray(param.value)) return setDraft(truth);
        void commit(names).then((taken) => taken && setDraft(names.join(", ")));
      }}
    />
  );
}

/**
 * A list of numbers as ONE text field, its numbers separated by commas (`1200, 2400` → `[1200, 2400]`). Text that is
 * not all numbers of `kind` goes back to the value; an emptied box is an empty list, and a box left empty on a list
 * the document never set commits nothing.
 */
function NumberListField({
  param,
  kind,
  commit,
}: {
  param: Param;
  kind: "number" | "integer";
  commit: (value: Json) => Promise<boolean>;
}) {
  const truth = numberListText(param.value);
  const [draft, setDraft] = useDraft(truth);
  return (
    <input
      type="text"
      className="nodrag"
      data-param={param.name}
      data-list="number"
      placeholder="1, 2, …"
      title={kind === "integer" ? "whole numbers separated by commas" : "numbers separated by commas"}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onKeyDown={blurOnEnter}
      onBlur={() => {
        const numbers = parseNumberList(draft, kind);
        if (numbers === undefined || (numbers.length === 0 && !Array.isArray(param.value))) return setDraft(truth);
        void commit(numbers).then((taken) => taken && setDraft(numbers.join(", ")));
      }}
    />
  );
}

/**
 * Names with a value each, one row per name: a name box, a value box and a ✕, and a last line that adds a row. The
 * rows are committed together as one map when a box is left or a row removed — but only while they ARE a map
 * (`pickers.parseMapRows`): a half-typed row waits, marked, and nothing is sent. Rows the document never had and that
 * were left empty commit nothing.
 */
function MapField({ param, kind, commit }: { param: Param; kind: MapKind; commit: (value: Json) => Promise<boolean> }) {
  const held = mapRows(param.value);
  const key = JSON.stringify(held);
  const [kept, setRows] = useState<[string, string][]>(held);
  // the caller's rows are followed in the same render, as `useDraft` does (`key` is `held`, spelled as one string)
  const [followed, setFollowed] = useState(key);
  const rows = followed === key ? kept : held;
  if (followed !== key) {
    setFollowed(key);
    setRows(held);
  }
  const send = (next: [string, string][]) => {
    const map = parseMapRows(next, kind);
    if (map === undefined) return; // no map yet: the row being typed waits
    if (Object.keys(map).length === 0 && (param.value === null || param.value === undefined)) return;
    void commit(map).then((taken) => !taken && setRows(held));
  };
  const waits = parseMapRows(rows, kind) === undefined;
  const typed = (row: number, end: 0 | 1, text: string) =>
    setRows((was) => was.map((cells, i) => (i === row ? (end === 0 ? [text, cells[1]] : [cells[0], text]) : cells)));
  return (
    <span className="map" data-param={param.name} data-map={kind} data-map-waits={waits || undefined}>
      {rows.map(([name, value], row) => (
        <span className="map-row" key={row} data-map-row={row}>
          <input
            type="text"
            className="nodrag"
            data-map-name
            aria-label={`${param.name} name ${row + 1}`}
            placeholder="name"
            value={name}
            onChange={(event) => typed(row, 0, event.target.value)}
            onKeyDown={blurOnEnter}
            onBlur={() => send(rows)}
          />
          <input
            type="text"
            className="nodrag"
            data-map-value
            aria-label={`${param.name} value ${row + 1}`}
            placeholder={kind === "string" ? "text" : "number"}
            value={value}
            onChange={(event) => typed(row, 1, event.target.value)}
            onKeyDown={blurOnEnter}
            onBlur={() => send(rows)}
          />
          <button
            type="button"
            className="nodrag map-remove"
            data-map-remove
            aria-label={`remove ${name || `row ${row + 1}`}`}
            title="remove this name"
            onClick={() => {
              const next = rows.filter((_, i) => i !== row);
              setRows(next);
              send(next);
            }}
          >
            ✕
          </button>
        </span>
      ))}
      <button type="button" className="nodrag map-add" data-map-add onClick={() => setRows((was) => [...was, ["", ""]])}>
        + add a name
      </button>
    </span>
  );
}

/** The first entry of a lookup picker's list: what it offers. */
const LOOKUP_LABELS: Record<LookupKind, string> = {
  hf_dataset: "cached…",
  hf_feature: "columns…",
  hf_split: "splits…",
  hf_metadata: "add column…",
  plugin: "list…",
};

/** What a lookup about a dataset says while the node names none. */
const UNNAMED: Record<LookupKind, string> = {
  hf_dataset: "",
  hf_feature: "name a dataset first — its columns are listed here",
  hf_split: "name a dataset first — its splits are listed here",
  hf_metadata: "name a dataset first — its columns are listed here",
  plugin: "",
};

/** What a lookup says when the editor's machine knows nothing to offer. */
const NOTHING_FOUND: Record<LookupKind, string> = {
  hf_dataset: "no HuggingFace dataset is cached on the editor's machine",
  hf_feature: "the editor's machine knows no columns of this dataset (not cached, or not reachable)",
  hf_split: "the editor's machine knows no splits of this dataset (not cached, or not reachable)",
  hf_metadata: "the editor's machine knows no columns of this dataset (not cached, or not reachable)",
  plugin: "the editor's machine has nothing to list here",
};

/** The editor's file browser for a `directory` or `file` field, starting where the field points (`pickers.browseStart`). */
function BrowseButton({
  picker,
  param,
  draft,
  onPick,
}: {
  picker: "directory" | "file";
  param: string;
  draft: string;
  onPick: (path: string) => void;
}) {
  const { browse } = useEditor();
  return (
    <button
      type="button"
      className="picker-browse nodrag"
      data-browse={param}
      title={picker === "directory" ? "choose a folder on the editor's machine" : "choose a file on the editor's machine"}
      onClick={() => void browse(picker, browseStart(picker, draft)).then((path) => path !== null && onPick(path))}
    >
      …
    </button>
  );
}

/** What the server is asked for a lookup's list. */
function fetchFor(picker: LookupKind, values: Record<string, Json | undefined>, tag: string): Promise<Listed> {
  if (picker === "plugin") return pluginLookup(tag, pluginValues(values));
  const dataset = hfDataset(values);
  if (picker === "hf_dataset") return hfDatasets();
  if (picker === "hf_split") return hfSplits(dataset.path, dataset.name);
  return hfFeatures(dataset.path, dataset.name, dataset.split);
}

interface LookupPickerProps {
  picker: LookupKind;
  /** A plugin list's tag (`pickers.pluginTag`); empty for the HuggingFace lists. */
  tag?: string;
  param: string;
  values: Record<string, Json | undefined>;
  label: string;
  /** The entries offered, from the server's list (the list itself by default). */
  choices?: (listed: string[]) => string[];
  onPick: (value: string) => void;
}

/** Where a lookup is: nothing to ask yet (no dataset named), not asked, on its way, answered, or failed. */
type LookupState = "unnamed" | "idle" | "loading" | "ready" | "failed";

/**
 * A list of what the editor's machine knows, beside a field: the cached datasets, the named dataset's columns or splits.
 * It is asked when the person reaches for it (the pointer over it, or the focus on it) — never as a canvas draws: a
 * column lookup can open a dataset on the editor's machine, which nobody asked for by opening a graph — and once per
 * question for the page's life (`pickers.cachedLookup`). An answer with nothing in it, or a failed one, says why — and
 * a list that failed asks again the next time the person reaches for it. A PLUGIN's list ends in "↻ ask again", which
 * forgets its answer and asks the editor again — what a plugin lists changes while the page is open (a model packaged
 * since), and a host that embeds the page never reloads it; nothing is asked again unbidden (user pick C, 2026-10-16).
 * `data-picker-state` is where it is (`LookupState`), `data-picker-count` how many entries it offers.
 */
function LookupPicker({ picker, tag = "", param, values, label, choices, onPick }: LookupPickerProps) {
  const key = picker === "plugin" ? pluginLookupKey(tag, values) : lookupKey(picker, hfDataset(values));
  const [asked, setAsked] = useState(false);
  /** Bumped when the person reaches for a list whose last lookup FAILED: the effect asks the editor again. */
  const [attempt, setAttempt] = useState(0);
  const [listed, setListed] = useState<{
    key: string | undefined;
    names: string[];
    labels: Record<string, string>;
    reason: string;
    error: string | null;
  }>({
    key: undefined,
    names: [],
    labels: {},
    reason: "",
    error: null,
  });
  useEffect(() => {
    if (!asked || key === undefined) return;
    let live = true;
    cachedLookup(key, () => fetchFor(picker, values, tag)).then(
      (answer) =>
        live && setListed({ key, names: answer.names, labels: answer.labels ?? {}, reason: answer.reason, error: null }),
      (exc: unknown) => live && setListed({ key, names: [], labels: {}, reason: "", error: errorMessage(exc) }),
    );
    return () => {
      live = false;
    };
  }, [asked, key, picker, attempt]); // `values` only spell the question, and `key` names it
  const answered = key !== undefined && listed.key === key;
  const state: LookupState =
    key === undefined ? "unnamed" : !asked ? "idle" : !answered ? "loading" : listed.error !== null ? "failed" : "ready";
  const names = answered ? listed.names : [];
  const offered = choices ? choices(names) : names;
  let note: string | undefined;
  if (state === "unnamed") note = UNNAMED[picker];
  else if (state === "loading") note = "asking the editor…";
  else if (state === "failed") note = listed.error ?? "the editor did not answer";
  // the server's own reason first ("no datasets cached at <the cache it reads>"), else what an empty list means here
  else if (state === "ready" && offered.length === 0) note = listed.reason.trim() || NOTHING_FOUND[picker];
  // Reaching for the list asks it; reaching for it again after a failure asks again (`cachedLookup` forgot the failure).
  // Measured before: the effect depended on nothing that changed, so a list that failed once never asked again.
  const askAgain = () => {
    setListed((was) => ({ ...was, key: undefined })); // asking again: "loading" until the editor answers
    setAttempt((count) => count + 1);
  };
  const ask = () => {
    setAsked(true);
    if (state === "failed") askAgain();
  };
  // "↻ ask again": a plugin's answered list, forgotten and asked anew on the person's word.
  const offersAskAgain = picker === "plugin" && state === "ready" && key !== undefined;
  return (
    <select
      className="picker nodrag"
      data-picker={picker}
      data-picker-for={param}
      data-picker-state={state}
      data-picker-count={offered.length}
      title={note || `${offered.length} to pick from`}
      disabled={state === "unnamed" && offered.length === 0}
      value=""
      onPointerEnter={ask}
      onFocus={ask}
      onMouseDown={ask}
      onChange={(event) => {
        const value = event.target.value;
        if (value === ASK_AGAIN && key !== undefined) {
          forgetLookup(key);
          askAgain();
        } else if (value !== "") onPick(value);
      }}
    >
      <option value="">{label}</option>
      {offered.map((name) => (
        <option key={name} value={name} title={name}>
          {(answered && listed.labels[name]) || name}
        </option>
      ))}
      {note && state !== "unnamed" && (
        <option value="" disabled>
          {note}
        </option>
      )}
      {offersAskAgain && <option value={ASK_AGAIN}>↻ ask again</option>}
    </select>
  );
}

/**
 * `metadata_features`: the columns as a comma-separated text (`*` alone for every column but input/target, empty for none)
 * and "add column…", which appends the column picked (`*` replaces the list).
 */
function MetadataField({
  param,
  values,
  commit,
}: {
  param: Param;
  values: Record<string, Json | undefined>;
  commit: (value: Json) => Promise<boolean>;
}) {
  const truth = metadataText(param.value);
  const [draft, setDraft] = useDraft(truth);
  return (
    <span className="picked" data-picked="hf_metadata">
      <input
        type="text"
        className="nodrag"
        data-param={param.name}
        placeholder="no metadata columns"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={blurOnEnter}
        onBlur={() => void commit(parseMetadata(draft))}
      />
      <LookupPicker
        picker="hf_metadata"
        param={param.name}
        values={{ ...values, metadata_features: param.value }}
        label={LOOKUP_LABELS.hf_metadata}
        choices={(columns) => metadataChoices(columns, { ...values, metadata_features: param.value })}
        onPick={(column) => void commit(withColumn(param.value, column))}
      />
    </span>
  );
}

const endText = (value: number | undefined): string => (value === undefined ? "" : String(value));

/**
 * A fixed count of numbers — a `(min, max)` pair, a three-number shape: that many boxes, committed together as one
 * list when any is left and every one holds a number (`pickers.pairEntry`); a box left empty waits for the others. When the value under it
 * changes, a box the person is typing into keeps what they typed (`pickers.followPair`); the commits go out one after
 * the other, so a `[min, old max]` and the `[min, max]` typed right after reach the editor in that order.
 */
function PairWidget({
  param,
  ends,
  fallback,
  commit,
}: {
  param: Param;
  ends: PairEnd[];
  fallback: Json | undefined;
  commit: (value: Json) => Promise<boolean>;
}) {
  const shown = pairValue(param.value, fallback, ends.length);
  const truth = ends.map((_, i) => endText(shown?.[i]));
  /** What each box is called: the two ends of a pair, else its place. */
  const called = (i: number): string => (ends.length === 2 ? (i === 0 ? "min" : "max") : String(i + 1));
  const key = truth.join("\u0000");
  const [typed, setDraft] = useState<string[]>(truth);
  /** The value the boxes were last brought up to — what tells a box the person changed from one they did not. */
  const [before, setBefore] = useState<string[]>(truth);
  // followed in the same render, as `useDraft` does (`key` is `truth`, spelled as one string)
  const stale = before.join("\u0000") !== key;
  const draft = stale ? followPair(typed, before, truth) : typed;
  if (stale) {
    setBefore(truth);
    setDraft(draft);
  }
  /** The caller's value now, for a commit that answers later. */
  const followed = useRef<string[]>(truth);
  followed.current = truth;
  /** The commits on their way, in order. */
  const sending = useRef<Promise<unknown>>(Promise.resolve());
  const leave = () => {
    const sent = [...draft];
    const numbers = pairEntry(sent, ends);
    if (numbers === "wait") return; // a box still empty: the typed ones stay until the pair is whole
    if (numbers === "refuse") return setDraft((now) => followPair(now, sent, followed.current));
    sending.current = sending.current.then(async () => {
      // refused: the boxes still showing what was sent go back to the value the editor holds
      if (!(await commit(numbers))) setDraft((now) => followPair(now, sent, followed.current));
    });
  };
  return (
    <span
      className="pair"
      data-param={param.name}
      data-pair-count={ends.length}
      title={ends.length === 2 ? `${param.name}: (min, max)` : `${param.name}: ${ends.length} numbers`}
    >
      {ends.map((end, i) => (
        <input
          key={i}
          type="number"
          className="nodrag"
          data-pair-end={called(i)}
          aria-label={`${param.name} ${called(i)}`}
          value={draft[i]}
          step={end.type === "integer" ? 1 : "any"}
          min={end.minimum}
          max={end.maximum}
          onChange={(event) => setDraft((was) => was.map((text, at) => (at === i ? event.target.value : text)))}
          onKeyDown={blurOnEnter}
          onBlur={leave}
        />
      ))}
    </span>
  );
}
