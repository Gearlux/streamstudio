/**
 * Sequences: a runnable's list of runnables, run in list order (a `Sequence`'s `steps`, the server's `RunnableList`),
 * drawn as ONE BOX — the holder's card first, then each member in list order, left to right, joined by `then` wires as
 * a Stream's ops are joined by their record wires. The order IS the picture, so the canvas places everything in a box
 * itself, never from the sidecar: the sidecar keeps only where the box is (the place of its holder's card), and a
 * member dragged to another place in its box is MOVED there in the list (`POST …/steps/move`), not left where it fell.
 *
 *     ┌ runnable · Sequence ────────────────────────────────────────────────┐
 *     │ [runnable]   [steps[0]] ─then→ [steps[1]] ─then→ [steps[2]] → …     │
 *     │              [  .condition ]   [  .condition ]                      │
 *     └─────────────────────────────────────────────────────────────────────┘
 *
 * A COLUMN is one member and the cards written inside it (`runnable.steps[0].condition`, below it); the first column is
 * the holder with the cards written inside IT that are no member. A member that is itself a sequence's holder is a box
 * of its own in its column (a `Sequence` of a `Sequence`). Each box is a React Flow node (`sequence`) and every card
 * in it a child (`parentId`), positioned RELATIVE to its box — so dragging a box by its title moves it whole.
 *
 * A STREAM is drawn the same way (`Model.streams`, the server's `StreamBox`): the box is its holder's — the runnable that
 * holds it (a `DatasetProcessor`), else the stream itself — and its columns run the way the records do: the holder's
 * card with the Stream's card under it, then the source, each op in list order, and the sink, joined by the op chain's
 * `record` wires and the box's `feed` wires. An op is moved by dragging it, as a sequence's member is.
 *
 *     ┌ runnable · DatasetProcessor · 3 ops ─────────────────────────────────────────────┐
 *     │ [runnable]   [source] ─feed→ [ops[0]] ─record→ [ops[1]] ─record→ [ops[2]] ─feed→ [sink] │
 *     │ [stream  ]                                                                        │
 *     └──────────────────────────────────────────────────────────────────────────────────┘
 *
 * The wires that only say what holds what — the ops into the Stream's `ops[…]`, the source into its `source`, the Stream
 * and the sink into the runnable — are the box itself, so they are not drawn, nor are the sockets only they use
 * (`boxShape`).
 *
 * Nothing here is invented: the lists, their holders and members are the server's (`Model.sequences`,
 * `Model.streams`); a card belongs to the column of the longest member or holder name it is written under
 * (`runnable.steps[1].condition` → `runnable.steps[1]`), the node-name scheme of the document.
 */
import type { Size, XY } from "./groups";
import { parseHandle, type CanvasEdge, type CanvasNode, type GenericNode, type Model, type SequenceList, type SequenceNode, type StreamList } from "./model";

/** Room around a box's columns, in canvas pixels. */
export const SEQ_PAD = 24;
/** Room above the columns for the box's title bar. */
export const SEQ_HEAD = 34;
/** Room between two columns: the `then` wire's run. */
export const SEQ_GAP = 90;
/** Room between a member and each card written inside it. */
export const SEQ_STACK = 24;
/** Room a box with no step yet keeps right of its holder: where the first step goes, and the hint saying how. */
export const SEQ_EMPTY = 220;
/** A card's size until React Flow has measured it (the card's min-width, a typical height). */
const ASSUMED: Size = { width: 240, height: 120 };

/** The React Flow id of a sequence's box — prefixed so it can never collide with a document node name. */
export const sequenceNodeId = (holder: string): string => `sequence:${holder}`;

/** The list a request names: `runnable.steps`, a stream box's `runnable.stream.ops`. */
export const listName = (list: SequenceList): string => `${list.stream ?? list.holder}.${list.slot}`;

/** Is `list` a stream box's (`Model.streams`)? */
export const isStream = (list: SequenceList): boolean => list.stream !== undefined;

/** One column of a box: its head (a card, or the box of a member that holds a sequence) and the cards below it. */
interface Column {
  node: string;
  box?: Plan;
  cards: string[];
}

/** One box: its list, its columns (the holder's first). */
export interface Plan {
  list: SequenceList;
  columns: Column[];
}

/** Is `name` written under `owner` — a slot (`owner.condition`) or a list item (`owner[2]`) of it, at any depth? */
const under = (name: string, owner: string): boolean => name.startsWith(`${owner}.`) || name.startsWith(`${owner}[`);

