import { describe, expect, it } from "vitest";
import type { ScopedGraph } from "../api";
import { EMPTY_MODEL } from "../levels";
import type { Graph, ModelNode, Param } from "../model";
import {
  chainFor,
  escapeGoesTo,
  fullValue,
  changeSummary,
  drawnGraph,
  marksOf,
  nodeMark,
  paramLock,
  isDrawn,
  nodeBy,
  setBy,
  structureLocked,
  structureRefusal,
  splitMoves,
  viewFor,
  originOf,
  passedFor,
  readRemembered,
  rememberedText,
  scopeLabel,
  settingLine,
  startingScopes,
  toggled,
  undeclaredPassed,
  type Origin,
} from "../scopes";

const step = (over: Partial<Origin> = {}): Origin => ({
  from: "standardize",
  fromLevel: "",
  node: "runnable.steps[2]",
  title: "dataset_a",
  graph: "dataset_a",
  scopes: ["quick"],
  settings: { "runnable.workers": "auto" },
  ...over,
});

describe("the chain a config was opened through", () => {
  it("names the shown config's step only while that config is shown", () => {
    const chain = [step()];
    expect(originOf(chain, "dataset_a")?.node).toBe("runnable.steps[2]");
    expect(originOf(chain, "standardize")).toBeUndefined();
    expect(originOf([], "dataset_a")).toBeUndefined();
  });

  it("hands a run of the config the step's settings, and a run of any other graph none", () => {
    expect(passedFor([step()], "dataset_a")).toEqual({ "runnable.workers": "auto" });
    expect(passedFor([step()], "csv_to_mat")).toEqual({});
  });

  it("is kept while it ends at the shown graph and forgotten on any other", () => {
    const nested = [step(), step({ from: "dataset_a", graph: "inner" })];
    expect(chainFor(nested, "inner")).toEqual(nested);
    expect(chainFor(nested, "dataset_a")).toEqual([]);
    expect(chainFor([step()], "csv_to_mat")).toEqual([]);
  });
});

describe("what a tab keeps across a reload", () => {
  it("reads back the scopes and the chain it stored", () => {
    const kept = { scopesOf: { standardize: ["quick"], dataset_a: [] }, origins: [step()] };
    expect(readRemembered(rememberedText(kept))).toEqual(kept);
  });

  it("remembers nothing when nothing is stored or the text is not its own", () => {
    const nothing = { scopesOf: {}, origins: [] };
    expect(readRemembered(null)).toEqual(nothing);
    expect(readRemembered("not json")).toEqual(nothing);
    expect(readRemembered("[1, 2]")).toEqual(nothing);
  });

  it("forgets a graph's choice it cannot read, and a chain with one step it cannot read", () => {
    const text = JSON.stringify({
      scopesOf: { standardize: ["quick"], broken: "quick" },
      origins: [step(), { ...step(), settings: "workers=auto" }],
    });
    expect(readRemembered(text)).toEqual({ scopesOf: { standardize: ["quick"] }, origins: [] });
  });
});

describe("the scopes", () => {
  it("an opened config starts under those the step passes on that it declares", () => {
    expect(startingScopes(["quick"], ["quick", "smoke"])).toEqual(["quick"]);
    expect(startingScopes(["quick", "val"], ["smoke"])).toEqual([]);
    expect(undeclaredPassed(["quick", "val"], ["quick"])).toEqual(["val"]);
  });

  it("are ticked and unticked in the order the graph declares them", () => {
    expect(toggled(["val"], "smoke", true, ["smoke", "val"])).toEqual(["smoke", "val"]);
    expect(toggled(["smoke", "val"], "smoke", false, ["smoke", "val"])).toEqual(["val"]);
  });

  it("show on the chooser as none or joined", () => {
    expect(scopeLabel([])).toBe("none");
    expect(scopeLabel(["quick", "val"])).toBe("quick + val");
  });

  it("show a passed setting as the step spells it", () => {
    expect(settingLine("standard_folder", "/data/{class}")).toBe("standard_folder = /data/{class}");
    expect(settingLine("only", ["a", "b"])).toBe('only = ["a","b"]');
  });
});

const card = (name: string): ModelNode => ({ name }) as ModelNode;

const graph = {
  name: "standardize",
  model: { ...EMPTY_MODEL, nodes: [card("knobs"), card("runnable")] },
  positions: { knobs: [0, 0], runnable: [300, 0] },
} as unknown as Graph;

const read = (over: Partial<ScopedGraph> = {}): ScopedGraph => ({
  name: "standardize",
  scopes: ["quick"],
  passed: {},
  model: { ...EMPTY_MODEL, nodes: [card("knobs"), card("extra")] },
  positions: { knobs: [9, 9], extra: [600, 0] },
  form: {},
  problems: [],
  changes: { knobs: { new: false, params: { floor: { was: 180 }, added: {} } }, extra: { new: true, params: {} } },
  removed: ["runnable"],
  values: {},
  ...over,
});

