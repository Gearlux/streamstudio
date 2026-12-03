/**
 * A turned box keeps its corner and takes another shape: taller turned top to bottom, wider turned back. What it would
 * now cover moves out of its way in the same gesture (`clearance.clearTurned`) — the cards the person placed, another
 * box, a group — and everything beyond them moves the same distance, so the drawing keeps its arrangement. The DOM half
 * is `tests/test_canvas.py::TestBoxDirections`.
 */
import { describe, expect, it } from "vitest";
import { CLEAR_GAP, clearTurned } from "../clearance";
import { DOWNWARDS } from "../directions";
import { groupNodeId, type Group, type Size } from "../groups";
import { Timeline } from "../history";
import type { CanvasNode, GenericNode, Model, ModelNode } from "../model";
import { HOLDER_OFFSET, placeBox, sequenceNodeId, sequencePlans } from "../sequences";

const SIZE: Size = { width: 200, height: 100 };

const card = (name: string): ModelNode => ({
  name,
  class_path: "recordstream.workflow.Require",
  kind: "runnable",
  params: {},
  inputs: [],
  outputs: [],
  loc: "",
  source_file: "",
  note: "",
  alias_of: "",
});

const STEPS = ["run.steps[0]", "run.steps[1]", "run.steps[2]"];

/** `run`, a sequence of three steps, and the free cards `others`. */
const view = (others: string[]): Model =>
  ({
    nodes: [card("run"), ...STEPS.map(card), ...others.map(card)],
    wires: [],
    problems: [],
    outputs: [],
    sequences: [{ holder: "run", slot: "steps", members: STEPS }],
  }) as unknown as Model;

const generic = (name: string, x: number, y: number, parentId?: string): GenericNode =>
  ({
    id: name,
    type: "generic",
    position: { x, y },
    ...(parentId ? { parentId } : {}),
    measured: SIZE,
    data: { node: card(name) },
  }) as GenericNode;

/** The level as the canvas draws it: the box with its corner at (0, 0), its cards inside, `free` where they are. */
function drawn(model: Model, free: GenericNode[], extra: CanvasNode[] = []): CanvasNode[] {
  const [plan] = sequencePlans(model);
  const placed = placeBox(plan, () => SIZE);
  const id = sequenceNodeId("run");
  const box = { id, type: "sequence", position: { x: 0, y: 0 }, ...placed.size, data: { list: plan.list, title: "" } };
  const inside = placed.cards.map((each) => generic(each.name, each.at.x, each.at.y, id));
  return [box as CanvasNode, ...inside, ...free, ...extra];
}

/** The box's size across and turned, with every card 200 × 100. */
function sizes(model: Model): { across: Size; down: Size } {
  return {
    across: placeBox(sequencePlans(model)[0], () => SIZE).size,
    down: placeBox(sequencePlans(model, { run: DOWNWARDS })[0], () => SIZE).size,
  };
}

