/**
 * The ONE node component. Every node of every document renders through it, driven by the model's node:
 * the title is the node's NAME plus its class short name and a kind badge; each input and output is a typed,
 * coloured handle; each constructor parameter is a row with a widget (`ParamWidget`) AND a small target handle
 * (a `bind:` wire lands on a parameter). Nothing is per class — a new op class needs no page change (§2.3).
 *
 * Inside a subgraph a node's name is QUALIFIED (`prep/grey`, DESIGN §2.6): the title shows the step's own name
 * (`grey`) and every hook and every edit keeps the qualified one. Two kinds are drawn their own way by the same
 * component: a SUBGRAPH node (a `Subgraph` step drawn as one node) lists the steps inside it under an "open" button
 * — the button, a double-click on the card (the canvas) or Open in its menu shows its inside; a BOUNDARY node is a
 * subgraph's `<in>` / `<out>`, where the record enters and leaves it — a small pill, never renamed.
 *
 * A graph's ROOT (a `GraphContract`, kind `contract`) shows only what is connected to it: its sockets — one input per
 * output slot it must be delivered, one per record entry its records carry, one per optional slot (no `*`: the host has
 * its own answer when it is left unwired) — and, on the class line, the contract's `name` (`classification source`)
 * instead of `GraphContract`. Its declaration (`name`, `inputs`, `outputs`, `optional`, `records`, `delivered`) is the
 * document's text, never a row of widgets. A slot or entry filled by a value written straight under `delivered:`
 * (`classes: [cat, dog]`, `input: pixels`) shows that value on its row (`data-filled`). What the contract's `inputs`
 * declare is the HOST card's (`<host>`, kind `host`): titled after the host (`from annotaide`, `from the host`
 * standalone, `data-host-title`), never renamed — it is no node of the document.
 *
 * A contract written as `takes` / `gives` is drawn as two cards of those names (`contract.ts`, `data-side`): the host
 * card lists what the app hands the graph, the root what it gets back, each under section titles (`data-section`). An
 * open socket is one the app, or a record, can do without; a line with a square is a parameter the person sets in the
 * app (`data-setting`) — the same field, with the same write, as on the card that has it.
 *
 * Double-clicking the name edits it in place: Enter is `POST …/rename` (the key, every reference, the sidecar
 * entry and group membership in ONE edit), the typed name kept on the node's level (`mono` inside prep is sent
 * as `prep/mono`); a refused name (one in use, a list member) leaves the old name and the page shows the server's
 * message. After a run, the node carries its status (`data-run-status`: ok / paused / error / dropped / not
 * reached — coloured), its wall time and its generation, read from the latest run.
 *
 * Every element a test needs is addressable by `data-*`: the root by `data-node` / `data-kind` / `data-class`, the class
 * line by `data-subtitle`
 * (and `data-run-status` / `data-generation` after a run), a handle by `data-node` / `data-socket` / `data-type` /
 * `data-kind`, a widget by `data-param`, the rename field by `data-rename`, a subgraph's open button by
 * `data-open-subgraph` and its step list by `data-inner-steps`, a source slot's Set source… button by `data-set-slot`
 * (`slots.ts` — a source goes into a slot as a class and its values, never as a drawn wire).
 *
 * The record comes first: where the card takes one and gives one, its `record` input and output share the top row, so
 * the line the records take runs straight through a chain of cards, above the entries each of them reads and writes.
 *
 * Where the input and output sockets sit is `sides.ts`'s: the side chosen for the node (`SidesContext`), else the
 * level's direction — on a level drawn top to bottom (`DownContext`, `layout.runsDown`, `down` on the card) the top and
 * bottom edges, else the left and right ones. On a top or bottom edge they leave their rows and are spread evenly
 * across it in row order; a parameter's small handle stays on its row, on the right when the inputs are there.
 *
 * In a box that runs top to bottom (`directions.ts`) a card's sockets sit left and right whatever the level's
 * direction, but the box's own wires take theirs where they run (`data.faces`, `sequences.boxFaces`) unless the person
 * chose a side; a member's `after` / `then` sit on the card's top and bottom edges.
 *
 * In a sequence's box (`sequences.ts`) a member's `after` / `then` sockets (type `Run`, its place in the run order) sit on
 * the edges of its title bar, so the `then` wires run straight from one title to the next; the title says the step's
 * own `name` (else its `title`) with its place (`step 3`), the class line its node name and class. The holder does not
 * draw its list's item inputs (`steps[0]`, …): the box holds them.
 */
