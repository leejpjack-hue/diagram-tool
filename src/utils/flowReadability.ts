// DT-AI-READABLE-08 — local Flow readability check.
//
// Pure geometry inspection over rendered Flow node boxes, edge polylines, and
// edge label boxes: detects node-vs-node overlaps, arrow-through-node crossings,
// and label collisions (label on node, label on arrow, label on label).
//
// Strictly read-only and local: never mutates source text, never moves nodes,
// never reroutes arrows, and makes zero network or model calls.

import type { FlowNode, ParsedDiagram } from '../store/types';
import type { IconStyleId } from '../components/Canvas/iconStyles';
import { cardNodeBox, layoutCardFlow } from './cardFlowLayout';
import { estimateFlowNodeBox, layoutFlowDiagram, type LayoutBox } from './flowLayout';
import {
  estimateEdgeLabelBox,
  routeFlowEdges,
  segmentIntersectsBox,
  type FlowRouteEdgeInput,
  type RoutePoint,
} from './flowRouting';
import { isUpstreamEdge, loopReturnPath } from '../components/Canvas/loopEdge';
import { cardLabelShift } from '../components/Canvas/cardEdgeAttach';
import { Position } from '@xyflow/react';

export type FlowReadabilityProblemKind =
  | 'node-overlap'
  | 'arrow-through-node'
  | 'label-on-node'
  | 'label-on-arrow'
  | 'label-on-label';

export interface FlowReadabilityNodeGeometry {
  id: string;
  label: string;
  box: LayoutBox;
  /** Painted geometry: diamonds (decision / BPMN gateways) use exact diamond math. */
  shape?: 'rect' | 'diamond';
}

export interface FlowReadabilityEdgeGeometry {
  id: string;
  from: string;
  to: string;
  fromLabel: string;
  toLabel: string;
  label?: string;
  /** Rendered polyline samples in Flow canvas coordinates. */
  points: RoutePoint[];
  /** Rendered bounding box of the edge label in Flow canvas coordinates. */
  labelBox?: LayoutBox;
  /**
   * True when the label has an opaque badge/pill background intentionally
   * masking its own edge stroke (e.g. Clean style). False when transparent
   * (e.g. Card style), so its own stroke cutting through text is flagged.
   */
  labelOpaqueBg?: boolean;
}

export interface FlowReadabilitySnapshot {
  nodes: FlowReadabilityNodeGeometry[];
  edges: FlowReadabilityEdgeGeometry[];
}

export interface FlowReadabilityProblem {
  id: string;
  kind: FlowReadabilityProblemKind;
  tag: 'Nodes' | 'Arrow' | 'Label';
  message: string;
  nodeIds: string[];
  edgeIds: string[];
}

export interface FlowReadabilityReport {
  readable: boolean;
  /** Exact user-facing summary: "Readable: no overlaps" or "1 problem" / "N problems". */
  summary: string;
  problems: FlowReadabilityProblem[];
}

export const READABLE_SUMMARY = 'Readable: no overlaps';

const OVERLAP_TOLERANCE = 1.5;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/** True when two axis-aligned rectangles overlap by more than `tolerance` px on both axes. */
export function rectsOverlap(a: LayoutBox, b: LayoutBox, tolerance = OVERLAP_TOLERANCE): boolean {
  if (a.width <= tolerance * 2 || a.height <= tolerance * 2) return false;
  if (b.width <= tolerance * 2 || b.height <= tolerance * 2) return false;
  return (
    a.x + tolerance < b.x + b.width &&
    a.x + a.width - tolerance > b.x &&
    a.y + tolerance < b.y + b.height &&
    a.y + a.height - tolerance > b.y
  );
}

/**
 * Exact intersection between an axis-aligned rectangle `rect` and a diamond
 * inscribed in `diamondBox`, inset by `tolerance` px so flush touches do not
 * false-positive.
 */
