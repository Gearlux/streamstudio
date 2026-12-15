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

it("a top-level value is a field of the settings tab, set with no node's name", () => {
  const model: Model = { nodes: [TAKES, FLAG], wires: [], problems: [], outputs: [] };
  const app = {
    declared: true, graph: "editable", problems: [], form: {},
    fields: [{ node: FLAG.name, param: "method", loc: "" }, { node: "", param: "batch_size", loc: "" }],
  } as unknown as AppForm;
  const sections = settingsSections(model, {}, app, "app");
  expect(sections.map((section) => [section.top ?? false, section.fields.map((field) => field.name)])).toEqual([
    [false, ["method"]],
    [true, ["batch_size"]],
  ]);
});
