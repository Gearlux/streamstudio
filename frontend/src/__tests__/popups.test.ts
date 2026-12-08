import { describe, expect, it } from "vitest";
import type { Run } from "../api";
import {
  axisLine,
  closed,
  drawingShown,
  drawnKey,
  isTree,
  layerOn,
  legendOf,
  opened,
  plotKey,
  popupId,
  raised,
  settingValue,
  summaryIn,
  swatchName,
  switchableLines,
  withLines,
  withPrefix,
} from "../popups";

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

describe("a view popup's plots and layers", () => {
  const series = {
    payload: "series",
    x: { label: "time", unit: "s", values: [0, 1] },
    y: { label: "", unit: "" },
    lines: [
      { name: "I", values: [1, 2] },
      { name: "Q", values: [3, 4] },
    ],
  };

  it("asks a plot again for each run and generation, never for a switched line", () => {
    expect(plotKey(run("a"), "stream.ops[0]", "psd")).not.toBe(plotKey(run("b"), "stream.ops[0]", "psd"));
    expect(plotKey(run("a", 1), "stream.ops[0]", "psd")).not.toBe(plotKey(run("a", 0), "stream.ops[0]", "psd"));
    expect(plotKey(null, "stream.ops[0]", "psd")).toBe("");
  });

  it("shows every plot until the person switches one off", () => {
    expect(layerOn({}, "psd")).toBe(true);
    expect(layerOn({ psd: false }, "psd")).toBe(false);
    expect(layerOn({ psd: false }, "power")).toBe(true);
  });

  it("draws the drawing while its picture or a layer on it is on", () => {
    const listed = [
      { name: "picture", shown: true },
      { name: "bands", shown: true },
      { name: "mask", shown: false },
    ];
    expect(drawingShown(undefined, {})).toBe(true);
    expect(drawingShown(listed, { picture: false })).toBe(true); // the bands, on black
    expect(drawingShown(listed, { picture: false, bands: false })).toBe(false);
    expect(drawingShown(listed, { picture: false, bands: false, mask: true })).toBe(true);
  });

  it("switches a series' lines, keeping each line's place so its colour stays", () => {
    expect(switchableLines(series)).toEqual(["I", "Q"]);
    expect(switchableLines({ ...series, lines: [series.lines[0]] })).toEqual([]);
    expect(switchableLines({ payload: "scatter", ids: [] })).toEqual([]);
    expect(withLines(series, [])).toBe(series);
    expect(withLines(series, ["I"])).toEqual({ ...series, lines: [{ name: "I", values: [null, null] }, series.lines[1]] });
    expect(withLines(series, ["I", "Q"])).toBeNull();
  });
});

describe("a layer's swatches name its types", () => {
  it("by the label, and the boxes of a set without one as `no label`", () => {
    expect(swatchName("NR_SSB")).toBe("NR_SSB");
    expect(swatchName(3)).toBe("3");
    expect(swatchName(null)).toBe("no label");
    expect(swatchName(undefined)).toBe("no label");
  });
});

describe("the legend stands apart from the switches", () => {
  const layers = [
    { name: "picture", kind: "base", shown: true },
    { name: "bands", kind: "boxes", shown: true, colours: [{ label: "5GNR", colour: "#ffffff" }] },
    {
      name: "blocks",
      kind: "boxes",
      shown: true,
      colours: [
        { label: "NR_SSB", colour: "#f58231" },
        { label: "NR_PDCCH", colour: "#ffd8b1" },
      ],
    },
    { name: "mask", kind: "mask", shown: false, colours: [{ value: 1, label: "PSS", colour: "#ff7f0e" }] },
  ];

  it("names each type of each layer drawn, the drawing itself left out", () => {
    expect(legendOf(layers, {}).map((one) => [one.name, one.rows.map((row) => row.label)])).toEqual([
      ["bands", ["5GNR"]],
      ["blocks", ["NR_SSB", "NR_PDCCH"]],
    ]);
  });

  it("follows the switches: a layer switched off leaves it, a mask switched on joins it", () => {
    expect(legendOf(layers, { blocks: false, mask: true }).map((one) => one.name)).toEqual(["bands", "mask"]);
    expect(legendOf(undefined, {})).toEqual([]);
  });
});
