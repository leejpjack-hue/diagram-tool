// DT-AI-LAYOUT-02 — deterministic layered layout and size-aware node boxes for
// Flow boards without lanes.
//
// Pure local computation: no force-directed jitter, no external layout library,
// and no mutation of the typed source. Back-edges stay out of ranking so loops
// keep the forward spine clean and return through the existing LoopEdge gutter.
// Human `at:` pins always win and are never moved.

export type FlowLayoutDirection = 'TB' | 'LR';

export interface LayoutBox {
  id?: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FlowNodeSizeSpec {
  /** React Flow node type (`flow`, `decision`, `start`, `end`, `data`, …). */
  type: string;
  label: string;
  system?: string;
  duration?: string;
  role?: string;
}

export interface EstimatedFlowBox {
  /** Rendered box width (at least today's minimum box for the node kind). */
  width: number;
  /** Rendered box height (at least today's minimum box for the node kind). */
  height: number;
  /** Extra clearance below the box for external BPMN gateway/event captions. */
  extraBottom: number;
  /** Extra clearance on each side when an external BPMN caption is wider than the shape. */
  extraSide: number;
  /** Max line width for wrapped inner text (used by DecisionNode to match estimation). */
  innerTextWidth: number;
}

export interface FlowLayoutNode extends FlowNodeSizeSpec {
  id: string;
}

export interface FlowLayoutEdge {
  from: string;
  to: string;
  label?: string;
}

export interface FlowLayoutOptions {
  direction?: FlowLayoutDirection;
  pins?: Record<string, { x: number; y: number }>;
  /** Gap between adjacent layers along the main flow axis (default 64, min 40). */
  layerGap?: number;
  /** Gap between sibling nodes within a layer along the cross axis (default 56, min 40). */
  siblingGap?: number;
  /** Center coordinate of the main spine along the cross axis. */
  spineCenter?: number;
  /** Starting coordinate of layer 0 along the main axis. */
  mainStart?: number;
}

export interface FlowLayoutResult {
  positions: Map<string, { x: number; y: number }>;
  boxes: Map<string, LayoutBox>;
  estimated: Map<string, EstimatedFlowBox>;
}

/** Minimum required gap between rows and between columns (DT-AI-LAYOUT-02 Must 3). */
export const FLOW_MIN_GAP = 40;
export const DEFAULT_FLOW_LAYER_GAP = 64;
export const DEFAULT_FLOW_SIBLING_GAP = 56;
const DEFAULT_TB_SPINE_CENTER = 400;
const DEFAULT_LR_SPINE_CENTER = 260;
const DEFAULT_MAIN_START = 80;
const MIN_CANVAS_CROSS_MARGIN = 80;

/** Today's minimum box dimensions per Flow node kind (matches connectionRouting FLOW_BOXES). */
export const FLOW_MIN_BOXES: Record<string, { width: number; height: number }> = {
  flow: { width: 170, height: 64 },
  start: { width: 130, height: 42 },
  end: { width: 130, height: 42 },
  decision: { width: 112, height: 112 },
  data: { width: 160, height: 60 },
  document: { width: 160, height: 60 },
  manualinput: { width: 160, height: 60 },
  terminator: { width: 140, height: 44 },
  gatewayexclusive: { width: 80, height: 80 },
  gatewayparallel: { width: 80, height: 80 },
  gatewayinclusive: { width: 80, height: 80 },
  eventstart: { width: 64, height: 64 },
  eventend: { width: 64, height: 64 },
  eventtimer: { width: 64, height: 64 },
  eventmessage: { width: 64, height: 64 },
  subprocesscollapsed: { width: 180, height: 80 },
  subprocessexpanded: { width: 180, height: 80 },
};

const MAX_NODE_WIDTH = 280;
/** DT-LABEL-01 (#225): node labels wrap visually to at most two lines with an ellipsis. */
export const FLOW_LABEL_MAX_LINES = 2;
const BPMN_CAPTION_MAX_WIDTH = 160;

function charWidthUnits(ch: string): number {
  const code = ch.codePointAt(0) ?? 0;
  // CJK / full-width / emoji take roughly 1.75x a Latin lowercase glyph.
  if (code > 0x2e80) return 1.75;
  if (ch >= 'A' && ch <= 'Z') return 1.15;
  if (ch === 'm' || ch === 'w' || ch === 'M' || ch === 'W') return 1.35;
  if (ch === 'i' || ch === 'l' || ch === 'I' || ch === '1' || ch === '.' || ch === ',' || ch === ':' || ch === ' ') {
    return 0.58;
  }
  return 1.0;
}

function measureLineWidth(text: string, charPx: number): number {
  let units = 0;
  for (const ch of text) {
    units += charWidthUnits(ch);
  }
  return units * charPx;
}

function measureWrappedText(
  rawText: string,
  charPx: number,
  lineHeight: number,
  maxLineWidth: number,
  maxLines?: number,
): { width: number; height: number; lines: number } {
  const text = rawText.trim();
  if (!text) return { width: 0, height: lineHeight, lines: 1 };

  const spacePx = charWidthUnits(' ') * charPx;
  const paragraphs = text.split(/\r?\n/);
  let lines = 0;
  let longest = 0;

  for (const paragraph of paragraphs) {
    const words = paragraph.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines += 1;
      continue;
    }

    let current = 0;
    for (const word of words) {
      const wordW = measureLineWidth(word, charPx);
      if (current === 0) {
        if (wordW <= maxLineWidth) {
          current = wordW;
        } else {
          // Break an unbroken long token across lines at character granularity.
          let chunk = 0;
          for (const ch of word) {
            const cw = charWidthUnits(ch) * charPx;
            if (chunk > 0 && chunk + cw > maxLineWidth) {
              lines += 1;
              longest = Math.max(longest, chunk);
              chunk = cw;
            } else {
              chunk += cw;
            }
          }
          current = chunk;
        }
      } else if (current + spacePx + wordW <= maxLineWidth) {
        current += spacePx + wordW;
      } else {
        lines += 1;
        longest = Math.max(longest, current);
        if (wordW <= maxLineWidth) {
          current = wordW;
        } else {
          let chunk = 0;
          for (const ch of word) {
            const cw = charWidthUnits(ch) * charPx;
            if (chunk > 0 && chunk + cw > maxLineWidth) {
              lines += 1;
              longest = Math.max(longest, chunk);
              chunk = cw;
            } else {
              chunk += cw;
            }
          }
          current = chunk;
        }
      }
    }
    if (current > 0) {
      lines += 1;
      longest = Math.max(longest, current);
    }
  }

