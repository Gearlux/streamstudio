/**
 * The two cards of a graph's contract written as `takes` / `gives` — what the app hands the graph and what it gets
 * back. The server draws them (`Node.side`, `recordstream.flow.side_cards`): each socket stands under a section title
 * (`dataset · train, val`, `record`, `boxes`), and a `row` is a line no wire ends at — a parameter the person sets in
 * the app, a metric a training reports. A contract written as the maps (`inputs:`, `outputs:`, …) has no side and is
 * drawn as it always was.
 */
import type { HostInfo } from "./host";
import { shortClass, type ContractRow, type Json, type ModelNode, type Param } from "./model";

/** Is the node one of the two cards? */
export const isSideCard = (node: Pick<ModelNode, "side">): boolean => (node.side ?? "") !== "";

/** The class line: where what it takes comes from, and the contract's own name. */
export function sideSubtitle(node: ModelNode, host: HostInfo | null): string {
  if (node.side === "takes") return `from ${host?.name ?? "the app that runs the graph"}`;
  const named = node.params.name?.value;
  return typeof named === "string" ? named : "";
}

/** Does a new section start at `index` of a card's lines? */
export const startsSection = (lines: readonly { section?: string }[], index: number): boolean =>
  (lines[index].section ?? "") !== "" && lines[index].section !== lines[index - 1]?.section;

/**
 * The card whose parameter a row is, in a word: its own name for a named one (`ofdm`), its class for one written in a
 * list or a slot (`FlagOutliers`, never `stream.ops[0]`); `""` for a value at the top of the graph and for a line that
 * names no parameter.
 */
export const rowOwner = (row: ContractRow, owner: ModelNode | undefined): string =>
  owner === undefined ? "" : /[.[]/.test(row.node) ? shortClass(owner.class_path) : row.node;

/** The parameter a row shows and sets: its card's, or — for a value at the top of the graph — one made of the row. */
export function rowParam(row: ContractRow, owner: ModelNode | undefined): Param | undefined {
  if (row.param === "") return undefined;
  if (row.node !== "") return owner?.params[row.param];
  const type: Json | undefined = row.schema.type;
  return {
    name: row.param,
    type: typeof type === "string" ? type : "object",
    value: row.value,
    default: row.value,
    doc: "a value at the top of the graph",
    schema: row.schema,
    spelled: true,
    required: false,
  };
}
