/**
 * The way a wire takes past the cards that stand between its two ends.
 *
 * A wire runs from the right of one card to the left of a card further on. Drawn straight, one that reaches past its
 * neighbour — a source's annotations, read by the third op — disappears behind the cards in between, and cannot be
 * told from a wire into one of them. Such a wire goes around: down beside its first card, along under the cards in
 * between, and up to its socket (over them when that is much shorter). `lane` keeps the wires of different outputs
 * apart; the wires of ONE output share their lane, so they read as one line that branches.
 */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

/** How far a lane runs from the cards it passes, and how far apart two lanes are. */
export const ROUTE_GAP = 18;
export const LANE_STEP = 7;
/** How many lanes are told apart: more would not fit between two cards of a box (`sequences.SEQ_GAP`). */
export const LANES = 5;

/** How much longer the way under the cards may be before the wire goes over them. */
const UNDER_FIRST = 300;
const RADIUS = 8;
const SAMPLES = 24;

/** Whether the curve React Flow draws between the two ends passes behind `rect`. */
function behind(rect: Rect, from: Point, to: Point): boolean {
  if (rect.x >= to.x || rect.x + rect.width <= from.x) return false;
  if (rect.y > Math.max(from.y, to.y) || rect.y + rect.height < Math.min(from.y, to.y)) return false;
  const pull = (to.x - from.x) / 2;
  for (let step = 1; step < SAMPLES; step += 1) {
    const t = step / SAMPLES;
    const u = 1 - t;
    const x = u ** 3 * from.x + 3 * u * u * t * (from.x + pull) + 3 * u * t * t * (to.x - pull) + t ** 3 * to.x;
    const y = u ** 3 * from.y + 3 * u * u * t * from.y + 3 * u * t * t * to.y + t ** 3 * to.y;
    if (x > rect.x && x < rect.x + rect.width && y > rect.y && y < rect.y + rect.height) return true;
  }
  return false;
}

/** The height of a lane that clears every card between `left` and `right`, starting past the `passed` ones. */
function laneHeight(passed: Rect[], cards: Rect[], left: number, right: number, under: boolean, gap: number): number {
  const edge = (rects: Rect[]): number =>
    under ? Math.max(...rects.map((rect) => rect.y + rect.height)) + gap : Math.min(...rects.map((rect) => rect.y)) - gap;
  let y = edge(passed);
  for (let turn = 0; turn <= cards.length; turn += 1) {
    const met = cards.filter((rect) => rect.x < right && rect.x + rect.width > left && y > rect.y - gap && y < rect.y + rect.height + gap);
    const next = met.length === 0 ? y : edge(met);
    if (under ? next <= y : next >= y) break;
    y = next;
  }
  return y;
}

/**
 * The corners of the way around `cards` (every card but the wire's own two) — `undefined` when the wire passes
 * behind none of them, or does not run from left to right: then it is drawn as any other.
 */
export function wayAround(from: Point, to: Point, cards: Rect[], lane: number): Point[] | undefined {
  const step = (lane % LANES) * LANE_STEP;
  const [left, right] = [from.x + ROUTE_GAP + step, to.x - ROUTE_GAP - step];
  if (left >= right) return undefined;
  const passed = cards.filter((rect) => behind(rect, from, to));
  if (passed.length === 0) return undefined;
  const [below, above] = [true, false].map((under) => laneHeight(passed, cards, left, right, under, ROUTE_GAP + step));
  const length = (y: number): number => Math.abs(y - from.y) + Math.abs(y - to.y);
  const y = length(below) <= length(above) + UNDER_FIRST ? below : above;
  return [from, { x: left, y: from.y }, { x: left, y }, { x: right, y }, { x: right, y: to.y }, to];
}

/** The corners as an SVG path, each rounded. */
export function roundedPath(points: Point[]): string {
  const parts = [`M${points[0].x},${points[0].y}`];
  for (let index = 1; index < points.length - 1; index += 1) {
    const [before, corner, after] = [points[index - 1], points[index], points[index + 1]];
    const toward = (other: Point): Point => {
      const far = Math.hypot(other.x - corner.x, other.y - corner.y);
      const part = far === 0 ? 0 : Math.min(RADIUS, far / 2) / far;
      return { x: corner.x + (other.x - corner.x) * part, y: corner.y + (other.y - corner.y) * part };
    };
    const [start, end] = [toward(before), toward(after)];
    parts.push(`L${start.x},${start.y}`, `Q${corner.x},${corner.y} ${end.x},${end.y}`);
  }
  const last = points[points.length - 1];
  return [...parts, `L${last.x},${last.y}`].join(" ");
}
