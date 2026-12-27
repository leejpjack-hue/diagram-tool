// DT-LOGIC-01 (#219) + DT-LOGIC-02 (#220): local-only workflow logic check
// for Flow boards. Detects:
//   1. Steps no path reaches from the workflow start (`unreachable-step`).
//   2. Decisions with fewer than two outgoing branches (`missing-branch`).
//   3. Cycles with no edge leaving them (`loop-no-exit`).
// Resolves both the Type steps line (0-based) and Flow DSL / Mermaid line
// (1-based) so findings can be marked on the board and jumped to on click.
// Does not touch #186 readability rules and never mutates text or calls network.

import type { Edge, FlowNode, FlowNodeKind, ParsedDiagram } from '../store/types';
import { parseDiagram } from './parser';
import { plainStepsToDSL, type PlainStepsTrace } from './plainSteps';
import { resolveReadbackDslLine } from './plainReadback';

export type WorkflowLogicFindingKind =
  | 'unreachable-step'
  | 'missing-branch'
  | 'loop-no-exit';

export interface WorkflowLogicFinding {
  id: string;
  kind: WorkflowLogicFindingKind;
  tag: string;
  /** Primary affected Flow node ID. */
  nodeId: string;
  /** All affected Flow node IDs (multiple for exitless loops). */
  nodeIds: string[];
  nodeLabel: string;
  message: string;
  /** 0-based line index in Type steps when a typed line matches, else null. */
  typedLineIndex: number | null;
  /** 1-based line number in Flow DSL when a DSL line matches, else null. */
  dslLineNumber: number | null;
}

export interface WorkflowLogicReport {
  findings: WorkflowLogicFinding[];
  unreachableNodeIds: string[];
  missingBranchNodeIds: string[];
  noExitLoopNodeIds: string[];
  /** Highest-priority gap kind per node for passive canvas badges. */
  nodeGapKind: Record<string, WorkflowLogicFindingKind>;
}

const EMPTY_REPORT: WorkflowLogicReport = {
  findings: [],
  unreachableNodeIds: [],
  missingBranchNodeIds: [],
  noExitLoopNodeIds: [],
  nodeGapKind: {},
};

/** Non-step Card-style infographic chrome widgets excluded from logic checks. */
const CARD_CHROME_KINDS = new Set<FlowNodeKind>([
  'columnhead',
  'caption',
  'divider',
  'calls',
  'meter',
  'takeaway',
  'citation',
]);

function flowStepNodes(diagram: ParsedDiagram): FlowNode[] {
  return diagram.nodes.filter(
    (n): n is FlowNode =>
      n.type === 'flow' &&
      (!n.properties.nodeType || !CARD_CHROME_KINDS.has(n.properties.nodeType)),
  );
}

function nodeLabel(node: FlowNode): string {
  return (node.properties.label || node.name || node.id).trim() || node.id;
}

function normalizeLabelKey(value: string): string {
  return value.trim().toLowerCase();
}

interface StepsLineLookup {
  byId: Map<string, number>;
  byLabel: Map<string, number>;
  edgeLines: Map<string, number>;
  edgeByEndpoints: Map<string, number>;
  loopEdges: Set<string>;
}

function traceTypedLines(stepsText: string): StepsLineLookup {
  const empty: StepsLineLookup = {
    byId: new Map(),
    byLabel: new Map(),
    edgeLines: new Map(),
    edgeByEndpoints: new Map(),
    loopEdges: new Set(),
  };
  if (!stepsText.trim()) return empty;
  const trace: PlainStepsTrace = {
    nodeLines: new Map(),
    edgeLines: new Map(),
    loopEdges: new Set(),
    parallelGroups: [],
  };
  try {
    const dsl = plainStepsToDSL(stepsText, { trace });
    const parsed = parseDiagram(dsl);
    const byLabel = new Map<string, number>();
    for (const node of flowStepNodes(parsed)) {
      const line = trace.nodeLines.get(node.id);
      if (line === undefined) continue;
      const key = normalizeLabelKey(nodeLabel(node));
      if (key && !byLabel.has(key)) byLabel.set(key, line);
    }
    const edgeByEndpoints = new Map<string, number>();
    for (const [key, line] of trace.edgeLines.entries()) {
      const [from, to] = key.split('|');
      const pair = `${from}|${to}`;
      if (!edgeByEndpoints.has(pair)) edgeByEndpoints.set(pair, line);
    }
    return {
      byId: trace.nodeLines,
      byLabel,
      edgeLines: trace.edgeLines,
      edgeByEndpoints,
      loopEdges: trace.loopEdges,
    };
  } catch {
    return empty;
  }
}

