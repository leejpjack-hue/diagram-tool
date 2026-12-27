// DT-LOGIC-01 (#219): local-only workflow logic check for Flow boards.
// Detects steps that no path reaches from the workflow start and resolves
// both their Type steps line (0-based) and Flow DSL line (1-based) so findings
// can be marked on the board and jumped to on click. Does not touch #186
// readability rules and never mutates text or makes network calls.

import type { FlowNode, ParsedDiagram } from '../store/types';
import { parseDiagram } from './parser';
import { plainStepsToDSL, type PlainStepsTrace } from './plainSteps';
import { resolveReadbackDslLine } from './plainReadback';

export type WorkflowLogicFindingKind = 'unreachable-step';

export interface WorkflowLogicFinding {
  id: string;
  kind: WorkflowLogicFindingKind;
  tag: string;
  nodeId: string;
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
}

function flowNodes(diagram: ParsedDiagram): FlowNode[] {
  return diagram.nodes.filter((n): n is FlowNode => n.type === 'flow');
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
}

function traceTypedLines(stepsText: string): StepsLineLookup {
  const empty: StepsLineLookup = { byId: new Map(), byLabel: new Map() };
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
    for (const node of flowNodes(parsed)) {
      const line = trace.nodeLines.get(node.id);
      if (line === undefined) continue;
      const key = normalizeLabelKey(nodeLabel(node));
      if (key && !byLabel.has(key)) byLabel.set(key, line);
    }
    return { byId: trace.nodeLines, byLabel };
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

  // 1. Native Flow DSL node declaration (`node X {`, `start X`, `end X`, etc.)
  const declRe = new RegExp(`^\\s*(?:node|step|decision|start|end|gateway\\w*)\\s+${escaped}\\b`, 'i');
  for (let i = 0; i < lines.length; i += 1) {
    if (declRe.test(lines[i])) return i + 1;
  }

  // 2. Mermaid flowchart node declaration (`C[Label]`, `C(Label)`, `C{Label}`, or edge)
  const mermaidDeclRe = new RegExp(`^\\s*${escaped}\\s*(?:[\\[\\(\\{]|-->|---|==>|\\.-)`, 'i');
  for (let i = 0; i < lines.length; i += 1) {
    if (mermaidDeclRe.test(lines[i])) return i + 1;
  }

  // 3. Non-header / non-comment line mentioning the node ID
  const mentionRe = new RegExp(`\\b${escaped}\\b`, 'i');
  const headerOrCommentRe = /^\s*(?:diagram\s*:|title\s*:|direction\s*:|edges\s*:|flowchart\b|graph\b|#|%%)/i;
  for (let i = 0; i < lines.length; i += 1) {
    if (headerOrCommentRe.test(lines[i])) continue;
    if (mentionRe.test(lines[i])) return i + 1;
  }

  return resolveReadbackDslLine([nodeId], dslText);
}

/**
 * Determine the entry node IDs for reachability traversal on a Flow graph:
 * 1. Explicit `start` / `eventstart` node(s) (`node.isStart`, `diagram.startNode`,
 *    or `nodeType` of `'start'` / `'eventstart'`).
 * 2. Otherwise, the first flow node with in-degree 0 and out-degree > 0.
 * 3. Otherwise (e.g. a pure cycle with no in-degree-0 entry), the first flow
 *    node with out-degree > 0.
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
 * Detect steps unreachable from the start of a Flow diagram.
 * Returns an empty report for non-flow diagrams or boards with <= 1 step.
 */
export function analyzeWorkflowLogic(input: {
  diagram: ParsedDiagram | null;
  stepsText?: string;
  dslText?: string;
}): WorkflowLogicReport {
  const diagram = input.diagram;
  if (!diagram || diagram.mode !== 'flow') {
    return { findings: [], unreachableNodeIds: [] };
  }

  const nodes = flowNodes(diagram);
  if (nodes.length <= 1) {
    return { findings: [], unreachableNodeIds: [] };
  }

  const byId = new Map(nodes.map(n => [n.id, n]));
  const outgoing = new Map<string, string[]>();
  const indeg = new Map<string, number>();
  const outdeg = new Map<string, number>();

  for (const n of nodes) {
    outgoing.set(n.id, []);
    indeg.set(n.id, 0);
    outdeg.set(n.id, 0);
  }

  for (const edge of diagram.edges) {
    if (!byId.has(edge.from) || !byId.has(edge.to)) continue;
    outgoing.get(edge.from)!.push(edge.to);
    outdeg.set(edge.from, (outdeg.get(edge.from) ?? 0) + 1);
    indeg.set(edge.to, (indeg.get(edge.to) ?? 0) + 1);
  }

  const roots = resolveStartRoots(diagram, nodes, indeg, outdeg);
  const visited = new Set<string>(roots);
  const queue = [...roots];

  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const next of outgoing.get(current) ?? []) {
      if (visited.has(next)) continue;
      visited.add(next);
      queue.push(next);
    }
  }

  const unreachableNodes = nodes.filter(
    n => !visited.has(n.id) && n.properties.nodeType !== 'gatewayparallel',
  );
  if (unreachableNodes.length === 0) {
    return { findings: [], unreachableNodeIds: [] };
  }

  const stepsLookup = traceTypedLines(input.stepsText ?? '');
  const dslText = input.dslText ?? '';

  const findings: WorkflowLogicFinding[] = unreachableNodes.map(node => {
    const label = nodeLabel(node);
    return {
      id: `unreachable:${node.id}`,
      kind: 'unreachable-step',
      tag: 'Unreachable',
      nodeId: node.id,
      nodeLabel: label,
      message: `No path reaches "${label}" from the start.`,
      typedLineIndex: resolveTypedLine(node, stepsLookup),
      dslLineNumber: resolveLogicDslLine(node.id, dslText),
    };
  });

  return {
    findings,
    unreachableNodeIds: unreachableNodes.map(n => n.id),
  };
}