/** A stream box as a box's list: its ops are the members, the source and sink its first and last columns. */
const streamList = (each: StreamList): SequenceList => ({
  holder: each.holder,
  slot: each.slot,
  members: each.members,
  stream: each.stream,
  source: each.source,
  sink: each.sink,
});

/**
 * The level's boxes' lists, as the server listed them (none on a server without them): its sequences, then its stream
 * boxes — but for a stream box whose holder is written inside a sequence without being one of its members (it stays a
 * card of the column it is written in); one held by a member is a box in that member's column.
 */
export const sequencesOf = (view: Model): SequenceList[] => {
  const sequences = view.sequences ?? [];
  const members = new Set(sequences.flatMap((list) => list.members));
  const heads = sequences.flatMap((list) => [list.holder, ...list.members]);
  const streams = (view.streams ?? []).filter(
    (each) => members.has(each.holder) || !heads.some((head) => under(each.holder, head)),
  );
  return [...sequences, ...streams.map(streamList)];
};

/** The cards of a box that are not its members: its holder, a stream box's stream, source and sink. */
const fixedOf = (list: SequenceList): string[] =>
  [list.holder, list.stream, list.source, list.sink].filter((name): name is string => typeof name === "string");

/**
 * The boxes of a level: one plan per OUTER sequence (one whose holder is no member of another), each holding the plans
 * of the sequences inside it. Empty when the level has none.
 */
export function sequencePlans(view: Model): Plan[] {
  const lists = sequencesOf(view);
  if (lists.length === 0) return [];
  const names = new Set(view.nodes.map((node) => node.name));
  const byHolder = new Map(lists.map((list) => [list.holder, list]));
  const members = new Set(lists.flatMap((list) => list.members));
  // the heads of columns: every holder and member, and a stream box's stream, source and sink; every other card goes
  // under the longest head it is written in
  const heads = [...new Set([...lists.flatMap(fixedOf), ...members])].sort((a, b) => b.length - a.length);
  const cards = new Map<string, string[]>();
  for (const node of view.nodes) {
    if (heads.includes(node.name)) continue;
    const owner = heads.find((head) => under(node.name, head));
    if (owner !== undefined) cards.set(owner, [...(cards.get(owner) ?? []), node.name]);
  }
  const column = (name: string): Column => ({ node: name, cards: cards.get(name) ?? [] });
  const build = (list: SequenceList): Plan => {
    // a stream box: the Stream's card (and what is written in it) under its runnable's
    const stream = list.stream !== undefined && list.stream !== list.holder && names.has(list.stream) ? [list.stream] : [];
    const holder: Column = {
      node: list.holder,
      cards: [...stream, ...stream.flatMap((name) => cards.get(name) ?? []), ...(cards.get(list.holder) ?? [])],
    };
    const end = (name: string | null | undefined): Column[] => (name && names.has(name) ? [column(name)] : []);
    return {
      list,
      columns: [
        holder,
        ...end(list.source),
        ...list.members
          .filter((member) => names.has(member))
          .map((member): Column => {
            const inner = byHolder.get(member);
            return inner ? { node: member, box: build(inner), cards: [] } : column(member);
          }),
        ...end(list.sink),
      ],
    };
  };
  return lists.filter((list) => !members.has(list.holder) && names.has(list.holder)).map(build);
}

/** Every card a plan places (its holder, members, the cards inside them — inner boxes' too). */
export function placedBy(plan: Plan): string[] {
  return plan.columns.flatMap((column) => [column.node, ...(column.box ? placedBy(column.box).slice(1) : []), ...column.cards]);
}

/** The cards the boxes place on a level, and the holders of the OUTER boxes (the only ones the sidecar places). */
export function placedCards(view: Model): { placed: Set<string>; outer: Set<string> } {
  const plans = sequencePlans(view);
  return { placed: new Set(plans.flatMap(placedBy)), outer: new Set(plans.map((plan) => plan.list.holder)) };
}

/**
 * Per card a box places, the holder of its OUTER box (an outer holder maps to itself) — what Arrange moves as one block.
 */
export function outerHolders(view: Model): Map<string, string> {
  const out = new Map<string, string>();
  for (const plan of sequencePlans(view)) for (const name of placedBy(plan)) out.set(name, plan.list.holder);
  return out;
}

/** Where everything of one box goes: the box's size, and per card / inner box its place in the box. */
interface Placed {
  size: Size;
  cards: { name: string; at: XY }[];
  boxes: { plan: Plan; at: XY; placed: Placed }[];
}