export function rectIntersectsDiamond(
  rect: LayoutBox,
  diamondBox: LayoutBox,
  tolerance = OVERLAP_TOLERANCE,
): boolean {
  if (!rectsOverlap(rect, diamondBox, tolerance)) return false;
  const hx = diamondBox.width / 2 - tolerance;
  const hy = diamondBox.height / 2 - tolerance;
  if (hx <= 0 || hy <= 0) return false;
  const cx = diamondBox.x + diamondBox.width / 2;
  const cy = diamondBox.y + diamondBox.height / 2;
  const x1 = rect.x + tolerance;
  const x2 = rect.x + rect.width - tolerance;
  const y1 = rect.y + tolerance;
  const y2 = rect.y + rect.height - tolerance;
  if (x1 >= x2 || y1 >= y2) return false;
  const qx = clamp(cx, x1, x2);
  const qy = clamp(cy, y1, y2);
  return Math.abs(qx - cx) / hx + Math.abs(qy - cy) / hy < 1;
}

/**
 * Exact intersection between line segment `a -> b` and a diamond inscribed in
 * `diamondBox`, inset by `tolerance` px.
 */
export function segmentIntersectsDiamond(
  a: RoutePoint,
  b: RoutePoint,
  diamondBox: LayoutBox,
  tolerance = OVERLAP_TOLERANCE,
): boolean {
  if (!segmentIntersectsBox(a, b, diamondBox, -tolerance)) return false;
  const hx = diamondBox.width / 2 - tolerance;
  const hy = diamondBox.height / 2 - tolerance;
  if (hx <= 0 || hy <= 0) return false;
  const cx = diamondBox.x + diamondBox.width / 2;
  const cy = diamondBox.y + diamondBox.height / 2;
  const dx = b.x - a.x;
  const dy = b.y - a.y;

  const candidates = [0, 1];
  if (Math.abs(dx) > 1e-6) {
    const tx = (cx - a.x) / dx;
    if (tx > 0 && tx < 1) candidates.push(tx);
  }
  if (Math.abs(dy) > 1e-6) {
    const ty = (cy - a.y) / dy;
    if (ty > 0 && ty < 1) candidates.push(ty);
  }

  for (const t of candidates) {
    const px = a.x + t * dx;
    const py = a.y + t * dy;
    if (Math.abs(px - cx) / hx + Math.abs(py - cy) / hy < 1) {
      return true;
    }
  }
  return false;
}

/** Trim `trimPx` off both ends of a polyline so endpoint attachments don't graze borders. */
function trimPolylineEnds(points: readonly RoutePoint[], trimPx: number): RoutePoint[] {
  if (points.length < 2 || trimPx <= 0) return [...points];

  let total = 0;
  for (let i = 0; i < points.length - 1; i++) {
    total += Math.hypot(points[i + 1].x - points[i].x, points[i + 1].y - points[i].y);
  }
  if (total <= trimPx * 2.5) return [...points];

  const sliceAt = (distFromStart: number): { index: number; point: RoutePoint } => {
    let acc = 0;
    for (let i = 0; i < points.length - 1; i++) {
      const segLen = Math.hypot(points[i + 1].x - points[i].x, points[i + 1].y - points[i].y);
      if (acc + segLen >= distFromStart && segLen > 1e-6) {
        const t = (distFromStart - acc) / segLen;
        return {
          index: i,
          point: {
            x: points[i].x + (points[i + 1].x - points[i].x) * t,
            y: points[i].y + (points[i + 1].y - points[i].y) * t,
          },
        };
      }
      acc += segLen;
    }
    return { index: points.length - 2, point: points[points.length - 1] };
  };

  const start = sliceAt(trimPx);
  const end = sliceAt(total - trimPx);
  const out: RoutePoint[] = [start.point];
  for (let i = start.index + 1; i <= end.index; i++) {
    out.push(points[i]);
  }
  out.push(end.point);
  return out;
}

function polylineHitsNode(
  points: readonly RoutePoint[],
  node: FlowReadabilityNodeGeometry,
  tolerance = OVERLAP_TOLERANCE,
): boolean {
  if (points.length < 2) return false;
  for (let i = 0; i < points.length - 1; i++) {
    if (node.shape === 'diamond') {
      if (segmentIntersectsDiamond(points[i], points[i + 1], node.box, tolerance)) return true;
    } else if (segmentIntersectsBox(points[i], points[i + 1], node.box, -tolerance)) {
      return true;
    }
  }
  return false;
}

