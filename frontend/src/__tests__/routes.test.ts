import { describe, expect, it } from "vitest";
import { LANE_STEP, ROUTE_GAP, roundedPath, wayAround, type Rect } from "../routes";

const card = (x: number, y: number, height = 100): Rect => ({ x, y, width: 200, height });

describe("a wire past the cards between its ends", () => {
  const [from, to] = [{ x: 200, y: 80 }, { x: 900, y: 60 }];

  it("is drawn as any other when nothing stands in its way", () => {
    expect(wayAround(from, to, [], 0)).toBeUndefined();
    expect(wayAround(from, to, [card(400, 300)], 0)).toBeUndefined();
  });

  it("goes under the card it would pass behind", () => {
    const y = 100 + ROUTE_GAP;
    expect(wayAround(from, to, [card(400, 0)], 0)).toEqual([
      from,
      { x: 200 + ROUTE_GAP, y: 80 },
      { x: 200 + ROUTE_GAP, y },
      { x: 900 - ROUTE_GAP, y },
      { x: 900 - ROUTE_GAP, y: 60 },
      to,
    ]);
  });

  it("clears a card that stands under the one it passes", () => {
    const way = wayAround(from, to, [card(400, 0), card(420, 110)], 0);
    expect(way?.[2].y).toBe(210 + ROUTE_GAP);
  });

  it("goes over when the way under is much longer", () => {
    expect(wayAround(from, to, [card(400, 0, 900)], 0)?.[2].y).toBe(-ROUTE_GAP);
  });

  it("keeps the wires of different outputs apart", () => {
    const [first, second] = [0, 1].map((lane) => wayAround(from, to, [card(400, 0)], lane));
    expect((second?.[2].y ?? 0) - (first?.[2].y ?? 0)).toBe(LANE_STEP);
  });

  it("is left alone when it runs back to a card on its left", () => {
    expect(wayAround(to, from, [card(400, 0)], 0)).toBeUndefined();
  });

  it("is one path with rounded corners", () => {
    expect(roundedPath([{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 40 }])).toBe("M0,0 L12,0 Q20,0 20,8 L20,40");
  });
});