function resolveTypedLine(node: FlowNode, lookup: StepsLineLookup): number | null {
  const byId = lookup.byId.get(node.id);
  if (byId !== undefined) return byId;
  const byLabel = lookup.byLabel.get(normalizeLabelKey(nodeLabel(node)));
  return byLabel !== undefined ? byLabel : null;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function resolveLogicDslLine(nodeId: string, dslText: string): number | null {
  if (!dslText.trim() || !nodeId.trim()) return null;
  const lines = dslText.split('\n');
  const escaped = escapeRegExp(nodeId);

  const declRe = new RegExp(`^\\s*(?:node|step|decision|start|end|gateway\\w*)\\s+${escaped}\\b`, 'i');
  for (let i = 0; i < lines.length; i += 1) {
    if (declRe.test(lines[i])) return i + 1;
  }

  const mermaidDeclRe = new RegExp(`^\\s*${escaped}\\s*(?:[\\[\\(\\{]|-->|---|==>|\\.-)`, 'i');
  for (let i = 0; i < lines.length; i += 1) {
    if (mermaidDeclRe.test(lines[i])) return i + 1;
  }

  const mentionRe = new RegExp(`\\b${escaped}\\b`, 'i');
  const headerOrCommentRe = /^\s*(?:diagram\s*:|title\s*:|direction\s*:|edges\s*:|flowchart\b|graph\b|#|%%)/i;
  for (let i = 0; i < lines.length; i += 1) {
    if (headerOrCommentRe.test(lines[i])) continue;
    if (mentionRe.test(lines[i])) return i + 1;
  }

  return resolveReadbackDslLine([nodeId], dslText);
}

function resolveEdgeDslLine(fromId: string, toId: string, dslText: string): number | null {
  if (!dslText.trim()) return null;
  const lines = dslText.split('\n');
  const fromEsc = escapeRegExp(fromId);
  const toEsc = escapeRegExp(toId);
  const edgeRe = new RegExp(
    `\\b${fromEsc}\\b\\s*(?:->|-->|---|==>)(?:\\|[^|]*\\|)?\\s*\\b${toEsc}\\b`,
    'i',
  );
  for (let i = 0; i < lines.length; i += 1) {
    if (edgeRe.test(lines[i])) return i + 1;
  }
  return null;
}

/**
 * True when the DSL/Mermaid source explicitly declares this node as a decision
 * (`type: decision` in native Flow DSL, or `Id{...}` diamond in Mermaid).
 * Distinguishes real decisions from plain steps auto-promoted by `parser.ts`
 * solely because they emit a standalone `->|"loop"|` back-edge.
 */
function hasExplicitDecisionTypeInDsl(nodeId: string, dslText: string): boolean {
  if (!dslText.trim()) return false;
  const escaped = escapeRegExp(nodeId);
  const nativeBlock = new RegExp(
    `\\bnode\\s+${escaped}\\s*\\{[^}]*\\btype\\s*:\\s*decision\\b`,
    'i',
  );
  if (nativeBlock.test(dslText)) return true;
  if (/^\s*(?:flowchart|graph)\b/im.test(dslText)) {
    const mermaidDiamond = new RegExp(`\\b${escaped}\\s*\\{[^}\\n]*\\}`, 'i');
    return mermaidDiamond.test(dslText);
  }
  return false;
}

function isDecisionNode(
  node: FlowNode,
  outs: Edge[],
  inCount: number,
  dslText: string,
): boolean {
  const kind = node.properties.nodeType;
  if (kind === 'decision') {
    const isStandaloneLoopOnly =
      outs.length === 1 &&
      outs[0].label?.trim().toLowerCase() === 'loop' &&
      !hasExplicitDecisionTypeInDsl(node.id, dslText);
    return !isStandaloneLoopOnly;
  }
  if (kind === 'gatewayexclusive' || kind === 'gatewayinclusive') {
    // BPMN merge gateway (multiple incoming paths, 1 outgoing) is not a missing-branch split.
    return !(inCount >= 2 && outs.length === 1);
  }
  return false;
}

/**
 * Determine entry node IDs for reachability traversal on a Flow graph:
 * 1. Explicit `start` / `eventstart` node(s).
 * 2. Otherwise, the first flow node with in-degree 0 and out-degree > 0.
 * 3. Otherwise (e.g. a pure cycle), the first flow node with out-degree > 0.
 * 4. Otherwise, the first declared flow node.
 */
function resolveStartRoots(
  diagram: ParsedDiagram,
  nodes: FlowNode[],
  indeg: Map<string, number>,
  outdeg: Map<string, number>,
): string[] {
  const byId = new Set(nodes.map(n => n.id));
  const explicit = new Set<string>();
  if (diagram.startNode && byId.has(diagram.startNode)) {
    explicit.add(diagram.startNode);
  }
  for (const node of nodes) {
    if (node.isStart || node.properties.nodeType === 'eventstart') {
      explicit.add(node.id);
    }
  }
  if (explicit.size > 0) return Array.from(explicit);

  const entryWithPath = nodes.find(
    n => (indeg.get(n.id) ?? 0) === 0 && (outdeg.get(n.id) ?? 0) > 0,
  );
  if (entryWithPath) return [entryWithPath.id];

  const cycleEntry = nodes.find(n => (outdeg.get(n.id) ?? 0) > 0);
  if (cycleEntry) return [cycleEntry.id];

  return nodes.length > 0 ? [nodes[0].id] : [];
}

/**
 * Tarjan's Strongly Connected Components over the Flow step graph.
 * Returns every cyclic SCC (|C| >= 2, or |C| === 1 with a self-loop) that has
 * zero outgoing edges leaving the component.
 */
function findNoExitCycles(
  nodes: FlowNode[],
  outgoing: Map<string, Edge[]>,
): string[][] {
  let nextIndex = 0;
  const index = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const sccs: string[][] = [];

  const strongConnect = (v: string) => {
    index.set(v, nextIndex);
    lowlink.set(v, nextIndex);
    nextIndex += 1;
    stack.push(v);
    onStack.add(v);

    for (const edge of outgoing.get(v) ?? []) {
      const w = edge.to;
      if (!index.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v)!, lowlink.get(w)!));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v)!, index.get(w)!));
      }
    }

    if (lowlink.get(v) === index.get(v)) {
      const component: string[] = [];
      let w: string;
      do {
        w = stack.pop()!;
        onStack.delete(w);
        component.push(w);
      } while (w !== v);
      sccs.push(component);
    }
  };

  for (const node of nodes) {
    if (!index.has(node.id)) strongConnect(node.id);
  }

  const orderIndex = new Map(nodes.map((n, i) => [n.id, i]));
  const trapped: string[][] = [];
  for (const comp of sccs) {
    const isCycle =
      comp.length >= 2 ||
      (comp.length === 1 && (outgoing.get(comp[0]) ?? []).some(e => e.to === comp[0]));
    if (!isCycle) continue;

    const members = new Set(comp);
    let hasExit = false;
    for (const id of comp) {
      for (const edge of outgoing.get(id) ?? []) {
        if (!members.has(edge.to)) {
          hasExit = true;
          break;
        }
      }
      if (hasExit) break;
    }
    if (!hasExit) {
      comp.sort((a, b) => (orderIndex.get(a) ?? 0) - (orderIndex.get(b) ?? 0));
      trapped.push(comp);
    }
  }

  trapped.sort((a, b) => (orderIndex.get(a[0]) ?? 0) - (orderIndex.get(b[0]) ?? 0));
  return trapped;
}