function polylineHitsBox(
  points: readonly RoutePoint[],
  box: LayoutBox,
  tolerance = OVERLAP_TOLERANCE,
): boolean {
  if (points.length < 2) return false;
  for (let i = 0; i < points.length - 1; i++) {
    if (segmentIntersectsBox(points[i], points[i + 1], box, -tolerance)) {
      return true;
    }
  }
  return false;
}

function boxHitsNode(
  box: LayoutBox,
  node: FlowReadabilityNodeGeometry,
  tolerance = OVERLAP_TOLERANCE,
): boolean {
  return node.shape === 'diamond'
    ? rectIntersectsDiamond(box, node.box, tolerance)
    : rectsOverlap(box, node.box, tolerance);
}

function nodesOverlap(a: FlowReadabilityNodeGeometry, b: FlowReadabilityNodeGeometry): boolean {
  if (!rectsOverlap(a.box, b.box, OVERLAP_TOLERANCE)) return false;
  if (a.shape === 'diamond' && b.shape !== 'diamond') {
    return rectIntersectsDiamond(b.box, a.box, OVERLAP_TOLERANCE);
  }
  if (b.shape === 'diamond' && a.shape !== 'diamond') {
    return rectIntersectsDiamond(a.box, b.box, OVERLAP_TOLERANCE);
  }
  return true;
}

function arrowDisplayName(edge: FlowReadabilityEdgeGeometry, includeLabel = false): string {
  const base = `"${edge.fromLabel}" → "${edge.toLabel}"`;
  const cleanLabel = edge.label?.trim();
  return includeLabel && cleanLabel ? `${base} (${cleanLabel})` : base;
}

/**
 * Pure readability analysis over rendered Flow geometry.
 * Reports:
 *  1. Node-vs-node overlaps
 *  2. Arrow-through-node crossings
 *  3. Label-on-node collisions
 *  4. Label-on-arrow collisions
 *  5. Label-on-label collisions
 */