  const finalLines = Math.max(1, lines);
  const clamped = Boolean(maxLines && finalLines > maxLines);
  const effectiveLines = clamped ? maxLines! : finalLines;
  return {
    width: Math.ceil(clamped ? maxLineWidth : Math.min(maxLineWidth, longest)),
    height: effectiveLines * lineHeight,
    lines: effectiveLines,
  };
}

/**
 * Compute a deterministic, size-aware box for a Flow node from its kind and
 * label metadata. Every node is at least as large as today's minimum box and
 * grows to fit long labels without clipping or colliding with neighbours.
 */
export function estimateFlowNodeBox(node: FlowNodeSizeSpec): EstimatedFlowBox {
  const type = node.type || 'flow';
  const min = FLOW_MIN_BOXES[type] ?? FLOW_MIN_BOXES.flow;
  const label = (node.label ?? '').trim();

  // BPMN gateways & events keep their fixed symbolic shape and render their
  // caption centered beneath the shape (`top: size + 4`).
  if (
    type === 'gatewayexclusive' ||
    type === 'gatewayparallel' ||
    type === 'gatewayinclusive' ||
    type === 'eventstart' ||
    type === 'eventend' ||
    type === 'eventtimer' ||
    type === 'eventmessage'
  ) {
    const caption = label
      ? measureWrappedText(label, 7.4, 15, BPMN_CAPTION_MAX_WIDTH, FLOW_LABEL_MAX_LINES)
      : null;
    const captionW = caption ? caption.width : 0;
    const extraSide = captionW > min.width ? Math.ceil((captionW - min.width) / 2) + 4 : 0;
    const extraBottom = caption ? (caption.lines > 1 ? 36 : 24) : 0;
    return {
      width: min.width,
      height: min.height,
      extraBottom,
      extraSide,
      innerTextWidth: min.width,
    };
  }

  // Decision diamond: a centered rectangle (tw, th) fits inside a diamond of
  // bounding box (W, H) iff tw/W + th/H <= 1. Keeping tw/W + th/H <= 0.86 leaves
  // crisp padding from the slanted edges without making tall diamonds oversized.
  if (type === 'decision') {
    const maxInnerW = 164;
    const measured = measureWrappedText(label, 7.6, 15, maxInnerW, FLOW_LABEL_MAX_LINES);
    const tw = Math.max(36, measured.width + 8);
    const th = Math.max(15, measured.height + 6);
    // Start at today's 112x112 diamond; widen up to MAX_NODE_WIDTH, then grow height if needed.
    let width = Math.max(min.width, Math.min(MAX_NODE_WIDTH, Math.ceil(tw / 0.58)));
    let height = min.height;
    const budget = 0.86;
    if (tw / width + th / height > budget) {
      const neededW = Math.ceil(tw / Math.max(0.26, budget - th / height));
      if (neededW <= MAX_NODE_WIDTH) {
        width = Math.max(width, neededW);
      } else {
        width = MAX_NODE_WIDTH;
        const remaining = Math.max(0.24, budget - tw / width);
        height = Math.max(height, Math.ceil(th / remaining));
      }
    }
    // Round to even pixels so center points land cleanly on integer coordinates.
    width = Math.ceil(width / 2) * 2;
    height = Math.ceil(height / 2) * 2;
    return {
      width,
      height,
      extraBottom: 0,
      extraSide: 0,
      innerTextWidth: Math.min(maxInnerW, Math.max(68, Math.floor(width * 0.64))),
    };
  }

  // Start / End pills (uppercase bold 12px) and Terminator pill (13px).
  if (type === 'start' || type === 'end' || type === 'terminator') {
    const charPx = type === 'terminator' ? 8.6 : 9.4;
    const hPad = 56;
    const maxInnerW = MAX_NODE_WIDTH - hPad;
    const measured = measureWrappedText(label, charPx, 18, maxInnerW, FLOW_LABEL_MAX_LINES);
    const width = Math.max(min.width, Math.min(MAX_NODE_WIDTH, measured.width + hPad));
    const height = Math.max(min.height, measured.height + 24);
    return {
      width: Math.ceil(width / 2) * 2,
      height: Math.ceil(height / 2) * 2,
      extraBottom: 0,
      extraSide: 0,
      innerTextWidth: Math.ceil(width / 2) * 2 - hPad,
    };
  }

  // Data (parallelogram), Document (wavy bottom), Manual Input (slanted top).
  if (type === 'data' || type === 'document' || type === 'manualinput') {
    const hPad = type === 'data' ? 56 : 44;
    const vPad = type === 'document' ? 32 : 28;
    const maxInnerW = MAX_NODE_WIDTH - hPad;
    const title = measureWrappedText(label, 8.6, 18, maxInnerW, FLOW_LABEL_MAX_LINES);
    const sys = node.system?.trim()
      ? measureWrappedText(node.system.trim(), 7.0, 14, maxInnerW)
      : null;
    const contentW = Math.max(title.width, sys?.width ?? 0);
    const contentH = title.height + (sys ? sys.height + 4 : 0);
    const width = Math.max(min.width, Math.min(MAX_NODE_WIDTH, contentW + hPad));
    const height = Math.max(min.height, contentH + vPad);
    return {
      width: Math.ceil(width / 2) * 2,
      height: Math.ceil(height / 2) * 2,
      extraBottom: type === 'document' ? 6 : 0,
      extraSide: 0,
      innerTextWidth: Math.ceil(width / 2) * 2 - hPad,
    };
  }

  // Subprocess boxes (collapsed / expanded): rounded rectangle + bottom marker badge.
  if (type === 'subprocesscollapsed' || type === 'subprocessexpanded') {
    const hPad = 48;
    const maxInnerW = MAX_NODE_WIDTH - hPad;
    const title = measureWrappedText(label, 8.8, 19, maxInnerW, FLOW_LABEL_MAX_LINES);
    const sys = node.system?.trim()
      ? measureWrappedText(node.system.trim(), 7.0, 14, maxInnerW)
      : null;
    const contentW = Math.max(title.width, sys?.width ?? 0);
    const contentH = title.height + (sys ? sys.height + 4 : 0);
    const width = Math.max(min.width, Math.min(MAX_NODE_WIDTH, contentW + hPad));
    const height = Math.max(min.height, contentH + 34);
    return {
      width: Math.ceil(width / 2) * 2,
      height: Math.ceil(height / 2) * 2,
      extraBottom: 10,
      extraSide: 0,
      innerTextWidth: Math.ceil(width / 2) * 2 - hPad,
    };
  }

  // Default: ProcessNode (`flow`). Reserves padding for both Clean and Styled
  // (icon + text) faces so switching styles stays overlap-free.
  const hPad = 56;
  const maxInnerW = MAX_NODE_WIDTH - hPad;
  const title = measureWrappedText(label, 8.6, 20, maxInnerW, FLOW_LABEL_MAX_LINES);
  const sys = node.system?.trim()
    ? measureWrappedText(node.system.trim(), 7.0, 15, maxInnerW)
    : null;
  const dur = node.duration?.trim()
    ? measureWrappedText(`⏱ ${node.duration.trim()}`, 7.0, 15, maxInnerW)
    : null;
  const contentW = Math.max(title.width, sys?.width ?? 0, dur?.width ?? 0);
  const contentH =
    title.height +
    (sys ? sys.height + 6 : 0) +
    (dur ? dur.height + 4 : 0);
  const width = Math.max(min.width, Math.min(MAX_NODE_WIDTH, contentW + hPad));
  const height = Math.max(min.height, contentH + 28);
  return {
    width: Math.ceil(width / 2) * 2,
    height: Math.ceil(height / 2) * 2,
    extraBottom: 0,
    extraSide: 0,
    innerTextWidth: Math.ceil(width / 2) * 2 - hPad,
  };
}

