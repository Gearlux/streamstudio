/**
 * Stream boxes, the pure half: a Stream (the server's `Model.streams`) drawn as ONE box the way its records flow — the
 * runnable holding it first with the Stream's card under it, then the source, each op in list order and the sink —
 * and the wires that only say what holds what (each op into `ops[…]`, the source into `source`, the Stream and the sink
 * into the runnable) left out, with the sockets only they use. The user's request 2026-12-03: "something similar for a
 * stream … it seems weird for a runnable to have the sink as an input since it consumes the records".
 *
 * The model is the shape `streamstudio/document.py` derives (probed 2026-12-03 with `Document.open(...).model`) for
 *
 *     runnable: !class:recordstream.processing.DatasetProcessor
 *       stream: !class:recordstream.core.stream.Stream
 *         source: !class:recordstream.sources.files.FilesSource {root: /data/captures}
 *         ops: [Scale, Threshold, DropField]   # one `- !class:…` line each
 *       sink: !class:recordstream.storage.hdf5.HDF5Sink {path: out.h5}
 *
 * — 7 nodes and 10 wires: `ref` source → stream.source, three `list` ops → stream.ops[i], two `record` wires along the
 * ops, `ref` stream → runnable.stream and sink → runnable.sink, and the two `feed` wires (source → first op, last op →
 * sink). Before this change the canvas drew the first 8, and the sink ended as an input of the runnable.
 */
import { describe, expect, it } from "vitest";
import type { CanvasEdge, CanvasNode, GenericNode, Model, ModelNode, NodeKind, Socket, StreamList, Wire } from "../model";
import { modelToFlow } from "../model";
import { boxShape, dropIndex, placedCards, sequenceNodeId, sequencePlans, sequencesOf, unlisted, withSequences } from "../sequences";

const socket = (name: string, type: string): Socket => ({ name, type, required: false, doc: "", entry: "" });

const card = (name: string, cls: string, kind: NodeKind, inputs: [string, string][], outputs: [string, string][]): ModelNode => ({
  name,
  class_path: cls,
  kind,
  params: {},
  inputs: inputs.map(([socketName, type]) => socket(socketName, type)),
  outputs: outputs.map(([socketName, type]) => socket(socketName, type)),
  loc: "",
  source_file: "",
  note: "",
  alias_of: "",
});

const wire = (source: string, source_socket: string, target: string, target_socket: string, kind: Wire["kind"], type: string): Wire => ({
  source,
  source_socket,
  target,
  target_socket,
  kind,
  type,
});

const OPS = ["runnable.stream.ops[0]", "runnable.stream.ops[1]", "runnable.stream.ops[2]"];
const SOURCE = "runnable.stream.source";
const SINK = "runnable.sink";

/** The DatasetProcessor graph above; `holder` is the runnable unless the stream stands alone (`stream`). */
function processor(): Model {
  const nodes: ModelNode[] = [
    card("runnable", "recordstream.processing.DatasetProcessor", "runnable", [["stream", "Stream"], ["sink", "Sink"]], [["runnable", "object"]]),
    card("runnable.stream", "recordstream.core.stream.Stream", "engine", [["source", "Source"], ["ops[0]", "Op"], ["ops[1]", "Op"], ["ops[2]", "Op"]], [["stream", "Stream"]]),
    card(SOURCE, "recordstream.sources.files.FilesSource", "source", [], [["stream", "Source"], ["record", "Record"]]),
    card(`${SOURCE}.selection`, "recordstream.sources.selection.FileSelection", "value", [], [["object", "object"]]),
    ...OPS.map((name) => card(name, "recordstream.ops.numpy.Scale", "op", [["record", "Record"]], [["record", "Record"], ["op", "Op"]])),
    card(SINK, "recordstream.storage.hdf5.HDF5Sink", "sink", [["record", "Record"]], [["sink", "Sink"]]),
  ];
  const wires: Wire[] = [
    wire(`${SOURCE}.selection`, "object", SOURCE, "selection", "ref", "object"),
    wire(SOURCE, "stream", "runnable.stream", "source", "ref", "Source"),
    ...OPS.map((name, index) => wire(name, "op", "runnable.stream", `ops[${index}]`, "list", "Op")),
    wire(OPS[0], "record", OPS[1], "record", "record", "Record"),
    wire(OPS[1], "record", OPS[2], "record", "record", "Record"),
    wire("runnable.stream", "stream", "runnable", "stream", "ref", "Stream"),
    wire(SINK, "sink", "runnable", "sink", "ref", "Sink"),
    wire(SOURCE, "record", OPS[0], "record", "feed", "Record"),
    wire(OPS[2], "record", SINK, "record", "feed", "Record"),
  ];
  const streams: StreamList[] = [{ holder: "runnable", stream: "runnable.stream", slot: "ops", members: OPS, source: SOURCE, sink: SINK }];
  return { nodes, wires, problems: [], outputs: [], streams };
}