/** Lay a box out: its columns left to right, their heads on one line (so the `then` wires run straight). */
export function placeBox(plan: Plan, sizeOf: (name: string) => Size): Placed {
  const cards: Placed["cards"] = [];
  const boxes: Placed["boxes"] = [];
  let x = SEQ_PAD;
  let bottom = 0;
  const top = SEQ_HEAD + SEQ_PAD;
  for (const column of plan.columns) {
    const inner = column.box ? placeBox(column.box, sizeOf) : undefined;
    const head = inner ? inner.size : sizeOf(column.node);
    if (inner && column.box) boxes.push({ plan: column.box, at: { x, y: top }, placed: inner });
    else cards.push({ name: column.node, at: { x, y: top } });
    let y = top + head.height;
    let width = head.width;
    for (const card of column.cards) {
      const size = sizeOf(card);
      y += SEQ_STACK;
      cards.push({ name: card, at: { x, y } });
      y += size.height;
      width = Math.max(width, size.width);
    }
    bottom = Math.max(bottom, y);
    x += width + SEQ_GAP;
  }
  if (!isStream(plan.list) && plan.list.members.length === 0) x += SEQ_EMPTY + SEQ_GAP; // the place of the first step
  return { size: { width: x - SEQ_GAP + SEQ_PAD, height: bottom + SEQ_PAD }, cards, boxes };
}

/** Where an outer box's holder card sits in it — the box's corner is that far up and left of the holder's place. */
export const HOLDER_OFFSET: XY = { x: SEQ_PAD, y: SEQ_HEAD + SEQ_PAD };

/** What a box says in its title bar: its `title`, else its `name`, else its holder — then the class and how many steps. */
function titleOf(plan: Plan, view: Model): string {
  const holder = view.nodes.find((node) => node.name === plan.list.holder);
  const param = (key: string): string => {
    const value = holder?.params[key]?.value;
    return typeof value === "string" ? value : "";
  };
  const own = param("title") || param("name") || plan.list.holder;
  const cls = holder?.class_path.split(".").pop() ?? "";
  const count = plan.list.members.length;
  const word = isStream(plan.list) ? "op" : "step";
  const steps = count === 0 ? `no ${word}s yet` : `${count} ${word}${count === 1 ? "" : "s"}`;
  return `${own} · ${cls ? `${cls} · ` : ""}${steps}`;
}

/** The boxes and the cards they place, as React Flow nodes: a box before what it holds, every child relative to it. */
function draw(
  plan: Plan,
  placed: Placed,
  at: XY,
  parentId: string | undefined,
  view: Model,
  byId: Map<string, GenericNode>,
  boxes: SequenceNode[],
  children: GenericNode[],
): void {
  const id = sequenceNodeId(plan.list.holder);
  const { width, height } = placed.size;
  boxes.push({
    id,
    type: "sequence",
    position: at,
    ...(parentId ? { parentId } : {}),
    width,
    height,
    style: { width, height },
    dragHandle: ".seq-title",
    selectable: false,
    data: { list: plan.list, title: titleOf(plan, view), ...(parentId ? { member: true } : {}) },
  });
  const steps = new Map(plan.list.members.map((member, index) => [member, index]));
  for (const card of placed.cards) {
    const node = byId.get(card.name);
    if (!node) continue;
    const step = steps.get(card.name);
    children.push({
      ...node,
      parentId: id,
      position: card.at,
      data: {
        ...node.data,
        ...(card.name === plan.list.holder && !isStream(plan.list) ? { sequenceSlot: plan.list.slot } : {}),
        ...(step !== undefined ? { step, ...(isStream(plan.list) ? { stepWord: "op" } : {}) } : {}),
      },
    });
  }
  for (const inner of placed.boxes) {
    draw(inner.plan, inner.placed, inner.at, id, view, byId, boxes, children);
    // the inner holder is a member here: it carries its place in THIS list
    const step = steps.get(inner.plan.list.holder);
    const holder = children.find((child) => child.id === inner.plan.list.holder);
    if (holder && step !== undefined) holder.data = { ...holder.data, step };
  }
}

/**
 * The level's nodes with every sequence drawn: its boxes (each before what it holds, as React Flow requires), the cards
 * they place (relative to their box), and the cards they do not place, as they were. An outer box sits where the
 * nodes put its holder (the sidecar's place, `HOLDER_OFFSET` from the box's corner); a box sized from measured cards
 * (`sizes`) where React Flow has measured them, else from the assumed size.
 */
