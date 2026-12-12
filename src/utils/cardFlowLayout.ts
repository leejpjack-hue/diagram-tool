// DT-STYLE-03 — auto layout for an unpinned Card flow.
//
// A pasted flowchart has no `at:` pins. The old flow fallback stacked every
// node in one column, so a side branch (Panel) sat on the arrows leaving the
// node above it. This pass ranks the forward graph, packs each rank left to
// right, and keeps a wide card beside a decision cluster instead of centering
// the parent over both. Back-edges stay out of the ranking so a loop returns
// in the left gutter instead of pulling the root downward.

export interface CardLayoutNode {
  id: string;
  /** React Flow node type (`decision`, `flow`, …). */
  type: string;
}

export interface CardLayoutEdge {
  from: string;
  to: string;
}

export interface CardNodeBox {
  w: number;
  h: number;
}

/** Painted Card boxes. Decision diamonds match CardDecisionNode; process cards match CardFlowNode. */
const CARD_NODE_BOX: Record<string, CardNodeBox> = {
  decision: { w: 120, h: 120 },
  flow: { w: 340, h: 84 },
  start: { w: 148, h: 52 },
  end: { w: 148, h: 52 },
  data: { w: 180, h: 72 },
  document: { w: 180, h: 72 },
  manualinput: { w: 180, h: 72 },
  terminator: { w: 160, h: 52 },
  gatewayexclusive: { w: 96, h: 96 },
  gatewayparallel: { w: 80, h: 80 },
  gatewayinclusive: { w: 80, h: 80 },
  eventstart: { w: 64, h: 64 },
  eventend: { w: 64, h: 64 },
  eventtimer: { w: 64, h: 64 },
  eventmessage: { w: 64, h: 64 },
  subprocesscollapsed: { w: 220, h: 84 },
  subprocessexpanded: { w: 260, h: 120 },
};

/** A process card is wide enough that it must not be pulled into a decision cluster. */
const WIDE = 200;

/** Room left of the first node so a TB return channel and its label stay on the canvas. */
const CROSS_GUTTER = 96;
const MAIN_MARGIN = 40;
/** Open band between layers so an edge label sits beside the arrow, not on a node. */
const LAYER_GAP = 120;
const COMPACT_SIBLING_GAP = 100;
const BRANCH_GAP = 88;
const FAR_PAD = 48;

export function cardNodeBox(type: string | undefined): CardNodeBox {
  if (!type) return CARD_NODE_BOX.flow;
  return CARD_NODE_BOX[type] ?? CARD_NODE_BOX.flow;
}

function siblingGap(a: CardNodeBox, b: CardNodeBox): number {
  return a.w < WIDE && b.w < WIDE ? COMPACT_SIBLING_GAP : BRANCH_GAP;
}

/** Drop edges that return to a node already on the DFS stack. The rest stay in input order. */
export function forwardEdges(nodeOrder: string[], edges: CardLayoutEdge[]): CardLayoutEdge[] {
  const outgoing = new Map<string, CardLayoutEdge[]>();
  for (const id of nodeOrder) outgoing.set(id, []);
  for (const edge of edges) {
    if (!outgoing.has(edge.from) || !outgoing.has(edge.to)) continue;
    outgoing.get(edge.from)!.push(edge);
  }
  const color = new Map<string, 0 | 1 | 2>();
  for (const id of nodeOrder) color.set(id, 0);
  const keep: CardLayoutEdge[] = [];
  const visit = (id: string) => {
    color.set(id, 1);
    for (const edge of outgoing.get(id) ?? []) {
      const state = color.get(edge.to) ?? 0;
      if (state === 1) continue;
      keep.push(edge);
      if (state === 0) visit(edge.to);
    }
    color.set(id, 2);
  };
  for (const id of nodeOrder) {
    if (color.get(id) === 0) visit(id);
  }
  return keep;
}

function ranksOf(nodeOrder: string[], forward: CardLayoutEdge[]): Map<string, number> {
  const incoming = new Map<string, string[]>();
  for (const id of nodeOrder) incoming.set(id, []);
  for (const edge of forward) incoming.get(edge.to)?.push(edge.from);
  const rank = new Map<string, number>();
  const visiting = new Set<string>();
  const depth = (id: string): number => {
    const known = rank.get(id);
    if (known !== undefined) return known;
    if (visiting.has(id)) return 0;
    visiting.add(id);
    let best = 0;
    for (const parent of incoming.get(id) ?? []) best = Math.max(best, depth(parent) + 1);
    visiting.delete(id);
    rank.set(id, best);
    return best;
  };
  // Shortest-path ranks: a same-generation cross edge must not push its target down a layer.
  const queue: string[] = [];
  for (const id of nodeOrder) {
    if ((incoming.get(id)?.length ?? 0) === 0) {
      rank.set(id, 0);
      queue.push(id);
    }
  }
  const outgoing = new Map<string, string[]>();
  for (const id of nodeOrder) outgoing.set(id, []);
  for (const edge of forward) outgoing.get(edge.from)?.push(edge.to);
  while (queue.length > 0) {
    const id = queue.shift()!;
    const next = (rank.get(id) ?? 0) + 1;
    for (const child of outgoing.get(id) ?? []) {
      if (!rank.has(child)) {
        rank.set(child, next);
        queue.push(child);
      }
    }
  }
  for (const id of nodeOrder) {
    if (!rank.has(id)) depth(id);
  }
  return rank;
}

/**
 * Positions for an unpinned Card flow. Pins are applied by the caller.
 * `direction` TB stacks layers downward; LR stacks them to the right.
 */