/**
 * True when two boxes intersect (or, with `minGap > 0`, come strictly closer
 * than `minGap` px on both axes simultaneously).
 */
export function boxesOverlap(a: LayoutBox, b: LayoutBox, minGap = 0): boolean {
  const gap = Math.max(0, minGap);
  const xOverlap = a.x < b.x + b.width + gap && b.x < a.x + a.width + gap;
  const yOverlap = a.y < b.y + b.height + gap && b.y < a.y + a.height + gap;
  return xOverlap && yOverlap;
}

/**
 * Count unordered pairs of node boxes that overlap (or violate `minGap`).
 * Pure function — DT-AI-LAYOUT-02 Must 4 requires `countNodeOverlaps(boxes) === 0`.
 */
export function countNodeOverlaps(boxes: readonly LayoutBox[], minGap = 0): number {
  let overlaps = 0;
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      if (boxesOverlap(boxes[i], boxes[j], minGap)) {
        overlaps += 1;
      }
    }
  }
  return overlaps;
}

/**
 * Break cycles deterministically via 3-color DFS starting from zero-in-degree
 * roots (in declaration order), then any remaining unvisited nodes (handling
 * cycles back to the first step, like `go back to draft reply`).
 */
function extractForwardEdges(
  nodeOrder: string[],
  edges: FlowLayoutEdge[],
): FlowLayoutEdge[] {
  const known = new Set(nodeOrder);
  const outgoing = new Map<string, FlowLayoutEdge[]>();
  const inDegree = new Map<string, number>();
  for (const id of nodeOrder) {
    outgoing.set(id, []);
    inDegree.set(id, 0);
  }
  for (const edge of edges) {
    if (!known.has(edge.from) || !known.has(edge.to)) continue;
    if (edge.from === edge.to) continue;
    outgoing.get(edge.from)!.push(edge);
    inDegree.set(edge.to, (inDegree.get(edge.to) ?? 0) + 1);
  }

  const color = new Map<string, 0 | 1 | 2>();
  for (const id of nodeOrder) color.set(id, 0);
  const forward: FlowLayoutEdge[] = [];

  const visit = (id: string) => {
    color.set(id, 1);
    for (const edge of outgoing.get(id) ?? []) {
      const state = color.get(edge.to) ?? 0;
      if (state === 1) continue; // Back-edge to an active ancestor.
      forward.push(edge);
      if (state === 0) visit(edge.to);
    }
    color.set(id, 2);
  };

  // Start from true roots first so a downstream node is never mistaken for a root.
  for (const id of nodeOrder) {
    if ((inDegree.get(id) ?? 0) === 0 && color.get(id) === 0) {
      visit(id);
    }
  }
  // Then handle any cycle component that has no zero-in-degree node (e.g. loop to step 1).
  for (const id of nodeOrder) {
    if (color.get(id) === 0) {
      visit(id);
    }
  }

  return forward;
}

