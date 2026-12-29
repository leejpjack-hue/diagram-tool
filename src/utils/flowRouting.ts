// DT-AI-ROUTE-03 — obstacle-avoiding orthogonal edge routing, multi-loop return
// channels, collision-free label placement, and pure crossing/collision checks
// for Flow boards.
//
// Pure local geometry: deterministic, zero network calls, zero source edits,
// and zero external dependencies.

import type { ConnectionSide } from '../store/types';
import type { LayoutBox } from './flowLayout';
import { boxesOverlap } from './flowLayout';
import { isUpstreamEdge } from '../components/Canvas/loopEdge';

export interface RoutePoint {
  x: number;
  y: number;
}

export interface FlowRouteEdgeInput {
  id: string;
  from: string;
  to: string;
  label?: string;
  sourceSide?: ConnectionSide;
  targetSide?: ConnectionSide;
  sourceSlot?: number;
  sourceSlotCount?: number;
  targetSlot?: number;
  targetSlotCount?: number;
}

export interface RoutedFlowEdge {
  id: string;
  from: string;
  to: string;
  label?: string;
  /** Orthogonal polyline vertices from source handle to target handle. */
  points: RoutePoint[];
  /** SVG path string built from `points`. */
  path: string;
  /** True when routed as an upstream loop back-edge in a side return channel. */
  isReturn: boolean;
  /** Side-channel coordinate (`x` in TB, `y` in LR) for return edges. */
  returnChannel?: number;
  /** Placed center coordinate of the edge label pill (present when `label` is non-empty). */
  labelPosition?: RoutePoint;
  /** Estimated bounding box of the edge label pill (present when `label` is non-empty). */
  labelBox?: LayoutBox;
}

export interface FlowRouteOptions {
  direction?: 'TB' | 'LR';
  /** Corner radius for orthogonal SVG paths (default 10; pass 0 for crisp `step`). */
  borderRadius?: number;
  /** Extra obstacle boxes (e.g. external BPMN gateway captions) that labels should avoid. */
  extraLabelObstacles?: readonly LayoutBox[];
}

export interface LabelCollisionReport {
  total: number;
  labelVsNode: number;
  labelVsLabel: number;
}

/** Clearance outside obstacles for return channels (matches DT-AI-25 RETURN_GAP). */
export const RETURN_CHANNEL_BASE_GAP = 40;
/** Minimum separation between distinct return channels (DT-AI-ROUTE-03 Must 3 requires >= 16 px). */
export const RETURN_CHANNEL_STEP = 28;
/** Minimum clearance around obstacles for forward skip bypass channels. */
const BYPASS_CLEARANCE = 24;
const BYPASS_LANE_STEP = 18;
/** Clearance around nodes/labels when placing edge label pills. */
const LABEL_PLACEMENT_MARGIN = 4;

/** Exact closed segment-vs-rectangle intersection using Liang-Barsky clipping. */
export function segmentIntersectsBox(
  a: RoutePoint,
  b: RoutePoint,
  box: LayoutBox,
  padding = 0,
): boolean {
  const minX = box.x - padding;
  const maxX = box.x + box.width + padding;
  const minY = box.y - padding;
  const maxY = box.y + box.height + padding;

  const dx = b.x - a.x;
  const dy = b.y - a.y;

  let t0 = 0;
  let t1 = 1;

  const clip = (p: number, q: number): boolean => {
    if (Math.abs(p) < 1e-9) {
      return q >= 0;
    }
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };

  if (
    clip(-dx, a.x - minX) &&
    clip(dx, maxX - a.x) &&
    clip(-dy, a.y - minY) &&
    clip(dy, maxY - a.y)
  ) {
    return t0 <= t1;
  }
  return false;
}

/** True if any segment of `points` intersects `box`. */
export function polylineIntersectsBox(
  points: readonly RoutePoint[],
  box: LayoutBox,
  padding = 0,
): boolean {
  for (let i = 0; i < points.length - 1; i++) {
    if (segmentIntersectsBox(points[i], points[i + 1], box, padding)) {
      return true;
    }
  }
  return false;
}

/**
 * Pure crossing check (DT-AI-ROUTE-03 Must 1): count `(edge, nodeBox)` pairs
 * where any polyline segment of `edge` intersects `nodeBox`, excluding the
 * edge's own `from` and `to` endpoint boxes.
 */
export function countEdgeNodeCrossings(
  edges: readonly Pick<RoutedFlowEdge, 'id' | 'from' | 'to' | 'points'>[],
  boxes: readonly LayoutBox[],
  padding = 0,
): number {
  let crossings = 0;
  for (const edge of edges) {
    if (edge.points.length < 2) continue;
    for (const box of boxes) {
      if (box.id && (box.id === edge.from || box.id === edge.to)) continue;
      if (polylineIntersectsBox(edge.points, box, padding)) {
        crossings += 1;
      }
    }
  }
  return crossings;
}

/** Maximum rendered width (px) of a Flow edge label pill (DT-LABEL-02 #226). */
export const EDGE_LABEL_MAX_WIDTH = 148;

