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
 * Nothing here is invented: the lists, their holders and members are the server's (`Model.sequences`); a card belongs
 * to the column of the longest member or holder name it is written under (`runnable.steps[1].condition` →
 * `runnable.steps[1]`), the node-name scheme of the document.
 */
import type { Size, XY } from "./groups";
import type { CanvasEdge, CanvasNode, GenericNode, Model, SequenceList, SequenceNode } from "./model";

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

/** The list a request names: `runnable.steps`. */
export const listName = (list: SequenceList): string => `${list.holder}.${list.slot}`;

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

/** The level's sequences, as the server listed them (none on a server without them). */
export const sequencesOf = (view: Model): SequenceList[] => view.sequences ?? [];

/** Is `name` written under `owner` — a slot (`owner.condition`) or a list item (`owner[2]`) of it, at any depth? */
const under = (name: string, owner: string): boolean => name.startsWith(`${owner}.`) || name.startsWith(`${owner}[`);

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
  // the heads of columns: every holder and every member; every other card goes under the longest head it is written in
  const heads = [...new Set([...lists.map((list) => list.holder), ...members])].sort((a, b) => b.length - a.length);
  const cards = new Map<string, string[]>();
  for (const node of view.nodes) {
    if (heads.includes(node.name)) continue;
    const owner = heads.find((head) => under(node.name, head));
    if (owner !== undefined) cards.set(owner, [...(cards.get(owner) ?? []), node.name]);
  }
  const build = (list: SequenceList): Plan => ({
    list,
    columns: [
      { node: list.holder, cards: cards.get(list.holder) ?? [] },
      ...list.members
        .filter((member) => names.has(member))
        .map((member): Column => {
          const inner = byHolder.get(member);
          return inner ? { node: member, box: build(inner), cards: [] } : { node: member, cards: cards.get(member) ?? [] };
        }),
    ],
  });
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
  if (plan.list.members.length === 0) x += SEQ_EMPTY + SEQ_GAP; // the place of the first step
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
  const steps = count === 0 ? "no steps yet" : `${count} step${count === 1 ? "" : "s"}`;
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
        ...(card.name === plan.list.holder ? { sequenceSlot: plan.list.slot } : {}),
        ...(step !== undefined ? { step } : {}),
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
 * The place in its list a member dragged inside its box asks for: how many of the OTHER members' columns have their
 * centre left of the dragged card's centre (all in the box's own coordinates). `undefined` for a node that is no
 * member of a sequence.
 */
export function dropIndex(view: Model, nodes: CanvasNode[], member: string, at: XY): number | undefined {
  const list = sequencesOf(view).find((each) => each.members.includes(member));
  if (!list) return undefined;
  const drawn = (name: string): CanvasNode | undefined =>
    nodes.find((node) => node.id === (sequencesOf(view).some((each) => each.holder === name) ? sequenceNodeId(name) : name));
  const centre = (node: CanvasNode, position: XY): number => position.x + (node.measured?.width ?? node.width ?? ASSUMED.width) / 2;
  const self = drawn(member);
  if (!self) return undefined;
  const mine = centre(self, at);
  return list.members.filter((other) => {
    if (other === member) return false;
    const node = drawn(other);
    return node !== undefined && centre(node, node.position) < mine;
  }).length;
}