/** Longest-path layer assignment on a guaranteed DAG (deterministic Kahn + DP). */
function assignLayers(nodeOrder: string[], forward: FlowLayoutEdge[]): Map<string, number> {
  const outgoing = new Map<string, string[]>();
  const inDegree = new Map<string, number>();
  const rank = new Map<string, number>();

  for (const id of nodeOrder) {
    outgoing.set(id, []);
    inDegree.set(id, 0);
    rank.set(id, 0);
  }

  for (const edge of forward) {
    outgoing.get(edge.from)!.push(edge.to);
    inDegree.set(edge.to, (inDegree.get(edge.to) ?? 0) + 1);
  }

  const queue: string[] = [];
  for (const id of nodeOrder) {
    if ((inDegree.get(id) ?? 0) === 0) queue.push(id);
  }

  let head = 0;
  while (head < queue.length) {
    const id = queue[head++];
    const nextRank = (rank.get(id) ?? 0) + 1;
    for (const child of outgoing.get(id) ?? []) {
      if (nextRank > (rank.get(child) ?? 0)) {
        rank.set(child, nextRank);
      }
      const remaining = (inDegree.get(child) ?? 1) - 1;
      inDegree.set(child, remaining);
      if (remaining === 0) queue.push(child);
    }
  }

  return rank;
}