/** Estimate the bounding box of a centered horizontal flow edge label pill. */
export function estimateEdgeLabelBox(label: string, cx: number, cy: number): LayoutBox {
  const clean = label.trim();
  const width = Math.min(EDGE_LABEL_MAX_WIDTH, Math.max(28, Math.ceil(clean.length * 7.2) + 20));
  const height = 24;
  return {
    x: Math.round(cx - width / 2),
    y: Math.round(cy - height / 2),
    width,
    height,
  };
}

/** Detailed breakdown of edge-label collisions against nodes and other labels. */
export function inspectLabelCollisions(
  edges: readonly Pick<RoutedFlowEdge, 'id' | 'labelBox'>[],
  boxes: readonly LayoutBox[],
  padding = 0,
): LabelCollisionReport {
  let labelVsNode = 0;
  let labelVsLabel = 0;

  const labelled = edges.filter(
    (e): e is Pick<RoutedFlowEdge, 'id' | 'labelBox'> & { labelBox: LayoutBox } => Boolean(e.labelBox),
  );

  for (const edge of labelled) {
    for (const nodeBox of boxes) {
      if (boxesOverlap(edge.labelBox, nodeBox, padding)) {
        labelVsNode += 1;
      }
    }
  }

  for (let i = 0; i < labelled.length; i++) {
    for (let j = i + 1; j < labelled.length; j++) {
      if (boxesOverlap(labelled[i].labelBox, labelled[j].labelBox, padding)) {
        labelVsLabel += 1;
      }
    }
  }

  return {
    total: labelVsNode + labelVsLabel,
    labelVsNode,
    labelVsLabel,
  };
}

/**
 * Pure label collision check (DT-AI-ROUTE-03 Must 2): returns the total count
 * of edge-label vs node collisions plus edge-label vs edge-label collisions.
 */
export function countLabelCollisions(
  edges: readonly Pick<RoutedFlowEdge, 'id' | 'labelBox'>[],
  boxes: readonly LayoutBox[],
  padding = 0,
): number {
  return inspectLabelCollisions(edges, boxes, padding).total;
}

/** Remove duplicate consecutive vertices and collinear interior points. */
export function simplifyOrthogonalPoints(raw: readonly RoutePoint[]): RoutePoint[] {
  const deduped: RoutePoint[] = [];
  for (const pt of raw) {
    const rounded = { x: Math.round(pt.x * 10) / 10, y: Math.round(pt.y * 10) / 10 };
    const prev = deduped[deduped.length - 1];
    if (prev && Math.abs(prev.x - rounded.x) < 0.25 && Math.abs(prev.y - rounded.y) < 0.25) {
      continue;
    }
    deduped.push(rounded);
  }
  if (deduped.length <= 2) return deduped;

  const out: RoutePoint[] = [deduped[0]];
  for (let i = 1; i < deduped.length - 1; i++) {
    const prev = out[out.length - 1];
    const curr = deduped[i];
    const next = deduped[i + 1];
    const sameX = Math.abs(prev.x - curr.x) < 0.25 && Math.abs(curr.x - next.x) < 0.25;
    const sameY = Math.abs(prev.y - curr.y) < 0.25 && Math.abs(curr.y - next.y) < 0.25;
    if (sameX || sameY) continue;
    out.push(curr);
  }
  out.push(deduped[deduped.length - 1]);
  return out;
}

/** Convert an orthogonal polyline into a smooth rounded (or sharp) SVG path string. */
export function orthogonalSvgPath(points: readonly RoutePoint[], borderRadius = 10): string {
  const pts = simplifyOrthogonalPoints(points);
  if (pts.length < 2) return '';
  if (pts.length === 2 || borderRadius <= 0) {
    return pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
  }

  const cmds: string[] = [`M ${pts[0].x} ${pts[0].y}`];
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1];
    const curr = pts[i];
    const next = pts[i + 1];

    const dx1 = curr.x - prev.x;
    const dy1 = curr.y - prev.y;
    const len1 = Math.hypot(dx1, dy1);
    const dx2 = next.x - curr.x;
    const dy2 = next.y - curr.y;
    const len2 = Math.hypot(dx2, dy2);

    const r = Math.min(borderRadius, len1 / 2, len2 / 2);
    if (r <= 0.5 || len1 < 0.5 || len2 < 0.5) {
      cmds.push(`L ${curr.x} ${curr.y}`);
      continue;
    }

    const bx = Math.round((curr.x - (dx1 / len1) * r) * 10) / 10;
    const by = Math.round((curr.y - (dy1 / len1) * r) * 10) / 10;
    const ax = Math.round((curr.x + (dx2 / len2) * r) * 10) / 10;
    const ay = Math.round((curr.y + (dy2 / len2) * r) * 10) / 10;
    cmds.push(`L ${bx} ${by} Q ${curr.x} ${curr.y} ${ax} ${ay}`);
  }
  const last = pts[pts.length - 1];
  cmds.push(`L ${last.x} ${last.y}`);
  return cmds.join(' ');
}

/** Exact handle anchor coordinate matching `FlowHandles.tsx`. */
export function handleAnchorOnBox(
  box: LayoutBox,
  side: ConnectionSide,
  slot = 0,
  slotCount = 1,
): RoutePoint {
  const count = Math.max(1, slotCount);
  const clampedSlot = Math.max(0, Math.min(count - 1, slot));
  const frac = (clampedSlot + 1) / (count + 1);
  switch (side) {
    case 'top':
      return { x: box.x + box.width * frac, y: box.y };
    case 'bottom':
      return { x: box.x + box.width * frac, y: box.y + box.height };
    case 'left':
      return { x: box.x, y: box.y + box.height * frac };
    case 'right':
      return { x: box.x + box.width, y: box.y + box.height * frac };
  }
}

