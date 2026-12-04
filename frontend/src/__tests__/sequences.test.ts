/**
 * Sequences, the pure half: a runnable's list of runnables (a `Sequence`'s `steps`, the server's `Model.sequences`)
 * drawn as ONE box — the holder's card first, then each member left to right, the cards written inside a member below
 * it, a member that holds a sequence of its own a box in the box — and a member dragged inside its box asking for a
 * place in the list. The DOM half (the drag, the move answer, Ctrl+Z) was exercised on a served editor.
 *
 * The models are the shape `streamstudio/document.py` derives for (probed 2026-12-03 with `Document.open(...).model`):
 *
 *     runnable: !class:recordstream.workflow.Sequence
 *       steps:
 *         - !class:recordstream.workflow.Require          # runnable.steps[0]
 *           condition: !class:recordstream.workflow.EnvSet {name: HOME}   # runnable.steps[0].condition
 *         - …                                             # runnable.steps[1], runnable.steps[2]
 *
 * — the holder carries an `object` input per member (`steps[0]` …), each member wired into it by a `list` wire, and
 * consecutive members are joined by a `then` wire (`then` output → `after` input, type `Run`).
 */
import { describe, expect, it } from "vitest";
import type { Size } from "../groups";
import type { CanvasEdge, CanvasNode, GenericNode, Model, ModelNode, SequenceList, Socket, Wire } from "../model";
import { addedMember, insertTarget, opLists } from "../oplists";
import {
  HOLDER_OFFSET,
  SEQ_EMPTY,
  SEQ_GAP,
  SEQ_HEAD,
  SEQ_PAD,
  SEQ_STACK,
  dropIndex,
  groupDrop,
  reorders,
  outerHolders,
  placeBox,
  placedCards,
  sequenceNodeId,
  sequencePlans,
  thenEdges,
  withSequences,
} from "../sequences";

const socket = (name: string, type: string): Socket => ({ name, type, required: false, doc: "", entry: "" });

