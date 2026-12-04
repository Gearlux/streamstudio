/**
 * The pure half of the page: the meet rule with the server's table, the handle-id convention and the
 * model → React Flow derivation. The DOM half is measured under playwright in `tests/test_canvas.py`.
 */
import { describe, expect, it } from "vitest";
import {
  WIRE_KINDS,
  byNameLabel,
  byNameTitle,
  compatible,
  handleId,
  modelToFlow,
  parseHandle,
  refLabel,
  refTitle,
  isValuesCard,
  requiredMark,
  socketType,
  type Model,
  type ModelNode,
} from "../model";

const node = (name: string, extra: Partial<ModelNode> = {}): ModelNode => ({
  name,
  class_path: `mod.${name}`,
  kind: "op",
  params: {},
  inputs: [],
  outputs: [],
  loc: "",
  source_file: "",
  note: "",
  alias_of: "",
  ...extra,
});

describe("compatible — document.py's _meets with the server's table", () => {
  const types = { Stream: ["Source"], integer: ["number"], Photo: ["Image"], Image: [] };
  it("identical types meet", () => expect(compatible("Image", "Image", types)).toBe(true));
  it("the wildcard meets everything, either side", () => {
    expect(compatible("*", "Label", types)).toBe(true);
    expect(compatible("Label", "*", types)).toBe(true);
  });
  it("a type meets its listed supertypes, not the other way round", () => {
    expect(compatible("Photo", "Image", types)).toBe(true);
    expect(compatible("Image", "Photo", types)).toBe(false);
    expect(compatible("Stream", "Source", types)).toBe(true);
    expect(compatible("Source", "Stream", types)).toBe(false);
  });
  it("two unrelated types do not meet", () => expect(compatible("Image", "Label", types)).toBe(false));
  it("a type the table does not know meets only itself and the wildcard", () => {
    expect(compatible("Spectrogram", "Image", {})).toBe(false);
    expect(compatible("Spectrogram", "Spectrogram", {})).toBe(true);
  });
});

describe("handles", () => {
  it("are `in:<socket>` / `out:<socket>` and parse back", () => {
    expect(handleId("in", "record")).toBe("in:record");
    expect(parseHandle("out:image")).toEqual({ kind: "out", socket: "image" });
    expect(parseHandle("in:ops[1]")).toEqual({ kind: "in", socket: "ops[1]" });
    expect(parseHandle("bogus")).toBeUndefined();
    expect(parseHandle(null)).toBeUndefined();
  });
  it("type an input, an output, or — for `in:` — a parameter (a bind: target)", () => {
    const n = node("gain", {
      inputs: [{ name: "image", type: "Image", required: true, doc: "", entry: "image" }],
      outputs: [{ name: "record", type: "Record", required: false, doc: "", entry: "" }],
      params: { gain: { name: "gain", type: "number", value: 2, default: 1, doc: "", schema: {}, spelled: true, required: false } },
    });
    expect(socketType(n, "in:image")).toBe("Image");
    expect(socketType(n, "out:record")).toBe("Record");
    expect(socketType(n, "in:gain")).toBe("number");
    expect(socketType(n, "out:gain")).toBeUndefined();
    expect(socketType(n, "in:nosuch")).toBeUndefined();
  });
});

describe("modelToFlow", () => {
  const model: Model = {
    nodes: [node("a"), node("stream.ops[1]")],
    wires: [{ source: "a", source_socket: "record", target: "stream.ops[1]", target_socket: "record", kind: "record", type: "Record" }],
    problems: [],
    outputs: [],
  };
  it("names the React Flow node by the document's node name and places it at the sidecar's position", () => {
    const { nodes } = modelToFlow(model, { a: [40, 40] });
    expect(nodes.map((n) => n.id)).toEqual(["a", "stream.ops[1]"]);
    expect(nodes[0].position).toEqual({ x: 40, y: 40 });
    expect(nodes[1].position).toEqual({ x: 0, y: 0 }); // no sidecar entry: the origin, never a crash
    expect(nodes[0].data.node).toBe(model.nodes[0]);
  });
  it("turns a wire into an edge between the two handles, classed by its kind", () => {
    const { edges } = modelToFlow(model, {});
    expect(edges).toHaveLength(1);
    expect(edges[0]).toMatchObject({
      source: "a",
      sourceHandle: "out:record",
      target: "stream.ops[1]",
      targetHandle: "in:record",
      className: "wire wire-record",
      data: { kind: "record", type: "Record" },
    });
  });
});