interface PackCluster {
  ids: string[];
  spans: number[];
  desiredSum: number;
  totalWidth: number;
  left: number;
}

/**
 * Pack an ordered list of nodes along the cross axis around their desired
 * centers while strictly maintaining `>= gap` between every adjacent pair.
 * Symmetric desired centers stay symmetrically centered; colliding blocks
 * merge around the weighted mean of their desired centers.
 */
function packCrossAxis(
  items: Array<{ id: string; span: number; desiredCenter: number }>,
  gap: number,
): Map<string, number> {
  const centers = new Map<string, number>();
  if (items.length === 0) return centers;

  const clusters: PackCluster[] = [];
  for (const item of items) {
    clusters.push({
      ids: [item.id],
      spans: [item.span],
      desiredSum: item.desiredCenter,
      totalWidth: item.span,
      left: item.desiredCenter - item.span / 2,
    });

    while (clusters.length >= 2) {
      const prev = clusters[clusters.length - 2];
      const curr = clusters[clusters.length - 1];
      if (prev.left + prev.totalWidth + gap <= curr.left) break;

      const mergedIds = [...prev.ids, ...curr.ids];
      const mergedSpans = [...prev.spans, ...curr.spans];
      const mergedDesiredSum = prev.desiredSum + curr.desiredSum;
      const mergedWidth = prev.totalWidth + gap + curr.totalWidth;
      const mergedCenter = mergedDesiredSum / mergedIds.length;
      clusters.splice(clusters.length - 2, 2, {
        ids: mergedIds,
        spans: mergedSpans,
        desiredSum: mergedDesiredSum,
        totalWidth: mergedWidth,
        left: mergedCenter - mergedWidth / 2,
      });
    }
  }

  for (const cluster of clusters) {
    let cursor = cluster.left;
    for (let i = 0; i < cluster.ids.length; i++) {
      const span = cluster.spans[i];
      centers.set(cluster.ids[i], cursor + span / 2);
      cursor += span + gap;
    }
  }

  return centers;
}

