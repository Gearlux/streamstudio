/**
 * The page's half of being mounted in a host (`host.ts`): the host `GET api/workspace` names, what Run asks to trace,
 * the words for what ran, and the panel's messages — the PRO and the CON case of each.
 */
import { describe, expect, it } from "vitest";
import {
  MESSAGE_SOURCE,
  hasOwnSource,
  hostCardTitle,
  hostOf,
  committedMessage,
  parseHostCommand,
  filledLines,
  ranOn,
  runRecord,
  savedMessage,
  stateMessage,
} from "../host";
import type { Model, ModelNode, Wire } from "../model";

const node = (name: string, kind: ModelNode["kind"], extra: Partial<ModelNode> = {}): ModelNode => ({
  name,
  class_path: `m.${name}`,
  kind,
  params: {},
  inputs: [],
  outputs: [],
  loc: "",
  source_file: "",
  note: "",
  alias_of: "",
  ...extra,
});

const wire = (source: string, target: string, target_socket: string, kind: Wire["kind"] = "ref"): Wire => ({
  source,
  source_socket: "stream",
  target,
  target_socket,
  kind,
  type: "Source",
});

/** A Stream whose source slot is wired: record #N of its own source runs. */
const PIPELINE: Model = {
  nodes: [node("stream.source", "source"), node("stream", "engine"), node("stream.ops[0]", "op")],
  wires: [wire("stream.source", "stream", "source"), wire("stream.ops[0]", "stream", "ops[0]", "list")],
  problems: [],
  outputs: [],
};

/** A pane graph: a flow with a contract, no source of its own. */
const PANE: Model = {
  nodes: [node("window", "op"), node("classify", "op"), node("contract", "contract")],
  wires: [{ ...wire("window", "classify", "record", "record"), source_socket: "record", type: "Record" }],
  problems: [],
  outputs: ["classify"],
};

/** A Stream whose source slot is EMPTY: no source of its own either. */
const OPEN_STREAM: Model = { nodes: [node("stream", "engine")], wires: [], problems: [], outputs: [] };

describe("hostOf — the host GET api/workspace names", () => {
  it("{name} is that host; a name-less one is 'the host'", () => {
    expect(hostOf({ folder: "/w", session: "s", recovery: null, host: { name: "annotaide" } })).toEqual({ name: "annotaide" });
    expect(hostOf({ host: { name: "  " } })).toEqual({ name: "the host" });
    expect(hostOf({ host: true })).toEqual({ name: "the host" });
    expect(hostOf({ host: " annotaide " })).toEqual({ name: "annotaide" });
  });

  it("a standalone editor: host null, false or absent", () => {
    expect(hostOf({ folder: "/w", session: "s", recovery: null, host: null })).toBeNull();
    expect(hostOf({ folder: "/w", session: "s", recovery: null })).toBeNull();
    expect(hostOf({ host: false })).toBeNull();
    expect(hostOf(null)).toBeNull();
    expect(hostOf("annotaide")).toBeNull(); // the workspace answer itself must be an object
  });
});

describe("hostCardTitle — the title of the host card (what the host hands a rooted graph)", () => {
  it("mounted, the card names the host", () => {
    expect(hostCardTitle({ name: "annotaide" })).toBe("from annotaide");
  });

  it("standalone — or a host the server names without a name — it is the host", () => {
    expect(hostCardTitle(null)).toBe("from the host");
    expect(hostCardTitle(hostOf({ host: true }))).toBe("from the host");
  });
});

describe("hasOwnSource — a Stream whose source slot is wired (the server's trace draws from it)", () => {
  it("a wired source slot on an engine node", () => {
    expect(hasOwnSource(PIPELINE)).toBe(true);
  });

  it("a pane graph, and a Stream with an empty source slot, have none", () => {
    expect(hasOwnSource(PANE)).toBe(false);
    expect(hasOwnSource(OPEN_STREAM)).toBe(false);
  });

  it("a wire into a 'source' socket of a node that is not an engine does not count", () => {
    const odd: Model = { ...PANE, wires: [wire("window", "classify", "source")] };
    expect(hasOwnSource(odd)).toBe(false);
  });
});

describe("runRecord — the record number Run sends", () => {
  const annotaide = { name: "annotaide" };

  it("mounted, a graph without its own source: none — the host's record", () => {
    expect(runRecord(annotaide, PANE, 3)).toBeNull();
    expect(runRecord(annotaide, OPEN_STREAM, 0)).toBeNull();
  });

  it("mounted, a graph WITH its own source: record #N of that source", () => {
    expect(runRecord(annotaide, PIPELINE, 3)).toBe(3);
  });

  it("standalone: always record #N — the server refuses a graph with no source in its own words", () => {
    expect(runRecord(null, PANE, 0)).toBe(0);
    expect(runRecord(null, PIPELINE, 2)).toBe(2);
  });
});

