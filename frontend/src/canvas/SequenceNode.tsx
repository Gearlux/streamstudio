/**
 * A sequence's box (`sequences.ts`): a frame with a title bar around a runnable's list of runnables — its holder's card
 * and its members, which the canvas places in list order. The title bar takes the pointer: dragging it moves the box and
 * everything in it (the holder's place is written), a right-click opens the holder's menu. The frame lets clicks
 * through to the pane, so box selection and the palette's double-click still work inside it. Nothing here is edited:
 * the title says what the holder's `title` / `name` say, its class and how many steps it runs. A box that is itself a
 * member of an outer sequence carries that sequence's `after` / `then` sockets on its title bar: the outer chain runs
 * from box to box, around the inner chain.
 */
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { handleId, socketColor } from "../model";
import { listName } from "../sequences";
import type { SequenceNode } from "../model";

export function SequenceNodeView({ data }: NodeProps<SequenceNode>) {
  const { list, title, member } = data;
  const run = (kind: "in" | "out") => (
    <Handle
      type={kind === "in" ? "target" : "source"}
      position={kind === "in" ? Position.Left : Position.Right}
      id={handleId(kind, kind === "in" ? "after" : "then")}
      isConnectable={false}
      className="socket socket-run"
      data-node={list.holder}
      data-socket={kind === "in" ? "after" : "then"}
      style={{ background: socketColor("Run") }}
    />
  );
  return (
    <div className="seq-box" data-sequence={listName(list)} data-members={list.members.join(",")}>
      <div className="seq-title" title={`${listName(list)} — the steps run left to right; drag one to another place to move it`}>
        {member && run("in")}
        <span className="seq-name">{title}</span>
        {member && run("out")}
      </div>
    </div>
  );
}
