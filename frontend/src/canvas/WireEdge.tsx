/** A wire of the document: React Flow's curve, or the way around the cards it would pass behind (`routes.ts`). */
import { BaseEdge, Position, getBezierPath, useStore, type EdgeProps, type ReactFlowState } from "@xyflow/react";
import type { CanvasEdge } from "../model";
import { roundedPath, wayAround, type Rect } from "../routes";

export function WireEdgeView(props: EdgeProps<CanvasEdge>) {
  const { source, target, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data } = props;
  const across = sourcePosition === Position.Right && targetPosition === Position.Left;
  const around = useStore((state: ReactFlowState): string => {
    if (!across || targetX <= sourceX) return "";
    const cards: Rect[] = [];
    for (const [id, node] of state.nodeLookup) {
      if (node.type !== "generic" || id === source || id === target) continue;
      const { x, y } = node.internals.positionAbsolute;
      cards.push({ x, y, width: node.measured.width ?? 0, height: node.measured.height ?? 0 });
    }
    const way = wayAround({ x: sourceX, y: sourceY }, { x: targetX, y: targetY }, cards, data?.lane ?? 0);
    return way === undefined ? "" : roundedPath(way);
  });
  const path = around || getBezierPath(props)[0];
  return <BaseEdge id={props.id} path={path} markerStart={props.markerStart} markerEnd={props.markerEnd} style={props.style} interactionWidth={props.interactionWidth} />;
}
