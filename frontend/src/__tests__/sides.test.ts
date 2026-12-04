import { describe, expect, it } from "vitest";
import { Timeline } from "../history";
import { commonSide, drawnSides, edgePlace, patchSides, sidePatch } from "../sides";

describe("where connectors are drawn", () => {
  it("follows the level's direction until a side is chosen", () => {
    expect(drawnSides(undefined, false)).toEqual({ inputs: "left", outputs: "right" });
    expect(drawnSides(undefined, true)).toEqual({ inputs: "top", outputs: "bottom" });
    expect(drawnSides({ outputs: "left" }, true)).toEqual({ inputs: "top", outputs: "left" });
  });

  it("spreads each side's sockets on its own edge, and both on one edge when they share it", () => {
    const counts = { inputs: 2, outputs: 1 };
    expect(edgePlace({ inputs: "left", outputs: "right" }, "inputs", 0, counts)).toBeUndefined();
    expect(edgePlace({ inputs: "top", outputs: "bottom" }, "inputs", 1, counts)).toEqual({ index: 1, count: 2 });
    expect(edgePlace({ inputs: "top", outputs: "top" }, "inputs", 1, counts)).toEqual({ index: 1, count: 3 });
    expect(edgePlace({ inputs: "top", outputs: "top" }, "outputs", 0, counts)).toEqual({ index: 2, count: 3 });
  });
});

describe("choosing a side", () => {
  const sides = { a: { inputs: "top" as const }, b: { inputs: "top" as const, outputs: "left" as const } };

  it("says what a selection shares", () => {
    expect(commonSide(sides, ["a", "b"], "inputs")).toBe("top");
    expect(commonSide(sides, ["a", "b"], "outputs")).toBe("mixed");
    expect(commonSide(sides, ["c"], "outputs")).toBeUndefined();
  });

  it("changes only the nodes named, and Automatic for both forgets the node", () => {
    expect(sidePatch(sides, ["a", "c"], "outputs", "bottom")).toEqual({ a: { inputs: "top", outputs: "bottom" }, c: { outputs: "bottom" } });
    const patch = sidePatch(sides, ["a"], "inputs", undefined);
    expect(patch).toEqual({ a: null });
    expect(patchSides(sides, patch)).toEqual({ b: sides.b });
  });

  it("is an undo entry that follows a rename", () => {
    const timeline = new Timeline();
    timeline.record({ kind: "sides", before: { a: null }, after: { a: { inputs: "top" } } });
    timeline.rekey("a", "z");
    expect(timeline.nextUndo()).toEqual({ kind: "sides", before: { z: null }, after: { z: { inputs: "top" } } });
  });
});