import { Fragment, useContext, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Handle, Position, useUpdateNodeInternals, type NodeProps } from "@xyflow/react";
import { DownContext, SidesContext, useEditor } from "../context";
import { isSideCard, rowOwner, rowParam, sideSubtitle, startsSection } from "../contract";
import { hostCardTitle } from "../host";
import { isBoundary, levelOfNode, renamedTo, shortName } from "../levels";
import {
  handleId,
  isValuesCard,
  requiredMark,
  shortClass,
  socketColor,
  type ContractRow,
  type GenericNode,
  type HandleKind,
  type Json,
  type ModelNode,
  type Socket,
} from "../model";
import { editsAsMap } from "../maps";
import { fullValue, nodeBy, nodeMark, paramLock, setBy } from "../scopes";
import { SEQ_RUN_X } from "../sequences";
import { drawnSides, edgePlace, onEdge, type Connectors, type Side } from "../sides";
import { isSourceSlot } from "../slots";
import { ParamWidget, valuesOf } from "./ParamWidget";

/** The `param.doc` of a value written straight under a root's `delivered:` (`document.DELIVERED_LITERALLY`). */
const DELIVERED_LITERALLY = "delivered literally";

/** A filled slot's value as its row shows it: a word as it is, anything else as JSON. */
const filledText = (value: Json): string => (typeof value === "string" ? value : JSON.stringify(value));

/** The type of a sequence member's `after` / `then` sockets (`document.RUN`): drawn on the title bar, never as a row. */
const RUN = "Run";

/** A sequence member's own words for itself: its `name`, else its `title` (blank: none). */
function stepLabel(node: ModelNode): string {
  for (const key of ["name", "title"]) {
    const value = node.params[key]?.value;
    if (typeof value === "string" && value.trim() !== "") return value;
  }
  return "";
}

/** What the class line says: a root's contract name, the class short name, or — without a class — what the node is. */
function classLine(node: ModelNode): string {
  const named = node.params.name?.value;
  if (node.kind === "contract" && typeof named === "string" && named !== "") return named;
  const cls = shortClass(node.class_path);
  if (cls) return cls;
  if (node.kind === "host") return "what the host provides";
  if (isBoundary(node))
    return shortName(node.name) === "<out>"
      ? `the record ${levelOfNode(node.name)} returns`
      : `the record ${levelOfNode(node.name)} receives`;
  return "";
}