describe("ranOn — what the run panel says ran", () => {
  it("the host's own words when it gives a label", () => {
    expect(ranOn({ record: null, host: { label: "rec_7 · 0.25–0.75 s · 1–2 MHz", filled: { window: { start_s: 0.25 } } } })).toBe(
      "rec_7 · 0.25–0.75 s · 1–2 MHz",
    );
  });

  it("else what it filled in, per node", () => {
    const filled = { window: { start_s: 0.25, stop_s: 0.75 }, band: { f0_hz: 1e6, f1_hz: 2e6 } };
    expect(ranOn({ record: null, host: { filled } })).toBe(
      "the host's record · window: start_s = 0.25, stop_s = 0.75 · band: f0_hz = 1000000, f1_hz = 2000000",
    );
    expect(ranOn({ record: null, host: {} })).toBe("the host's record");
    expect(filledLines({ window: { start_s: 0.25 }, odd: 3 })).toEqual(["window: start_s = 0.25"]);
    expect(filledLines(null)).toEqual([]);
  });

  it("a record of the graph's own source: record #N", () => {
    expect(ranOn({ record: 1, host: null })).toBe("record #1");
    expect(ranOn({ record: 0 })).toBe("record #0");
  });
});

describe("the panel's messages — posted to the host", () => {
  it("state: the graph, its dirt, every unsaved graph, the tab, and whether the page waits for an answer", () => {
    expect(stateMessage("view_bte", true, ["view_bte", "source"], "settings")).toEqual({
      source: MESSAGE_SOURCE,
      type: "state",
      graph: "view_bte",
      dirty: true,
      unsaved: ["view_bte", "source"],
      tab: "settings",
      asking: false,
    });
    expect(stateMessage("", false, [], "text", true)).toMatchObject({ graph: "", asking: true });
  });

  it("saved: the graph and the file written", () => {
    expect(savedMessage("view_bte", "/w/state/view_bte.yaml")).toEqual({
      source: "streamstudio",
      type: "saved",
      graph: "view_bte",
      path: "/w/state/view_bte.yaml",
    });
  });
});

describe("commit — a host about to read what the page writes", () => {
  it("is a command of its own, answered `committed` naming the graph shown", () => {
    expect(parseHostCommand({ target: "streamstudio", type: "commit" })).toEqual({ type: "commit" });
    expect(committedMessage("tool_x")).toEqual({ source: "streamstudio", type: "committed", graph: "tool_x" });
  });

  it("CON: from anyone but a host, it is no command", () => {
    expect(parseHostCommand({ source: "streamstudio", type: "commit" })).toBeUndefined();
    expect(parseHostCommand({ target: "other", type: "commit" })).toBeUndefined();
  });
});

describe("parseHostCommand — the one command a host sends the page", () => {
  it("open a graph, with a tab and a level when given", () => {
    expect(parseHostCommand({ target: "streamstudio", type: "open", graph: "view_bte" })).toEqual({ type: "open", graph: "view_bte" });
    expect(parseHostCommand({ target: "streamstudio", type: "open", graph: " view_bte ", tab: "settings", level: "prep" })).toEqual({
      type: "open",
      graph: "view_bte",
      tab: "settings",
      level: "prep",
    });
  });

  it("anything else is no command: another sender, another type, no graph, a tab the panel does not have", () => {
    expect(parseHostCommand({ target: "other", type: "open", graph: "view_bte" })).toBeUndefined();
    expect(parseHostCommand({ source: "streamstudio", type: "state", graph: "view_bte" })).toBeUndefined();
    expect(parseHostCommand({ target: "streamstudio", type: "close" })).toBeUndefined();
    expect(parseHostCommand({ target: "streamstudio", type: "open", graph: "" })).toBeUndefined();
    expect(parseHostCommand({ target: "streamstudio", type: "open", graph: 3 })).toBeUndefined();
    expect(parseHostCommand({ target: "streamstudio", type: "open", graph: "a", tab: "app" })).toBeUndefined();
    expect(parseHostCommand({ target: "streamstudio", type: "open", graph: "a", level: 1 })).toBeUndefined();
    expect(parseHostCommand("open view_bte")).toBeUndefined();
    expect(parseHostCommand(null)).toBeUndefined();
  });
});

