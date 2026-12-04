/**
 * A sequence's box (`sequences.ts`): a frame with a title bar around a runnable's list of runnables — its holder's card
 * and its members, which the canvas places in list order. The title bar takes the pointer: dragging it moves the box and
 * everything in it (the holder's place is written), a right-click opens the holder's menu. The frame lets clicks
 * through to the pane, so box selection and the palette's double-click still work inside it. Nothing here is edited:
 * the title says what the holder's `title` / `name` say, its class and how many steps it runs. A box that is itself a
 * member of an outer sequence carries that sequence's `after` / `then` sockets on its title bar: the outer chain runs
 * from box to box, around the inner chain. A STREAM box (`Model.streams`) is the same frame in the stream's colour,
 * titled with how many ops it runs.
 * A box turned to run top to bottom (`directions.ts`) says so in its title's hint and on `data-direction`; one that is a
 * member of such a box takes its `after` / `then` on its own top and bottom edges.
 * A sequence box with no step yet keeps the room of its first step right of the holder,
 * saying how one is added: select the holder, then pick a runnable (the add goes into its list, `oplists.insertTarget`).
 */
import { useEffect, useRef } from "react";
import { Handle, Position, useUpdateNodeInternals, type NodeProps } from "@xyflow/react";
import { ACROSS, DOWNWARDS } from "../directions";
import { handleId, socketColor } from "../model";
import { SEQ_EMPTY, SEQ_HEAD, SEQ_PAD, SEQ_RUN_X, isStream, listName } from "../sequences";
import type { SequenceNode } from "../model";

export function SequenceNodeView({ id, data }: NodeProps<SequenceNode>) {
  const { list, title, member, down, runDown } = data;
  const updateNodeInternals = useUpdateNodeInternals();
  // the box's own sockets moved with the outer box's direction: React Flow measures them again, never on mount
  const drawnRun = useRef(runDown);
  useEffect(() => {
    if (drawnRun.current === runDown) return;
    drawnRun.current = runDown;
    updateNodeInternals(id);
  }, [runDown, id, updateNodeInternals]);
  const way = down ? "top to bottom" : "left to right";
  const run = (kind: "in" | "out") => (
    <Handle
      type={kind === "in" ? "target" : "source"}
      position={runDown ? (kind === "in" ? Position.Top : Position.Bottom) : kind === "in" ? Position.Left : Position.Right}
      id={handleId(kind, kind === "in" ? "after" : "then")}
      isConnectable={false}
      className="socket socket-run"
      data-node={list.holder}
      data-socket={kind === "in" ? "after" : "then"}
      style={{ background: socketColor("Run"), ...(runDown ? { left: SEQ_RUN_X } : {}) }}
    />
  );
  return (
    <div
      className={isStream(list) ? "seq-box stream-box" : "seq-box"}
      data-sequence={listName(list)}
      data-members={list.members.join(",")}
      data-direction={down ? DOWNWARDS : ACROSS}
    >
      {member && runDown && run("in")}
      <div
        className="seq-title"
        title={
          isStream(list)
            ? `${listName(list)} — the records run ${way}, source to sink; drag an op to another place to move it`
            : `${listName(list)} — the steps run ${way}; drag one to another place to move it`
        }
      >
        {member && !runDown && run("in")}
        <span className="seq-name">{title}</span>
        {member && !runDown && run("out")}
      </div>
      {!isStream(list) && list.members.length === 0 && (
        <div className="seq-empty" data-seq-empty style={{ width: SEQ_EMPTY, top: SEQ_HEAD + SEQ_PAD, right: SEQ_PAD, bottom: SEQ_PAD }}>
          <span>
            no steps yet — select <b>{list.holder}</b>, then click a runnable in Nodes (or Add Node ▸)
          </span>
        </div>
      )}
      {member && runDown && run("out")}
    </div>
  );
}
