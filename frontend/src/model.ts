/**
 * The document model as the routes serve it — a mirror of `streamstudio/document.py`'s JSON (`app._model_dict`)
 * — and the two things the canvas derives from it: React Flow's nodes/edges and the socket-type meet rule.
 *
 * Nothing here is invented on the page: node names, socket names and types, wires and problems are the
 * document's own, so the canvas is a DRAWING of the YAML (docs/rewrite.md §0). The one rule the page needs
 * to apply by itself — may this output be wired into that input? — is `document.py`'s `_meets`, and the
 * half of it the page cannot compute (`issubclass` between registered items, `Stream` into `Source`) is asked
 * from the server once (`GET api/types`) and applied by `compatible`.
 */
import { MarkerType, type Edge, type Node } from "@xyflow/react";
import type { Group } from "./groups";
import type { DirectionsMap } from "./directions";
import type { Side, SidesMap } from "./sides";

/**
 * `subgraph` is a `recordstream.flow.subgraph.Subgraph` step drawn as ONE node (its inside is `Model.inside[name]`);
 * `boundary` is the `<in>` / `<out>` node drawn inside a subgraph (DESIGN §2.6); `values` is a top-level mapping of
 * plain values (`standardize: {only: [], workers: auto}`), a row per key: its field and its output.
 */
export const NODE_KINDS = [
  "source", "op", "algorithm", "engine", "sink", "runnable", "value", "contract", "host", "alias", "subgraph", "boundary",
  "values",
] as const;
export type NodeKind = (typeof NODE_KINDS)[number];

/**
 * `host` is the one wire no text spells: where the host puts what it hands a rooted graph (the host card's `files` into a
 * `FilesSource`'s `files`) — drawn dashed, never saved, and its removal is the server's refusal (`document.host_wires`).
 * `text` is a `${<card>.<key>}` written inside a value, from a values card — drawn dotted, changed in the text tab.
 * `then` joins two consecutive runnables of a sequence (`sequences.ts`): the left one runs first — never saved as a wire,
 * a member is MOVED to change the order.
 * `named` is a top-level card confluid hands a same-named parameter its card spells nothing for (`sets: [!class:…]` beside
 * a file selection reaches its `sets`) — drawn dashed, never saved: the key's NAME is the wire (`document._handed_by_name`).
 * `feed` carries a stream box's records where no op wire does (`sequences.ts`): from its source into its first op, and from
 * its last op into the sink — the stream's own shape, never saved (`document._Builder.feed_chain`).
 */
export const WIRE_KINDS = ["record", "entry", "gate", "bind", "ref", "delivered", "list", "host", "text", "then", "named", "feed"] as const;
export type WireKind = (typeof WIRE_KINDS)[number];

export const GRAPH_KINDS = ["flow", "graph", "contract"] as const;
export type GraphKind = (typeof GRAPH_KINDS)[number];

/** What New… creates (`POST api/graphs {kind}`): a `flow:`, a `Stream` with an `ops:` list, or a flow plus its contract. */
export const NEW_GRAPH_KINDS = ["flow", "pipeline", "source"] as const;
export type NewGraphKind = (typeof NEW_GRAPH_KINDS)[number];

/** A socket type: a registered item class name, a graph slot kind, a JSON-schema scalar word, or `*`. */
export type SocketType = string;

/** A JSON value — what a parameter's `value` / `default` and a schema fragment hold. */
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export interface Socket {
  name: string;
  type: SocketType;
  required: boolean;
  doc: string;
  entry: string;
  /** On a contract's two cards, the title it stands under (`dataset · train, val`); blank or absent elsewhere. */
  section?: string;
  /** On those cards, whether the app — or a record — can do without it. */
  optional?: boolean;
}

/**
 * A line of a contract's card that no wire ends at (`contract.ts`): a parameter the person sets in the app — `param` of
 * the card `node`, or with a blank `node` the top-level value `param`, whose `value` and `schema` the row carries — or
 * a plain name (a metric, the file a model is kept in), its `param` blank.
 */
export interface ContractRow {
  name: string;
  section: string;
  node: string;
  param: string;
  value: Json;
  schema: Record<string, Json>;
}

/**
 * The mark a card draws after an input's name: `*` for an input nothing may leave unwired, nothing for any other — a
 * root's `optional` slot (the host has its own answer when it is left unwired) comes with `required: false`.
 */
export const requiredMark = (socket: Socket): string => (socket.required ? "*" : "");