/**
 * Deterministically nudge any unpinned node whose box overlaps (or sits closer
 * than `minGap` to) a pinned node or an already-settled node. Pinned nodes are
 * never moved.
 */
function resolveUnpinnedCollisions(
  nodeOrder: string[],
  boxes: Map<string, LayoutBox>,
  pinnedIds: Set<string>,
  direction: FlowLayoutDirection,
  minGap: number,
  siblingGap: number,
): void {
  if (pinnedIds.size === 0) return;

  const settled: LayoutBox[] = [];
  for (const id of nodeOrder) {
    if (pinnedIds.has(id)) {
      const box = boxes.get(id);
      if (box) settled.push(box);
    }
  }

  const clearOfAll = (candidate: LayoutBox): boolean =>
    settled.every(other => !boxesOverlap(candidate, other, minGap));

  for (const id of nodeOrder) {
    if (pinnedIds.has(id)) continue;
    const box = boxes.get(id);
    if (!box) continue;

    if (!clearOfAll(box)) {
      const origX = box.x;
      const origY = box.y;
      const candidates: Array<{ x: number; y: number }> = [];

      // Collect candidate offsets just past each blocking box along the cross axis.
      for (const blocker of settled) {
        if (!boxesOverlap(box, blocker, minGap)) continue;
        if (direction === 'TB') {
          candidates.push(
            { x: Math.round(blocker.x + blocker.width + siblingGap), y: origY },
            { x: Math.round(blocker.x - box.width - siblingGap), y: origY },
          );
        } else {
          candidates.push(
            { x: origX, y: Math.round(blocker.y + blocker.height + siblingGap) },
            { x: origX, y: Math.round(blocker.y - box.height - siblingGap) },
          );
        }
      }

      // Sort by closest shift to the original position for stability.
      candidates.sort((a, b) => {
        const da = Math.abs(a.x - origX) + Math.abs(a.y - origY);
        const db = Math.abs(b.x - origX) + Math.abs(b.y - origY);
        return da - db;
      });

      let placed = false;
      for (const cand of candidates) {
        const trial: LayoutBox = { ...box, x: cand.x, y: cand.y };
        if (clearOfAll(trial)) {
          box.x = trial.x;
          box.y = trial.y;
          placed = true;
          break;
        }
      }

      // Fallback: step outward past the farthest blocker along the positive cross axis.
      if (!placed) {
        let guard = 0;
        while (!clearOfAll(box) && guard < 32) {
          guard += 1;
          const hit = settled.find(other => boxesOverlap(box, other, minGap));
          if (!hit) break;
          if (direction === 'TB') {
            box.x = Math.round(hit.x + hit.width + siblingGap);
          } else {
            box.y = Math.round(hit.y + hit.height + siblingGap);
          }
        }
      }
    }

    settled.push(box);
  }
}