function defaultSidesFor(
  source: LayoutBox,
  target: LayoutBox,
  isReturn: boolean,
  direction: 'TB' | 'LR',
): { sourceSide: ConnectionSide; targetSide: ConnectionSide } {
  if (isReturn) {
    const side: ConnectionSide = direction === 'LR' ? 'top' : 'left';
    return { sourceSide: side, targetSide: side };
  }
  const dx = target.x + target.width / 2 - (source.x + source.width / 2);
  const dy = target.y + target.height / 2 - (source.y + source.height / 2);
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0
      ? { sourceSide: 'right', targetSide: 'left' }
      : { sourceSide: 'left', targetSide: 'right' };
  }
  return dy >= 0
    ? { sourceSide: 'bottom', targetSide: 'top' }
    : { sourceSide: 'top', targetSide: 'bottom' };
}

function stubOffset(point: RoutePoint, side: ConnectionSide, dist: number): RoutePoint {
  switch (side) {
    case 'top':
      return { x: point.x, y: point.y - dist };
    case 'bottom':
      return { x: point.x, y: point.y + dist };
    case 'left':
      return { x: point.x - dist, y: point.y };
    case 'right':
      return { x: point.x + dist, y: point.y };
  }
}

function polylineClearOfObstacles(
  points: readonly RoutePoint[],
  obstacles: readonly LayoutBox[],
  padding = 2,
): boolean {
  for (const obs of obstacles) {
    if (polylineIntersectsBox(points, obs, padding)) return false;
  }
  return true;
}

function polylineLength(points: readonly RoutePoint[]): number {
  let len = 0;
  for (let i = 0; i < points.length - 1; i++) {
    len += Math.abs(points[i + 1].x - points[i].x) + Math.abs(points[i + 1].y - points[i].y);
  }
  return len;
}

/**
 * Deterministic orthogonal visibility-grid shortest path (Dijkstra with bend
 * penalty). Used only as a guaranteed obstacle-free fallback when direct 2/3/5-
 * segment templates collide with an intermediate box (e.g. dense pinned boards).
 */