export function analyzeFlowReadability(snapshot: FlowReadabilitySnapshot): FlowReadabilityReport {
  const problems: FlowReadabilityProblem[] = [];
  const { nodes, edges } = snapshot;

  // 1. Node-vs-node overlaps
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i];
      const b = nodes[j];
      if (nodesOverlap(a, b)) {
        problems.push({
          id: `node-overlap:${a.id}:${b.id}`,
          kind: 'node-overlap',
          tag: 'Nodes',
          message: `Nodes overlap: "${a.label}" and "${b.label}"`,
          nodeIds: [a.id, b.id],
          edgeIds: [],
        });
      }
    }
  }

  // 2. Arrow-through-node crossings (excluding source/target endpoints of each arrow)
  for (const edge of edges) {
    if (edge.points.length < 2) continue;
    const interior = trimPolylineEnds(edge.points, 4);
    for (const node of nodes) {
      if (node.id === edge.from || node.id === edge.to) continue;
      if (polylineHitsNode(interior, node, OVERLAP_TOLERANCE)) {
        problems.push({
          id: `arrow-through-node:${edge.id}:${node.id}`,
          kind: 'arrow-through-node',
          tag: 'Arrow',
          message: `Arrow through node: ${arrowDisplayName(edge, true)} runs through "${node.label}"`,
          nodeIds: [node.id],
          edgeIds: [edge.id],
        });
      }
    }
  }

  const labelledEdges = edges.filter(
    (edge): edge is FlowReadabilityEdgeGeometry & { label: string; labelBox: LayoutBox } =>
      Boolean(edge.label?.trim() && edge.labelBox && edge.labelBox.width > 0 && edge.labelBox.height > 0),
  );

  // 3. Label-on-node collisions
  for (const edge of labelledEdges) {
    for (const node of nodes) {
      if (boxHitsNode(edge.labelBox, node, OVERLAP_TOLERANCE)) {
        problems.push({
          id: `label-on-node:${edge.id}:${node.id}`,
          kind: 'label-on-node',
          tag: 'Label',
          message: `Label on node: "${edge.label.trim()}" (${arrowDisplayName(edge)}) sits on "${node.label}"`,
          nodeIds: [node.id],
          edgeIds: [edge.id],
        });
      }
    }
  }

  // 4. Label-on-arrow collisions
  for (const edge of labelledEdges) {
    for (const other of edges) {
      if (other.points.length < 2) continue;
      // Opaque pill labels (e.g. Clean style) intentionally mask their own stroke;
      // transparent labels (e.g. Card style) are flagged if even their own stroke crosses text.
      if (other.id === edge.id && edge.labelOpaqueBg !== false) continue;
      if (polylineHitsBox(other.points, edge.labelBox, OVERLAP_TOLERANCE)) {
        const edgeIds = other.id === edge.id ? [edge.id] : [edge.id, other.id];
        problems.push({
          id: `label-on-arrow:${edge.id}:${other.id}`,
          kind: 'label-on-arrow',
          tag: 'Label',
          message: `Label on arrow: "${edge.label.trim()}" (${arrowDisplayName(edge)}) sits on arrow ${arrowDisplayName(other, other.id !== edge.id)}`,
          nodeIds: [],
          edgeIds,
        });
      }
    }
  }

  // 5. Label-on-label collisions
  for (let i = 0; i < labelledEdges.length; i++) {
    for (let j = i + 1; j < labelledEdges.length; j++) {
      const a = labelledEdges[i];
      const b = labelledEdges[j];
      if (rectsOverlap(a.labelBox, b.labelBox, OVERLAP_TOLERANCE)) {
        problems.push({
          id: `label-on-label:${a.id}:${b.id}`,
          kind: 'label-on-label',
          tag: 'Label',
          message: `Labels overlap: "${a.label.trim()}" (${arrowDisplayName(a)}) and "${b.label.trim()}" (${arrowDisplayName(b)})`,
          nodeIds: [],
          edgeIds: [a.id, b.id],
        });
      }
    }
  }

  if (problems.length === 0) {
    return {
      readable: true,
      summary: READABLE_SUMMARY,
      problems: [],
    };
  }

  return {
    readable: false,
    summary: problems.length === 1 ? '1 problem' : `${problems.length} problems`,
    problems,
  };
}

function flowNodeKind(node: FlowNode): string {
  const kind = node.properties.nodeType;
  if (node.isStart && !kind) return 'start';
  if (node.isEnd && !kind) return 'end';
  return kind ?? 'flow';
}

function isDiamondKind(kind: string): boolean {
  return (
    kind === 'decision' ||
    kind === 'gatewayexclusive' ||
    kind === 'gatewayparallel' ||
    kind === 'gatewayinclusive'
  );
}

function flowNodeLabel(node: FlowNode): string {
  return (node.properties.label || node.name || node.id).trim() || node.id;
}

/**
 * Pure fallback snapshot builder from a parsed Flow diagram when a live DOM
 * canvas is not mounted (e.g. jsdom component tests or pure unit tests).
 * Matches both Clean/layered (`layoutFlowDiagram` + `routeFlowEdges`) and Card
 * (`layoutCardFlow` + `CardEdge` / `LoopEdge`) geometry.
 */
