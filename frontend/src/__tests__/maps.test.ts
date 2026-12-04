import { describe, expect, it } from "vitest";
import { editsAsMap, entryDropMap, entryNames, rowsProblem, rowsToSend } from "../maps";
import type { Param } from "../model";

const param = (value: unknown, ref = ""): Param =>
  ({ name: "settings", type: "object", value, default: null, doc: "", schema: {}, spelled: true, required: false, ref }) as never;
const OPTIONAL_MAP = { anyOf: [{ type: "object", additionalProperties: true }, { type: "null" }] };

describe("which parameter the map editor edits", () => {
  it("a map, or nothing where the schema takes a map", () => {
    expect(editsAsMap(param({ a: 1 }), OPTIONAL_MAP)).toBe(true);
    expect(editsAsMap(param(null), OPTIONAL_MAP)).toBe(true);
    expect(editsAsMap(param({ a: 1 }), {})).toBe(true);
  });

  it("never a list, a text, nothing where no map is taken, or a value read from a key", () => {
    expect(editsAsMap(param(["a"]), OPTIONAL_MAP)).toBe(false);
    expect(editsAsMap(param("x"), { type: "string" })).toBe(false);
    expect(editsAsMap(param(null), { type: "string" })).toBe(false);
    expect(editsAsMap(param({ a: 1 }, "knobs.map"), OPTIONAL_MAP)).toBe(false);
  });
});

describe("the rows the map editor sends", () => {
  it("leaves out a row with neither name nor value, and trims the names", () => {
    expect(
      rowsToSend([
        { key: " a ", text: "1", lines: false },
        { key: "", text: " ", lines: false },
      ]),
    ).toEqual([{ key: "a", text: "1" }]);
  });

  it("refuses a row without a name, an empty value and a name twice", () => {
    expect(rowsProblem([{ key: "", text: "1" }])).toBe("every entry needs a name");
    expect(rowsProblem([{ key: "a", text: " " }])).toBe("a has no value");
    expect(rowsProblem([{ key: "a", text: "1" }, { key: "a", text: "2" }])).toBe("a is written twice");
    expect(rowsProblem([{ key: "a", text: '"${knobs.workers}"' }])).toBe("");
  });
});

describe("a values card's key dropped on a map", () => {
  const card = { name: "knobs", kind: "values", params: {}, outputs: [{ name: "level", type: "number" }] } as never;
  const taker = (value: unknown, ref = "") =>
    ({ name: "run", kind: "algorithm", params: { settings: { ...param(value, ref), schema: OPTIONAL_MAP } } }) as never;

  it("names the map, whatever the key's type", () => {
    expect(entryDropMap(card, "out:level", taker({ a: 1 }), "in:settings")).toBe("settings");
    expect(entryDropMap(card, "out:level", taker(null), "in:settings")).toBe("settings");
  });

  it("nothing for another source, another input, or a map read from a key", () => {
    const op = { name: "mask", kind: "algorithm", params: {}, outputs: [] } as never;
    expect(entryDropMap(op, "out:level", taker({}), "in:settings")).toBeUndefined();
    expect(entryDropMap(card, "out:level", taker({}), "in:other")).toBeUndefined();
    expect(entryDropMap(card, "out:level", taker({}, "knobs.map"), "in:settings")).toBeUndefined();
    expect(entryDropMap(card, "out:level", undefined, "in:settings")).toBeUndefined();
  });

  it("the entries a name would replace", () => {
    expect(entryNames(param({ a: 1, b: 2 }))).toEqual(["a", "b"]);
    expect(entryNames(param(null))).toEqual([]);
  });
});
