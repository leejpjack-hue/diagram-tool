import { BaseEdge, EdgeLabelRenderer, useInternalNode, type EdgeProps } from '@xyflow/react';
import type { CSSProperties } from 'react';
import { useLayoutDirection } from './layoutDirection';
import { loopReturnPath, type NodeBox } from './loopEdge';
import type { RoutePoint } from '../../utils/flowRouting';

function boxFrom(
  node: { measured?: { width?: number; height?: number }; internals?: { positionAbsolute?: { x: number; y: number } } } | undefined,
  fallbackX: number,
  fallbackY: number,
): NodeBox {
  const width = node?.measured?.width || 160;
  const height = node?.measured?.height || 64;
  const abs = node?.internals?.positionAbsolute;
  return {
    x: abs?.x ?? fallbackX,
    y: abs?.y ?? fallbackY,
    width,
    height,
  };
}

function endpointsMatchLive(
  routed: { start: RoutePoint; end: RoutePoint } | undefined,
  sourceX: number,
  sourceY: number,
  targetX: number,
  targetY: number,
): boolean {
  if (!routed) return false;
  const tol = 12;
  return (
    Math.abs(routed.start.x - sourceX) <= tol &&
    Math.abs(routed.start.y - sourceY) <= tol &&
    Math.abs(routed.end.x - targetX) <= tol &&
    Math.abs(routed.end.y - targetY) <= tol
  );
}

/** Back-edge drawn on the return channel so it misses the forward spine. */
export function LoopEdge({
  id,
  source,
  target,
  sourceX,
  sourceY,
  targetX,
  targetY,
  data,
  style,
  markerEnd,
  markerStart,
  interactionWidth,
  label,
  labelStyle,
  labelShowBg,
  labelBgStyle,
  labelBgPadding,
  labelBgBorderRadius,
}: EdgeProps) {
  const sourceNode = useInternalNode(source);
  const targetNode = useInternalNode(target);
  const layout = useLayoutDirection();
  const hinted = data as
    | {
        axis?: 'TB' | 'LR';
        verticalLabel?: boolean;
        labelBeside?: boolean;
        endInset?: number;
        routedPath?: string;
        routedEndpoints?: { start: RoutePoint; end: RoutePoint };
        labelX?: number;
        labelY?: number;
      }
    | undefined;
  const axis = hinted?.axis ?? (layout === 'LR' ? 'LR' : 'TB');

  const useRouted =
    !hinted?.verticalLabel &&
    typeof hinted?.routedPath === 'string' &&
    hinted.routedPath.length > 0 &&
    endpointsMatchLive(hinted.routedEndpoints, sourceX, sourceY, targetX, targetY);

  const fallback = loopReturnPath(
    boxFrom(sourceNode, sourceX, sourceY),
    boxFrom(targetNode, targetX, targetY),
    axis,
    hinted?.endInset ?? 0,
  );

  const path = useRouted ? hinted!.routedPath! : fallback.path;
  const labelX = useRouted && typeof hinted?.labelX === 'number' ? hinted.labelX : fallback.labelX;
  const labelY = useRouted && typeof hinted?.labelY === 'number' ? hinted.labelY : fallback.labelY;

  // DT-STYLE-02: on a Card board the return-path caption runs up the channel
  // like the sample (rotated, mono, no pill background).
  if (hinted?.verticalLabel && label) {
    const fill = (labelStyle as { fill?: string } | undefined)?.fill ?? '#334155';
    const labelOpacity = (labelStyle as { opacity?: number } | undefined)?.opacity;
    const beside = hinted?.labelBeside === true;
    const textX = beside && axis === 'TB' ? labelX + 22 : labelX;
    const textY = beside && axis === 'LR' ? labelY + 22 : labelY;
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
        <text
          data-testid="loop-edge-vertical-label"
          data-edge-id={id}
          transform={`rotate(-90 ${textX} ${textY})`}
          x={textX}
          y={textY}
          textAnchor="middle"
          dominantBaseline="central"
          style={{
            fill,
            fontFamily: "'JetBrains Mono', monospace",
            fontSize: 12.5,
            fontWeight: 700,
            ...(typeof labelOpacity === 'number' ? { opacity: labelOpacity } : {}),
          }}
        >
          {label}
        </text>
      </>
    );
  }

  // DT-AI-ROUTE-03: routed non-Card loop back-edges render their collision-free
  // horizontal label pill in EdgeLabelRenderer (matching FlowRoutedEdge & export).
  if (useRouted) {
    const labelText = typeof label === 'string' || typeof label === 'number' ? String(label).trim() : '';
    const textStyle = (labelStyle ?? {}) as CSSProperties & { fill?: string; opacity?: number };
    const bgStyle = (labelBgStyle ?? {}) as CSSProperties & {
      fill?: string;
      stroke?: string;
      strokeWidth?: number;
    };
    const edgeOpacity = typeof style?.opacity === 'number' ? style.opacity : 1;
    const labelOpacity = typeof textStyle.opacity === 'number' ? textStyle.opacity : edgeOpacity;
    const radius = typeof labelBgBorderRadius === 'number' ? labelBgBorderRadius : 6;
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
        {labelText ? (
          <EdgeLabelRenderer>
            <div
              className="nodrag nopan flow-edge-label"
              data-testid="flow-edge-label"
              data-edge-id={id}
              style={{
                position: 'absolute',
                transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
                pointerEvents: 'none',
                whiteSpace: 'nowrap',
                background: bgStyle.fill ?? '#FDFDFD',
                border: bgStyle.stroke ? `${bgStyle.strokeWidth ?? 1}px solid ${bgStyle.stroke}` : undefined,
                borderRadius: radius,
                padding: '3px 8px',
                color: textStyle.fill ?? '#1E293B',
                fontWeight: textStyle.fontWeight ?? 700,
                fontSize: textStyle.fontSize ?? 11,
                fontFamily: textStyle.fontFamily ?? "'JetBrains Mono', monospace",
                lineHeight: '16px',
                opacity: labelOpacity,
                zIndex: 5,
              }}
            >
              {labelText}
            </div>
          </EdgeLabelRenderer>
        ) : null}
      </>
    );
  }

  return (
    <BaseEdge
      id={id}
      path={path}
      labelX={labelX}
      labelY={labelY}
      label={label}
      labelStyle={labelStyle}
      labelShowBg={labelShowBg}
      labelBgStyle={labelBgStyle}
      labelBgPadding={labelBgPadding}
      labelBgBorderRadius={labelBgBorderRadius}
      style={style}
      markerEnd={markerEnd}
      markerStart={markerStart}
      interactionWidth={interactionWidth}
    />
  );
}
