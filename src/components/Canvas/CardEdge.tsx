import {
  BaseEdge,
  EdgeLabelRenderer,
  getSmoothStepPath,
  getStraightPath,
  useInternalNode,
  type EdgeProps,
  type Position,
} from '@xyflow/react';
import { attachToNodeOutline, cardLabelShift, straightenAlignedCardEdge } from './cardEdgeAttach';
import { LoopEdge } from './LoopEdge';

function outlineOf(
  node: { measured?: { width?: number; height?: number }; internals?: { positionAbsolute?: { x: number; y: number } }; type?: string } | undefined,
): { box: { x: number; y: number; width: number; height: number }; diamond: boolean } | null {
  const width = node?.measured?.width;
  const height = node?.measured?.height;
  const abs = node?.internals?.positionAbsolute;
  if (!width || !height || !abs) return null;
  return {
    box: { x: abs.x, y: abs.y, width, height },
    diamond: node?.type === 'decision',
  };
}

function labelShift(
  sourceX: number,
  sourceY: number,
  targetX: number,
  targetY: number,
  labelX: number,
  labelY: number,
  label: string,
  sourcePosition: Position | undefined,
  targetPosition: Position | undefined,
): { x: number; y: number } {
  const word = label.trim().toLowerCase();
  if (word === 'no') {
    return { x: sourceX + 136 - labelX, y: sourceY - 18 - labelY };
  }
  if (word === 'adds a step') {
    return { x: 78, y: 0 };
  }
  return cardLabelShift({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    label,
  });
}

export function CardEdge({
  id,
  source,
  target,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  style,
  markerEnd,
  markerStart,
  interactionWidth,
  label,
  labelStyle,
  data,
}: EdgeProps) {
  const hinted = data as { route?: string; axis?: 'TB' | 'LR' } | undefined;
  const sourceNode = useInternalNode(source);
  const targetNode = useInternalNode(target);
  if (hinted?.route === 'loop') {
    return (
      <LoopEdge
        id={id}
        source={source}
        target={target}
        sourceX={sourceX}
        sourceY={sourceY}
        targetX={targetX}
        targetY={targetY}
        sourcePosition={sourcePosition}
        targetPosition={targetPosition}
        style={style}
        markerEnd={markerEnd}
        markerStart={markerStart}
        interactionWidth={interactionWidth}
        label={label}
        labelStyle={labelStyle}
        data={{ ...hinted, verticalLabel: true, labelBeside: true, endInset: 1.5 }}
      />
    );
  }
  const sourceOutline = outlineOf(sourceNode);
  const targetOutline = outlineOf(targetNode);
  const sourceAttached = sourceOutline
    ? attachToNodeOutline({ x: sourceX, y: sourceY }, sourcePosition, sourceOutline.box, sourceOutline.diamond)
    : { x: sourceX, y: sourceY };
  const targetAttached = targetOutline
    ? attachToNodeOutline({ x: targetX, y: targetY }, targetPosition, targetOutline.box, targetOutline.diamond)
    : { x: targetX, y: targetY };
  const aligned = straightenAlignedCardEdge(sourceAttached, targetAttached, sourcePosition, targetPosition);
  const pathArgs = {
    sourceX: aligned.source.x,
    sourceY: aligned.source.y,
    targetX: aligned.target.x,
    targetY: aligned.target.y,
    sourcePosition,
    targetPosition,
  };
  const [path, labelX, labelY] = hinted?.route === 'straight'
    ? getStraightPath(pathArgs)
    : getSmoothStepPath({ ...pathArgs, borderRadius: 8 });
  const shift = labelShift(
    pathArgs.sourceX,
    pathArgs.sourceY,
    pathArgs.targetX,
    pathArgs.targetY,
    labelX,
    labelY,
    String(label ?? ''),
    sourcePosition,
    targetPosition,
  );
  const fill = (labelStyle as { fill?: string } | undefined)?.fill ?? '#5c5e5c';
  const fontSize = (labelStyle as { fontSize?: number } | undefined)?.fontSize ?? 12;
  const labelOpacity = (labelStyle as { opacity?: number } | undefined)?.opacity;
  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        style={style}
        markerEnd={markerEnd}
        markerStart={markerStart}
        interactionWidth={interactionWidth}
      />
      {label ? (
        <EdgeLabelRenderer>
          <div
            className="nodrag nopan"
            data-card-edge-label={String(label)}
            data-edge-id={id}
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${labelX + shift.x}px, ${labelY + shift.y}px)`,
              color: fill,
              fontFamily: "'JetBrains Mono', ui-monospace, monospace",
              fontSize,
              fontWeight: 500,
              lineHeight: 1,
              whiteSpace: 'nowrap',
              pointerEvents: 'all',
              background: 'transparent',
              ...(typeof labelOpacity === 'number' ? { opacity: labelOpacity } : {}),
              zIndex: 5,
            }}
          >
            {label}
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
}