export function withSequences(
  nodes: GenericNode[],
  view: Model,
  sizes: Record<string, Size>,
): { boxes: SequenceNode[]; placed: GenericNode[]; free: GenericNode[] } {
  const plans = sequencePlans(view);
  if (plans.length === 0) return { boxes: [], placed: [], free: nodes };
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const sizeOf = (name: string): Size => sizes[name] ?? ASSUMED;
  const boxes: SequenceNode[] = [];
  const placed: GenericNode[] = [];
  for (const plan of plans) {
    const holder = byId.get(plan.list.holder);
    if (!holder) continue;
    const corner = { x: holder.position.x - HOLDER_OFFSET.x, y: holder.position.y - HOLDER_OFFSET.y };
    draw(plan, placeBox(plan, sizeOf), corner, undefined, view, byId, boxes, placed);
  }
  const taken = new Set(placed.map((node) => node.id));
  return { boxes, placed, free: nodes.filter((node) => !taken.has(node.id)) };
}

/**
 * The boxes laid out again from the cards' CURRENT sizes (React Flow measures a card after it is drawn, and a card
 * grows when a widget does): every placed card and inner box moves to its place, every box takes its size; an outer
 * box's corner never moves. Answers the same array when nothing changed.
 */
export function refitSequences(nodes: CanvasNode[], view: Model): CanvasNode[] {
  const plans = sequencePlans(view);
  if (plans.length === 0) return nodes;
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const sizeOf = (name: string): Size => {
    const node = byId.get(name);
    return { width: node?.measured?.width ?? ASSUMED.width, height: node?.measured?.height ?? ASSUMED.height };
  };
  const want = new Map<string, { at?: XY; size?: Size }>();
  const visit = (plan: Plan, placed: Placed, at: XY | undefined): void => {
    want.set(sequenceNodeId(plan.list.holder), { at, size: placed.size });
    for (const card of placed.cards) want.set(card.name, { at: card.at });
    for (const inner of placed.boxes) visit(inner.plan, inner.placed, inner.at);
  };
  for (const plan of plans) visit(plan, placeBox(plan, sizeOf), undefined);
  let changed = false;
  const next = nodes.map((node) => {
    const wanted = want.get(node.id);
    if (!wanted) return node;
    const at = wanted.at ?? node.position;
    const size = wanted.size;
    const moved = at.x !== node.position.x || at.y !== node.position.y;
    const resized = size !== undefined && (node.width !== size.width || node.height !== size.height);
    if (!moved && !resized) return node;
    changed = true;
    return {
      ...node,
      position: at,
      ...(size ? { width: size.width, height: size.height, style: { ...node.style, ...size } } : {}),
    } as CanvasNode;
  });
  return changed ? next : nodes;
}

/**
 * The edges with a sequence's `then` wires redrawn: one into or out of a member that holds a sequence of its own runs to
 * that member's BOX (its title bar), so the outer chain passes around the inner one instead of along its row. Such an
 * edge keeps the wire's own ends in `data.ends`. A `then` wire is never selected: the order changes by a move.
 */
export function thenEdges(edges: CanvasEdge[], view: Model): CanvasEdge[] {
  const lists = sequencesOf(view);
  const members = new Set(lists.flatMap((list) => list.members));
  const boxed = new Set(lists.filter((list) => members.has(list.holder)).map((list) => list.holder));
  return edges.map((edge) => {
    if (edge.data?.kind !== "then") return edge;
    const source = boxed.has(edge.source) ? sequenceNodeId(edge.source) : edge.source;
    const target = boxed.has(edge.target) ? sequenceNodeId(edge.target) : edge.target;
    const ends = source === edge.source && target === edge.target ? {} : { data: { ...edge.data, ends: { source: edge.source, target: edge.target } } };
    return { ...edge, source, target, selectable: false, ...ends };
  });
}

/**
 * The place in their list that members dragged together inside their box ask for (`dragged`: each one's dropped
 * position, in the box's own coordinates): side by side in list order, the first of them at the place counted by the
 * OTHER members whose centre is left of the middle of the dragged ones. `undefined` when no dragged card is a member,
 * or when they are members of more than one list — several lists' members say no one place.
 */