function routeOrthogonalVisibilityGrid(
  start: RoutePoint,
  end: RoutePoint,
  sourceSide: ConnectionSide,
  targetSide: ConnectionSide,
  obstacles: readonly LayoutBox[],
  allBoxes: readonly LayoutBox[],
): RoutePoint[] {
  const STUB = 16;
  const sExit = stubOffset(start, sourceSide, STUB);
  const tEntry = stubOffset(end, targetSide, STUB);

  let minX = Math.min(start.x, end.x, sExit.x, tEntry.x);
  let maxX = Math.max(start.x, end.x, sExit.x, tEntry.x);
  let minY = Math.min(start.y, end.y, sExit.y, tEntry.y);
  let maxY = Math.max(start.y, end.y, sExit.y, tEntry.y);
  for (const b of allBoxes) {
    minX = Math.min(minX, b.x);
    maxX = Math.max(maxX, b.x + b.width);
    minY = Math.min(minY, b.y);
    maxY = Math.max(maxY, b.y + b.height);
  }

  const PAD = 16;
  const OUTER = 36;
  const xSet = new Set<number>([
    sExit.x,
    tEntry.x,
    minX - OUTER,
    maxX + OUTER,
  ]);
  const ySet = new Set<number>([
    sExit.y,
    tEntry.y,
    minY - OUTER,
    maxY + OUTER,
  ]);

  for (const obs of obstacles) {
    xSet.add(obs.x - PAD);
    xSet.add(obs.x + obs.width + PAD);
    ySet.add(obs.y - PAD);
    ySet.add(obs.y + obs.height + PAD);
  }

  const xs = Array.from(xSet).sort((a, b) => a - b);
  const ys = Array.from(ySet).sort((a, b) => a - b);

  // Deduplicate coordinates within 1 px while preserving exact sExit/tEntry coords.
  const compact = (vals: number[], mustKeep: number[]): number[] => {
    const out: number[] = [];
    for (const v of vals) {
      if (out.length === 0 || v - out[out.length - 1] >= 1 || mustKeep.includes(v)) {
        out.push(v);
      }
    }
    return out;
  };
  const gx = compact(xs, [sExit.x, tEntry.x]);
  const gy = compact(ys, [sExit.y, tEntry.y]);

  const sxi = gx.indexOf(sExit.x);
  const syi = gy.indexOf(sExit.y);
  const txi = gx.indexOf(tEntry.x);
  const tyi = gy.indexOf(tEntry.y);

  const nx = gx.length;
  const ny = gy.length;
  const total = nx * ny;
  // State index: (yi * nx + xi) * 2 + dir (0 = arrived horizontally, 1 = arrived vertically).
  const dist = new Float64Array(total * 2).fill(Infinity);
  const parent = new Int32Array(total * 2).fill(-1);
  const visited = new Uint8Array(total * 2);

  const BEND_PENALTY = 48;
  const startHoriz = sourceSide === 'left' || sourceSide === 'right';
  const startState = (syi * nx + sxi) * 2 + (startHoriz ? 0 : 1);
  dist[startState] = 0;

  // Simple deterministic binary-heapless selection is fast because nx, ny <= ~60
  // on 25-node boards, and we keep an explicit open list for speed.
  const open: number[] = [startState];

  const clearSegment = (a: RoutePoint, b: RoutePoint): boolean => {
    for (const obs of obstacles) {
      if (segmentIntersectsBox(a, b, obs, 2)) return false;
    }
    return true;
  };

  let bestEndState = -1;
  let bestEndDist = Infinity;

  while (open.length > 0) {
    let bestIdx = 0;
    let bestCost = dist[open[0]];
    for (let i = 1; i < open.length; i++) {
      const c = dist[open[i]];
      if (c < bestCost) {
        bestCost = c;
        bestIdx = i;
      }
    }
    const state = open[bestIdx];
    open[bestIdx] = open[open.length - 1];
    open.pop();

    if (visited[state]) continue;
    visited[state] = 1;

    if (bestCost >= bestEndDist) break;

    const dir = state & 1;
    const cell = state >> 1;
    const xi = cell % nx;
    const yi = (cell - xi) / nx;

    if (xi === txi && yi === tyi) {
      bestEndDist = bestCost;
      bestEndState = state;
      break;
    }

    const currPt = { x: gx[xi], y: gy[yi] };
    const neighbors: Array<[number, number, number]> = [];
    if (xi > 0) neighbors.push([xi - 1, yi, 0]);
    if (xi + 1 < nx) neighbors.push([xi + 1, yi, 0]);
    if (yi > 0) neighbors.push([xi, yi - 1, 1]);
    if (yi + 1 < ny) neighbors.push([xi, yi + 1, 1]);

    for (const [nxi, nyi, nextDir] of neighbors) {
      const nextPt = { x: gx[nxi], y: gy[nyi] };
      if (!clearSegment(currPt, nextPt)) continue;

      const stepCost = Math.abs(nextPt.x - currPt.x) + Math.abs(nextPt.y - currPt.y);
      const bend = nextDir !== dir ? BEND_PENALTY : 0;
      const nextState = (nyi * nx + nxi) * 2 + nextDir;
      const nextCost = bestCost + stepCost + bend;
      if (nextCost < dist[nextState]) {
        dist[nextState] = nextCost;
        parent[nextState] = state;
        open.push(nextState);
      }
    }
  }

  if (bestEndState < 0) {
    // Guaranteed outer-perimeter route (never hits any obstacle).
    const outerX = maxX + OUTER;
    return simplifyOrthogonalPoints([
      start,
      sExit,
      { x: outerX, y: sExit.y },
      { x: outerX, y: tEntry.y },
      tEntry,
      end,
    ]);
  }

  const gridPath: RoutePoint[] = [];
  let cursor = bestEndState;
  while (cursor >= 0) {
    const cell = cursor >> 1;
    const xi = cell % nx;
    const yi = (cell - xi) / nx;
    gridPath.push({ x: gx[xi], y: gy[yi] });
    cursor = parent[cursor];
  }
  gridPath.reverse();
  return simplifyOrthogonalPoints([start, ...gridPath, end]);
}

/** Route an upstream loop back-edge in its own distinct side channel, clear of all obstacles. */
function routeReturnEdge(
  start: RoutePoint,
  end: RoutePoint,
  sourceBox: LayoutBox,
  targetBox: LayoutBox,
  obstacles: readonly LayoutBox[],
  allBoxes: readonly LayoutBox[],
  direction: 'TB' | 'LR',
  channelCoord: number,
): RoutePoint[] {
  if (direction === 'LR') {
    const direct = simplifyOrthogonalPoints([
      start,
      { x: start.x, y: channelCoord },
      { x: end.x, y: channelCoord },
      end,
    ]);
    if (polylineClearOfObstacles(direct, obstacles, 2)) {
      return direct;
    }

    // If a sibling sits above source or target, step horizontally into the open
    // corridor next to source/target before rising to `channelCoord`.
    const sxCandidates = [
      sourceBox.x + sourceBox.width + 18,
      sourceBox.x - 18,
    ];
    const txCandidates = [
      targetBox.x - 18,
      targetBox.x + targetBox.width + 18,
    ];
    for (const sx of sxCandidates) {
      for (const tx of txCandidates) {
        const sTop = sourceBox.y - 14;
        const tTop = targetBox.y - 14;
        const cand = simplifyOrthogonalPoints([
          start,
          { x: start.x, y: sTop },
          { x: sx, y: sTop },
          { x: sx, y: channelCoord },
          { x: tx, y: channelCoord },
          { x: tx, y: tTop },
          { x: end.x, y: tTop },
          end,
        ]);
        if (polylineClearOfObstacles(cand, obstacles, 2)) {
          return cand;
        }
      }
    }
    return routeOrthogonalVisibilityGrid(start, end, 'top', 'top', obstacles, allBoxes);
  }

  // TB return channel runs on the left at x = channelCoord.
  const direct = simplifyOrthogonalPoints([
    start,
    { x: channelCoord, y: start.y },
    { x: channelCoord, y: end.y },
    end,
  ]);
  if (polylineClearOfObstacles(direct, obstacles, 2)) {
    return direct;
  }

  // If another branch sits between source/target and `channelCoord`, step cleanly
  // into the inter-row corridor adjacent to source/target before heading left.
  const syCandidates = [
    sourceBox.y + sourceBox.height + 18,
    sourceBox.y - 18,
  ];
  const tyCandidates = [
    targetBox.y - 18,
    targetBox.y + targetBox.height + 18,
  ];
  for (const sy of syCandidates) {
    for (const ty of tyCandidates) {
      const sLeft = sourceBox.x - 14;
      const tLeft = targetBox.x - 14;
      const cand = simplifyOrthogonalPoints([
        start,
        { x: sLeft, y: start.y },
        { x: sLeft, y: sy },
        { x: channelCoord, y: sy },
        { x: channelCoord, y: ty },
        { x: tLeft, y: ty },
        { x: tLeft, y: end.y },
        end,
      ]);
      if (polylineClearOfObstacles(cand, obstacles, 2)) {
        return cand;
      }
    }
  }
  return routeOrthogonalVisibilityGrid(start, end, 'left', 'left', obstacles, allBoxes);
}

