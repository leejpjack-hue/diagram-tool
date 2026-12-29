// DT-LABEL-04 (#228) — reduce canvas legends to only the node and edge kinds
// actually present on the current board. Pure local inspection of ParsedDiagram;
// never mutates source text and makes zero network calls.

import type { FlowNode, ParsedDiagram } from '../../store/types';
import { STYLE_NODE_KINDS, styleKindOf, type StyleNodeKind } from './iconStyles';

export type FlowLegendEdgeKind = 'yes' | 'no' | 'loop';

export const FLOW_LEGEND_EDGE_KINDS: readonly FlowLegendEdgeKind[] = ['yes', 'no', 'loop'] as const;

export const FLOW_LEGEND_EDGE_LABEL: Record<FlowLegendEdgeKind, string> = {
  yes: 'Yes',
  no: 'No',
  loop: 'Loop',
};

export interface UsedFlowLegend {
  nodeKinds: StyleNodeKind[];
  edgeKinds: FlowLegendEdgeKind[];
}

export type ArchLegendKind = 'service' | 'database' | 'queue' | 'cloud' | 'class' | 'group';

export const ARCH_LEGEND_KINDS: readonly ArchLegendKind[] = [
  'service',
  'database',
  'queue',
  'cloud',
  'class',
  'group',
] as const;

const DECISION_NODE_TYPES = new Set([
  'decision',
  'gatewayexclusive',
  'gatewayparallel',
  'gatewayinclusive',
]);

const CARD_CHROME_TYPES = new Set([
  'columnhead',
  'caption',
  'divider',
  'calls',
  'meter',
  'takeaway',
  'citation',
]);

const YES_BRANCH_RE = /\b(yes|approve|approved|accept|ok|success|pass|valid|low)\b/i;
const NO_BRANCH_RE = /\b(no|reject|rejected|deny|denied|fail|failed|invalid|high)\b/i;

function classifyBranchEdge(label?: string): 'yes' | 'no' | null {
  if (!label) return null;
  const trimmed = label.trim();
  if (!trimmed) return null;
  if (YES_BRANCH_RE.test(trimmed) || trimmed.includes('<')) return 'yes';
  if (
    NO_BRANCH_RE.test(trimmed) ||
    trimmed.includes('≥') ||
    trimmed.includes('>=') ||
    trimmed.includes('>')
  ) {
    return 'no';
  }
  return null;
}

/** True when the directed graph contains at least one cycle / loop back-edge. */
function hasBackEdge(nodeIds: readonly string[], edges: ReadonlyArray<{ from: string; to: string }>): boolean {
  const known = new Set(nodeIds);
  const adj = new Map<string, string[]>();
  const inDegree = new Map<string, number>();
  for (const id of nodeIds) {
    adj.set(id, []);
    inDegree.set(id, 0);
  }
  for (const e of edges) {
    if (!known.has(e.from) || !known.has(e.to)) continue;
    if (e.from === e.to) return true;
    adj.get(e.from)!.push(e.to);
    inDegree.set(e.to, (inDegree.get(e.to) ?? 0) + 1);
  }

  // 0 = unvisited, 1 = on active stack, 2 = done.
  const state = new Map<string, 0 | 1 | 2>();
  for (const id of nodeIds) state.set(id, 0);

  const visit = (id: string): boolean => {
    state.set(id, 1);
    for (const next of adj.get(id) ?? []) {
      const s = state.get(next) ?? 0;
      if (s === 1) return true;
      if (s === 0 && visit(next)) return true;
    }
    state.set(id, 2);
    return false;
  };

  for (const id of nodeIds) {
    if ((inDegree.get(id) ?? 0) === 0 && state.get(id) === 0 && visit(id)) return true;
  }
  for (const id of nodeIds) {
    if (state.get(id) === 0 && visit(id)) return true;
  }
  return false;
}

/** Collect ONLY the node and semantic edge kinds present on a Flow board. */
export function collectUsedFlowLegend(diagram: ParsedDiagram | null | undefined): UsedFlowLegend {
  if (!diagram || diagram.mode !== 'flow') {
    return { nodeKinds: [], edgeKinds: [] };
  }

  const usedNodes = new Set<StyleNodeKind>();
  const flowNodeIds: string[] = [];

  for (const node of diagram.nodes) {
    if (node.type !== 'flow') continue;
    const fn = node as FlowNode;
    const nt = fn.properties?.nodeType;
    if (nt && CARD_CHROME_TYPES.has(nt)) continue;

    flowNodeIds.push(fn.id);
    const kind = styleKindOf({
      role: fn.properties?.role,
      nodeType: nt,
      isStart: fn.isStart,
      isEnd: fn.isEnd,
    });
    usedNodes.add(kind);
    // A role-tagged decision diamond (e.g. Check: Verifier) paints both its
    // role indicator and a diamond shape, so both symbols are visibly used.
    if (nt && DECISION_NODE_TYPES.has(nt)) {
      usedNodes.add('decision');
    }
  }

  const usedEdges = new Set<FlowLegendEdgeKind>();
  const nodeIdSet = new Set(flowNodeIds);
  const flowEdges = diagram.edges.filter(e => nodeIdSet.has(e.from) && nodeIdSet.has(e.to));
  for (const edge of flowEdges) {
    const branch = classifyBranchEdge(edge.label);
    if (branch) usedEdges.add(branch);
  }
  if (hasBackEdge(flowNodeIds, flowEdges)) {
    usedEdges.add('loop');
  }

  return {
    nodeKinds: STYLE_NODE_KINDS.filter(k => usedNodes.has(k)),
    edgeKinds: FLOW_LEGEND_EDGE_KINDS.filter(k => usedEdges.has(k)),
  };
}

/** Collect ONLY the Architecture kinds present on the current board. */
export function collectUsedArchitectureLegend(
  diagram: ParsedDiagram | null | undefined,
): ArchLegendKind[] {
  if (!diagram || diagram.mode === 'flow') return [];

  const used = new Set<ArchLegendKind>();
  for (const node of diagram.nodes) {
    if (
      node.type === 'service' ||
      node.type === 'database' ||
      node.type === 'queue' ||
      node.type === 'cloud' ||
      node.type === 'class'
    ) {
      used.add(node.type);
    }
  }
  if ((diagram.groups?.length ?? 0) > 0) {
    used.add('group');
  }

  return ARCH_LEGEND_KINDS.filter(k => used.has(k));
}