export function GenericNodeView({ data, selected }: NodeProps<GenericNode>) {
  const { graph, host, form, run, scoped, setParam, chooseSlot, editMap } = useEditor();
  const node = data.node;
  const step = data.step;
  // a stream box's op is named by its place (`op 2`); an op's `name` is no title of its own
  const stepWord = data.stepWord ?? "step";
  const label = step === undefined || data.stepWord !== undefined ? "" : stepLabel(node);
  // a stream box draws what holds what: the sockets only those wires used are not drawn (`sequences.boxShape`)
  const hidden = new Set(data.hidden ?? []);
  // a sequence's holder: its list's items are the box's members, not inputs of this card
  const slot = data.sequenceSlot;
  const isItem = (name: string): boolean => slot !== undefined && name.startsWith(`${slot}[`) && /\[\d+\]$/.test(name);
  const inputs = node.inputs.filter((socket) => socket.type !== RUN && !isItem(socket.name) && !hidden.has(`in:${socket.name}`));
  const side = isSideCard(node);
  const given = node.outputs.filter((socket) => socket.type !== RUN && !hidden.has(`out:${socket.name}`));
  const recordOut = given.find((socket) => socket.name === "record");
  const outputs = recordOut ? [recordOut, ...given.filter((socket) => socket !== recordOut)] : given;
  // a member that holds a sequence of its own: its box's title bar carries its place in the outer order
  const runIn = slot === undefined ? node.inputs.find((socket) => socket.type === RUN) : undefined;
  const runOut = slot === undefined ? node.outputs.find((socket) => socket.type === RUN) : undefined;
  const schemas = form[node.name] ?? {};
  // a graph's root shows only its sockets: its declaration is the document's text, never a row of widgets
  const params = node.kind === "contract" ? [] : Object.values(node.params);
  // a values card: each key is ONE row, its field and the output every `!ref:<card>.<key>` is wired from
  const block = isValuesCard(node);
  const values = valuesOf(node.params);
  const status = run?.statuses[node.name];
  const traced = status === undefined ? undefined : run?.trace.nodes.find((entry) => entry.node === node.name);
  const generation = run?.generations[node.name];
  // a box that runs top to bottom lays its cards' sockets out itself: left and right, but for the box's own wires
  const boxDown = data.boxDown === true;
  const down = useContext(DownContext) && !boxDown;
  const mark = nodeMark(scoped, node.name);
  const chosen = useContext(SidesContext)[node.name];
  const sides = drawnSides(chosen, down);
  const faces = data.faces ?? {};
  const updateNodeInternals = useUpdateNodeInternals();
  // the handles moved: React Flow measures them again — only on a MOVE, never as a card mounts (measured: re-measuring
  // every card on mount held back the first fit of a host's panel and of a subgraph's inside)
  const placed = `${sides.inputs} ${sides.outputs} ${boxDown} ${JSON.stringify(faces)}`;
  const drawnPlaced = useRef(placed);
  useEffect(() => {
    if (drawnPlaced.current === placed) return;
    drawnPlaced.current = placed;
    updateNodeInternals(node.name);
  }, [placed, node.name, updateNodeInternals]);
  // a values card's outputs are its keys' rows
  const counts = { inputs: inputs.length, outputs: block ? params.length : outputs.length };
  const edge = (which: Connectors, index: number) => edgePlace(sides, which, index, counts);
  const paramSide: Side = sides.inputs === "right" ? "right" : "left";
  // one connector's side: the person's for the card's inputs or outputs, else the box's for this wire, else the card's
  const sideOf = (which: Connectors, name: string): Side =>
    chosen?.[which] ?? faces[handleId(which === "inputs" ? "in" : "out", name)] ?? sides[which];
  const placeOf = (which: Connectors, name: string, index: number): EdgePlace | undefined => {
    const side = sideOf(which, name);
    if (!onEdge(side)) return undefined;
    return side === sides[which] ? edge(which, index) : { at: SEQ_RUN_X };
  };
  const rowClass = (which: Connectors, side: Side): string => {
    const end = which === "inputs" ? "in" : "out";
    const across = which === "inputs" ? "right" : "left";
    return `row ${end}${onEdge(side) ? " on-edge" : side === across ? ` on-${across}` : ""}`;
  };
  // the record in and out share the card's top row, each at its own side of it
  const through =
    recordOut !== undefined &&
    inputs[0]?.name === "record" &&
    sideOf("inputs", "record") === "left" &&
    sideOf("outputs", "record") === "right";
  const section = (lines: readonly { section?: string }[], index: number) =>
    side && startsSection(lines, index) ? (
      <div className="section" data-section={lines[index].section}>
        {lines[index].section}
      </div>
    ) : null;
  const outputRow = (socket: Socket, index: number) => (
    <div className={rowClass("outputs", sideOf("outputs", socket.name))} key={`out:${socket.name}`}>
      <span className="label">
        <i>{typeText(socket)}</i>
        {socket.name}
      </span>
      <SocketHandle
        node={node}
        kind="out"
        name={socket.name}
        type={socket.type}
        doc={socket.doc}
        open={socket.optional}
        side={sideOf("outputs", socket.name)}
        edge={placeOf("outputs", socket.name, index)}
      />
    </div>
  );
  /** A member's `after` / `then`: on the title bar's left and right, in a box that runs down on the card's top and bottom. */
  const runSocket = (kind: HandleKind) => {
    const socket = kind === "in" ? runIn : runOut;
    if (!socket) return null;
    const downwards = boxDown ? { side: (kind === "in" ? "top" : "bottom") as Side, edge: { at: SEQ_RUN_X } } : {};
    return <SocketHandle node={node} kind={kind} name={socket.name} type={socket.type} doc={socket.doc} run {...downwards} />;
  };

  return (
    <div
      className={`gnode kind-${node.kind}${down ? " down" : ""}${selected ? " selected" : ""}${mark ? ` scope-${mark}` : ""}${nodeBy(scoped, node.name) === "step" ? " step-set" : ""}${status ? ` run-${status.replace(" ", "-")}` : ""}`}
      data-node={node.name}
      data-scope-mark={mark || undefined}
      data-kind={node.kind}
      data-side={node.side || undefined}
      data-inputs-side={sides.inputs}
      data-outputs-side={sides.outputs}
      data-class={node.class_path}
      data-run-status={status}
      data-generation={generation === undefined || generation === null ? undefined : String(generation)}
      title={node.loc}
    >
      {boxDown && runSocket("in")}
      <div className="title">
        {!boxDown && runSocket("in")}
        <NodeName node={node} label={label} />
        {node.opens ? (
          <span className="title-end">
            <span className="badge" data-step={step === undefined ? undefined : String(step + 1)}>
              {step === undefined ? node.kind : `${stepWord} ${step + 1}`}
            </span>
            <ConfigOpen node={node} />
          </span>
        ) : side ? null : (
          <span className="badge" data-step={step === undefined ? undefined : String(step + 1)}>
            {step === undefined ? node.kind : `${stepWord} ${step + 1}`}
          </span>
        )}
        <div className="cls" data-subtitle>
          {side ? sideSubtitle(node, host) : label ? `${node.name} · ${classLine(node)}` : classLine(node)}
        </div>
        {!boxDown && runSocket("out")}
      </div>
      {node.kind === "subgraph" && !through && <SubgraphBar node={node} />}
      {status && (
        <div className="run-badge" title={traced && typeof traced.error === "string" ? traced.error : status}>
          <span className="run-dot" />
          {status}
          {typeof traced?.ms === "number" && <span data-ms>{`${traced.ms.toFixed(2)} ms`}</span>}
          {generation !== undefined && generation !== null && <span className="gen">gen {generation}</span>}
        </div>
      )}
      {!block && recordOut && !through && outputRow(recordOut, 0)}
      {inputs.map((socket, index) => (
        <Fragment key={`in:${socket.name}`}>
          {section(inputs, index)}
          <div className={rowClass("inputs", sideOf("inputs", socket.name))}>
            <SocketHandle
              node={node}
              kind="in"
              name={socket.name}
              type={socket.type}
              doc={socket.doc}
              open={socket.optional}
              side={sideOf("inputs", socket.name)}
              edge={placeOf("inputs", socket.name, index)}
            />
            <span className="label">
              {socket.name}
              {requiredMark(socket) && <b title="an input nothing may leave unwired">{requiredMark(socket)}</b>}
              <i>{typeText(socket)}</i>
              {showsFilled(node, socket) && (
                <span
                  className="filled"
                  data-filled={filledText(node.params[socket.name].value)}
                  title={side ? "written in the contract" : "written under delivered:"}
                >
                  = {filledText(node.params[socket.name].value)}
                </span>
              )}
            </span>
            {through && socket.name === "record" && recordOut && (
              <SocketHandle node={node} kind="out" name="record" type={recordOut.type} doc={recordOut.doc} side="right" />
            )}
            {isSourceSlot(socket) && (
              <button
                type="button"
                className="set-slot nodrag"
                data-set-slot={socket.name}
                title={`choose the ${socket.name} — a class and its values (Set ${socket.name}…)`}
                onDoubleClick={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation(); // the card's own click shows its run entry; this one is the slot's
                  chooseSlot(node.name, socket.name);
                }}
              >
                set…
              </button>
            )}
          </div>
          {through && socket.name === "record" && node.kind === "subgraph" && <SubgraphBar node={node} />}
        </Fragment>
      ))}
      {params.map((param, index) => {
        const set = setBy(scoped, node.name, param.name);
        const lock = paramLock(scoped, node.name, param.name);
        // a card's row is too narrow for `key = value`: what the scope sets is shown as the value itself
        const shown = set && param.ref ? { ...param, ref: "" } : param;
        const full = fullValue(lock, shown);
        return (
          <div
            className={`row param${block && onEdge(sides.outputs) ? " on-edge" : ""}${set ? " scope-set" : ""}${set === "step" ? " step-set" : ""}`}
            key={`param:${param.name}`}
            data-scope-set={set ? param.name : undefined}
            data-set-by={set || undefined}
            title={lock || undefined}
          >
            {!block && <SocketHandle node={node} kind="in" name={param.name} type={param.type} doc={param.doc} side={chosen?.inputs ? paramSide : (faces[handleId("in", param.name)] ?? paramSide)} small />}
            <label title={lock || param.doc}>{param.name}</label>
            <fieldset className="scope-lock" disabled={lock !== ""}>
              <ParamWidget
                key={graph} // another graph's node of the same name gets fresh widgets, never this graph's typed draft
                param={shown}
                schema={{ ...param.schema, ...(schemas[param.name] ?? {}) }}
                onCommit={(value) => setParam(node.name, param.name, value)}
                values={values}
                oneRow
              />
              {editsAsMap(param, { ...param.schema, ...(schemas[param.name] ?? {}) }) && (
                <button
                  type="button"
                  className="edit-map nodrag"
                  data-edit-map={param.name}
                  title={`edit the entries of ${param.name}`}
                  onDoubleClick={(event) => event.stopPropagation()}
                  onClick={(event) => {
                    event.stopPropagation(); // the card's own click shows its run entry; this one is the map's
                    editMap(node.name, param.name);
                  }}
                >
                  edit…
                </button>
              )}
            </fieldset>
            {full && (
              <span className="full-value" data-full-value={param.name}>
                {full}
              </span>
            )}
            {block && <BlockOutput node={node} name={param.name} side={sideOf("outputs", param.name)} edge={placeOf("outputs", param.name, index)} />}
          </div>
        );
      })}
      {!block &&
        outputs.map((socket, index) =>
          socket === recordOut ? null : (
            <Fragment key={`out:${socket.name}`}>
              {section(outputs, index)}
              {outputRow(socket, index)}
            </Fragment>
          ),
        )}
      {(node.rows ?? []).map((row, index, rows) => (
        <Fragment key={`row:${row.section}:${row.node}:${row.name}`}>
          {section(rows, index)}
          <ContractLine row={row} />
        </Fragment>
      ))}
      {node.note && (
        <div className="note" title={node.note}>
          {node.note}
        </div>
      )}
      {boxDown && runSocket("out")}
    </div>
  );
}