/**
 * Deterministic layered auto-layout for Flow boards without lanes.
 *
 * - TB (default): spine runs vertically down one center x; branches spread side by side on the same y.
 * - LR (`direction: horizontal`): spine runs horizontally along one center y; branches stack vertically on the same x.
 * - Size-aware boxes ensure >= 40 px separation between every row and column.
 * - Human `at:` pins win untouched; auto layout places all remaining nodes around them.
 */
export function layoutFlowDiagram(
  nodes: readonly FlowLayoutNode[],
  edges: readonly FlowLayoutEdge[],
  options: FlowLayoutOptions = {},
): FlowLayoutResult {
  const direction: FlowLayoutDirection = options.direction ?? 'TB';
  const layerGap = Math.max(FLOW_MIN_GAP, options.layerGap ?? DEFAULT_FLOW_LAYER_GAP);
  const siblingGap = Math.max(FLOW_MIN_GAP, options.siblingGap ?? DEFAULT_FLOW_SIBLING_GAP);
  const spineCenter =
    options.spineCenter ?? (direction === 'TB' ? DEFAULT_TB_SPINE_CENTER : DEFAULT_LR_SPINE_CENTER);
  const mainStart = options.mainStart ?? DEFAULT_MAIN_START;
  const pins = options.pins;

  const positions = new Map<string, { x: number; y: number }>();
  const boxes = new Map<string, LayoutBox>();
  const estimated = new Map<string, EstimatedFlowBox>();

  if (nodes.length === 0) {
    return { positions, boxes, estimated };
  }

  // Deduplicate node ids while preserving declaration order.
  const order: string[] = [];
  const inputIndex = new Map<string, number>();
  for (const node of nodes) {
    if (inputIndex.has(node.id)) continue;
    inputIndex.set(node.id, order.length);
    order.push(node.id);
    estimated.set(node.id, estimateFlowNodeBox(node));
  }

  const forward = extractForwardEdges(order, [...edges]);
  const rankOf = assignLayers(order, forward);

  // Build parent / child lookup maps on the forward DAG.
  const parentsOf = new Map<string, string[]>();
  const outEdgeOrder = new Map<string, number>();
  const outCounter = new Map<string, number>();
  for (const id of order) {
    parentsOf.set(id, []);
    outCounter.set(id, 0);
  }
  for (const edge of forward) {
    const idx = outCounter.get(edge.from) ?? 0;
    outCounter.set(edge.from, idx + 1);
    const key = `${edge.from}\0${edge.to}`;
    if (!outEdgeOrder.has(key)) outEdgeOrder.set(key, idx);
    const plist = parentsOf.get(edge.to)!;
    if (!plist.includes(edge.from)) plist.push(edge.from);
  }

  // Group nodes into layers.
  let maxRank = 0;
  for (const r of rankOf.values()) {
    if (r > maxRank) maxRank = r;
  }
  const layers: string[][] = Array.from({ length: maxRank + 1 }, () => []);
  for (const id of order) {
    const r = rankOf.get(id) ?? 0;
    layers[r].push(id);
  }

  // Main-axis extents per layer (respecting external BPMN labels).
  const mainSpanOf = (id: string): number => {
    const est = estimated.get(id)!;
    return direction === 'TB' ? est.height + est.extraBottom : est.width;
  };
  const crossSpanOf = (id: string): number => {
    const est = estimated.get(id)!;
    return direction === 'TB' ? est.width + est.extraSide * 2 : est.height + est.extraBottom;
  };

  const layerMainStart: number[] = [];
  let mainCursor = mainStart;
  for (let r = 0; r <= maxRank; r++) {
    layerMainStart[r] = mainCursor;
    const layerDepth = layers[r].reduce((max, id) => Math.max(max, mainSpanOf(id)), 0);
    mainCursor += layerDepth + layerGap;
  }

  // Cross-axis ordering + coordinate assignment, top-down layer by layer.
  const crossCenter = new Map<string, number>();

  for (let r = 0; r <= maxRank; r++) {
    const layer = layers[r];
    if (layer.length === 0) continue;

    // Desired cross-center from forward parents (or spineCenter for roots).
    const desiredOf = new Map<string, number>();
    const firstParentEdgeRank = new Map<string, number>();

    for (const id of layer) {
      const parents = parentsOf.get(id) ?? [];
      const placedParents = parents.filter(p => crossCenter.has(p));
      if (placedParents.length === 0) {
        desiredOf.set(id, spineCenter);
        firstParentEdgeRank.set(id, inputIndex.get(id) ?? 0);
      } else {
        const avg =
          placedParents.reduce((sum, p) => sum + crossCenter.get(p)!, 0) / placedParents.length;
        desiredOf.set(id, avg);
        const primary = placedParents[0];
        firstParentEdgeRank.set(id, outEdgeOrder.get(`${primary}\0${id}`) ?? inputIndex.get(id) ?? 0);
      }
    }

    // Order siblings deterministically: parent barycenter, then parent's outgoing
    // edge order (keeping Yes left / No right and parallel branches in typed order),
    // then declaration order.
    layer.sort((a, b) => {
      const da = desiredOf.get(a)!;
      const db = desiredOf.get(b)!;
      if (Math.abs(da - db) > 0.001) return da - db;
      const ea = firstParentEdgeRank.get(a)!;
      const eb = firstParentEdgeRank.get(b)!;
      if (ea !== eb) return ea - eb;
      return (inputIndex.get(a) ?? 0) - (inputIndex.get(b) ?? 0);
    });

    const packed = packCrossAxis(
      layer.map(id => ({
        id,
        span: crossSpanOf(id),
        desiredCenter: desiredOf.get(id)!,
      })),
      siblingGap,
    );

    for (const id of layer) {
      crossCenter.set(id, packed.get(id)!);
    }
  }

  // Convert (mainStart, crossCenter) into top-left box coordinates.
  for (let r = 0; r <= maxRank; r++) {
    const mainPos = layerMainStart[r];
    for (const id of layers[r]) {
      const est = estimated.get(id)!;
      const center = crossCenter.get(id) ?? spineCenter;
      const x = direction === 'TB' ? Math.round(center - est.width / 2) : Math.round(mainPos);
      const y = direction === 'TB' ? Math.round(mainPos) : Math.round(center - est.height / 2);
      boxes.set(id, { id, x, y, width: est.width, height: est.height });
    }
  }

  // Keep unpinned diagrams inside positive canvas coordinates with room on the
  // left/top for LoopEdge return channels. Never shift when pins are present.
  const pinnedIds = new Set<string>();
  if (pins) {
    for (const id of order) {
      const pin = pins[id];
      if (pin) pinnedIds.add(id);
    }
  }

  if (pinnedIds.size === 0) {
    let minCross = Infinity;
    for (const id of order) {
      const box = boxes.get(id)!;
      const est = estimated.get(id)!;
      const edge = direction === 'TB' ? box.x - est.extraSide : box.y;
      if (edge < minCross) minCross = edge;
    }
    if (isFinite(minCross) && minCross < MIN_CANVAS_CROSS_MARGIN) {
      const shift = Math.ceil(MIN_CANVAS_CROSS_MARGIN - minCross);
      for (const id of order) {
        const box = boxes.get(id)!;
        if (direction === 'TB') box.x += shift;
        else box.y += shift;
      }
    }
  } else {
    // Human `at:` coordinates always win untouched.
    for (const id of pinnedIds) {
      const pin = pins![id];
      const box = boxes.get(id);
      if (box && pin) {
        box.x = pin.x;
        box.y = pin.y;
      }
    }
    resolveUnpinnedCollisions(order, boxes, pinnedIds, direction, FLOW_MIN_GAP, siblingGap);
  }

  for (const id of order) {
    const box = boxes.get(id)!;
    positions.set(id, { x: box.x, y: box.y });
  }

  return { positions, boxes, estimated };
}
