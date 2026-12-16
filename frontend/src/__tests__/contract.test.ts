/** The two cards of a contract written as `takes` / `gives` (`contract.ts`): their sections and the lines a person sets. */
import { describe, expect, it } from "vitest";
import type { AppForm } from "../api";
import { isSideCard, rowOwner, rowParam, sideSubtitle, startsSection } from "../contract";
import type { ContractRow, Model, ModelNode, Param } from "../model";
import { settingsSections } from "../settings";

const param = (name: string, value: Param["value"], type = "string"): Param => ({
  name, type, value, default: value, doc: "", schema: { type }, spelled: false, required: false,
});
const node = (name: string, over: Partial<ModelNode> = {}): ModelNode => ({
  name, class_path: "", kind: "op", params: {}, inputs: [], outputs: [], loc: "", source_file: "", note: "", alias_of: "", ...over,
});
const row = (over: Partial<ContractRow>): ContractRow => ({
  name: "", section: "parameters", node: "", param: "", value: null, schema: {}, ...over,
});

const FLAG = node("stream.ops[0]", { class_path: "curator.ops.FlagOutliers", params: { method: param("method", "iforest") } });
const METHOD = row({ name: "method", section: "method · outliers", node: FLAG.name, param: "method" });
const BATCH = row({ name: "batch_size", param: "batch_size", value: 8, schema: { type: "integer" } });
const TAKES = node("<host>", { kind: "host", side: "takes", rows: [METHOD, BATCH] });
const GIVES = node("contract", { kind: "contract", side: "gives", params: { name: param("name", "outliers") } });

describe("the two cards", () => {
  it("are told by their side, and say where what they take comes from", () => {
    expect([TAKES, GIVES, node("contract", { kind: "contract" })].map(isSideCard)).toEqual([true, true, false]);
    expect(sideSubtitle(TAKES, null)).toBe("from the app that runs the graph");
    expect(sideSubtitle(TAKES, { name: "annotaide" })).toBe("from annotaide");
    expect(sideSubtitle(GIVES, null)).toBe("outliers");
  });

  it("start a section where the title changes", () => {
    const lines = [{ section: "dataset" }, { section: "dataset" }, { section: "sink" }, {}];
    expect(lines.map((_line, index) => startsSection(lines, index))).toEqual([true, false, true, false]);
  });
});

describe("a line a person sets", () => {
  it("names its step, or the class of a card with no name of its own", () => {
    expect(rowOwner(METHOD, FLAG)).toBe("FlagOutliers");
    expect(rowOwner(row({ node: "ofdm" }), node("ofdm"))).toBe("ofdm");
    expect(rowOwner(BATCH, undefined)).toBe("");
  });

  it("shows its card's own parameter, a top-level value as the row carries it, and nothing for a plain name", () => {
    expect(rowParam(METHOD, FLAG)).toBe(FLAG.params.method);
    expect(rowParam(BATCH, undefined)).toMatchObject({ name: "batch_size", type: "integer", value: 8 });
    expect(rowParam(row({ name: "val/map_50", section: "metrics" }), undefined)).toBeUndefined();
  });
});

describe("the settings tab of a graph that says what it takes", () => {
  const MAP = node("stream.ops[1]", { class_path: "curator.ops.ProjectEmbeddings", params: { method: param("method", "umap"), n: param("n", 2) } });
  const rows = [
    METHOD,
    row({ name: "contamination", section: "method · outliers", node: FLAG.name, param: "contamination" }),
    row({ name: "n", section: "method · outliers", node: MAP.name, param: "n" }),
    row({ name: "method", section: "method · map", node: MAP.name, param: "method" }),
    row({ name: "width", node: FLAG.name, param: "width" }),
    BATCH,
  ];
  const flag = { ...FLAG, params: { ...FLAG.params, contamination: param("contamination", 0.1), width: param("width", 1) } };
  const model: Model = { nodes: [{ ...TAKES, rows }, flag, MAP], wires: [], problems: [], outputs: [] };
  const app = {
    declared: true, graph: "editable", problems: [], form: {},
    fields: rows.map((each) => ({ node: each.node, param: each.param, loc: "" })),
  } as unknown as AppForm;
  const sections = settingsSections(model, {}, app, "app");

  it("gives each method a section with its own parameters, whichever nodes hold them", () => {
    expect(sections.map((section) => [section.title, section.fields.map((field) => `${field.node.name}.${field.name}`)])).toEqual([
      ["method · outliers", ["stream.ops[0].method", "stream.ops[0].contamination", "stream.ops[1].n"]],
      ["method · map", ["stream.ops[1].method"]],
      [undefined, ["stream.ops[0].width"]],
      [undefined, ["<host>.batch_size"]],
    ]);
  });

  it("keeps the other parameters by node, a top-level value set with no node's name", () => {
    expect(sections.map((section) => section.top)).toEqual([false, false, false, true]);
    expect(sections[3].fields[0].param).toMatchObject({ name: "batch_size", value: 8 });
  });
});