/** A socket's type as its row says it; a contract's card says `any` for the type every other meets, and what is optional. */
const typeText = (socket: Socket): string => {
  if (!socket.section) return socket.type;
  const type = socket.type === "*" ? "any" : socket.type;
  return socket.optional ? `${type} · optional` : type;
};

/**
 * Does an input's row say what fills it? A value written in the text does. On the `gives` card an object's name does
 * not: its wire says it; the key a record entry is read from does.
 */
function showsFilled(node: ModelNode, socket: Socket): boolean {
  const filled = node.params[socket.name];
  if (filled?.doc !== DELIVERED_LITERALLY) return false;
  return !isSideCard(node) || socket.entry !== "" || typeof filled.value !== "string";
}

/**
 * A line of a contract's card no wire ends at (`contract.ts`): a parameter the person sets in the app, with a square and
 * the field its own card has; or a plain name — a metric, the file a model is kept in.
 */
function ContractLine({ row }: { row: ContractRow }) {
  const { graph, form, scoped, setParam, cardOf } = useEditor();
  const owner = row.node === "" ? undefined : cardOf(row.node);
  const param = rowParam(row, owner);
  if (param === undefined)
    return (
      <div className="row plain" data-line={row.name}>
        <span className="label">{row.name}</span>
      </div>
    );
  const schema = { ...param.schema, ...(form[row.node]?.[row.param] ?? {}) };
  const lock = paramLock(scoped, row.node, row.param);
  const of = rowOwner(row, owner);
  return (
    <div className="row param setting" data-setting={row.param} data-setting-of={row.node} title={lock || undefined}>
      <span className="set-mark" title="a value the person sets in the app" />
      <label title={lock || param.doc}>
        {of !== "" && <small>{of}</small>}
        {row.name}
      </label>
      <fieldset className="scope-lock" disabled={lock !== ""}>
        <ParamWidget
          key={graph}
          param={param}
          schema={schema}
          onCommit={(value) => setParam(row.node, row.param, value)}
          values={owner === undefined ? undefined : valuesOf(owner.params)}
          oneRow
        />
      </fieldset>
    </div>
  );
}