export interface Param {
  name: string;
  type: SocketType; // the JSON-schema word (`number`, `integer`, `string`, `boolean`) or `List[str]` / `object`
  value: Json;
  default: Json;
  doc: string;
  schema: Record<string, Json>;
  spelled: boolean;
  required: boolean;
  /** The top-level key the document reads the value from (`stop: !ref:limit` → `limit`); blank or absent: none. */
  ref?: string;
  /**
   * The top-level key confluid hands this parameter by its NAME, its card spelling nothing for it (`pattern: [...]` beside
   * a file selection); `value` is then that key's. Blank or absent: none.
   */
  by_name?: string;
  /** When that key holds cards (`sets: [!class:…]`), the cards handed over — each a `named` wire into this parameter. */
  by_name_cards?: string[];
  /** When that key reads other keys (`sets: [!ref:folder]`), the key as the text spells it; `value` is what they hold. */
  by_name_spelled?: string;
}

/** A value as one line: a text as it is (`""` when empty), anything else as JSON. */
const valueLine = (value: Json): string =>
  typeof value === "string" && value !== "" ? value : JSON.stringify(value ?? null);

/**
 * What a field handed a top-level key by its name shows: the value, the cards wired in (`← sets[0]`), or — when the key
 * reads other keys — its spelling and what they hold (`[!ref:folder] = [""]`).
 */
export const byNameLabel = (param: Param): string =>
  (param.by_name_cards ?? []).length > 0
    ? `← ${(param.by_name_cards ?? []).join(", ")}`
    : param.by_name_spelled
      ? `${param.by_name_spelled} = ${valueLine(param.value)}`
      : valueLine(param.value);

/** Why such a field is not typed in, and where it is changed. */
export const byNameTitle = (param: Param): string =>
  `handed by name from the top-level key ${param.by_name ?? ""}${
    param.by_name_spelled ? `: ${param.by_name_spelled}` : ""
  } — change it in the text tab`;

/** What a field read from a top-level key shows — the key and its value: `limit = 3`, `split_name = train`. */
export const refLabel = (param: Param): string =>
  `${param.ref} = ${typeof param.value === "string" ? param.value : JSON.stringify(param.value ?? null)}`;

/** Why such a field is not typed in, and where its value is changed: a key of a values card on that card. */
export const refTitle = (param: Param): string => {
  const [card, ...key] = (param.ref ?? "").split(".");
  return key.length > 0
    ? `set by ${param.ref} — change ${key.join(".")} on the ${card} card`
    : `set by the top-level key ${param.ref} — change it in the text tab`;
};

/** A values card: a top-level mapping of plain values, each key a field and an output on one row. */
export const isValuesCard = (node: { kind: string }): boolean => node.kind === "values";

export interface ModelNode {
  name: string;
  class_path: string;
  kind: NodeKind;
  params: Record<string, Param>;
  inputs: Socket[];
  outputs: Socket[];
  loc: string;
  source_file: string;
  note: string;
  alias_of: string;
  /** The parameter naming a config this card's class starts (a workflow step that runs a config); `""` otherwise. */
  opens?: string;
  /** Which of a contract's two cards it is (`contract.ts`); `""` or absent for any other node. */
  side?: "" | "takes" | "gives";
  /** That card's lines no wire ends at. */
  rows?: ContractRow[];
}

export interface Wire {
  source: string;
  source_socket: string;
  target: string;
  target_socket: string;
  kind: WireKind;
  type: SocketType;
}

export interface Problem {
  message: string;
  loc: string;
}

export interface Model {
  nodes: ModelNode[];
  wires: Wire[];
  problems: Problem[];
  outputs: string[];
  /**
   * Per subgraph node (by its qualified name, `prep`, `prep/inner`), the model of its inside — recursive, inner node
   * names qualified, with the `<in>`/`<out>` boundary nodes; absent on a server without subgraphs (`levels.ts`).
   */
  inside?: Record<string, Model>;
  /**
   * The level's SEQUENCES — a runnable's list of runnables run in list order (a `Sequence`'s `steps`), each drawn as a
   * box around its members (`sequences.ts`); absent on a server without them.
   */
  sequences?: SequenceList[];
  /**
   * The level's STREAM BOXES — a Stream drawn as its source, its ops in list order and the sink its runnable writes to,
   * left to right (`sequences.ts`); absent on a server without them.
   */
  streams?: StreamList[];
  /**
   * The file the level's steps are read from when they are another file's — a pipeline used as one step: drawn, never
   * changed from here (the server refuses every edit there); `""` or absent for the graph's own.
   */
  read_only?: string;
}

/**
 * One box's list: the node holding it, its slot, and its members in list order (`runnable.steps[0]`, …). A stream box
 * (`StreamList`, as `sequences.ts` reads it) also carries its stream, source and sink.
 */