export function groupDrop(
  view: Model,
  nodes: CanvasNode[],
  dragged: Map<string, XY>,
): { list: SequenceList; members: string[]; index: number } | undefined {
  const lists = sequencesOf(view).filter((each) => each.members.some((member) => dragged.has(member)));
  if (lists.length !== 1) return undefined;
  const list = lists[0];
  const drawn = (name: string): CanvasNode | undefined =>
    nodes.find((node) => node.id === (sequencesOf(view).some((each) => each.holder === name) ? sequenceNodeId(name) : name));
  const centre = (node: CanvasNode, position: XY): number => position.x + (node.measured?.width ?? node.width ?? ASSUMED.width) / 2;
  const members = list.members.filter((member) => dragged.has(member));
  const centres = members.flatMap((member) => {
    const node = drawn(member);
    const at = dragged.get(member);
    return node && at ? [centre(node, at)] : [];
  });
  if (centres.length === 0) return undefined;
  const middle = centres.reduce((sum, each) => sum + each, 0) / centres.length;
  const index = list.members.filter((other) => {
    if (dragged.has(other)) return false;
    const node = drawn(other);
    return node !== undefined && centre(node, node.position) < middle;
  }).length;
  return { list, members, index };
}

/** The place in its list one member dragged inside its box asks for (`groupDrop` of that member alone). */
export function dropIndex(view: Model, nodes: CanvasNode[], member: string, at: XY): number | undefined {
  return groupDrop(view, nodes, new Map([[member, at]]))?.index;
}

/** Does moving `members` (in list order) to place `index` change the order of `list`? */
export function reorders(list: SequenceList, members: string[], index: number): boolean {
  const rest = list.members.filter((member) => !members.includes(member));
  const order = [...rest.slice(0, index), ...members, ...rest.slice(index)];
  return order.some((member, at) => member !== list.members[at]);
}

/**
 * A stream box's SHAPE: the wires that only say what holds what — each op into the Stream's `ops[…]`, the source into
 * its `source`, the Stream and the sink into the runnable — are the box itself, so they are left out of `edges`; and
 * per card the handles (`in:ops[0]`, `out:stream`) only those wires use, which the card does not draw (`hidden`). A
 * socket another drawn wire also uses stays, and so does the Stream's `source` row: its **set…** button replaces the
 * source.
 */
export function boxShape(edges: CanvasEdge[], view: Model): { edges: CanvasEdge[]; hidden: Map<string, string[]> } {
  const streams = sequencesOf(view).filter(isStream);
  if (streams.length === 0) return { edges, hidden: new Map() };
  const shaped = (edge: CanvasEdge): boolean => {
    const kind = edge.data?.kind;
    if (kind !== "ref" && kind !== "list") return false;
    return streams.some((list) => {
      const parts = new Set([list.stream, list.source, list.sink, ...list.members]);
      return (edge.target === list.holder || edge.target === list.stream) && edge.source !== edge.target && parts.has(edge.source);
    });
  };
  const kept: CanvasEdge[] = [];
  const dropped: CanvasEdge[] = [];
  for (const edge of edges) (shaped(edge) ? dropped : kept).push(edge);
  if (dropped.length === 0) return { edges, hidden: new Map() };
  const used = new Set(kept.flatMap((edge) => [`${edge.source}\u0000${edge.sourceHandle}`, `${edge.target}\u0000${edge.targetHandle}`]));
  const hidden = new Map<string, string[]>();
  const hide = (node: string, handle: string | null | undefined): void => {
    if (!handle || used.has(`${node}\u0000${handle}`)) return;
    const own = hidden.get(node) ?? [];
    if (!own.includes(handle)) hidden.set(node, [...own, handle]);
  };
  const streamsOf = new Set(streams.map((list) => list.stream));
  for (const edge of dropped) {
    hide(edge.source, edge.sourceHandle);
    if (!(streamsOf.has(edge.target) && edge.targetHandle === "in:source")) hide(edge.target, edge.targetHandle);
  }
  return { edges: kept, hidden };
}

/**
 * The wires drawn once the boxes are: each `list` wire of a SEQUENCE's member into its holder is left out (the box and
 * its `then` wires show the order). A stream box's `list` wires stay for `boxShape`, which leaves them out AND hides the
 * sockets only they use — measured 2026-12-03: a Stream that is its own box (no runnable holds it) kept its unwired
 * `ops[0]` … inputs on its card, its list wires gone before `boxShape` saw them.
 */
export function unlisted(edges: CanvasEdge[], view: Model): CanvasEdge[] {
  const lists = new Set(
    sequencesOf(view)
      .filter((list) => !isStream(list))
      .map((list) => `${list.holder}\u0000${list.slot}`),
  );
  return edges.filter((edge) => {
    if (edge.data?.kind !== "list") return true;
    const socket = parseHandle(edge.targetHandle)?.socket ?? "";
    return !lists.has(`${edge.target}\u0000${socket.replace(/\[\d+\]$/, "")}`);
  });
}
