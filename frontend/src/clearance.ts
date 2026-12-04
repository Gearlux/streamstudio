/**
 * A turned box makes room for itself. A box keeps its corner when it turns (`directions.ts`), so it takes another
 * shape where it stands — taller turned top to bottom, wider turned back — and would lie over the cards a person
 * placed beside it. What the turned box would cover and did not before moves out of its way in the same gesture: down
 * when the box grew taller, right when it grew wider, to `CLEAR_GAP` past its edge. Everything beyond those moves the
 * same distance (whatever lies on from them in that direction and overlaps them across it), so the arrangement past the
 * box is kept and nothing moved lands on anything else. What is moved is what the level draws at its top: a card, a box
 * (by its holder's place), a group (by its members' places, and its bounds when a person sized it).
 */
import type { DirectionsMap } from "./directions";
import type { Size, XY } from "./groups";
import type { CanvasNode, Model, Positions } from "./model";
import { placeBox, sequenceNodeId, sequencePlans } from "./sequences";

/** The room a turned box leaves between its edge and what it moved. */
export const CLEAR_GAP = 40;

/** A card's size until React Flow measured it (`sequences.ts`'s). */
const ASSUMED: Size = { width: 240, height: 120 };

type Bounds = [number, number, number, number];

/** What a turn moves: the cards' new places (absolute, as the sidecar keeps them), and per group sized by a person
 * its new bounds. Both empty when it covers nothing. */
export interface Clearance {
  positions: Positions;
  groups: Record<string, Bounds>;
}

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** One thing the level draws at its top, and what moving it writes. */
interface Block {
  id: string;
  rect: Rect;
  /** The cards whose places move it: the card itself, a box's holder, a group's members. */
  cards: string[];
  /** A group drawn at the bounds a person gave it. */
  group?: { id: string; bounds: Bounds };
}

const overlaps = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** The level's top — its free cards, its outer boxes, its groups: every node with no parent — and every card's
 * absolute place (a box's holder and a group's members are drawn relative to their box). */
function blocksOf(nodes: CanvasNode[]): { blocks: Block[]; places: Map<string, XY> } {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const absolute = (node: CanvasNode, depth = 0): XY => {
    const parent = node.parentId ? byId.get(node.parentId) : undefined;
    if (!parent || depth > 32) return node.position;
    const origin = absolute(parent, depth + 1);
    return { x: origin.x + node.position.x, y: origin.y + node.position.y };
  };
  const sizeOf = (node: CanvasNode): Size => ({
    width: node.measured?.width ?? node.width ?? ASSUMED.width,
    height: node.measured?.height ?? node.height ?? ASSUMED.height,
  });
  const blocks: Block[] = [];
  for (const node of nodes) {
    if (node.parentId) continue;
    const rect = { ...node.position, ...sizeOf(node) };
    if (node.type === "generic") blocks.push({ id: node.id, rect, cards: [node.id] });
    else if (node.type === "sequence") blocks.push({ id: node.id, rect, cards: [node.data.list.holder] });
    else {
      const { group, members } = node.data;
      blocks.push({ id: node.id, rect, cards: members, ...(group.bounds ? { group: { id: group.id, bounds: group.bounds } } : {}) });
    }
  }
  return { blocks, places: new Map(nodes.map((node) => [node.id, absolute(node)])) };
}

/**
 * Turning the boxes of `before` into those of `after` (the directions maps of the level): where the cards, boxes and
 * groups the turned boxes would newly cover go, with those beyond them. `nodes` are the level as React Flow draws
 * it now — the sizes measured, the boxes in their `before` shape.
 */
export function clearTurned(nodes: CanvasNode[], view: Model, before: DirectionsMap, after: DirectionsMap): Clearance {
  const out: Clearance = { positions: {}, groups: {} };
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const cardSize = (name: string): Size => {
    const node = byId.get(name);
    return { width: node?.measured?.width ?? ASSUMED.width, height: node?.measured?.height ?? ASSUMED.height };
  };
  const was = new Map(sequencePlans(view, before).map((plan) => [plan.list.holder, placeBox(plan, cardSize).size]));
  const { blocks, places } = blocksOf(nodes);
  for (const plan of sequencePlans(view, after)) {
    const old = was.get(plan.list.holder);
    const box = blocks.find((block) => block.id === sequenceNodeId(plan.list.holder));
    if (old === undefined || box === undefined) continue;
    const size = placeBox(plan, cardSize).size;
    const corner = { x: box.rect.x, y: box.rect.y };
    const then: Rect = { ...corner, ...old };
    const now: Rect = { ...corner, ...size };
    const covered = blocks.filter((block) => block !== box && overlaps(now, block.rect) && !overlaps(then, block.rect));
    if (covered.length === 0) continue;
    // down when the box grew taller (by more than it grew wider), else right
    const down = size.height - old.height >= size.width - old.width;
    const start = (rect: Rect): number => (down ? rect.y : rect.x);
    const across = (a: Rect, b: Rect): boolean => (down ? a.x < b.x + b.width && b.x < a.x + a.width : a.y < b.y + b.height && b.y < a.y + a.height);
    const from = Math.min(...covered.map((block) => start(block.rect)));
    const by = (down ? now.y + now.height : now.x + now.width) + CLEAR_GAP - from;
    // what lies on from the covered blocks and overlaps one of them across the way they move, until nothing is added
    const moving = new Set(covered);
    for (let grew = true; grew; ) {
      grew = false;
      for (const block of blocks)
        if (block !== box && !moving.has(block) && start(block.rect) >= from && [...moving].some((each) => across(each.rect, block.rect))) {
          moving.add(block);
          grew = true;
        }
    }
    const shift = (xy: XY): XY => (down ? { x: xy.x, y: xy.y + by } : { x: xy.x + by, y: xy.y });
    for (const block of moving) {
      block.rect = { ...block.rect, ...shift(block.rect) };
      for (const card of block.cards) {
        const place = out.positions[card] ? { x: out.positions[card][0], y: out.positions[card][1] } : places.get(card);
        if (place === undefined) continue;
        const next = shift(place);
        out.positions[card] = [next.x, next.y];
      }
      if (block.group) {
        const [x, y, width, height] = out.groups[block.group.id] ?? block.group.bounds;
        const next = shift({ x, y });
        out.groups[block.group.id] = [next.x, next.y, width, height];
      }
    }
  }
  return out;
}
