/** The node tab's dump of the selected nodes (`nodetext.ts`) — every parameter, its default marked, the wires in. */
import { describe, expect, it } from "vitest";
import { levelHolding, nodeTabText, nodeText, paramNote, selectionText, shortLoc, yamlValue } from "../nodetext";
import type { Model, ModelNode, Param, Wire } from "../model";

const param = (name: string, value: Param["value"], extra: Partial<Param> = {}): Param => ({
  name,
  type: "number",
  value,
  default: null,
  doc: "",
  schema: {},
  spelled: true,
  required: false,
  ...extra,
});

const node = (name: string, params: Param[], extra: Partial<ModelNode> = {}): ModelNode => ({
  name,
  class_path: "recordstream.ops.Threshold",
  kind: "op",
  params: Object.fromEntries(params.map((p) => [p.name, p])),
  inputs: [],
  outputs: [],
  loc: "demo.yaml:14:7",
  source_file: "",
  note: "",
  alias_of: "",
  ...extra,
});

const wire = (source: string, target: string, kind: Wire["kind"], target_socket = "record"): Wire => ({
  source,
  source_socket: "record",
  target,
  target_socket,
  kind,
  type: "Record",
});

describe("yamlValue", () => {
  it("writes a plain text bare and quotes a text YAML would read as something else", () => {
    expect(yamlValue("grey")).toBe("grey");
    expect(yamlValue("")).toBe('""');
    expect(yamlValue("true")).toBe('"true"');
    expect(yamlValue("a: b")).toBe('"a: b"');
    expect(yamlValue("12")).toBe('"12"');
  });

  it("writes numbers, null, lists and maps in flow style", () => {
    expect(yamlValue(0.4)).toBe("0.4");
    expect(yamlValue(false)).toBe("false");
    expect(yamlValue(null)).toBe("null");
    expect(yamlValue([1, "cat"])).toBe("[1, cat]");
    expect(yamlValue({ lr: 0.1, name: "x y" })).toBe("{lr: 0.1, name: x y}");
  });
});

describe("shortLoc", () => {
  it("names the file by its name alone and keeps the line and column", () => {
    expect(shortLoc("/home/me/graphs/demo.yaml:4:11")).toBe("demo.yaml:4:11");
    expect(shortLoc("demo.yaml:4:11")).toBe("demo.yaml:4:11");
  });
});

describe("paramNote", () => {
  it("says nothing of a value the document spells, and marks a default, a missing required value and a !ref:", () => {
    expect(paramNote(param("level", 0.4))).toBe("");
    expect(paramNote(param("invert", false, { spelled: false }))).toBe("default");
    expect(paramNote(param("path", null, { spelled: false, required: true }))).toBe("required, not set");
    expect(paramNote(param("stop", 3, { ref: "limit" }))).toBe("!ref:limit");
  });
});

describe("nodeText", () => {
  it("dumps every parameter, the defaults marked in one column, and the wires into the node", () => {
    const op = node("stream.ops[1]", [param("level", 0.4), param("invert", false, { spelled: false })]);
    const level: Model = {
      nodes: [op],
      wires: [wire("stream.ops[0]", "stream.ops[1]", "record"), wire("stream.ops[1]", "stream.ops[2]", "record")],
      problems: [],
      outputs: [],
    };
    expect(nodeText(op, level)).toBe(
      [
        "# stream.ops[1] — op · demo.yaml:14:7",
        '"stream.ops[1]": !class:recordstream.ops.Threshold',
        "  level: 0.4",
        "  invert: false                   # default",
        "  # wired in",
        "  record: ← stream.ops[0].record  # record wire",
      ].join("\n"),
    );
  });

  it("leaves out the wires that only order a sequence or join a stream box", () => {
    const op = node("b", []);
    const level: Model = { nodes: [op], wires: [wire("a", "b", "then"), wire("a", "b", "feed")], problems: [], outputs: [] };
    expect(nodeText(op, level)).not.toContain("wired in");
    expect(nodeText(op, level)).toContain("# no parameters");
  });
});

describe("selectionText", () => {
  it("finds a node inside a subgraph and reads its wires from that level", () => {
    const inner = node("prep/grey", [param("mode", "L")]);
    const model: Model = {
      nodes: [node("prep", [], { kind: "subgraph" })],
      wires: [],
      problems: [],
      outputs: [],
      inside: { prep: { nodes: [inner], wires: [wire("prep/<in>", "prep/grey", "record")], problems: [], outputs: [] } },
    };
    expect(levelHolding(model, "prep/grey")?.nodes[0].name).toBe("prep/grey");
    expect(selectionText(model, ["prep/grey"])).toContain("record: ← prep/<in>.record");
  });

  it("is blank for nothing selected or a name the model does not hold, and separates two nodes by a blank line", () => {
    const model: Model = { nodes: [node("a", []), node("b", [])], wires: [], problems: [], outputs: [] };
    expect(selectionText(model, [])).toBe("");
    expect(selectionText(model, ["gone"])).toBe("");
    expect(selectionText(model, ["a", "b"]).split("\n\n")).toHaveLength(2);
  });
});

describe("nodeTabText", () => {
  const op = node("stream.ops[1]", [param("level", 0.4), param("invert", false, { spelled: false })]);
  const model: Model = { nodes: [op, node("<host>", [], { kind: "host", loc: "" })], wires: [], problems: [], outputs: [] };
  const delivered = "stream.ops[1]: !class:recordstream.ops.numpy.Threshold\n  level: 0.4\n  invert: false  # default\n";

  it("shows the server's reading under the node's heading", () => {
    expect(nodeTabText(model, ["stream.ops[1]"], { texts: { "stream.ops[1]": delivered }, problem: "" })).toBe(
      `# stream.ops[1] — op · demo.yaml:14:7\n${delivered.trimEnd()}`,
    );
  });

  it("shows the drawing's dump while no answer is in, and says why when the server has no text", () => {
    expect(nodeTabText(model, ["stream.ops[1]"], undefined)).toBe(nodeText(op, model));
    const unsettled = nodeTabText(model, ["stream.ops[1]"], { texts: { "stream.ops[1]": null }, problem: "graph.yaml:3:1: no key x" });
    expect(unsettled.split("\n").slice(0, 3)).toEqual([
      "# stream.ops[1] — op · demo.yaml:14:7",
      "# not resolved: graph.yaml:3:1: no key x",
      '"stream.ops[1]": !class:recordstream.ops.Threshold',
    ]);
    const host = nodeTabText(model, ["<host>"], { texts: { "<host>": null }, problem: "" });
    expect(host.split("\n")[1]).toBe("# as the graph writes it: a run is handed no object of this name");
  });
});
