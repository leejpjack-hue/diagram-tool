import type { Edge, FlowNode, ParsedDiagram } from '../store/types';
import { parseDiagram } from './parser';
import { plainStepsToDSL, type PlainStepsTrace } from './plainSteps';

// DT-AI-FIDELITY-04 — deterministic local comparison between Type steps text
// and the live Flow board. Read-only: never mutates the typed text or DSL.

export type DesignCheckRowKind =
  | 'missing-step'
  | 'missing-relation'
  | 'extra-node'
  | 'extra-edge';

export interface DesignCheckRow {
  id: string;
  kind: DesignCheckRowKind;
  /** 0-based line index in the Type steps textarea when a typed line produced this check. */
  lineIndex?: number;
  /** 1-based line number for display when linked to a typed line. */
  lineNumber?: number;
  /** Short badge text, e.g. "Line 4" or "On board". */
  tag: string;
  /** Plain-English explanation of the mismatch. */
  message: string;
}

export interface DesignCheckResult {
  matches: boolean;
  summary: string;
  rows: DesignCheckRow[];
}

function flowNodes(diagram: ParsedDiagram): FlowNode[] {
  return diagram.nodes.filter((node): node is FlowNode => node.type === 'flow');
}

function nodeLabel(node: FlowNode): string {
  return (node.properties.label || node.name || node.id).trim() || node.id;
}

function isParallelGateway(node: FlowNode): boolean {
  return node.properties.nodeType === 'gatewayparallel';
}

function isDecision(node: FlowNode): boolean {
  return node.properties.nodeType === 'decision';
}

function edgeKey(from: string, to: string, label?: string): string {
  return `${from}|${to}|${label ?? ''}`;
}

function edgeLabelMatches(expectedLabel: string | undefined, actualLabel: string | undefined): boolean {
  const exp = (expectedLabel ?? '').trim().toLowerCase();
  const act = (actualLabel ?? '').trim().toLowerCase();
  if (!exp) return act === '';
  if (exp === 'yes') return act === 'yes' || act === 'ok';
  if (exp === 'no') return act === 'no' || act === 'retry';
  if (exp === 'loop') return act === 'loop' || act === 'retry';
  return exp === act;
}

function makeTrace(): PlainStepsTrace {
  return {
    nodeLines: new Map(),
    edgeLines: new Map(),
    loopEdges: new Set(),
    parallelGroups: [],
  };
}

/**
 * Compare Type steps text against the current parsed Flow diagram.
 * Returns null when there are no typed steps or the board is not a Flow diagram.
 * Never mutates either input.
 */