export interface SequenceList {
  holder: string;
  slot: string;
  members: string[];
  /** A stream box: the Stream node holding the op list (`runnable.stream`) — the holder is the runnable holding it. */
  stream?: string;
  /** A stream box: the source written in the stream's `source` slot, before the first op. */
  source?: string | null;
  /** A stream box: the sink its holder writes the records to, after the last op. */
  sink?: string | null;
}

/** One stream box as the server lists it (`document.StreamBox`): the holder is the stream itself when no runnable holds it. */
export interface StreamList {
  holder: string;
  stream: string;
  slot: string;
  members: string[];
  source: string | null;
  sink: string | null;
}

/** `{node name: [x, y]}` — the sidecar's shape. */
export type Positions = Record<string, [number, number]>;

export interface GraphSummary {
  name: string;
  path: string;
  kind: GraphKind;
  /** The editor holds changes to it not yet written (Explicit Save). */
  dirty: boolean;
}

export interface Graph extends GraphSummary {
  text: string;
  model: Model;
  positions: Positions;
  /** The sidecar's `groups:` block — boxes drawn around nodes, never part of the document (`groups.ts`). */
  groups: Group[];
  /** The sidecar's `sides:` block — the side of its card each node's connectors were put on (`sides.ts`). */
  sides?: SidesMap;
  /** The sidecar's `directions:` block — the sequence and stream boxes turned to run top to bottom (`directions.ts`). */
  directions?: DirectionsMap;
  history_depth: number;
  /** Present (`true`) only while unsaved work is held AND a file of the graph says something else on disk now. */
  disk_changed?: boolean;
  /** The scopes the graph declares (`quick: !scope:quick`) — what the bar's scope chooser offers. */
  scopes?: string[];
  /** Why the graph is READ-ONLY (its host shows a file it never changes); `""` or absent while it is not. */
  read_only?: string;
}

/** `GET api/graphs/<name>/form`: per node, the JSON-schema `properties` of its constructor. */
export type Form = Record<string, Record<string, Record<string, Json>>>;

/** `GET api/types`: per socket type, the types it may be wired INTO (its registered ancestors / declared supertypes). */
export type Supertypes = Record<SocketType, SocketType[]>;

// ---------------------------------------------------------------------------------------------------
// the meet rule
// ---------------------------------------------------------------------------------------------------

export const ANY: SocketType = "*";

/**
 * `document.py`'s `_meets(source, target)`, with the server's table standing in for `issubclass`:
 * identical types meet, the wildcard meets everything, and a type meets each of its listed supertypes.
 */
export function compatible(source: SocketType, target: SocketType, types: Supertypes): boolean {
  if (source === target || source === ANY || target === ANY) return true;
  return (types[source] ?? []).includes(target);
}

// ---------------------------------------------------------------------------------------------------
// handles: `in:<socket>` on the left, `out:<socket>` on the right — the prototype's convention
// ---------------------------------------------------------------------------------------------------

export type HandleKind = "in" | "out";

export const handleId = (kind: HandleKind, socket: string): string => `${kind}:${socket}`;

export function parseHandle(id: string | null | undefined): { kind: HandleKind; socket: string } | undefined {
  if (!id) return undefined;
  const colon = id.indexOf(":");
  if (colon < 0) return undefined;
  const kind = id.slice(0, colon);
  if (kind !== "in" && kind !== "out") return undefined;
  return { kind, socket: id.slice(colon + 1) };
}

/** The type of a node's socket by handle id: an input, an output, or — for `in:` — a constructor parameter (a `bind:` target). */
export function socketType(node: ModelNode, handle: string | null | undefined): SocketType | undefined {
  const parsed = parseHandle(handle);
  if (!parsed) return undefined;
  if (parsed.kind === "out") return node.outputs.find((s) => s.name === parsed.socket)?.type;
  return node.inputs.find((s) => s.name === parsed.socket)?.type ?? node.params[parsed.socket]?.type;
}

// ---------------------------------------------------------------------------------------------------
// React Flow arrays
// ---------------------------------------------------------------------------------------------------

/**
 * A document node on the canvas — every class through the ONE component (`canvas/GenericNode.tsx`). In a sequence's box
 * (`sequences.ts`) the holder carries `sequenceSlot` (its list's item inputs are not drawn: the box shows them) and a
 * member its place, `step` (0-based). In a stream box a member's badge says `op` (`stepWord`), and the sockets whose
 * every wire the box draws as its shape (the Stream's `source` and `ops[…]`, the runnable's `stream` and `sink`) are not
 * drawn (`hidden`, `in:<name>` / `out:<name>`).
 */
