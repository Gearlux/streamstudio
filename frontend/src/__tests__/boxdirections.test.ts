/**
 * Which way a box runs, the pure half (user request 2026-12-03: "Build it now" to a right-click on a box's title bar
 * choosing left to right or top to bottom): the layout of a box turned downwards — the holder's column at the left,
 * every further column a row under the one before it, the cards written inside a head beside it — the sides its wires
 * take, the place a member dragged up or down asks for, and the sidecar patch with its undo. The DOM half is
 * `tests/test_canvas.py::TestBoxDirections`.
 */
import { describe, expect, it } from "vitest";
import { ACROSS, DOWNWARDS, commonDirection, directionPatch, patchDirections } from "../directions";
import type { Size } from "../groups";
import { Timeline } from "../history";
import { handleId, modelToFlow, type CanvasNode, type Model, type ModelNode, type Socket, type Wire } from "../model";
import {
  SEQ_BESIDE,
  SEQ_DOWN_GAP,
  SEQ_GAP,
  SEQ_HEAD,
  SEQ_PAD,
  SEQ_STACK,
  boxFaces,
  dropIndex,
  groupDrop,
  placeBox,
  sequenceNodeId,
  sequencePlans,
  withSequences,
} from "../sequences";

const socket = (name: string, type: string): Socket => ({ name, type, required: false, doc: "", entry: "" });

const card = (name: string, inputs: string[] = [], outputs: string[] = []): ModelNode => ({
  name,
  class_path: "recordstream.workflow.Require",
  kind: "runnable",
  params: {},
  inputs: inputs.map((each) => socket(each, "object")),
  outputs: outputs.map((each) => socket(each, "object")),
  loc: "",
  source_file: "",
  note: "",
  alias_of: "",
});

const wire = (source: string, source_socket: string, target: string, target_socket: string, kind: Wire["kind"]): Wire => ({
  source,
  source_socket,
  target,
  target_socket,
  kind,
  type: "object",
});

const model = (nodes: ModelNode[], wires: Wire[], extra: Partial<Model>): Model =>
  ({ nodes, wires, problems: [], outputs: [], ...extra }) as Model;

const STEPS = ["run.steps[0]", "run.steps[1]", "run.steps[2]"];

/** `run`, a sequence of three steps; the first with a condition that holds a condition of its own. */
function workflow(): Model {
  const nodes = [
    card("run", ["steps[0]", "steps[1]", "steps[2]"]),
    card(STEPS[0], ["condition"]),
    card(`${STEPS[0]}.condition`, ["inner"], ["object"]),
    card(`${STEPS[0]}.condition.inner`, [], ["object"]),
    card(STEPS[1], ["condition"]),
    card(`${STEPS[1]}.condition`, [], ["object"]),
    card(STEPS[2]),
    card("other", [], ["object"]),
  ];
  const wires = [
    wire(`${STEPS[0]}.condition.inner`, "object", `${STEPS[0]}.condition`, "inner", "ref"),
    wire(`${STEPS[0]}.condition`, "object", STEPS[0], "condition", "ref"),
    wire(`${STEPS[1]}.condition`, "object", STEPS[1], "condition", "ref"),
    wire("other", "object", STEPS[2], "condition", "ref"),
    wire(STEPS[0], "then", STEPS[1], "after", "then"),
    wire(STEPS[1], "then", STEPS[2], "after", "then"),
  ];
  return model(nodes, wires, { sequences: [{ holder: "run", slot: "steps", members: STEPS }] });
}

const SIZE: Size = { width: 200, height: 100 };
const sizeOf = (): Size => SIZE;
const at = (placed: ReturnType<typeof placeBox>, name: string) => placed.cards.find((each) => each.name === name)?.at;