export function compareStepsToBoard(
  stepsText: string,
  diagram: ParsedDiagram | null,
): DesignCheckResult | null {
  if (!stepsText.trim() || !diagram || diagram.mode !== 'flow') return null;

  const trace = makeTrace();
  let expectedDiagram: ParsedDiagram;
  try {
    const expectedDsl = plainStepsToDSL(stepsText, { trace });
    expectedDiagram = parseDiagram(expectedDsl);
  } catch {
    return null;
  }

  const expectedNodes = flowNodes(expectedDiagram);
  const expectedById = new Map(expectedNodes.map(node => [node.id, node]));
  const actualNodes = flowNodes(diagram);
  const actualById = new Map(actualNodes.map(node => [node.id, node]));
  const actualEdges = diagram.edges.filter(edge => actualById.has(edge.from) && actualById.has(edge.to));

  const matchedActualId = new Map<string, string>();
  const claimedActualNodeIds = new Set<string>();
  const claimedActualEdgeIndexes = new Set<number>();
  const rows: DesignCheckRow[] = [];

  // (a) Match non-gateway expected nodes to actual nodes by visible label.
  for (const expNode of expectedNodes) {
    if (isParallelGateway(expNode)) continue;
    const targetLabel = nodeLabel(expNode);
    const candidates = actualNodes.filter(
      actNode =>
        !claimedActualNodeIds.has(actNode.id)
        && !isParallelGateway(actNode)
        && nodeLabel(actNode) === targetLabel,
    );
    const exactKind = candidates.find(actNode => isDecision(actNode) === isDecision(expNode));
    const chosen = exactKind ?? candidates[0];
    if (chosen) {
      matchedActualId.set(expNode.id, chosen.id);
      claimedActualNodeIds.add(chosen.id);
      continue;
    }
    const lineIndex = trace.nodeLines.get(expNode.id) ?? 0;
    rows.push({
      id: `missing-step:${expNode.id}:${lineIndex}`,
      kind: 'missing-step',
      lineIndex,
      lineNumber: lineIndex + 1,
      tag: `Line ${lineIndex + 1}`,
      message: `"${targetLabel}" is not on the board`,
    });
  }

  // (b.1) Match parallel fork/join gateways by their connected branch labels.
  const parallelInternalEdges = new Set<string>();
  for (const group of trace.parallelGroups) {
    const branchLabels = group.branchIds
      .map(id => expectedById.get(id))
      .filter((node): node is FlowNode => Boolean(node))
      .map(nodeLabel);

    for (const branchId of group.branchIds) {
      parallelInternalEdges.add(edgeKey(group.forkId, branchId));
      if (group.joinId) parallelInternalEdges.add(edgeKey(branchId, group.joinId));
    }

    const findMatchingGateway = (direction: 'out' | 'in'): FlowNode | undefined =>
      actualNodes.find(candidate => {
        if (claimedActualNodeIds.has(candidate.id) || !isParallelGateway(candidate)) return false;
        const connectedLabels = actualEdges
          .filter(edge => (direction === 'out' ? edge.from === candidate.id : edge.to === candidate.id))
          .map(edge => actualById.get(direction === 'out' ? edge.to : edge.from))
          .filter((node): node is FlowNode => Boolean(node))
          .map(nodeLabel);
        const remaining = [...connectedLabels];
        for (const needed of branchLabels) {
          const hit = remaining.indexOf(needed);
          if (hit === -1) return false;
          remaining.splice(hit, 1);
        }
        return true;
      });

    const fork = findMatchingGateway('out');
    if (fork) {
      matchedActualId.set(group.forkId, fork.id);
      claimedActualNodeIds.add(fork.id);
    } else {
      rows.push({
        id: `missing-parallel-fork:${group.forkId}:${group.lineIndex}`,
        kind: 'missing-relation',
        lineIndex: group.lineIndex,
        lineNumber: group.lineIndex + 1,
        tag: `Line ${group.lineIndex + 1}`,
        message: `Missing parallel split: ${branchLabels.map(label => `"${label}"`).join(' & ')}`,
      });
    }

    if (group.joinId) {
      const join = findMatchingGateway('in');
      if (join) {
        matchedActualId.set(group.joinId, join.id);
        claimedActualNodeIds.add(join.id);
      } else if (fork) {
        rows.push({
          id: `missing-parallel-join:${group.joinId}:${group.lineIndex}`,
          kind: 'missing-relation',
          lineIndex: group.lineIndex,
          lineNumber: group.lineIndex + 1,
          tag: `Line ${group.lineIndex + 1}`,
          message: `Missing parallel join: ${branchLabels.map(label => `"${label}"`).join(' & ')}`,
        });
      }
    }
  }

  // (b.2) Check expected decision kinds and edges (branches, loops, connections).
  const reportedDecisionMismatch = new Set<string>();
  const reportDecisionMismatch = (expNode: FlowNode, fallbackLine: number) => {
    if (reportedDecisionMismatch.has(expNode.id)) return;
    reportedDecisionMismatch.add(expNode.id);
    const lineIndex = trace.nodeLines.get(expNode.id) ?? fallbackLine;
    rows.push({
      id: `decision-kind:${expNode.id}:${lineIndex}`,
      kind: 'missing-relation',
      lineIndex,
      lineNumber: lineIndex + 1,
      tag: `Line ${lineIndex + 1}`,
      message: `"${nodeLabel(expNode)}" is not a decision on the board`,
    });
  };

  for (const expNode of expectedNodes) {
    if (!isDecision(expNode)) continue;
    const actualId = matchedActualId.get(expNode.id);
    if (!actualId) continue;
    const actNode = actualById.get(actualId);
    if (actNode && !isDecision(actNode)) {
      reportDecisionMismatch(expNode, 0);
    }
  }

  const claimActualEdge = (fromId: string, toId: string, expectedLabel?: string): boolean => {
    const idx = actualEdges.findIndex(
      (edge, index) =>
        !claimedActualEdgeIndexes.has(index)
        && edge.from === fromId
        && edge.to === toId
        && edgeLabelMatches(expectedLabel, edge.label),
    );
    if (idx === -1) return false;
    claimedActualEdgeIndexes.add(idx);
    return true;
  };

  for (const expEdge of expectedDiagram.edges) {
    const expFrom = expectedById.get(expEdge.from);
    const expTo = expectedById.get(expEdge.to);
    if (!expFrom || !expTo) continue;

    const key = edgeKey(expEdge.from, expEdge.to, expEdge.label);
    const lineIndex = trace.edgeLines.get(key) ?? trace.nodeLines.get(expTo.id) ?? trace.nodeLines.get(expFrom.id) ?? 0;
    const actFromId = matchedActualId.get(expEdge.from);
    const actToId = matchedActualId.get(expEdge.to);
    const isParallelInternal = parallelInternalEdges.has(key);
    const isLoop = trace.loopEdges.has(key);
    const expLabelLower = (expEdge.label ?? '').trim().toLowerCase();
    const isBranch = isDecision(expFrom) && (expLabelLower === 'yes' || expLabelLower === 'no');
    const fromLabel = nodeLabel(expFrom);
    const toLabel = nodeLabel(expTo);

    if (actFromId && actToId) {
      if (claimActualEdge(actFromId, actToId, expEdge.label)) {
        continue;
      }
      if (isParallelInternal) continue;
      if (isLoop) {
        const suffix = isBranch ? ` (${expEdge.label})` : '';
        rows.push({
          id: `missing-loop:${key}:${lineIndex}`,
          kind: 'missing-relation',
          lineIndex,
          lineNumber: lineIndex + 1,
          tag: `Line ${lineIndex + 1}`,
          message: `Missing loop${suffix}: "${fromLabel}" → "${toLabel}"`,
        });
      } else if (isBranch) {
        rows.push({
          id: `missing-branch:${key}:${lineIndex}`,
          kind: 'missing-relation',
          lineIndex,
          lineNumber: lineIndex + 1,
          tag: `Line ${lineIndex + 1}`,
          message: `Missing ${expEdge.label} branch: "${fromLabel}" → "${toLabel}"`,
        });
      } else if (!isParallelGateway(expFrom) && !isParallelGateway(expTo)) {
        rows.push({
          id: `missing-edge:${key}:${lineIndex}`,
          kind: 'missing-relation',
          lineIndex,
          lineNumber: lineIndex + 1,
          tag: `Line ${lineIndex + 1}`,
          message: `Missing connection: "${fromLabel}" → "${toLabel}"`,
        });
      }
      continue;
    }

    if (isParallelInternal) continue;
    if (isLoop) {
      const suffix = isBranch ? ` (${expEdge.label})` : '';
      rows.push({
        id: `missing-loop:${key}:${lineIndex}`,
        kind: 'missing-relation',
        lineIndex,
        lineNumber: lineIndex + 1,
        tag: `Line ${lineIndex + 1}`,
        message: `Missing loop${suffix}: "${fromLabel}" → "${toLabel}"`,
      });
    } else if (isBranch) {
      rows.push({
        id: `missing-branch:${key}:${lineIndex}`,
        kind: 'missing-relation',
        lineIndex,
        lineNumber: lineIndex + 1,
        tag: `Line ${lineIndex + 1}`,
        message: `Missing ${expEdge.label} branch: "${fromLabel}" → "${toLabel}"`,
      });
    }
  }

  // (c.1) Nodes on the board that no typed line produced.
  for (const actNode of actualNodes) {
    if (claimedActualNodeIds.has(actNode.id)) continue;
    const label = nodeLabel(actNode);
    rows.push({
      id: `extra-node:${actNode.id}`,
      kind: 'extra-node',
      tag: 'On board',
      message: `"${label}" — on the board, not in your steps`,
    });
  }

  // (c.2) Edges on the board between known typed nodes that no typed line produced.
  // Edges attached to an already-flagged extra node are omitted so a single extra
  // node produces one "on the board, not in your steps" row.
  const formatExtraEdge = (edge: Edge): string => {
    const fromNode = actualById.get(edge.from);
    const toNode = actualById.get(edge.to);
    const fromText = fromNode ? nodeLabel(fromNode) : edge.from;
    const toText = toNode ? nodeLabel(toNode) : edge.to;
    const edgeLabel = edge.label?.trim();
    return edgeLabel
      ? `"${fromText}" → "${toText}" (${edgeLabel}) — on the board, not in your steps`
      : `"${fromText}" → "${toText}" — on the board, not in your steps`;
  };

  actualEdges.forEach((actEdge, index) => {
    if (claimedActualEdgeIndexes.has(index)) return;
    if (!claimedActualNodeIds.has(actEdge.from) || !claimedActualNodeIds.has(actEdge.to)) return;
    rows.push({
      id: `extra-edge:${index}:${actEdge.from}:${actEdge.to}:${actEdge.label ?? ''}`,
      kind: 'extra-edge',
      tag: 'On board',
      message: formatExtraEdge(actEdge),
    });
  });

  if (rows.length === 0) {
    return {
      matches: true,
      summary: 'Matches your steps',
      rows: [],
    };
  }

  return {
    matches: false,
    summary: rows.length === 1 ? '1 difference' : `${rows.length} differences`,
    rows,
  };
}

/**
 * DT-AI-HANDBACK-06: same format-lock sentence as DT-AI-COST-01 (#168) so the
 * chat AI replies in Type steps rather than Mermaid or JSON.
 */
export const FIX_REQUEST_FORMAT_LOCK = 'Reply in Type steps, not Mermaid or JSON.';

/**
 * Build a short plain-text hand-back prompt for the user's own chat AI listing
 * only the differences Design check flagged. Pure and local — returns null when
 * the board matches or there are no Type steps.
 */
export function formatDesignCheckFixRequest(
  rows: readonly DesignCheckRow[],
  stepsText: string,
): string | null {
  const normalizedSteps = stepsText.replace(/^\n+|\n+$/g, '');
  if (rows.length === 0 || !normalizedSteps.trim()) return null;
  const listed = rows.map(row => `- ${row.tag}: ${row.message}`).join('\n');
  return [
    `${FIX_REQUEST_FORMAT_LOCK} Return the full Type steps, change only the listed lines, and keep all other lines unchanged.`,
    '',
    'Flagged differences:',
    listed,
    '',
    'Current Type steps:',
    normalizedSteps,
  ].join('\n');
}