/** A values card's key, as the output its readers are wired from — on the key's own row, or on a top or bottom edge. */
function BlockOutput({ node, name, side, edge }: { node: ModelNode; name: string; side: Side; edge?: EdgePlace }) {
  const socket = node.outputs.find((output) => output.name === name);
  if (socket === undefined) return null;
  return <SocketHandle node={node} kind="out" name={socket.name} type={socket.type} doc={socket.doc} side={side} edge={edge} small />;
}

/**
 * A card whose class starts a config (a workflow step that runs one, `node.opens`): its button opens that config with
 * what the step hands it (a double-click on the card does the same). It sits in the title row: the card gains no row.
 */
function ConfigOpen({ node }: { node: ModelNode }) {
  const { openConfig } = useEditor();
  return (
    <button
      type="button"
      className="sub-open config-open nodrag"
      data-open-config={node.name}
      title={`open the config its ${node.opens} names, run with what this step hands it (double-click the card does the same)`}
      onDoubleClick={(event) => event.stopPropagation()}
      onClick={() => openConfig(node.name)}
    >
      open ▸
    </button>
  );
}

/** A subgraph node's own look: the steps it holds, and the button that shows them (a double-click does the same). */
function SubgraphBar({ node }: { node: ModelNode }) {
  const { openSubgraph, innerSteps } = useEditor();
  const steps = innerSteps(node.name);
  return (
    <div className="sub-bar">
      <span className="sub-steps" data-inner-steps={steps.join(",")} title={steps.join(" → ")}>
        {steps.length === 0 ? "no steps" : steps.join(" → ")}
      </span>
      <button
        type="button"
        className="sub-open nodrag"
        data-open-subgraph={node.name}
        title="show its inside (double-click the card does the same)"
        onDoubleClick={(event) => event.stopPropagation()}
        onClick={() => openSubgraph(node.name)}
      >
        open ▸
      </button>
    </div>
  );
}