describe("a box turned to run top to bottom", () => {
  const down = { run: DOWNWARDS };

  it("keeps the holder at the left and stacks the steps in one column, the cards inside a step beside it", () => {
    const [plan] = sequencePlans(workflow(), down);
    const placed = placeBox(plan, sizeOf);
    const top = SEQ_HEAD + SEQ_PAD;
    const chain = SEQ_PAD + SIZE.width + SEQ_GAP;
    const besideIt = chain + SIZE.width + SEQ_BESIDE;
    expect(at(placed, "run")).toEqual({ x: SEQ_PAD, y: top });
    expect(at(placed, STEPS[0])).toEqual({ x: chain, y: top });
    expect(at(placed, `${STEPS[0]}.condition`)).toEqual({ x: besideIt, y: top });
    // a card inside that card: one place further right
    expect(at(placed, `${STEPS[0]}.condition.inner`)).toEqual({ x: besideIt + SIZE.width + SEQ_BESIDE, y: top });
    const second = top + SIZE.height + SEQ_DOWN_GAP;
    expect(at(placed, STEPS[1])).toEqual({ x: chain, y: second });
    expect(at(placed, `${STEPS[1]}.condition`)).toEqual({ x: besideIt, y: second });
    expect(at(placed, STEPS[2])).toEqual({ x: chain, y: second + SIZE.height + SEQ_DOWN_GAP });
    expect(placed.size).toEqual({
      width: besideIt + 2 * SIZE.width + SEQ_BESIDE + SEQ_PAD,
      height: second + SIZE.height + SEQ_DOWN_GAP + SIZE.height + SEQ_PAD,
    });
  });

  it("leaves a row the room of the tallest stack beside it", () => {
    const view = model(
      [card("run", ["steps[0]", "steps[1]"]), card(STEPS[0]), card(`${STEPS[0]}.a`), card(`${STEPS[0]}.b`), card(STEPS[1])],
      [],
      { sequences: [{ holder: "run", slot: "steps", members: STEPS.slice(0, 2) }] },
    );
    const placed = placeBox(sequencePlans(view, down)[0], sizeOf);
    const top = SEQ_HEAD + SEQ_PAD;
    expect(at(placed, `${STEPS[0]}.b`)?.y).toBe(top + SIZE.height + SEQ_STACK);
    expect(at(placed, STEPS[1])?.y).toBe(top + 2 * SIZE.height + SEQ_STACK + SEQ_DOWN_GAP);
  });

  it("keeps a card beside its step however wide the box of another step is", () => {
    const inner = [`${STEPS[1]}.steps[0]`, `${STEPS[1]}.steps[1]`];
    const view = model(
      [card("run"), card(STEPS[0]), card(`${STEPS[0]}.condition`), card(STEPS[1]), ...inner.map((name) => card(name))],
      [],
      {
        sequences: [
          { holder: "run", slot: "steps", members: STEPS.slice(0, 2) },
          { holder: STEPS[1], slot: "steps", members: inner },
        ],
      },
    );
    const placed = placeBox(sequencePlans(view, down)[0], sizeOf);
    const chain = SEQ_PAD + SIZE.width + SEQ_GAP;
    expect(at(placed, `${STEPS[0]}.condition`)?.x).toBe(chain + SIZE.width + SEQ_BESIDE);
    // the member's box, across, is far wider than a card — and the outer box holds it
    const nested = placed.boxes[0];
    expect(nested.placed.size.width).toBeGreaterThan(2 * SIZE.width);
    expect(placed.size.width).toBe(chain + nested.placed.size.width + SEQ_PAD);
  });

  it("keeps the room of an empty sequence's first step, as left to right", () => {
    const view = model([card("run")], [], { sequences: [{ holder: "run", slot: "steps", members: [] }] });
    expect(placeBox(sequencePlans(view, down)[0], sizeOf).size).toEqual(placeBox(sequencePlans(view)[0], sizeOf).size);
  });

  it("tells its box and cards which way it runs", () => {
    const view = workflow();
    const drawn = withSequences(modelToFlow(view, { run: [0, 0] }).nodes, view, {}, down);
    expect(drawn.boxes[0].data.down).toBe(true);
    expect(drawn.placed.every((node) => node.data.boxDown)).toBe(true);
    const across = withSequences(modelToFlow(view, { run: [0, 0] }).nodes, view, {});
    expect(across.boxes[0].data.down).toBeUndefined();
    expect(across.placed.some((node) => node.data.boxDown)).toBe(false);
  });

  it("asks for a member's place by height", () => {
    const view = workflow();
    const drawn = withSequences(modelToFlow(view, { run: [0, 0] }).nodes, view, {}, down);
    const nodes: CanvasNode[] = [...drawn.boxes, ...drawn.placed];
    const y = (name: string) => nodes.find((node) => node.id === name)!.position.y;
    const x = nodes.find((node) => node.id === STEPS[0])!.position.x;
    expect(dropIndex(view, nodes, STEPS[0], { x, y: y(STEPS[2]) + 10 })).toBe(2);
    expect(dropIndex(view, nodes, STEPS[2], { x, y: y(STEPS[0]) - 10 })).toBe(0);
    // dragged sideways only: its own place
    expect(dropIndex(view, nodes, STEPS[1], { x: x + 900, y: y(STEPS[1]) })).toBe(1);
    expect(nodes[0].id).toBe(sequenceNodeId("run"));
  });

  it("asks for the place of steps dragged together by height", () => {
    const view = workflow();
    const drawn = withSequences(modelToFlow(view, { run: [0, 0] }).nodes, view, {}, down);
    const nodes: CanvasNode[] = [...drawn.boxes, ...drawn.placed];
    const at = (name: string) => nodes.find((node) => node.id === name)!.position;
    const below = at(STEPS[2]).y + 200;
    const moved = new Map([
      [STEPS[0], { x: at(STEPS[0]).x, y: below }],
      [STEPS[1], { x: at(STEPS[1]).x, y: below + 200 }],
    ]);
    expect(groupDrop(view, nodes, moved)?.index).toBe(1);
    // dragged sideways only: the place they already have
    const aside = new Map([STEPS[0], STEPS[1]].map((name) => [name, { x: at(name).x + 900, y: at(name).y }]));
    expect(groupDrop(view, nodes, aside)?.index).toBe(0);
  });

  it("turns the wires from the cards beside a step: out on their left, in on the step's right", () => {
    const view = workflow();
    const faces = boxFaces(modelToFlow(view, {}).edges, view, down);
    expect(faces.get(`${STEPS[0]}.condition`)).toEqual({ [handleId("out", "object")]: "left", [handleId("in", "inner")]: "right" });
    expect(faces.get(STEPS[0])).toEqual({ [handleId("in", "condition")]: "right" });
    // a card outside the box hands its value in from the left, as ever
    expect(faces.get("other")).toBeUndefined();
    expect(faces.get(STEPS[2])).toBeUndefined();
    expect(boxFaces(modelToFlow(view, {}).edges, view, {}).size).toBe(0);
  });

  it("runs a stream box's records out of a card's bottom into the next one's top", () => {
    const ops = ["run.stream.ops[0]", "run.stream.ops[1]"];
    const view = model(
      [
        card("run", ["stream"]),
        card("run.stream", ["source"]),
        card("run.stream.source", [], ["record"]),
        card(ops[0], ["record"], ["record"]),
        card(ops[1], ["record"], ["record"]),
      ],
      [wire("run.stream.source", "record", ops[0], "record", "feed"), wire(ops[0], "record", ops[1], "record", "record")],
      { streams: [{ holder: "run", stream: "run.stream", source: "run.stream.source", sink: null, slot: "ops", members: ops }] },
    );
    const faces = boxFaces(modelToFlow(view, {}).edges, view, down);
    expect(faces.get("run.stream.source")).toEqual({ [handleId("out", "record")]: "bottom" });
    expect(faces.get(ops[0])).toEqual({ [handleId("in", "record")]: "top", [handleId("out", "record")]: "bottom" });
    expect(faces.get(ops[1])).toEqual({ [handleId("in", "record")]: "top" });
    const placed = placeBox(sequencePlans(view, down)[0], sizeOf);
    const column = ["run.stream.source", ...ops].map((name) => at(placed, name)!);
    expect(new Set(column.map((each) => each.x)).size).toBe(1);
    expect(column[0].y).toBeLessThan(column[1].y);
    expect(column[1].y).toBeLessThan(column[2].y);
    // the Stream's card stays under its runnable's
    expect(at(placed, "run.stream")).toEqual({ x: SEQ_PAD, y: SEQ_HEAD + SEQ_PAD + SIZE.height + SEQ_STACK });
  });
});

describe("the sidecar's directions", () => {
  it("holds only the turned boxes", () => {
    const patch = directionPatch({ a: DOWNWARDS }, ["a", "b"], DOWNWARDS);
    expect(patch).toEqual({ b: DOWNWARDS });
    expect(patchDirections({ a: DOWNWARDS }, patch)).toEqual({ a: DOWNWARDS, b: DOWNWARDS });
    expect(directionPatch({ a: DOWNWARDS }, ["a", "b"], ACROSS)).toEqual({ a: null });
    expect(patchDirections({ a: DOWNWARDS }, { a: null })).toEqual({});
    expect(commonDirection({}, ["a"])).toBe(ACROSS);
    expect(commonDirection({ a: DOWNWARDS }, ["a", "b"])).toBe("mixed");
  });

  it("follows a rename in the page's undo", () => {
    const timeline = new Timeline();
    timeline.record({ kind: "directions", before: { run: null }, after: { run: DOWNWARDS } });
    timeline.rekey("run", "main");
    expect(timeline.nextUndo()).toEqual({ kind: "directions", before: { main: null }, after: { main: DOWNWARDS } });
  });
});
