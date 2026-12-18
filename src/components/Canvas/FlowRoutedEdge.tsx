import {
  BaseEdge,
  EdgeLabelRenderer,
  getSmoothStepPath,
  type EdgeProps,
} from '@xyflow/react';
import type { CSSProperties } from 'react';
import type { RoutePoint } from '../../utils/flowRouting';

export interface FlowRoutedEdgeData extends Record<string, unknown> {
  routedPath?: string;
  routedEndpoints?: { start: RoutePoint; end: RoutePoint };
  labelX?: number;
  labelY?: number;
  borderRadius?: number;
}

function endpointsMatchLive(
  routed: { start: RoutePoint; end: RoutePoint } | undefined,
  sourceX: number,
  sourceY: number,
  targetX: number,
  targetY: number,
): boolean {
  if (!routed) return false;
  // Allow small sub-pixel / border-stroke variance between FlowHandles DOM dot
  // centers and the box-edge anchor, while snapping to live smoothstep mid-drag.
  const tol = 12;
  return (
    Math.abs(routed.start.x - sourceX) <= tol &&
    Math.abs(routed.start.y - sourceY) <= tol &&
    Math.abs(routed.end.x - targetX) <= tol &&
    Math.abs(routed.end.y - targetY) <= tol
  );
}

/**
 * DT-AI-ROUTE-03 — Flow edge rendered along the obstacle-avoiding orthogonal
 * polyline from `routeFlowEdges`, with its horizontal label placed in clear
 * space via EdgeLabelRenderer (captured identically by PNG/SVG export).
 */
export function FlowRoutedEdge({
  id,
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
  labelBgStyle,
  labelBgBorderRadius,
  data,
}: EdgeProps) {
  const routed = (data ?? {}) as FlowRoutedEdgeData;
  const useRouted =
    typeof routed.routedPath === 'string' &&
    routed.routedPath.length > 0 &&
    endpointsMatchLive(routed.routedEndpoints, sourceX, sourceY, targetX, targetY);

  const [fallbackPath, fallbackLabelX, fallbackLabelY] = getSmoothStepPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    borderRadius: routed.borderRadius ?? 10,
  });

  const path = useRouted ? routed.routedPath! : fallbackPath;
  const labelX = useRouted && typeof routed.labelX === 'number' ? routed.labelX : fallbackLabelX;
  const labelY = useRouted && typeof routed.labelY === 'number' ? routed.labelY : fallbackLabelY;

  const labelText = typeof label === 'string' || typeof label === 'number' ? String(label).trim() : '';
  const textStyle = (labelStyle ?? {}) as CSSProperties & { fill?: string; opacity?: number };
  const bgStyle = (labelBgStyle ?? {}) as CSSProperties & {
    fill?: string;
    fillOpacity?: number;
    stroke?: string;
    strokeOpacity?: number;
    strokeWidth?: number;
    opacity?: number;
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