const node = (name: string, cls: string, inputs: [string, string][] = [], params: Record<string, string> = {}): ModelNode => ({
  name,
  class_path: `recordstream.workflow.${cls}`,
  kind: "runnable",
  params: Object.fromEntries(
    Object.entries(params).map(([key, value]) => [
      key,
      { name: key, type: "string", value, default: "", doc: "", schema: {}, spelled: true, required: false },
    ]),
  ),
  inputs: inputs.map(([socketName, type]) => socket(socketName, type)),
  outputs: [],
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

/** A sequence `holder` of `count` Require members, each with a condition card written inside it. */
function sequence(holder: string, count: number, cls = "Sequence", params: Record<string, string> = {}): { nodes: ModelNode[]; wires: Wire[]; list: SequenceList } {
  const members = Array.from({ length: count }, (_, index) => `${holder}.steps[${index}]`);
  const nodes: ModelNode[] = [
    node(holder, cls, members.map((_, index) => [`steps[${index}]`, "object"]), params),
    ...members.flatMap((member) => [node(member, "Require"), node(`${member}.condition`, "EnvSet")]),
  ];
  const wires: Wire[] = [
    ...members.map((member, index) => wire(member, "runnable", holder, `steps[${index}]`, "list", "object")),
    ...members.map((member) => wire(`${member}.condition`, "object", member, "condition", "ref", "object")),
    ...members.slice(1).map((member, index) => wire(members[index], "then", member, "after", "then", "Run")),
  ];
  return { nodes, wires, list: { holder, slot: "steps", members } };
}

/** `runnable` holding three steps, and a card `other` that is no part of it. */
function workflow(): Model {
  const flat = sequence("runnable", 3, "Sequence", { title: "standardize" });
  return {
    nodes: [...flat.nodes, node("other", "RunConfig")],
    wires: flat.wires,
    problems: [],
    outputs: [],
    sequences: [flat.list],
  };
}

/** `runnable` holding a Require and an inner Sequence (`runnable.steps[1]`) of two Require. */
function nested(): Model {
  const inner = sequence("runnable.steps[1]", 2, "Sequence", { name: "inner" });
  const outerMembers = ["runnable.steps[0]", "runnable.steps[1]"];
  return {
    nodes: [
      node("runnable", "Sequence", [
        ["steps[0]", "object"],
        ["steps[1]", "object"],
      ]),
      node("runnable.steps[0]", "Require"),
      node("runnable.steps[0].condition", "EnvSet"),
      ...inner.nodes,
    ],
    wires: [
      wire("runnable.steps[0]", "runnable", "runnable", "steps[0]", "list", "object"),
      wire("runnable.steps[1]", "runnable", "runnable", "steps[1]", "list", "object"),
      wire("runnable.steps[0]", "then", "runnable.steps[1]", "after", "then", "Run"),
      ...inner.wires,
    ],
    problems: [],
    outputs: [],
    // the server lists the inner sequence first
    sequences: [inner.list, { holder: "runnable", slot: "steps", members: outerMembers }],
  };
}

const generic = (view: Model, at: Record<string, { x: number; y: number }> = {}): GenericNode[] =>
  view.nodes.map((each) => ({ id: each.name, type: "generic", position: at[each.name] ?? { x: 0, y: 0 }, data: { node: each } }));

const SIZE: Size = { width: 200, height: 100 };
const sizes = (view: Model): Record<string, Size> => Object.fromEntries(view.nodes.map((each) => [each.name, SIZE]));

describe("the plan of a box", () => {
  it("puts the holder first, then each member in list order, each with the cards written inside it", () => {
    const plans = sequencePlans(workflow());
    expect(plans).toHaveLength(1);
    expect(plans[0].columns.map((column) => [column.node, column.cards])).toEqual([
      ["runnable", []],
      ["runnable.steps[0]", ["runnable.steps[0].condition"]],
      ["runnable.steps[1]", ["runnable.steps[1].condition"]],
      ["runnable.steps[2]", ["runnable.steps[2].condition"]],
    ]);
  });

  it("makes a member that holds a sequence a box in its column, and only the outer sequence a plan", () => {
    const plans = sequencePlans(nested());
    expect(plans.map((plan) => plan.list.holder)).toEqual(["runnable"]);
    const column = plans[0].columns[2];
    expect(column.node).toBe("runnable.steps[1]");
    expect(column.box?.columns.map((each) => each.node)).toEqual([
      "runnable.steps[1]",
      "runnable.steps[1].steps[0]",
      "runnable.steps[1].steps[1]",
    ]);
    expect(column.box?.columns[1].cards).toEqual(["runnable.steps[1].steps[0].condition"]);
  });

  it("is none on a level without sequences (or a server without them)", () => {
    const view = { ...workflow(), sequences: undefined };
    expect(sequencePlans(view)).toEqual([]);
    expect(withSequences(generic(view), view, {}).free).toHaveLength(view.nodes.length);
  });

  it("names every card it places, and the outer holder of each — what Arrange moves as one block", () => {
    const view = nested();
    const { placed, outer } = placedCards(view);
    expect([...outer]).toEqual(["runnable"]);
    expect(placed).toEqual(new Set(view.nodes.map((each) => each.name)));
    const holders = outerHolders(view);
    expect(holders.get("runnable.steps[1].steps[1].condition")).toBe("runnable");
    expect(holders.get("runnable")).toBe("runnable");
  });
});

describe("placing a box", () => {
  it("lines the heads up left to right, a then-wire's run apart, and stacks a member's cards below it", () => {
    const placed = placeBox(sequencePlans(workflow())[0], () => SIZE);
    const at = Object.fromEntries(placed.cards.map((card) => [card.name, card.at]));
    const top = SEQ_HEAD + SEQ_PAD;
    expect(at["runnable"]).toEqual({ x: SEQ_PAD, y: top });
    expect(at["runnable.steps[0]"]).toEqual({ x: SEQ_PAD + SIZE.width + SEQ_GAP, y: top });
    expect(at["runnable.steps[2]"].x).toBe(SEQ_PAD + 3 * (SIZE.width + SEQ_GAP));
    expect(at["runnable.steps[0].condition"]).toEqual({ x: at["runnable.steps[0]"].x, y: top + SIZE.height + SEQ_STACK });
    expect(placed.size).toEqual({
      width: SEQ_PAD + 4 * SIZE.width + 3 * SEQ_GAP + SEQ_PAD,
      height: top + 2 * SIZE.height + SEQ_STACK + SEQ_PAD,
    });
  });
});

describe("drawing the boxes", () => {
  it("puts the box where its holder's card was placed, every card in it relative to it, the rest left free", () => {
    const view = workflow();
    const { boxes, placed, free } = withSequences(generic(view, { runnable: { x: 500, y: 300 } }), view, sizes(view));
    expect(boxes.map((box) => box.id)).toEqual([sequenceNodeId("runnable")]);
    expect(boxes[0].position).toEqual({ x: 500 - HOLDER_OFFSET.x, y: 300 - HOLDER_OFFSET.y });
    expect(boxes[0].data.title).toBe("standardize · Sequence · 3 steps");
    expect(free.map((each) => each.id)).toEqual(["other"]);
    expect(placed.every((each) => each.parentId === sequenceNodeId("runnable"))).toBe(true);
    const holder = placed.find((each) => each.id === "runnable");
    expect(holder?.position).toEqual(HOLDER_OFFSET); // the holder stays where the sidecar put it
    expect(holder?.data.sequenceSlot).toBe("steps");
    expect(placed.filter((each) => each.data.step !== undefined).map((each) => [each.id, each.data.step])).toEqual([
      ["runnable.steps[0]", 0],
      ["runnable.steps[1]", 1],
      ["runnable.steps[2]", 2],
    ]);
  });

  it("lists a box before the box inside it, the inner box a child of the outer, its holder numbered in the outer list", () => {
    const view = nested();
    const { boxes, placed } = withSequences(generic(view), view, sizes(view));
    expect(boxes.map((box) => [box.id, box.parentId, box.data.member])).toEqual([
      [sequenceNodeId("runnable"), undefined, undefined],
      [sequenceNodeId("runnable.steps[1]"), sequenceNodeId("runnable"), true],
    ]);
    expect(boxes[1].data.title).toBe("inner · Sequence · 2 steps");
    const innerHolder = placed.find((each) => each.id === "runnable.steps[1]");
    expect(innerHolder?.parentId).toBe(sequenceNodeId("runnable.steps[1]"));
    expect(innerHolder?.data.step).toBe(1);
    expect(placed.find((each) => each.id === "runnable.steps[1].steps[0]")?.data.step).toBe(0);
  });
});

describe("the then wires", () => {
  const edges = (view: Model): CanvasEdge[] =>
    view.wires.map((each) => ({
      id: `${each.source}->${each.target}`,
      source: each.source,
      target: each.target,
      data: { kind: each.kind, type: each.type },
    }));

  it("run to the box of a member that holds a sequence, keeping the wire's own ends, and are never selected", () => {
    const drawn = thenEdges(edges(nested()), nested());
    const outer = drawn.find((edge) => edge.id === "runnable.steps[0]->runnable.steps[1]");
    expect(outer?.target).toBe(sequenceNodeId("runnable.steps[1]"));
    expect(outer?.data?.ends).toEqual({ source: "runnable.steps[0]", target: "runnable.steps[1]" });
    expect(outer?.selectable).toBe(false);
    const inner = drawn.find((edge) => edge.id === "runnable.steps[1].steps[0]->runnable.steps[1].steps[1]");
    expect([inner?.source, inner?.target, inner?.data?.ends]).toEqual(["runnable.steps[1].steps[0]", "runnable.steps[1].steps[1]", undefined]);
  });

  it("leave every other wire as it was", () => {
    const view = workflow();
    const list = edges(view).filter((edge) => edge.data?.kind === "list");
    expect(thenEdges(list, view)).toEqual(list);
  });
});

describe("a member dropped in its box", () => {
  const placedNodes = (view: Model): CanvasNode[] => {
    const { boxes, placed } = withSequences(generic(view), view, sizes(view));
    return [...boxes, ...placed];
  };

  it("asks for the place counted by the other members whose centre is left of its own", () => {
    const view = workflow();
    const nodes = placedNodes(view);
    const x = (name: string): number => nodes.find((each) => each.id === name)?.position.x ?? NaN;
    expect(dropIndex(view, nodes, "runnable.steps[0]", { x: x("runnable.steps[2]") + 10, y: 0 })).toBe(2);
    expect(dropIndex(view, nodes, "runnable.steps[2]", { x: x("runnable.steps[0]") - 10, y: 0 })).toBe(0);
    expect(dropIndex(view, nodes, "runnable.steps[1]", { x: x("runnable.steps[1]"), y: 0 })).toBe(1);
  });

  it("measures a member that holds a sequence by its box, and is undefined for a card that is no member", () => {
    const view = nested();
    const nodes = placedNodes(view);
    expect(dropIndex(view, nodes, "runnable.steps[1]", { x: -1000, y: 0 })).toBe(0);
    expect(dropIndex(view, nodes, "runnable.steps[0]", { x: 10_000, y: 0 })).toBe(1);
    expect(dropIndex(view, nodes, "runnable", { x: 0, y: 0 })).toBeUndefined();
    expect(dropIndex(view, nodes, "runnable.steps[0].condition", { x: 0, y: 0 })).toBeUndefined();
  });
});

describe("adding to a sequence", () => {
  it("lists a sequence as a list, so a runnable added with a member selected goes after it", () => {
    const view = workflow();
    expect(opLists(view)).toEqual([
      { name: "runnable.steps", holder: "runnable", slot: "steps", members: view.sequences?.[0].members, items: 3 },
    ]);
    expect(insertTarget(view, "", "graph", "runnable.steps[1]")).toEqual({ kind: "after", node: "runnable.steps[1]" });
  });
});

describe("a sequence with no step yet", () => {
  /** `runnable: !class:…Sequence {}` — the server lists it with no member; the holder has no `steps[i]` input. */
  function empty(): Model {
    return {
      nodes: [node("runnable", "Sequence"), node("other", "RunConfig")],
      wires: [],
      problems: [],
      outputs: [],
      sequences: [{ holder: "runnable", slot: "steps", members: [] }],
    };
  }

  it("is a box holding its holder, with the room of the first step right of it", () => {
    const view = empty();
    const { boxes, placed, free } = withSequences(generic(view), view, sizes(view));
    expect(boxes.map((box) => [box.id, box.data.title])).toEqual([[sequenceNodeId("runnable"), "runnable · Sequence · no steps yet"]]);
    expect(placed.map((each) => each.id)).toEqual(["runnable"]);
    expect(free.map((each) => each.id)).toEqual(["other"]);
    expect(placeBox(sequencePlans(view)[0], () => SIZE).size.width).toBe(SEQ_PAD + SIZE.width + SEQ_GAP + SEQ_EMPTY + SEQ_PAD);
  });

  it("takes a runnable added with its holder selected, or with nothing selected, as its first step", () => {
    const view = empty();
    expect(opLists(view)).toEqual([{ name: "runnable.steps", holder: "runnable", slot: "steps", members: [], items: 0 }]);
    expect(insertTarget(view, "", "graph", "runnable")).toEqual({ kind: "end", list: "runnable.steps" });
    expect(insertTarget(view, "", "graph", undefined)).toEqual({ kind: "end", list: "runnable.steps" });
    expect(addedMember(view, { kind: "end", list: "runnable.steps" })).toBe("runnable.steps[0]");
  });
});

describe("members dragged together", () => {
  const placedNodes = (view: Model): CanvasNode[] => {
    const { boxes, placed } = withSequences(generic(view), view, sizes(view));
    return [...boxes, ...placed];
  };
  const x = (nodes: CanvasNode[], name: string): number => nodes.find((each) => each.id === name)?.position.x ?? NaN;

  it("go side by side, in list order, where the middle of them lands", () => {
    const view = workflow();
    const nodes = placedNodes(view);
    // steps[0] and steps[2] dragged right by the same amount, their middle right of steps[1]
    const shift = x(nodes, "runnable.steps[2]") - x(nodes, "runnable.steps[1]") + 10;
    const dragged = new Map([
      ["runnable.steps[2]", { x: x(nodes, "runnable.steps[2]") + shift, y: 0 }],
      ["runnable.steps[0]", { x: x(nodes, "runnable.steps[0]") + shift, y: 0 }],
    ]);
    const drop = groupDrop(view, nodes, dragged);
    expect(drop?.members).toEqual(["runnable.steps[0]", "runnable.steps[2]"]);
    expect(drop?.index).toBe(1);
    expect(drop && reorders(drop.list, drop.members, drop.index)).toBe(true);
  });

  it("left where they are reorder nothing", () => {
    const view = workflow();
    const nodes = placedNodes(view);
    const dragged = new Map([
      ["runnable.steps[0]", { x: x(nodes, "runnable.steps[0]"), y: 0 }],
      ["runnable.steps[1]", { x: x(nodes, "runnable.steps[1]"), y: 0 }],
    ]);
    const drop = groupDrop(view, nodes, dragged);
    expect(drop?.index).toBe(0);
    expect(drop && reorders(drop.list, drop.members, drop.index)).toBe(false);
  });

  it("of two lists, or none, ask for no place", () => {
    const view = nested();
    const nodes = placedNodes(view);
    const across = new Map([
      ["runnable.steps[0]", { x: 0, y: 0 }],
      ["runnable.steps[1].steps[0]", { x: 0, y: 0 }],
    ]);
    expect(groupDrop(view, nodes, across)).toBeUndefined();
    expect(groupDrop(view, nodes, new Map([["runnable.steps[0].condition", { x: 0, y: 0 }]]))).toBeUndefined();
  });
});