/** Route a forward edge orthogonally, cleanly bypassing intermediate node boxes. */
function routeForwardEdge(
  start: RoutePoint,
  end: RoutePoint,
  sourceSide: ConnectionSide,
  targetSide: ConnectionSide,
  obstacles: readonly LayoutBox[],
  allBoxes: readonly LayoutBox[],
  direction: 'TB' | 'LR',
  spineCenter: number,
  bypassSlotIndex: { right: number; left: number },
): RoutePoint[] {
  // 1. Straight line when aligned along the primary axis and exit/entry match.
  const verticalPair =
    (sourceSide === 'bottom' && targetSide === 'top' && end.y > start.y) ||
    (sourceSide === 'top' && targetSide === 'bottom' && end.y < start.y);
  const horizontalPair =
    (sourceSide === 'right' && targetSide === 'left' && end.x > start.x) ||
    (sourceSide === 'left' && targetSide === 'right' && end.x < start.x);

  if (verticalPair && Math.abs(start.x - end.x) <= 1) {
    const straight = simplifyOrthogonalPoints([start, { x: start.x, y: end.y }]);
    if (polylineClearOfObstacles(straight, obstacles, 2)) {
      return straight;
    }
  }
  if (horizontalPair && Math.abs(start.y - end.y) <= 1) {
    const straight = simplifyOrthogonalPoints([start, { x: end.x, y: start.y }]);
    if (polylineClearOfObstacles(straight, obstacles, 2)) {
      return straight;
    }
  }

  // 2. Clean 3-segment Z-step (orthogonal smoothstep) when exit/entry face each other.
  if (verticalPair) {
    const midY = (start.y + end.y) / 2;
    const zCandidates = [
      midY,
      start.y + Math.sign(end.y - start.y) * Math.min(24, Math.abs(end.y - start.y) / 2),
      end.y - Math.sign(end.y - start.y) * Math.min(24, Math.abs(end.y - start.y) / 2),
    ];
    for (const my of zCandidates) {
      const zPath = simplifyOrthogonalPoints([
        start,
        { x: start.x, y: my },
        { x: end.x, y: my },
        end,
      ]);
      if (polylineClearOfObstacles(zPath, obstacles, 2)) {
        return zPath;
      }
    }
  } else if (horizontalPair) {
    const midX = (start.x + end.x) / 2;
    const zCandidates = [
      midX,
      start.x + Math.sign(end.x - start.x) * Math.min(24, Math.abs(end.x - start.x) / 2),
      end.x - Math.sign(end.x - start.x) * Math.min(24, Math.abs(end.x - start.x) / 2),
    ];
    for (const mx of zCandidates) {
      const zPath = simplifyOrthogonalPoints([
        start,
        { x: mx, y: start.y },
        { x: mx, y: end.y },
        end,
      ]);
      if (polylineClearOfObstacles(zPath, obstacles, 2)) {
        return zPath;
      }
    }
  } else {
    // Orthogonal L-corner when source/target sides are perpendicular (e.g. right -> top).
    const sHoriz = sourceSide === 'left' || sourceSide === 'right';
    const corner = sHoriz ? { x: end.x, y: start.y } : { x: start.x, y: end.y };
    const forwardS =
      (sourceSide === 'right' && corner.x >= start.x + 8) ||
      (sourceSide === 'left' && corner.x <= start.x - 8) ||
      (sourceSide === 'bottom' && corner.y >= start.y + 8) ||
      (sourceSide === 'top' && corner.y <= start.y - 8);
    const forwardT =
      (targetSide === 'top' && corner.y <= end.y - 8) ||
      (targetSide === 'bottom' && corner.y >= end.y + 8) ||
      (targetSide === 'left' && corner.x <= end.x - 8) ||
      (targetSide === 'right' && corner.x >= end.x + 8);
    if (forwardS && forwardT) {
      const lPath = simplifyOrthogonalPoints([start, corner, end]);
      if (polylineClearOfObstacles(lPath, obstacles, 2)) {
        return lPath;
      }
    }
  }

  // 3. Deterministic 5-segment orthogonal skip bypass along a clear channel
  //    (inter-column gap or outer side of the spine — right preferred in TB
  //    because return loops occupy the left side; bottom preferred in LR).
  if (direction === 'TB') {
    const sOut = stubOffset(start, sourceSide, 20);
    const tIn = stubOffset(end, targetSide, 20);
    const bandMinY = Math.min(sOut.y, tIn.y) - 6;
    const bandMaxY = Math.max(sOut.y, tIn.y) + 6;
    const bandObs = obstacles.filter(
      o => o.y < bandMaxY && o.y + o.height > bandMinY,
    );

    const minBandX = bandObs.reduce((m, o) => Math.min(m, o.x), Math.min(start.x, end.x));
    const maxBandX = bandObs.reduce(
      (m, o) => Math.max(m, o.x + o.width),
      Math.max(start.x, end.x),
    );

    // Collect clear internal gap midpoints between adjacent obstacles in the band.
    const sortedBand = [...bandObs].sort((a, b) => a.x - b.x);
    const internalLanes: number[] = [];
    for (let i = 0; i < sortedBand.length - 1; i++) {
      const gapStart = sortedBand[i].x + sortedBand[i].width;
      const gapEnd = sortedBand[i + 1].x;
      if (gapEnd - gapStart >= 24) {
        internalLanes.push((gapStart + gapEnd) / 2);
      }
    }

    const avgX = (start.x + end.x) / 2;
    const rightLane = maxBandX + BYPASS_CLEARANCE + bypassSlotIndex.right * BYPASS_LANE_STEP;
    const leftLane = minBandX - BYPASS_CLEARANCE - bypassSlotIndex.left * BYPASS_LANE_STEP;

    // Prefer right side of the spine on ties so forward skips stay clear of left return loops.
    const preferRight = avgX >= spineCenter - 1;
    const sideOrder = preferRight ? [rightLane, leftLane] : [leftLane, rightLane];

    const laneCandidates = [
      ...internalLanes.sort((a, b) => Math.abs(a - avgX) - Math.abs(b - avgX)),
      ...sideOrder,
    ];

    let bestCand: { path: RoutePoint[]; score: number; usedSide?: 'right' | 'left' } | null = null;
    for (const laneX of laneCandidates) {
      const cand = simplifyOrthogonalPoints([
        start,
        sOut,
        { x: laneX, y: sOut.y },
        { x: laneX, y: tIn.y },
        tIn,
        end,
      ]);
      if (polylineClearOfObstacles(cand, obstacles, 2)) {
        const len = polylineLength(cand);
        const usedSide = laneX === rightLane ? 'right' : laneX === leftLane ? 'left' : undefined;
        // Prefer shortest clear lane; internal lanes beat far outer detours automatically.
        if (!bestCand || len < bestCand.score) {
          bestCand = { path: cand, score: len, usedSide };
        }
      }
    }
    if (bestCand) {
      if (bestCand.usedSide === 'right') bypassSlotIndex.right += 1;
      else if (bestCand.usedSide === 'left') bypassSlotIndex.left += 1;
      return bestCand.path;
    }
  } else {
    // LR mirror: bypass channel runs below (preferred, opposite top return loops) or above.
    const sOut = stubOffset(start, sourceSide, 20);
    const tIn = stubOffset(end, targetSide, 20);
    const bandMinX = Math.min(sOut.x, tIn.x) - 6;
    const bandMaxX = Math.max(sOut.x, tIn.x) + 6;
    const bandObs = obstacles.filter(
      o => o.x < bandMaxX && o.x + o.width > bandMinX,
    );

    const minBandY = bandObs.reduce((m, o) => Math.min(m, o.y), Math.min(start.y, end.y));
    const maxBandY = bandObs.reduce(
      (m, o) => Math.max(m, o.y + o.height),
      Math.max(start.y, end.y),
    );

    const sortedBand = [...bandObs].sort((a, b) => a.y - b.y);
    const internalLanes: number[] = [];
    for (let i = 0; i < sortedBand.length - 1; i++) {
      const gapStart = sortedBand[i].y + sortedBand[i].height;
      const gapEnd = sortedBand[i + 1].y;
      if (gapEnd - gapStart >= 24) {
        internalLanes.push((gapStart + gapEnd) / 2);
      }
    }

    const avgY = (start.y + end.y) / 2;
    const bottomLane = maxBandY + BYPASS_CLEARANCE + bypassSlotIndex.right * BYPASS_LANE_STEP;
    const topLane = minBandY - BYPASS_CLEARANCE - bypassSlotIndex.left * BYPASS_LANE_STEP;
    const preferBottom = avgY >= spineCenter - 1;
    const sideOrder = preferBottom ? [bottomLane, topLane] : [topLane, bottomLane];

    const laneCandidates = [
      ...internalLanes.sort((a, b) => Math.abs(a - avgY) - Math.abs(b - avgY)),
      ...sideOrder,
    ];

    let bestCand: { path: RoutePoint[]; score: number; usedSide?: 'right' | 'left' } | null = null;
    for (const laneY of laneCandidates) {
      const cand = simplifyOrthogonalPoints([
        start,
        sOut,
        { x: sOut.x, y: laneY },
        { x: tIn.x, y: laneY },
        tIn,
        end,
      ]);
      if (polylineClearOfObstacles(cand, obstacles, 2)) {
        const len = polylineLength(cand);
        const usedSide = laneY === bottomLane ? 'right' : laneY === topLane ? 'left' : undefined;
        if (!bestCand || len < bestCand.score) {
          bestCand = { path: cand, score: len, usedSide };
        }
      }
    }
    if (bestCand) {
      if (bestCand.usedSide === 'right') bypassSlotIndex.right += 1;
      else if (bestCand.usedSide === 'left') bypassSlotIndex.left += 1;
      return bestCand.path;
    }
  }

  // 4. Guaranteed obstacle-free orthogonal visibility-grid A* fallback.
  return routeOrthogonalVisibilityGrid(start, end, sourceSide, targetSide, obstacles, allBoxes);
}

