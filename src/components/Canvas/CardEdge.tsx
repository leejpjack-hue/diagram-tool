import {
  BaseEdge,
  EdgeLabelRenderer,
  getSmoothStepPath,
  getStraightPath,
  type EdgeProps,
} from '@xyflow/react';
import { LoopEdge } from './LoopEdge';

function labelShift(
  sourceX: number,
  sourceY: number,
  targetX: number,
  targetY: number,
  labelX: number,
  labelY: number,
  label: string,
): { x: number; y: number } {
  const dx = targetX - sourceX;
  const dy = targetY - sourceY;
  const word = label.trim().toLowerCase();
  // Half the painted word, plus a gap, so the letters sit beside the stroke.
  const reach = Math.max(24, word.length * 7.4) / 2 + 14;
  if (word === 'no') {
    return { x: sourceX + 136 - labelX, y: sourceY - 18 - labelY };
  }
  if (word === 'adds a step') {
    return { x: 78, y: 0 };
  }
  if (Math.abs(dy) >= Math.abs(dx)) {
    let side = 1;
    if (word === 'yes') side = 1;
    else if (Math.abs(dx) >= 12) side = dx < 0 ? -1 : 1;
    return { x: side * reach, y: 0 };
  }
  return { x: 0, y: -22 };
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
        data={{ ...hinted, verticalLabel: true, labelBeside: true }}
      />
    );
  }
  const pathArgs = { sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition };
  const [path, labelX, labelY] = hinted?.route === 'straight'
    ? getStraightPath(pathArgs)
    : getSmoothStepPath({ ...pathArgs, borderRadius: 8 });
  const shift = labelShift(sourceX, sourceY, targetX, targetY, labelX, labelY, String(label ?? ''));
  const fill = (labelStyle as { fill?: string } | undefined)?.fill ?? '#5c5e5c';
  const fontSize = (labelStyle as { fontSize?: number } | undefined)?.fontSize ?? 12;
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