describe("a box turned to run top to bottom", () => {
  it("moves a card it would now cover down, out of its way, and the card under that one with it", () => {
    const model = view(["below", "under"]);
    const { across, down } = sizes(model);
    expect(down.height).toBeGreaterThan(across.height);
    const belowY = across.height + 40; // clear of the box across, covered once it is turned
    const nodes = drawn(model, [generic("below", 30, belowY), generic("under", 30, belowY + 200)]);
    const moves = clearTurned(nodes, model, {}, { run: DOWNWARDS });
    const by = down.height + CLEAR_GAP - belowY;
    expect(moves.positions).toEqual({ below: [30, belowY + by], under: [30, belowY + 200 + by] });
    expect(moves.groups).toEqual({});
  });

  it("leaves a card it does not cover where it is — beside the box, or one it covered already", () => {
    const model = view(["aside", "inside"]);
    const { across } = sizes(model);
    const nodes = drawn(model, [generic("aside", across.width + 300, across.height + 40), generic("inside", 30, 50)]);
    expect(clearTurned(nodes, model, {}, { run: DOWNWARDS }).positions).toEqual({});
  });

  it("moves nothing when the box turns no other way", () => {
    const model = view(["below"]);
    const nodes = drawn(model, [generic("below", 30, sizes(model).across.height + 40)]);
    expect(clearTurned(nodes, model, { run: DOWNWARDS }, { run: DOWNWARDS }).positions).toEqual({});
  });

  it("moves another box by its holder, and a group by its members — and a group a person sized by its bounds", () => {
    const model = {
      ...view(["loose", "boxed"]),
      nodes: [...view(["loose", "boxed"]).nodes, card("other"), card("other.steps[0]")],
      sequences: [
        { holder: "run", slot: "steps", members: STEPS },
        { holder: "other", slot: "steps", members: ["other.steps[0]"] },
      ],
    } as unknown as Model;
    const { across, down } = sizes(view([]));
    const y = across.height + 40;
    const otherPlan = sequencePlans(model)[1];
    const otherPlaced = placeBox(otherPlan, () => SIZE);
    const otherBox = {
      id: sequenceNodeId("other"),
      type: "sequence",
      position: { x: 0, y },
      ...otherPlaced.size,
      data: { list: otherPlan.list, title: "" },
    } as CanvasNode;
    const otherCards = otherPlaced.cards.map((each) => generic(each.name, each.at.x, each.at.y, sequenceNodeId("other")));
    // a group a person sized, under the turned box's width; its member drawn inside it
    const sized: Group = { id: "g", title: "g", color: "#3b82f6", nodes: ["boxed"], bounds: [300, y + 10, 400, 300] };
    const groupBox = {
      id: groupNodeId("g"),
      type: "group",
      position: { x: 300, y: y + 10 },
      width: 400,
      height: 300,
      data: { group: sized, members: ["boxed"] },
    } as CanvasNode;
    // `loose` lies beside the box, above everything it covers: it stays
    const nodes = drawn(model, [generic("loose", 1400, 10)], [otherBox, ...otherCards, groupBox, generic("boxed", 24, 56, groupNodeId("g"))]);
    const moves = clearTurned(nodes, model, {}, { run: DOWNWARDS });
    const by = down.height + CLEAR_GAP - y;
    expect(moves.positions).toEqual({
      other: [HOLDER_OFFSET.x, y + HOLDER_OFFSET.y + by],
      boxed: [324, y + 66 + by],
    });
    expect(moves.groups).toEqual({ g: [300, y + 10 + by, 400, 300] });
  });
});

describe("a box turned back to run left to right", () => {
  it("moves a card it would now cover to the right, and the card beyond it with it", () => {
    const model = view(["right", "further"]);
    const { across, down } = sizes(model);
    expect(across.width).toBeGreaterThan(down.width);
    const x = down.width + 40;
    const nodes = drawn(model, [generic("right", x, 60), generic("further", x + 300, 60)]);
    const moves = clearTurned(nodes, model, { run: DOWNWARDS }, {});
    const by = across.width + CLEAR_GAP - x;
    expect(moves.positions).toEqual({ right: [x + by, 60], further: [x + 300 + by, 60] });
  });
});

describe("the turn's undo entry", () => {
  it("follows a rename of a card the turn moved", () => {
    const timeline = new Timeline();
    const layout = (y: number) => ({ positions: { below: [30, y] as [number, number] }, groups: [] });
    timeline.record({ kind: "directions", before: { run: null }, after: { run: DOWNWARDS }, moved: { before: layout(222), after: layout(600) } });
    timeline.rekey("below", "lower");
    expect(timeline.nextUndo()).toEqual({
      kind: "directions",
      before: { run: null },
      after: { run: DOWNWARDS },
      moved: { before: { positions: { lower: [30, 222] }, groups: [] }, after: { positions: { lower: [30, 600] }, groups: [] } },
    });
  });
});