describe("values — what the host runs a graph with over its settings (a pane's knobs)", () => {
  it("names the graph and its values, by setting name", () => {
    expect(parseHostCommand({ target: "streamstudio", type: "values", graph: " view_detect ", values: { rule: "cfar", margin_db: 12 } })).toEqual({
      type: "values",
      graph: "view_detect",
      values: { rule: "cfar", margin_db: 12 },
    });
    expect(parseHostCommand({ target: "streamstudio", type: "values", graph: "view_detect", values: {} })).toEqual({
      type: "values",
      graph: "view_detect",
      values: {},
    });
  });

  it("CON: from anyone but a host, without a graph, or with values that are no map — no command", () => {
    expect(parseHostCommand({ source: "streamstudio", type: "values", graph: "g", values: {} })).toBeUndefined();
    expect(parseHostCommand({ target: "streamstudio", type: "values", graph: "", values: {} })).toBeUndefined();
    expect(parseHostCommand({ target: "streamstudio", type: "values", graph: "g" })).toBeUndefined();
    expect(parseHostCommand({ target: "streamstudio", type: "values", graph: "g", values: ["cfar"] })).toBeUndefined();
  });
});

describe("hints — a line the host shows under each setting (what it measured for it)", () => {
  it("names the graph and a line per setting, dropping what is no line", () => {
    expect(
      parseHostCommand({ target: "streamstudio", type: "hints", graph: " export_wlan ", hints: { level_db: "measured 14.6 dB", gain_imbalance_db: 3, seed: "" } }),
    ).toEqual({ type: "hints", graph: "export_wlan", hints: { level_db: "measured 14.6 dB" } });
    expect(parseHostCommand({ target: "streamstudio", type: "hints", graph: "g", hints: {} })).toEqual({ type: "hints", graph: "g", hints: {} });
  });

  it("CON: from anyone but a host, without a graph, or with hints that are no map — no command", () => {
    expect(parseHostCommand({ source: "streamstudio", type: "hints", graph: "g", hints: {} })).toBeUndefined();
    expect(parseHostCommand({ target: "streamstudio", type: "hints", graph: "", hints: {} })).toBeUndefined();
    expect(parseHostCommand({ target: "streamstudio", type: "hints", graph: "g", hints: ["x"] })).toBeUndefined();
  });
});

describe("choices — values the host offers at a setting, picked like a typed value", () => {
  it("names the graph and a list per setting, each value with its label — the value itself when it has none", () => {
    expect(
      parseHostCommand({
        target: "streamstudio",
        type: "choices",
        graph: " reader ",
        choices: { root: [{ value: "/data/one/1.0", label: "one 1.0 · global" }, { value: "/data/two" }] },
      }),
    ).toEqual({
      type: "choices",
      graph: "reader",
      choices: { root: [{ value: "/data/one/1.0", label: "one 1.0 · global" }, { value: "/data/two", label: "/data/two" }] },
    });
    expect(parseHostCommand({ target: "streamstudio", type: "choices", graph: "g", choices: {} })).toEqual({ type: "choices", graph: "g", choices: {} });
  });

  it("drops what is no choice: an entry without a text value, a list that is no list, a setting left with none", () => {
    expect(
      parseHostCommand({
        target: "streamstudio",
        type: "choices",
        graph: "g",
        choices: { root: [{ value: "" }, { value: 3 }, "x", { value: "/kept", label: 4 }], folder: "/data", seed: [{ value: "" }] },
      }),
    ).toEqual({ type: "choices", graph: "g", choices: { root: [{ value: "/kept", label: "/kept" }] } });
  });

  it("CON: from anyone but a host, without a graph, or with choices that are no map — no command", () => {
    expect(parseHostCommand({ source: "streamstudio", type: "choices", graph: "g", choices: {} })).toBeUndefined();
    expect(parseHostCommand({ target: "streamstudio", type: "choices", graph: "", choices: {} })).toBeUndefined();
    expect(parseHostCommand({ target: "streamstudio", type: "choices", graph: "g", choices: [["x"]] })).toBeUndefined();
    expect(parseHostCommand({ target: "streamstudio", type: "choices", graph: "g" })).toBeUndefined();
  });
});

describe("style — the host page's font, which the settings form takes", () => {
  it("takes a size in pixels and a family, each optional", () => {
    expect(parseHostCommand({ target: "streamstudio", type: "style", font_size_px: 13, font_family: "-apple-system, sans-serif" })).toEqual({
      type: "style",
      fontSizePx: 13,
      fontFamily: "-apple-system, sans-serif",
    });
    expect(parseHostCommand({ target: "streamstudio", type: "style", font_size_px: 13 })).toEqual({ type: "style", fontSizePx: 13 });
    expect(parseHostCommand({ target: "streamstudio", type: "style" })).toEqual({ type: "style" });
  });

  it("CON: a size that is no number of pixels a page reads at, or an empty family — no command", () => {
    expect(parseHostCommand({ target: "streamstudio", type: "style", font_size_px: "13px" })).toBeUndefined();
    expect(parseHostCommand({ target: "streamstudio", type: "style", font_size_px: 200 })).toBeUndefined();
    expect(parseHostCommand({ target: "streamstudio", type: "style", font_family: " " })).toBeUndefined();
    expect(parseHostCommand({ source: "streamstudio", type: "style", font_size_px: 13 })).toBeUndefined();
  });
});