export function layoutCardFlow(
  nodes: CardLayoutNode[],
  edges: CardLayoutEdge[],
  direction: 'TB' | 'LR' = 'TB',
): Map<string, { x: number; y: number }> {
  const positions = new Map<string, { x: number; y: number }>();
  if (nodes.length === 0) return positions;

  const order: string[] = [];
  const seen = new Set<string>();
  for (const node of nodes) {
    if (seen.has(node.id)) continue;
    seen.add(node.id);
    order.push(node.id);
  }
  const boxOf = new Map<string, CardNodeBox>();
  for (const node of nodes) boxOf.set(node.id, cardNodeBox(node.type));
  const box = (id: string): CardNodeBox => boxOf.get(id) ?? CARD_NODE_BOX.flow;
  const crossSize = (id: string) => (direction === 'TB' ? box(id).w : box(id).h);
  const mainSize = (id: string) => (direction === 'TB' ? box(id).h : box(id).w);

  const forward = forwardEdges(order, edges);
  const rank = ranksOf(order, forward);

  const parent = new Map<string, string>();
  for (const edge of forward) {
    if (parent.has(edge.to)) continue;
    if ((rank.get(edge.from) ?? 0) + 1 === (rank.get(edge.to) ?? 0)) parent.set(edge.to, edge.from);
  }
  // A rank skip still needs a parent, or the node is never placed.
  for (const edge of forward) {
    if (parent.has(edge.to)) continue;
    if ((rank.get(edge.from) ?? 0) < (rank.get(edge.to) ?? 0)) parent.set(edge.to, edge.from);
  }

  const children = new Map<string, string[]>();
  for (const id of order) children.set(id, []);
  for (const edge of forward) {
    if (parent.get(edge.to) !== edge.from) continue;
    const list = children.get(edge.from)!;
    if (!list.includes(edge.to)) list.push(edge.to);
  }

  const widthMemo = new Map<string, number>();
  const subtreeCross = (id: string): number => {
    const known = widthMemo.get(id);
    if (known !== undefined) return known;
    const kids = children.get(id) ?? [];
    const own = crossSize(id);
    if (kids.length === 0) {
      widthMemo.set(id, own);
      return own;
    }
    let sum = 0;
    kids.forEach((kid, index) => {
      if (index > 0) sum += siblingGap(box(kids[index - 1]), box(kid));
      sum += subtreeCross(kid);
    });
    const width = Math.max(own, sum);
    widthMemo.set(id, width);
    return width;
  };

  const alignCenters = (kids: string[], centers: number[]): number[] => {
    const narrow = kids.map(kid => crossSize(kid) < WIDE);
    if (narrow[0] && narrow.some(flag => !flag)) {
      const cluster: number[] = [];
      for (let i = 0; i < kids.length; i++) {
        if (!narrow[i]) break;
        cluster.push(centers[i]);
      }
      if (cluster.length > 0) return cluster;
    }
    return centers;
  };

  const place = (id: string, crossOrigin: number, mainOrigin: number) => {
    const kids = children.get(id) ?? [];
    const ownCross = crossSize(id);
    const span = subtreeCross(id);
    if (kids.length === 0) {
      put(id, crossOrigin + (span - ownCross) / 2, mainOrigin);
      return;
    }
    let kidsSpan = 0;
    kids.forEach((kid, index) => {
      if (index > 0) kidsSpan += siblingGap(box(kids[index - 1]), box(kid));
      kidsSpan += subtreeCross(kid);
    });
    let cursor = crossOrigin + Math.max(0, (span - kidsSpan) / 2);
    const centers: number[] = [];
    const childMain = mainOrigin + mainSize(id) + LAYER_GAP;
    for (let i = 0; i < kids.length; i++) {
      if (i > 0) cursor += siblingGap(box(kids[i - 1]), box(kids[i]));
      place(kids[i], cursor, childMain);
      const placed = positions.get(kids[i])!;
      const center = direction === 'TB' ? placed.x + box(kids[i]).w / 2 : placed.y + box(kids[i]).h / 2;
      centers.push(center);
      cursor += subtreeCross(kids[i]);
    }
    const align = alignCenters(kids, centers);
    const mid = (Math.min(...align) + Math.max(...align)) / 2;
    let cross = mid - ownCross / 2;
    const min = crossOrigin;
    const max = crossOrigin + span - ownCross;
    if (cross < min) cross = min;
    if (cross > max) cross = max;
    put(id, cross, mainOrigin);
  };

  const put = (id: string, cross: number, main: number) => {
    positions.set(id, direction === 'TB' ? { x: cross, y: main } : { x: main, y: cross });
  };

  const childIds = new Set<string>();
  for (const list of children.values()) for (const id of list) childIds.add(id);
  let cursor = CROSS_GUTTER;
  for (const id of order) {
    if (childIds.has(id)) continue;
    place(id, cursor, MAIN_MARGIN);
    cursor += subtreeCross(id) + BRANCH_GAP;
  }
  return positions;
}

/** Inner panel size for an unpinned Card flow, including the return gutter and a margin for labels. */
export function measureCardInner(
  nodes: Array<{ type?: string; position: { x: number; y: number } }>,
): { width: number; height: number } {
  let maxX = CROSS_GUTTER;
  let maxY = MAIN_MARGIN;
  for (const node of nodes) {
    if (!node.type || node.type === 'annotation' || node.type === 'swimlane' || node.type === 'groupcontainer') continue;
    const box = cardNodeBox(node.type);
    maxX = Math.max(maxX, node.position.x + box.w);
    maxY = Math.max(maxY, node.position.y + box.h);
  }
  return {
    width: Math.ceil(maxX + FAR_PAD),
    height: Math.ceil(maxY + FAR_PAD),
  };
}