export type GenericNode = Node<
  {
    node: ModelNode;
    sequenceSlot?: string;
    step?: number;
    stepWord?: string;
    hidden?: string[];
    /** Placed in a box that runs top to bottom; `faces` are the sides its connectors take for the box's wires. */
    boxDown?: boolean;
    faces?: Record<string, Side>;
  },
  "generic"
>;

/** A group's box: the sidecar's group and the members it draws (a member the model no longer has is left out). */
export type GroupNode = Node<{ group: Group; members: string[] }, "group">;

/** A sequence's box: its holder's list, drawn around the holder and the members (`sequences.ts`). */
/** `down`: the box runs top to bottom; `runDown`: so does the box it is a member of. */
export type SequenceNode = Node<
  { list: SequenceList; title: string; member?: boolean; down?: boolean; runDown?: boolean },
  "sequence"
>;

export type CanvasNode = GenericNode | GroupNode | SequenceNode;

/** What an edge carries: the document wire's kind and type — every edge IS a wire of the document. */
export interface EdgeData extends Record<string, unknown> {
  kind: WireKind;
  type: SocketType;
  /**
   * The wire's own ends, when the edge is drawn between OTHER nodes: a sequence's `then` wire into or out of a member that
   * holds a sequence of its own runs to that member's box (`sequences.ts`), not to its card.
   */
  ends?: { source: string; target: string };
  /** Which lane the wire takes past the cards in its way: one per output that has wires (`routes.ts`). */
  lane?: number;
}
export type CanvasEdge = Edge<EdgeData>;

/**
 * An edge's id: the wire's two ends, `wire:source.class_names->contract.classes` — what a test finds it by (`data-id`),
 * the same across redraws while the wire is there; `#2`, `#3` … when the model lists one wire more than once.
 */
function edgeIds(wires: Wire[]): string[] {
  const seen = new Map<string, number>();
  return wires.map((wire) => {
    const id = `wire:${wire.source}.${wire.source_socket}->${wire.target}.${wire.target_socket}`;
    const count = (seen.get(id) ?? 0) + 1;
    seen.set(id, count);
    return count === 1 ? id : `${id}#${count}`;
  });
}

/** The document's nodes and wires as React Flow's arrays; the node id IS the document's node name. */
export function modelToFlow(model: Model, positions: Positions): { nodes: GenericNode[]; edges: CanvasEdge[] } {
  const nodes: GenericNode[] = model.nodes.map((node) => {
    const [x, y] = positions[node.name] ?? [0, 0];
    return { id: node.name, type: "generic", position: { x, y }, data: { node } };
  });
  const ids = edgeIds(model.wires);
  const outputs = [...new Set(model.wires.map((wire) => `${wire.source}.${wire.source_socket}`))];
  const edges: CanvasEdge[] = model.wires.map((wire, index) => ({
    id: ids[index],
    type: "wire",
    source: wire.source,
    sourceHandle: handleId("out", wire.source_socket),
    target: wire.target,
    targetHandle: handleId("in", wire.target_socket),
    className: `wire wire-${wire.kind}`,
    // a sequence's order reads as arrows: the left runnable runs first
    ...(wire.kind === "then" ? { markerEnd: { type: MarkerType.ArrowClosed, color: THEN_COLOR, width: 16, height: 16 } } : {}),
    data: { kind: wire.kind, type: wire.type, lane: outputs.indexOf(`${wire.source}.${wire.source_socket}`) },
  }));
  return { nodes, edges };
}

// ---------------------------------------------------------------------------------------------------
// colours: fixed for the structural types, hashed (stable) for item types the page has never seen
// ---------------------------------------------------------------------------------------------------

/** A sequence's `then` wires and `after` / `then` sockets (`document.RUN`). */
const THEN_COLOR = "#ef9a9a";

const FIXED_COLORS: Record<string, string> = {
  Record: "#ffd54f",
  Run: THEN_COLOR,
  Stream: "#4db6ac",
  Source: "#26a69a",
  Op: "#7986cb",
  Sink: "#a1887f",
  "List[str]": "#90a4ae",
  number: "#90a4ae",
  integer: "#90a4ae",
  string: "#b0bec5",
  boolean: "#b0bec5",
  object: "#78909c",
  "*": "#eeeeee",
};

export function socketColor(type: SocketType): string {
  const fixed = FIXED_COLORS[type];
  if (fixed) return fixed;
  let hash = 0;
  for (const char of type) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return `hsl(${Math.abs(hash) % 360} 70% 62%)`;
}

/** The class short name — `recordstream.ops.numpy.Threshold` → `Threshold`; blank for a synthetic node. */
export const shortClass = (classPath: string): string => classPath.split(".").pop() ?? "";