export function buildFlowReadabilitySnapshotFromDiagram(
  diagram: ParsedDiagram | null,
  iconStyle: IconStyleId = 'clean',
): FlowReadabilitySnapshot | null {
  if (!diagram || diagram.mode !== 'flow') return null;
  const flowNodes = diagram.nodes.filter((n): n is FlowNode => n.type === 'flow');
  if (flowNodes.length === 0) return { nodes: [], edges: [] };

  const direction: 'TB' | 'LR' =
    (diagram.lanes?.length ?? 0) > 0 || diagram.direction === 'LR' ? 'LR' : 'TB';
  const pins = diagram.pins ?? {};
  const labelById = new Map(flowNodes.map(n => [n.id, flowNodeLabel(n)]));

  if (iconStyle === 'card') {
    const cardLayout = layoutCardFlow(
      flowNodes.map(n => ({ id: n.id, type: flowNodeKind(n) })),
      diagram.edges.map(e => ({ from: e.from, to: e.to })),
      direction,
    );
    const nodes: FlowReadabilityNodeGeometry[] = flowNodes.map(n => {
      const kind = flowNodeKind(n);
      const size = cardNodeBox(kind);
      const pos = pins[n.id] ?? cardLayout.get(n.id) ?? { x: 0, y: 0 };
      return {
        id: n.id,
        label: flowNodeLabel(n),
        box: { id: n.id, x: pos.x, y: pos.y, width: size.w, height: size.h },
        shape: isDiamondKind(kind) ? 'diamond' : 'rect',
      };
    });
    const nodeById = new Map(nodes.map(n => [n.id, n]));
    const edges: FlowReadabilityEdgeGeometry[] = diagram.edges
      .filter(e => nodeById.has(e.from) && nodeById.has(e.to))
      .map(e => {
        const src = nodeById.get(e.from)!;
        const tgt = nodeById.get(e.to)!;
        const upstream = isUpstreamEdge(src.box, tgt.box, direction);
        const cleanLabel = e.label?.trim();
        if (upstream) {
          const loop = loopReturnPath(src.box, tgt.box, direction, 1.5);
          const points: RoutePoint[] = direction === 'LR'
            ? [
                { x: src.box.x + src.box.width / 2, y: src.box.y + 1.5 },
                { x: src.box.x + src.box.width / 2, y: loop.channel },
                { x: tgt.box.x + tgt.box.width / 2, y: loop.channel },
                { x: tgt.box.x + tgt.box.width / 2, y: tgt.box.y + 1.5 },
              ]
            : [
                { x: src.box.x + 1.5, y: src.box.y + src.box.height / 2 },
                { x: loop.channel, y: src.box.y + src.box.height / 2 },
                { x: loop.channel, y: tgt.box.y + tgt.box.height / 2 },
                { x: tgt.box.x + 1.5, y: tgt.box.y + tgt.box.height / 2 },
              ];
          let labelBox: LayoutBox | undefined;
          if (cleanLabel) {
            const textLen = Math.max(24, Math.ceil(cleanLabel.length * 7.5));
            const cx = direction === 'TB' ? loop.labelX + 22 : loop.labelX;
            const cy = direction === 'LR' ? loop.labelY + 22 : loop.labelY;
            const w = direction === 'TB' ? 16 : textLen;
            const h = direction === 'TB' ? textLen : 16;
            labelBox = { x: cx - w / 2, y: cy - h / 2, width: w, height: h };
          }
          return {
            id: e.id,
            from: e.from,
            to: e.to,
            fromLabel: labelById.get(e.from) ?? e.from,
            toLabel: labelById.get(e.to) ?? e.to,
            label: cleanLabel || undefined,
            points,
            labelBox,
            labelOpaqueBg: false,
          };
        }

        const srcPt: RoutePoint = direction === 'LR'
          ? { x: src.box.x + src.box.width, y: src.box.y + src.box.height / 2 }
          : { x: src.box.x + src.box.width / 2, y: src.box.y + src.box.height };
        const tgtPt: RoutePoint = direction === 'LR'
          ? { x: tgt.box.x, y: tgt.box.y + tgt.box.height / 2 }
          : { x: tgt.box.x + tgt.box.width / 2, y: tgt.box.y };
        const midY = (srcPt.y + tgtPt.y) / 2;
        const midX = (srcPt.x + tgtPt.x) / 2;
        const points: RoutePoint[] = direction === 'LR'
          ? Math.abs(srcPt.y - tgtPt.y) < 6
            ? [srcPt, tgtPt]
            : [srcPt, { x: midX, y: srcPt.y }, { x: midX, y: tgtPt.y }, tgtPt]
          : Math.abs(srcPt.x - tgtPt.x) < 6
            ? [srcPt, tgtPt]
            : [srcPt, { x: srcPt.x, y: midY }, { x: tgtPt.x, y: midY }, tgtPt];

        let labelBox: LayoutBox | undefined;
        if (cleanLabel) {
          const shift = cardLabelShift({
            sourceX: srcPt.x,
            sourceY: srcPt.y,
            targetX: tgtPt.x,
            targetY: tgtPt.y,
            sourcePosition: direction === 'LR' ? Position.Right : Position.Bottom,
            targetPosition: direction === 'LR' ? Position.Left : Position.Top,
            label: cleanLabel,
          });
          const cx = midX + shift.x;
          const cy = midY + shift.y;
          const w = Math.max(20, Math.ceil(cleanLabel.length * 7.6));
          const h = 16;
          labelBox = { x: cx - w / 2, y: cy - h / 2, width: w, height: h };
        }
        return {
          id: e.id,
          from: e.from,
          to: e.to,
          fromLabel: labelById.get(e.from) ?? e.from,
          toLabel: labelById.get(e.to) ?? e.to,
          label: cleanLabel || undefined,
          points,
          labelBox,
          labelOpaqueBg: false,
        };
      });

    return { nodes, edges };
  }

  // Non-Card Flow styles: layered layout + obstacle-avoiding orthogonal routing.
  const layout = layoutFlowDiagram(
    flowNodes.map(n => ({
      id: n.id,
      type: flowNodeKind(n),
      label: flowNodeLabel(n),
      system: n.properties.system,
      duration: n.properties.duration,
      role: n.properties.role,
    })),
    diagram.edges.map(e => ({ from: e.from, to: e.to, label: e.label })),
    { direction, pins },
  );
  const boxes: LayoutBox[] = [];
  const nodes: FlowReadabilityNodeGeometry[] = flowNodes.map(n => {
    const kind = flowNodeKind(n);
    const est = estimateFlowNodeBox({
      type: kind,
      label: flowNodeLabel(n),
      system: n.properties.system,
      duration: n.properties.duration,
      role: n.properties.role,
    });
    const box = layout.boxes.get(n.id) ?? {
      id: n.id,
      x: pins[n.id]?.x ?? 0,
      y: pins[n.id]?.y ?? 0,
      width: est.width,
      height: est.height,
    };
    boxes.push(box);
    return {
      id: n.id,
      label: flowNodeLabel(n),
      box,
      shape: isDiamondKind(kind) ? 'diamond' : 'rect',
    };
  });
  const nodeIds = new Set(nodes.map(n => n.id));
  const routeInputs: FlowRouteEdgeInput[] = diagram.edges
    .filter(e => nodeIds.has(e.from) && nodeIds.has(e.to))
    .map(e => ({ id: e.id, from: e.from, to: e.to, label: e.label }));
  const routed = routeFlowEdges(routeInputs, boxes, { direction });
  const edges: FlowReadabilityEdgeGeometry[] = routed.map(r => {
    const cleanLabel = r.label?.trim();
    const labelBox = r.labelBox ?? (
      cleanLabel && r.labelPosition
        ? estimateEdgeLabelBox(cleanLabel, r.labelPosition.x, r.labelPosition.y)
        : undefined
    );
    return {
      id: r.id,
      from: r.from,
      to: r.to,
      fromLabel: labelById.get(r.from) ?? r.from,
      toLabel: labelById.get(r.to) ?? r.to,
      label: cleanLabel || undefined,
      points: r.points,
      labelBox,
      labelOpaqueBg: true,
    };
  });

  return { nodes, edges };
}

export function analyzeFlowReadabilityFromDiagram(
  diagram: ParsedDiagram | null,
  iconStyle: IconStyleId = 'clean',
): FlowReadabilityReport | null {
  const snapshot = buildFlowReadabilitySnapshotFromDiagram(diagram, iconStyle);
  if (!snapshot) return null;
  return analyzeFlowReadability(snapshot);
}