describe("the graph drawn under a scope", () => {
  it("is the answer for that graph and exactly those scopes, never another's", () => {
    const answer = read();
    expect(viewFor(answer, "standardize", ["quick"])).toBe(answer);
    expect(viewFor(answer, "standardize", ["quick", "val"])).toBeNull();
    expect(viewFor(answer, "standardize", [])).toBeNull();
    expect(viewFor(answer, "render", ["quick"])).toBeNull();
    expect(viewFor(null, "standardize", ["quick"])).toBeNull();
  });

  it("is the graph itself without one", () => {
    expect(drawnGraph(graph, null)).toBe(graph);
  });

  it("keeps the graph's own places, and a move of a card only the scope draws", () => {
    const shown = drawnGraph(graph, read(), { extra: [610, 5], knobs: [1, 1] });
    expect(shown.model.nodes.map((node) => node.name)).toEqual(["knobs", "extra"]);
    expect(shown.positions).toEqual({ knobs: [0, 0], extra: [610, 5] });
  });

  it("saves only the places of the graph's own cards", () => {
    expect(splitMoves({ knobs: [1, 2], extra: [3, 4] }, graph)).toEqual({ saved: { knobs: [1, 2] }, own: { extra: [3, 4] } });
  });

  it("marks what the scope sets and writes, and locks it", () => {
    const marks = marksOf(read());
    expect([nodeMark(marks, "knobs"), nodeMark(marks, "extra"), nodeMark(marks, "runnable")]).toEqual(["changed", "new", ""]);
    expect(setBy(marks, "knobs", "floor")).toBe("scope");
    expect(paramLock(marks, "knobs", "floor")).toBe(
      "knobs.floor is set by the scope quick (without it: 180) — choose scope: none to edit the graph",
    );
    expect(paramLock(marks, "knobs", "added")).toBe("knobs.added is set by the scope quick — choose scope: none to edit the graph");
    expect(paramLock(marks, "extra", "anything")).toBe("extra is written by the scope quick — choose scope: none to edit the graph");
    expect(paramLock(marks, "knobs", "untouched")).toBe("");
    expect(paramLock(null, "knobs", "floor")).toBe("");
  });

  it("says what differs in a line", () => {
    expect(changeSummary(read())).toBe("2 values set · 1 card written · 1 card left out (runnable)");
    expect(changeSummary(read({ changes: {}, removed: [] }))).toBe("changes nothing in this graph");
    expect(changeSummary(read({ changes: {}, removed: [], values: { max_files: 20 } }))).toBe("sets no value a card shows");
  });
});

describe("the graph drawn with a step's settings", () => {
  const passed = { "knobs.floor": 90 };
  const handed = (over: Partial<ScopedGraph> = {}): ScopedGraph =>
    read({ scopes: [], passed, removed: [], changes: { knobs: { new: false, params: { floor: { was: 180, step: true } } } }, ...over });

  it("is the answer for exactly those settings, with or without a scope", () => {
    const answer = handed();
    expect(isDrawn([], passed)).toBe(true);
    expect(isDrawn([], {})).toBe(false);
    expect(viewFor(answer, "standardize", [], passed)).toBe(answer);
    expect(viewFor(answer, "standardize", [], { "knobs.floor": 91 })).toBeNull();
    expect(viewFor(answer, "standardize", [], {})).toBeNull();
    expect(viewFor(read(), "standardize", ["quick"], passed)).toBeNull();
  });

  it("marks what the step sets as the step's, and locks it in words", () => {
    const marks = marksOf(handed(), "dataset_a of standardize");
    expect([setBy(marks, "knobs", "floor"), nodeBy(marks, "knobs"), nodeMark(marks, "knobs")]).toEqual(["step", "step", "changed"]);
    expect(paramLock(marks, "knobs", "floor")).toBe(
      "knobs.floor is set by the step dataset_a of standardize (without it: 180) — a run from here uses the step's; choose without the step to edit the file's own",
    );
    expect(paramLock(marks, "knobs", "untouched")).toBe("");
  });

  it("is a scope's card when the scope marks one of its values too", () => {
    const both = handed({ scopes: ["quick"], changes: { knobs: { new: false, params: { floor: { step: true }, top: { was: 1 } } } } });
    expect(nodeBy(marksOf(both), "knobs")).toBe("scope");
    expect(changeSummary(both)).toBe("1 value set · 1 value set by the step");
  });

  it("leaves cards and wires the graph's own unless the settings write or leave out a card", () => {
    expect(structureLocked([], handed())).toBe(false);
    expect(structureLocked(["quick"], handed())).toBe(true);
    expect(structureLocked([], handed({ removed: ["runnable"] }))).toBe(true);
    expect(structureLocked([], handed({ changes: { extra: { new: true, step: true, params: {} } } }))).toBe(true);
    expect(structureRefusal("a.yaml", [])).toBe(
      "a.yaml: the step's settings write or leave out cards here — choose without the step to add, remove, rename or wire cards",
    );
    expect(changeSummary(handed({ changes: {} }))).toBe("sets no value a card shows");
  });
});

describe("Escape", () => {
  it("goes up a subgraph first, then back to the step a config was opened from", () => {
    expect(escapeGoesTo("prep", true)).toBe("level");
    expect(escapeGoesTo("", true)).toBe("origin");
    expect(escapeGoesTo("", false)).toBe("nowhere");
  });
});

describe("a value a read-only row cuts off", () => {
  const param = (over: Partial<Param>): Param => ({
    name: "root",
    type: "string",
    value: "",
    default: "",
    doc: "",
    schema: {},
    spelled: true,
    required: false,
    ...over,
  });
  const long = "/data/collections/first/2026/exports";

  it("is shown in full: a text as it is, anything else as JSON, a value read from a key with its key", () => {
    expect(fullValue("locked", param({ value: long }))).toBe(long);
    expect(fullValue("locked", param({ value: ["*.partial", "*.backup"] }))).toBe('["*.partial","*.backup"]');
    expect(fullValue("locked", param({ value: long, ref: "folder" }))).toBe(`folder = ${long}`);
    expect(fullValue("locked", param({ value: long, by_name: "root" }))).toBe(long);
  });

  it("has no box where the row shows it whole, or can be edited", () => {
    expect(fullValue("locked", param({ value: "*.wav" }))).toBe("");
    expect(fullValue("locked", param({ value: 12 }))).toBe("");
    expect(fullValue("", param({ value: long }))).toBe("");
  });
});