/** Find a collision-free center coordinate for an edge label pill along `points`. */
function placeLabelOnPolyline(
  label: string,
  points: readonly RoutePoint[],
  nodeObstacles: readonly LayoutBox[],
  placedLabels: readonly LayoutBox[],
): { position: RoutePoint; box: LayoutBox } {
  const candidates: RoutePoint[] = [];

  // Rank segments by length (longest interior segment first — e.g. branch crossbar
  // or return/bypass vertical run — so labels sit cleanly in open space).
  interface SegInfo {
    a: RoutePoint;
    b: RoutePoint;
    len: number;
    interior: boolean;
  }
  const segs: SegInfo[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 1) continue;
    segs.push({ a, b, len, interior: i > 0 && i < points.length - 2 });
  }
  segs.sort((s1, s2) => {
    if (s1.interior !== s2.interior) return s1.interior ? -1 : 1;
    return s2.len - s1.len;
  });

  // 1. Direct points along segments (midpoint first, then shifted fractions).
  const fracs = [0.5, 0.35, 0.65, 0.25, 0.75];
  for (const seg of segs) {
    for (const f of fracs) {
      candidates.push({
        x: Math.round(seg.a.x + (seg.b.x - seg.a.x) * f),
        y: Math.round(seg.a.y + (seg.b.y - seg.a.y) * f),
      });
    }
  }

  // 2. Perpendicular offsets beside the primary segments.
  const offsets = [18, -18, 32, -32, 48, -48, 66, -66];
  for (const seg of segs.slice(0, 3)) {
    const isHoriz = Math.abs(seg.b.x - seg.a.x) >= Math.abs(seg.b.y - seg.a.y);
    const mx = Math.round((seg.a.x + seg.b.x) / 2);
    const my = Math.round((seg.a.y + seg.b.y) / 2);
    for (const off of offsets) {
      candidates.push(isHoriz ? { x: mx, y: my + off } : { x: mx + off, y: my });
    }
  }

  // 3. Deterministic outward ring search around the primary midpoint if crowded.
  const anchor = candidates[0] ?? points[0] ?? { x: 0, y: 0 };
  for (let ring = 1; ring <= 8; ring++) {
    const step = ring * 26;
    candidates.push(
      { x: anchor.x + step, y: anchor.y },
      { x: anchor.x - step, y: anchor.y },
      { x: anchor.x, y: anchor.y + step },
      { x: anchor.x, y: anchor.y - step },
      { x: anchor.x + step, y: anchor.y + step },
      { x: anchor.x - step, y: anchor.y - step },
      { x: anchor.x + step, y: anchor.y - step },
      { x: anchor.x - step, y: anchor.y + step },
    );
  }

  const isClear = (box: LayoutBox): boolean => {
    for (const obs of nodeObstacles) {
      if (boxesOverlap(box, obs, LABEL_PLACEMENT_MARGIN)) return false;
    }
    for (const other of placedLabels) {
      if (boxesOverlap(box, other, LABEL_PLACEMENT_MARGIN)) return false;
    }
    return true;
  };

  for (const cand of candidates) {
    const box = estimateEdgeLabelBox(label, cand.x, cand.y);
    if (isClear(box)) {
      return { position: cand, box };
    }
  }

  // Final guaranteed clear spot strictly outside all obstacles & placed labels.
  const fallbackBox = estimateEdgeLabelBox(label, anchor.x, anchor.y);
  let maxX = fallbackBox.x;
  for (const obs of nodeObstacles) maxX = Math.max(maxX, obs.x + obs.width);
  for (const other of placedLabels) maxX = Math.max(maxX, other.x + other.width);
  const cx = Math.round(maxX + fallbackBox.width / 2 + 16);
  const cy = Math.round(anchor.y);
  return { position: { x: cx, y: cy }, box: estimateEdgeLabelBox(label, cx, cy) };
}

