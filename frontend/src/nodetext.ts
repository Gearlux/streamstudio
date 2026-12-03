/**
 * The node tab's dump of the selected nodes: each node as the YAML it would read if every parameter were written out —
 * the value the document spells, else the constructor's default (marked `# default`), a value read from a top-level key
 * marked with its `!ref:`, and what is wired into the node. Read from the drawn model only (under a ticked scope, the
 * scope's values): nothing is asked of the server and nothing here is written.
 */
import { findNode } from "./levels";
import type { Json, Model, ModelNode, Param, Wire } from "./model";

/** A plain text YAML reads back as that same text, unquoted. */
const PLAIN = /^[A-Za-z_./~][\w./~@ -]*$/;
const WORDS = /^(true|false|yes|no|on|off|null|~)$/i;

/** One value in YAML flow style: a plain text bare, any other text quoted, a list or a map as flow (valid YAML). */
export function yamlValue(value: Json | undefined): string {
  if (value === undefined || value === null) return "null";
  if (typeof value === "string")
    return PLAIN.test(value) && !WORDS.test(value) && value.trimEnd() === value ? value : JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(yamlValue).join(", ")}]`;
  if (typeof value === "object")
    return `{${Object.entries(value)
      .map(([key, item]) => `${yamlValue(key)}: ${yamlValue(item)}`)
      .join(", ")}}`;
  return String(value);
}

/** Why a parameter's value is what it is, as the comment after it: blank when the document spells it in place. */
export function paramNote(param: Param): string {
  if (param.ref) return `!ref:${param.ref}`;
  if (param.by_name) return `handed by name from ${param.by_name}`;
  if (param.spelled) return "";
  return param.required ? "required, not set" : "default";
}

/** The model of the level that holds `name` (the top's, or a subgraph's inside), where its wires are. */
export function levelHolding(model: Model, name: string): Model | undefined {
  if (model.nodes.some((node) => node.name === name)) return model;
  for (const inside of Object.values(model.inside ?? {})) {
    const found = levelHolding(inside, name);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** The wires into `name`: a `then` wire only orders a sequence and a `feed` wire only joins a stream box — left out. */
const wiresInto = (level: Model, name: string): Wire[] =>
  level.wires.filter((wire) => wire.target === name && wire.kind !== "then" && wire.kind !== "feed");

/** `file:line:col` with the file by its name alone: `/home/me/graphs/demo.yaml:4:11` → `demo.yaml:4:11`. */
export const shortLoc = (loc: string): string => loc.slice(loc.lastIndexOf("/") + 1);

/** Lines laid out as `text  # note`, the notes in one column. */
function aligned(rows: Array<[string, string]>): string[] {
  const width = Math.max(0, ...rows.filter(([, note]) => note !== "").map(([text]) => text.length));
  return rows.map(([text, note]) => (note === "" ? text : `${text.padEnd(width)}  # ${note}`));
}

/** One node's dump: a heading comment, its class line, every parameter, then the wires into it. */
export function nodeText(node: ModelNode, level: Model | undefined): string {
  const where = node.loc ? ` · ${shortLoc(node.loc)}` : ""; // the file's full path is in the text tab
  const lines = [`# ${node.name} — ${node.kind}${where}`];
  if (node.alias_of) lines.push(`# the same object as ${node.alias_of}`);
  lines.push(`${yamlValue(node.name)}: !class:${node.class_path || "?"}`);
  const params = Object.values(node.params);
  const rows: Array<[string, string]> = params.map((param) => [
    `  ${yamlValue(param.name)}: ${yamlValue(param.value)}`,
    paramNote(param),
  ]);
  const wires = level === undefined ? [] : wiresInto(level, node.name);
  if (wires.length > 0) {
    rows.push(["  # wired in", ""]);
    for (const wire of wires)
      rows.push([`  ${yamlValue(wire.target_socket)}: ← ${wire.source}.${wire.source_socket}`, `${wire.kind} wire`]);
  }
  if (params.length === 0 && wires.length === 0) rows.push(["  # no parameters", ""]);
  return [...lines, ...aligned(rows)].join("\n");
}

/** The dump of every selected node, in the selection's order, a blank line between two; blank for none found. */
export function selectionText(model: Model, names: readonly string[]): string {
  return names
    .map((name) => {
      const node = findNode(model, name);
      return node === undefined ? "" : nodeText(node, levelHolding(model, name));
    })
    .filter((text) => text !== "")
    .join("\n\n");
}
