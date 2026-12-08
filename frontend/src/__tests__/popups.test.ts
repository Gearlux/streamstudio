import { describe, expect, it } from "vitest";
import type { Run } from "../api";
import { axisLine, closed, drawnKey, isTree, opened, popupId, raised, settingValue, summaryIn, withPrefix } from "../popups";

const run = (id: string, generation = 0): Run => ({
  run: id,
  graph: "g",
  record: 0,
  trace: {
    nodes: [
      {
        node: "stream.ops[0]",
        op: "Op",
        status: "ok",
        ms: 1,
        params: {},
        output: { meta: { type: "dict", value: { rate: 1000 } }, wave: { type: "Wave", shape: [64] } },
      },
    ],
    check: [],
    paused_at: null,
  },
  statuses: {},
  generations: { "stream.ops[0]": generation },
  paused_at: null,
});

describe("a popup is named by where it looks, never by a run", () => {
  it("opens once per kind, node, side and entry and comes to the front when opened again", () => {
    const one = { kind: "view" as const, node: "a", side: "output" as const, entry: "wave", view: "SignalView" };
    const two = { kind: "tree" as const, node: "a", side: "output" as const, entry: "meta" };
    let popups = opened(opened([], one), two);
    expect(popups.map((popup) => popup.entry)).toEqual(["wave", "meta"]);
    popups = opened(popups, one);
    expect(popups.map((popup) => popup.entry)).toEqual(["meta", "wave"]);
    expect(popups).toHaveLength(2);
    expect(raised(popups, popupId("tree", "a", "output", "meta")).map((popup) => popup.entry)).toEqual(["wave", "meta"]);
    expect(closed(popups, popups[0].id).map((popup) => popup.entry)).toEqual(["wave"]);
  });
});

describe("what a popup reads of a run", () => {
  it("finds the entry's summary in the run shown, and none in a run without it", () => {
    expect(summaryIn(run("r1"), "stream.ops[0]", "output", "meta")?.type).toBe("dict");
    expect(summaryIn(run("r1"), "stream.ops[0]", "input", "meta")).toBeUndefined();
    expect(summaryIn(null, "stream.ops[0]", "output", "meta")).toBeUndefined();
  });

  it("opens a mapping or a list as a tree, never an array summary or a scalar", () => {
    expect(isTree({ type: "dict", value: { a: 1 } })).toBe(true);
    expect(isTree({ type: "list", value: [1, 2] })).toBe(true);
    expect(isTree({ type: "int", value: 3 })).toBe(false);
    expect(isTree({ type: "Wave", shape: [64] })).toBe(false);
  });

  it("asks again on the next run and on a rerun of the node, not on a rerun of nothing", () => {
    const key = (r: Run) => drawnKey(r, "stream.ops[0]", "SignalView", {}, {}, [500, 400]);
    expect(key(run("r1"))).toBe(key(run("r1")));
    expect(key(run("r2"))).not.toBe(key(run("r1")));
    expect(key(run("r1", 1))).not.toBe(key(run("r1")));
    expect(drawnKey(run("r1"), "n", "V", {}, { b: true, a: false }, [1, 1])).toBe(drawnKey(run("r1"), "n", "V", {}, { a: false, b: true }, [1, 1]));
    expect(drawnKey(run("r1"), "n", "V", {}, { a: true }, [1, 1])).not.toBe(drawnKey(run("r1"), "n", "V", {}, { a: false }, [1, 1]));
    expect(drawnKey(null, "n", "V", {}, {}, [1, 1])).toBe("");
  });
});

describe("a view's setting as sent", () => {
  it("is a number for a numeric setting, a flag for a bool, the text otherwise, nothing when blank", () => {
    expect(settingValue("2048", "int")).toBe(2048);
    expect(settingValue("30kHz", "int")).toBe("30kHz");
    expect(settingValue("50", "float")).toBe(50);
    expect(settingValue("true", "bool")).toBe(true);
    expect(settingValue("hamming", "str")).toBe("hamming");
    expect(settingValue("  ", "int")).toBeUndefined();
  });
});

describe("an axis as read under the drawing", () => {
  it("takes the SI prefix that keeps its numbers short", () => {
    expect(withPrefix(1934960000, "Hz")).toBe("1.935 GHz");
    expect(withPrefix(1934900000, "Hz")).toBe("1.9349 GHz");
    expect(withPrefix(0.0005, "s")).toBe("500 µs");
    expect(withPrefix(0, "s")).toBe("0 s");
    expect(axisLine({ label: "time", unit: "s", start: 0, end: 0.01 })).toBe("time 0 s … 10 ms");
  });
});