function formatLoopMessage(cycleNodes: FlowNode[]): string {
  const labels = cycleNodes.map(nodeLabel);
  if (labels.length === 1) {
    return `Loop on "${labels[0]}" has no exit path.`;
  }
  if (labels.length <= 3) {
    return `Loop (${labels.join(' → ')}) has no exit path.`;
  }
  return `Loop (${labels[0]} → … → ${labels[labels.length - 1]}, ${labels.length} steps) has no exit path.`;
}

/**
 * Analyze a Flow diagram locally for unreachable steps, decisions with fewer
 * than two outgoing branches, and cycles with no outgoing exit edge.
 */
export function analyzeWorkflowLogic(input: {
  diagram: ParsedDiagram | null;
  stepsText?: string;
  dslText?: string;
}): WorkflowLogicReport {
  const diagram = input.diagram;
  if (!diagram || diagram.mode !== 'flow') {
    return EMPTY_REPORT;
  }

  const nodes = flowStepNodes(diagram);
  if (nodes.length === 0) {
    return EMPTY_REPORT;
  }

  const byId = new Map(nodes.map(n => [n.id, n]));
  const orderIndex = new Map(nodes.map((n, i) => [n.id, i]));
  const outgoing = new Map<string, Edge[]>();
  const indeg = new Map<string, number>();
  const outdeg = new Map<string, number>();

  for (const n of nodes) {
    outgoing.set(n.id, []);
    indeg.set(n.id, 0);
    outdeg.set(n.id, 0);
  }

  for (const edge of diagram.edges) {
    if (!byId.has(edge.from) || !byId.has(edge.to)) continue;
    outgoing.get(edge.from)!.push(edge);
    outdeg.set(edge.from, (outdeg.get(edge.from) ?? 0) + 1);
    indeg.set(edge.to, (indeg.get(edge.to) ?? 0) + 1);
  }

  const dslText = input.dslText ?? '';

  // 1. Unreachable steps (DT-LOGIC-01) — requires > 1 step.
  let unreachableNodes: FlowNode[] = [];
  if (nodes.length > 1) {
    const roots = resolveStartRoots(diagram, nodes, indeg, outdeg);
    const visited = new Set<string>(roots);
    const queue = [...roots];
    while (queue.length > 0) {
      const current = queue.shift()!;
      for (const edge of outgoing.get(current) ?? []) {
        if (visited.has(edge.to)) continue;
        visited.add(edge.to);
        queue.push(edge.to);
      }
    }
    unreachableNodes = nodes.filter(
      n => !visited.has(n.id) && n.properties.nodeType !== 'gatewayparallel',
    );
  }

  // 2. Decisions with fewer than two outgoing branches (DT-LOGIC-02).
  const missingBranchNodes = nodes.filter(node => {
    const outs = outgoing.get(node.id) ?? [];
    return outs.length < 2 && isDecisionNode(node, outs, indeg.get(node.id) ?? 0, dslText);
  });

  // 3. Cycles with no edge leaving them (DT-LOGIC-02).
  const trappedCycles = findNoExitCycles(nodes, outgoing);

  if (
    unreachableNodes.length === 0 &&
    missingBranchNodes.length === 0 &&
    trappedCycles.length === 0
  ) {
    return EMPTY_REPORT;
  }

  const stepsLookup = traceTypedLines(input.stepsText ?? '');
  const findings: WorkflowLogicFinding[] = [];
  const nodeGapKind: Record<string, WorkflowLogicFindingKind> = {};

  for (const node of unreachableNodes) {
    const label = nodeLabel(node);
    nodeGapKind[node.id] = 'unreachable-step';
    findings.push({
      id: `unreachable:${node.id}`,
      kind: 'unreachable-step',
      tag: 'Unreachable',
      nodeId: node.id,
      nodeIds: [node.id],
      nodeLabel: label,
      message: `No path reaches "${label}" from the start.`,
      typedLineIndex: resolveTypedLine(node, stepsLookup),
      dslLineNumber: resolveLogicDslLine(node.id, dslText),
    });
  }

  for (const node of missingBranchNodes) {
    const label = nodeLabel(node);
    const outsCount = (outgoing.get(node.id) ?? []).length;
    if (!nodeGapKind[node.id]) nodeGapKind[node.id] = 'missing-branch';
    findings.push({
      id: `missing-branch:${node.id}`,
      kind: 'missing-branch',
      tag: 'Missing branch',
      nodeId: node.id,
      nodeIds: [node.id],
      nodeLabel: label,
      message: outsCount === 0
        ? `Decision "${label}" has no outgoing branches.`
        : `Decision "${label}" has only 1 outgoing branch (needs at least 2).`,
      typedLineIndex: resolveTypedLine(node, stepsLookup),
      dslLineNumber: resolveLogicDslLine(node.id, dslText),
    });
  }

  const noExitLoopNodeIds: string[] = [];
  for (const comp of trappedCycles) {
    const compSet = new Set(comp);
    const visible = comp
      .map(id => byId.get(id)!)
      .filter(n => n.properties.nodeType !== 'gatewayparallel');
    const cycleNodes = visible.length > 0 ? visible : comp.map(id => byId.get(id)!);
    const cycleNodeIds = cycleNodes.map(n => n.id);
    for (const id of cycleNodeIds) {
      noExitLoopNodeIds.push(id);
      if (!nodeGapKind[id]) nodeGapKind[id] = 'loop-no-exit';
    }

    // Prefer the back-edge closing the cycle so clicking jumps to `go back to ...`.
    let backEdge: Edge | null = null;
    for (const id of comp) {
      for (const edge of outgoing.get(id) ?? []) {
        if (!compSet.has(edge.to)) continue;
        const exactKey = `${edge.from}|${edge.to}|${edge.label ?? ''}`;
        if (stepsLookup.loopEdges.has(exactKey)) {
          backEdge = edge;
          break;
        }
        if (!backEdge && (orderIndex.get(edge.to) ?? 0) <= (orderIndex.get(edge.from) ?? 0)) {
          backEdge = edge;
        }
      }
      if (backEdge && stepsLookup.loopEdges.has(`${backEdge.from}|${backEdge.to}|${backEdge.label ?? ''}`)) {
        break;
      }
    }

    const primary = (backEdge && byId.get(backEdge.from)) || cycleNodes[cycleNodes.length - 1];
    let typedLineIndex: number | null = null;
    if (backEdge) {
      const exactLine = stepsLookup.edgeLines.get(`${backEdge.from}|${backEdge.to}|${backEdge.label ?? ''}`);
      const pairLine = stepsLookup.edgeByEndpoints.get(`${backEdge.from}|${backEdge.to}`);
      typedLineIndex = exactLine ?? pairLine ?? null;
    }
    if (typedLineIndex === null) {
      typedLineIndex = resolveTypedLine(primary, stepsLookup);
      if (typedLineIndex === null) {
        for (const n of cycleNodes) {
          const line = resolveTypedLine(n, stepsLookup);
          if (line !== null) {
            typedLineIndex = line;
            break;
          }
        }
      }
    }

    const dslLineNumber =
      (backEdge ? resolveEdgeDslLine(backEdge.from, backEdge.to, dslText) : null) ??
      resolveLogicDslLine(primary.id, dslText);

    findings.push({
      id: `loop-no-exit:${cycleNodeIds.join(',')}`,
      kind: 'loop-no-exit',
      tag: 'No loop exit',
      nodeId: primary.id,
      nodeIds: cycleNodeIds,
      nodeLabel: nodeLabel(primary),
      message: formatLoopMessage(cycleNodes),
      typedLineIndex,
      dslLineNumber,
    });
  }

  return {
    findings,
    unreachableNodeIds: unreachableNodes.map(n => n.id),
    missingBranchNodeIds: missingBranchNodes.map(n => n.id),
    noExitLoopNodeIds,
    nodeGapKind,
  };
}
