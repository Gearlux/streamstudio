/** Open in VS Code: the page's words and its rule for "this graph reads differently now". */
import { describe, expect, it } from "vitest";
import type { Graph } from "../model";
import { differs, openedMessage, saveFirstQuestion } from "../vscode";

const graph = (text: string, nodes: string[] = []): Graph =>
  ({ name: "demo", text, model: { nodes: nodes.map((name) => ({ name })) } }) as unknown as Graph;

describe("Open in VS Code", () => {
  it("asks before opening unsaved work: save, or open the file as it is", () => {
    const asked = saveFirstQuestion("demo.yaml");
    expect(asked.title).toBe("Save demo.yaml first?");
    expect(asked.confirm).toBe("Save and open");
    expect(asked.other).toBe("Open without saving");
    expect(asked.label).toBeUndefined();
  });

  it("says what opened, at its line, and when it is the host's own file", () => {
    const opened = { file: "/g/demo.yaml", line: 0, column: 0, shipped: false };
    expect(openedMessage(opened)).toBe("opened /g/demo.yaml in VS Code");
    expect(openedMessage({ ...opened, line: 7, column: 3 })).toBe("opened /g/demo.yaml:7 in VS Code");
    expect(openedMessage({ ...opened, shipped: true })).toContain("the file the host ships");
  });

  it("reads differently when the text or the model does", () => {
    expect(differs(graph("a: 1"), graph("a: 1"))).toBe(false);
    expect(differs(graph("a: 1"), graph("a: 2"))).toBe(true);
    expect(differs(graph("a: 1", ["x"]), graph("a: 1", ["y"]))).toBe(true);
  });
});