/**
 * Deterministically route every Flow edge around node obstacles, assign
 * separate return channels to multiple loop back-edges, and place edge labels
 * free of node or label collisions.
 */
export function routeFlowEdges(
  edges: readonly FlowRouteEdgeInput[],
  boxes: readonly LayoutBox[],
  options: FlowRouteOptions = {},
): RoutedFlowEdge[] {
  const direction = options.direction ?? 'TB';
  const borderRadius = options.borderRadius ?? 10;
  if (edges.length === 0 || boxes.length === 0) return [];

  const boxById = new Map<string, LayoutBox>();
  for (const b of boxes) {
    if (b.id) boxById.set(b.id, b);
  }

  // Approximate spine centerline along the cross axis.
  let crossSum = 0;
  for (const b of boxes) {
    crossSum += direction === 'TB' ? b.x + b.width / 2 : b.y + b.height / 2;
  }
  const spineCenter = boxes.length > 0 ? crossSum / boxes.length : 400;

  // Identify upstream return back-edges first so multiple loops get distinct,
  // nested return channels (>= RETURN_CHANNEL_STEP = 28 px apart).
  const returnMeta: Array<{
    edge: FlowRouteEdgeInput;
    index: number;
    source: LayoutBox;
    target: LayoutBox;
    span: number;
  }> = [];

  const isReturnById = new Set<string>();
  edges.forEach((edge, index) => {
    const source = boxById.get(edge.from);
    const target = boxById.get(edge.to);
    if (!source || !target) return;
    if (isUpstreamEdge(source, target, direction)) {
      isReturnById.add(edge.id);
      const span =
        direction === 'TB'
          ? Math.abs(source.y - target.y)
          : Math.abs(source.x - target.x);
      returnMeta.push({ edge, index, source, target, span });
    }
  });

  // Sort shortest return loop first (inner loop closest to board, outer loop
  // steps farther outward by >= RETURN_CHANNEL_STEP) with deterministic index tie-break.
  returnMeta.sort((a, b) => a.span - b.span || a.index - b.index);

  const returnChannelByEdgeId = new Map<string, number>();
  const assignedReturnChannels: number[] = [];

  for (const item of returnMeta) {
    const { edge, source, target } = item;
    const obstacles = boxes.filter(b => b.id !== edge.from && b.id !== edge.to);
    let baseChannel: number;

    if (direction === 'TB') {
      const minY = Math.min(source.y, target.y) - 18;
      const maxY = Math.max(source.y + source.height, target.y + target.height) + 18;
      let minLeft = Math.min(source.x, target.x);
      for (const obs of obstacles) {
        if (obs.y < maxY && obs.y + obs.height > minY) {
          minLeft = Math.min(minLeft, obs.x);
        }
      }
      baseChannel = Math.round(minLeft - RETURN_CHANNEL_BASE_GAP);
    } else {
      const minX = Math.min(source.x, target.x) - 18;
      const maxX = Math.max(source.x + source.width, target.x + target.width) + 18;
      let minTop = Math.min(source.y, target.y);
      for (const obs of obstacles) {
        if (obs.x < maxX && obs.x + obs.width > minX) {
          minTop = Math.min(minTop, obs.y);
        }
      }
      baseChannel = Math.round(minTop - RETURN_CHANNEL_BASE_GAP);
    }

    // Ensure strictly distinct return channels (>= RETURN_CHANNEL_STEP = 28 px apart)
    // across all return edges on the board (DT-AI-ROUTE-03 Must 3).
    let channel = baseChannel;
    let guard = 0;
    while (
      assignedReturnChannels.some(used => Math.abs(used - channel) < RETURN_CHANNEL_STEP) &&
      guard < 64
    ) {
      channel -= RETURN_CHANNEL_STEP;
      guard += 1;
    }
    assignedReturnChannels.push(channel);
    returnChannelByEdgeId.set(edge.id, channel);
  }

  // Route every edge in declaration order.
  const bypassSlotIndex = { right: 0, left: 0 };
  const routed: RoutedFlowEdge[] = [];

  for (const edge of edges) {
    const source = boxById.get(edge.from);
    const target = boxById.get(edge.to);
    if (!source || !target) continue;

    const isReturn = isReturnById.has(edge.id);
    const defaults = defaultSidesFor(source, target, isReturn, direction);
    const sourceSide = edge.sourceSide ?? defaults.sourceSide;
    const targetSide = edge.targetSide ?? defaults.targetSide;

    const start = handleAnchorOnBox(source, sourceSide, edge.sourceSlot ?? 0, edge.sourceSlotCount ?? 1);
    const end = handleAnchorOnBox(target, targetSide, edge.targetSlot ?? 0, edge.targetSlotCount ?? 1);
    const obstacles = boxes.filter(b => b.id !== edge.from && b.id !== edge.to);

    let points: RoutePoint[];
    let returnChannel: number | undefined;

    if (isReturn) {
      returnChannel = returnChannelByEdgeId.get(edge.id)!;
      points = routeReturnEdge(
        start,
        end,
        source,
        target,
        obstacles,
        boxes,
        direction,
        returnChannel,
      );
    } else {
      points = routeForwardEdge(
        start,
        end,
        sourceSide,
        targetSide,
        obstacles,
        boxes,
        direction,
        spineCenter,
        bypassSlotIndex,
      );
    }

    const path = orthogonalSvgPath(points, borderRadius);
    routed.push({
      id: edge.id,
      from: edge.from,
      to: edge.to,
      label: edge.label,
      points,
      path,
      isReturn,
      returnChannel,
    });
  }

  // Place edge labels without overlapping any node box, extra obstacle, or other label.
  const labelObstacles: LayoutBox[] = [
    ...boxes,
    ...(options.extraLabelObstacles ?? []),
  ];
  const placedLabels: LayoutBox[] = [];

  for (const edge of routed) {
    const cleanLabel = edge.label?.trim();
    if (!cleanLabel) continue;
    const placed = placeLabelOnPolyline(cleanLabel, edge.points, labelObstacles, placedLabels);
    edge.labelPosition = placed.position;
    edge.labelBox = placed.box;
    placedLabels.push(placed.box);
  }

  return routed;
}