/** The name in the title; a double-click, F2 or Rename… edits it in place (the editor context says which title). */
function NodeName({ node, label = "" }: { node: ModelNode; label?: string }) {
  const { rename, editing: which, setEditing, host } = useEditor();
  const editing = which === `node:${node.name}`;
  const own = shortName(node.name);
  const [draft, setDraft] = useState(own);
  useEffect(() => {
    if (editing) setDraft(own);
  }, [editing, own]);
  if (isBoundary(node)) return <span className="name">{own}</span>;
  if (isSideCard(node) && !editing)
    return (
      <span
        className="name"
        data-side-title
        title={node.side === "takes" ? "what the app hands this graph" : "what the app gets back from this graph"}
      >
        {node.side}
      </span>
    );
  if (node.kind === "host")
    return (
      <span className="name" data-host-title title="what the host hands this graph — not a node of the document">
        {hostCardTitle(host)}
      </span>
    );
  if (!editing && label) {
    // a sequence member is named by its place in the list: its own words stand in the title
    return (
      <span className="name" data-step-label title={`${node.name} — a list member, named by its place; drag it in its box to move it`}>
        {label}
      </span>
    );
  }
  if (!editing) {
    return (
      <span
        className="name"
        title={own === node.name ? "double-click to rename (F2)" : `${node.name} — double-click to rename (F2)`}
        onDoubleClick={(event) => {
          event.stopPropagation(); // a double-click on the name renames; on the card it opens a subgraph
          setEditing(`node:${node.name}`);
        }}
      >
        {own}
      </span>
    );
  }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation(); // the page's shortcuts (g, Ctrl+Z …) are not for a text being typed
    if (event.key === "Escape") setEditing(null);
    if (event.key !== "Enter") return;
    const wanted = draft.trim();
    if (wanted === "" || wanted === own) return setEditing(null);
    // on success the graph answers with the node under its new name, and this component is drawn afresh
    void rename(node.name, renamedTo(node.name, wanted)).then(() => setEditing(null));
  };
  return (
    <input
      className="rename nodrag nopan"
      data-rename
      autoFocus
      value={draft}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => setDraft(event.target.value)}
      onKeyDown={onKeyDown}
      onDoubleClick={(event) => event.stopPropagation()}
      onBlur={() => setEditing(null)}
    />
  );
}