const edgesOf = (view: Model): CanvasEdge[] => modelToFlow(view, {}).edges;
const ends = (edge: CanvasEdge): string => `${edge.source}.${edge.sourceHandle} -> ${edge.target}.${edge.targetHandle}`;

describe("a stream is a box the way its records flow", () => {
  it("lays out the runnable (the Stream's card under it), the source, the ops in list order, and the sink", () => {
    const [plan] = sequencePlans(processor());
    expect(plan.list.stream).toBe("runnable.stream");
    expect(plan.columns.map((column) => column.node)).toEqual(["runnable", SOURCE, ...OPS, SINK]);
    expect(plan.columns[0].cards).toEqual(["runnable.stream"]);
    // a card written in the source goes under the source, as one written in a sequence's member goes under it
    expect(plan.columns[1].cards).toEqual([`${SOURCE}.selection`]);
  });

  it("titles the box by its holder and how many ops it runs, and badges each op by its place", () => {
    const view = processor();
    const { boxes, placed, free } = withSequences(modelToFlow(view, { runnable: [100, 200] }).nodes, view, {});
    expect(boxes.map((box) => [box.id, box.data.title])).toEqual([[sequenceNodeId("runnable"), "runnable · DatasetProcessor · 3 ops"]]);
    expect(free).toEqual([]);
    const ops = placed.filter((node): node is GenericNode => OPS.includes(node.id));
    expect(ops.map((node) => [node.data.step, node.data.stepWord])).toEqual([
      [0, "op"],
      [1, "op"],
      [2, "op"],
    ]);
    // the holder's own inputs are not a list the box holds: nothing on it is hidden by a slot
    expect(placed.find((node) => node.id === "runnable")?.data.sequenceSlot).toBeUndefined();
    // only the runnable's place is the sidecar's; the rest is placed by the box
    expect(placedCards(view)).toEqual({ placed: new Set(["runnable", "runnable.stream", SOURCE, `${SOURCE}.selection`, ...OPS, SINK]), outer: new Set(["runnable"]) });
  });

  it("does not draw the wires that only say what holds what, nor the sockets only they use", () => {
    const view = processor();
    const shape = boxShape(edgesOf(view), view);
    expect(shape.edges.map(ends)).toEqual([
      `${SOURCE}.selection.out:object -> ${SOURCE}.in:selection`,
      `${OPS[0]}.out:record -> ${OPS[1]}.in:record`,
      `${OPS[1]}.out:record -> ${OPS[2]}.in:record`,
      `${SOURCE}.out:record -> ${OPS[0]}.in:record`,
      `${OPS[2]}.out:record -> ${SINK}.in:record`,
    ]);
    expect(Object.fromEntries(shape.hidden)).toEqual({
      [SOURCE]: ["out:stream"],
      // the Stream's `source` row stays: its set… button replaces the source
      "runnable.stream": ["in:ops[0]", "in:ops[1]", "in:ops[2]", "out:stream"],
      [OPS[0]]: ["out:op"],
      [OPS[1]]: ["out:op"],
      [OPS[2]]: ["out:op"],
      runnable: ["in:stream", "in:sink"],
      [SINK]: ["out:sink"],
    });
  });

  it("keeps a socket another drawn wire still uses", () => {
    const view = processor();
    // the Stream also read by a card outside the box: its `stream` output stays
    view.nodes.push(card("probe", "x.Probe", "value", [["stream", "Stream"]], []));
    view.wires.push(wire("runnable.stream", "stream", "probe", "stream", "ref", "Stream"));
    const shape = boxShape(edgesOf(view), view);
    expect(shape.hidden.get("runnable.stream")).toEqual(["in:ops[0]", "in:ops[1]", "in:ops[2]"]);
    expect(shape.edges.some((edge) => edge.target === "probe")).toBe(true);
  });

  it("asks for an op's place by the other ops' columns — the source and the sink are no places", () => {
    const view = processor();
    const at = (x: number) => ({ id: "", position: { x, y: 0 }, measured: { width: 100, height: 50 } });
    const nodes = [
      { ...at(100), id: SOURCE },
      { ...at(300), id: OPS[0] },
      { ...at(500), id: OPS[1] },
      { ...at(700), id: OPS[2] },
      { ...at(900), id: SINK },
    ] as unknown as CanvasNode[];
    // ops[2] dropped between the source and ops[0]: the first place
    expect(dropIndex(view, nodes, OPS[2], { x: 200, y: 0 })).toBe(0);
    // ops[0] dropped past the sink: the last place
    expect(dropIndex(view, nodes, OPS[0], { x: 1000, y: 0 })).toBe(2);
  });

  it("is the stream's own box when no runnable holds it — the Stream first, no sink", () => {
    const view = processor();
    view.streams = [{ holder: "runnable.stream", stream: "runnable.stream", slot: "ops", members: OPS, source: SOURCE, sink: null }];
    const [plan] = sequencePlans(view);
    expect(plan.columns.map((column) => column.node)).toEqual(["runnable.stream", SOURCE, ...OPS]);
    expect(plan.columns[0].cards).toEqual([]);
  });

  it("hides the op sockets of a Stream that is its own box, as of one a runnable holds", () => {
    const view = processor();
    view.streams = [{ holder: "runnable.stream", stream: "runnable.stream", slot: "ops", members: OPS, source: SOURCE, sink: null }];
    // what the canvas hands `boxShape`: the stream's own list wires are still there for it to leave out
    const listed = unlisted(edgesOf(view), view);
    expect(listed.filter((edge) => edge.data?.kind === "list")).toHaveLength(3);
    const shape = boxShape(listed, view);
    expect(shape.hidden.get("runnable.stream")).toEqual(["in:ops[0]", "in:ops[1]", "in:ops[2]"]);
    expect(shape.edges.some((edge) => edge.data?.kind === "list")).toBe(false);
  });

  it("leaves out a sequence's list wires before the stream boxes are shaped", () => {
    const view = processor();
    view.streams = [];
    view.sequences = [{ holder: "runnable.stream", slot: "ops", members: OPS }];
    expect(unlisted(edgesOf(view), view).some((edge) => edge.data?.kind === "list")).toBe(false);
  });

  it("is a box in a sequence's column when a step of the sequence holds it, and left out when it is written inside one", () => {
    const view = processor();
    const rename = (name: string): string => name.replace(/^runnable/, "workflow.steps[0]");
    view.nodes = [
      card("workflow", "recordstream.workflow.Sequence", "runnable", [["steps[0]", "object"]], []),
      ...view.nodes.map((each) => ({ ...each, name: rename(each.name) })),
    ];
    view.wires = view.wires.map((each) => ({ ...each, source: rename(each.source), target: rename(each.target) }));
    view.sequences = [{ holder: "workflow", slot: "steps", members: ["workflow.steps[0]"] }];
    view.streams = (view.streams ?? []).map((each) => ({
      ...each,
      holder: rename(each.holder),
      stream: rename(each.stream),
      members: each.members.map(rename),
      source: each.source && rename(each.source),
      sink: each.sink && rename(each.sink),
    }));
    const [outer] = sequencePlans(view);
    expect(outer.columns[1].box?.columns.map((column) => column.node)).toEqual(["workflow.steps[0]", rename(SOURCE), ...OPS.map(rename), rename(SINK)]);
    // the same stream box held by a card written INSIDE the step (not the step itself) stays that step's card
    view.streams = (view.streams ?? []).map((each) => ({ ...each, holder: "workflow.steps[0].inner" }));
    expect(sequencesOf(view).map((list) => list.holder)).toEqual(["workflow"]);
  });
});