describe("a rooted graph's host card and root (the server's model, drawn as it is)", () => {
  /** The files graph a host workspace seeds, as `GET …/graphs/<name>` answers it — the two cards that matter here. */
  const files: Model = {
    nodes: [
      node("file_source", { kind: "source" }),
      node("contract", {
        kind: "contract",
        inputs: [
          { name: "stream", type: "Stream", required: true, doc: "", entry: "" },
          { name: "input", type: "Image", required: false, doc: "", entry: "input" },
          { name: "classes", type: "List[str]", required: false, doc: "", entry: "" },
        ],
      }),
      node("<host>", { kind: "host", class_path: "", outputs: [{ name: "files", type: "List[str]", required: false, doc: "", entry: "" }] }),
    ],
    wires: [{ source: "<host>", source_socket: "files", target: "file_source", target_socket: "files", kind: "host", type: "List[str]" }],
    problems: [],
    outputs: [],
  };

  it("the host wire is an edge classed wire-host, which the page draws dashed", () => {
    expect(WIRE_KINDS).toContain("host");
    const { edges } = modelToFlow(files, {});
    expect(edges[0]).toMatchObject({
      id: "wire:<host>.files->file_source.files",
      sourceHandle: "out:files",
      targetHandle: "in:files",
      className: "wire wire-host",
      data: { kind: "host", type: "List[str]" },
    });
  });

  it("an optional slot shows no required mark; a required one does", () => {
    const root = files.nodes[1];
    expect(root.inputs.map((socket) => [socket.name, requiredMark(socket)])).toEqual([
      ["stream", "*"],
      ["input", ""],
      ["classes", ""],
    ]);
  });
});

describe("a field read from a top-level key (`stop: !ref:limit`)", () => {
  const read = (value: unknown, ref = "limit") =>
    ({ name: "stop", type: "integer", value, default: null, doc: "", schema: {}, spelled: true, required: false, ref }) as never;

  it("shows the key and its value", () => {
    expect(refLabel(read(3))).toBe("limit = 3");
    expect(refLabel(read("train", "split_name"))).toBe("split_name = train");
    expect(refLabel(read(null))).toBe("limit = null");
    expect(refLabel(read(["a", "b"], "classes"))).toBe('classes = ["a","b"]');
  });

  it("says where the value is changed", () => {
    expect(refTitle(read(3))).toBe("set by the top-level key limit — change it in the text tab");
  });

  it("says a key of a values card is changed on that card", () => {
    expect(refTitle(read([], "standardize.only"))).toBe("set by standardize.only — change only on the standardize card");
  });
});

describe("a field a top-level key reaches by its name (`pattern: [...]` beside a file selection)", () => {
  const handed = (value: unknown, cards: string[] = []) =>
    ({
      name: "pattern",
      type: "object",
      value,
      default: "**/*",
      doc: "",
      schema: {},
      spelled: false,
      required: false,
      by_name: "pattern",
      by_name_cards: cards,
    }) as never;

  it("shows the value the run reads, or the cards wired in", () => {
    expect(byNameLabel(handed(["*.txt", "*.csv"]))).toBe('["*.txt","*.csv"]');
    expect(byNameLabel(handed("*.json"))).toBe("*.json");
    expect(byNameLabel(handed(""))).toBe('""');
    expect(byNameLabel(handed(null, ["sets[0]", "sets[1]"]))).toBe("← sets[0], sets[1]");
  });

  it("shows the keys it reads when the key is a reference (a scope's `sets: [!ref:folder]`)", () => {
    const read = { ...(handed([""]) as object), name: "sets", by_name: "sets", by_name_spelled: "[!ref:folder]" } as never;
    expect(byNameLabel(read)).toBe('[!ref:folder] = [""]');
    expect(byNameTitle(read)).toBe("handed by name from the top-level key sets: [!ref:folder] — change it in the text tab");
  });

  it("says the key reaches it and where it is changed", () => {
    expect(byNameTitle(handed([]))).toBe(
      "handed by name from the top-level key pattern — change it in the text tab",
    );
  });

  it("is a wire kind of its own, drawn with its own class", () => {
    expect(WIRE_KINDS).toContain("named");
  });
});

describe("a values card (a top-level mapping of plain values)", () => {
  it("is told by its kind", () => {
    expect(isValuesCard({ kind: "values" })).toBe(true);
    expect(isValuesCard({ kind: "value" })).toBe(false);
  });
});