/** A place along a top or bottom edge: spread among that edge's sockets, or so far in from the left. */
type EdgePlace = { index: number; count: number } | { at: number };

const POSITION: Record<Side, Position> = { left: Position.Left, right: Position.Right, top: Position.Top, bottom: Position.Bottom };

interface SocketHandleProps {
  node: ModelNode;
  kind: HandleKind;
  name: string;
  type: string;
  doc: string;
  small?: boolean;
  /** Drawn open: what the app, or a record, can do without (a contract's card). */
  open?: boolean;
  /** A sequence member's `after` / `then`. */
  run?: boolean;
  /** The card's side the socket sits on; left for an input and right for an output when not given. */
  side?: Side;
  /** On the top or bottom edge: where along it. */
  edge?: EdgePlace;
}

/**
 * A typed handle: `in:<name>` on the left, `out:<name>` on the right unless `side` says another — spread along that
 * edge when `edge` is given — coloured by type, described by `data-*`.
 */
function SocketHandle({ node, kind, name, type, doc, small, open, run, side, edge }: SocketHandleProps) {
  const position = POSITION[side ?? (kind === "in" ? "left" : "right")];
  const across = edge === undefined ? {} : { left: "at" in edge ? edge.at : `${((edge.index + 1) / (edge.count + 1)) * 100}%` };
  return (
    <Handle
      type={kind === "in" ? "target" : "source"}
      position={position}
      id={handleId(kind, name)}
      className={`socket${small ? " socket-param" : run ? " socket-run" : ""}${open ? " socket-open" : ""}`}
      data-node={node.name}
      data-socket={name}
      data-type={type}
      data-kind={kind}
      style={{ ...(open ? { borderColor: socketColor(type) } : { background: socketColor(type) }), ...across }}
      title={`${name}: ${type}${doc ? ` — ${doc}` : ""}`}
    />
  );
}
