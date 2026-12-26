// DT-READABLE-FIX-13 (#205): map local Flow readability problems back to their
// corresponding Type steps line (0-based) and DSL source line (1-based) so
// clicking a warning highlights the colliding element and jumps to its line.
// Strictly read-only and local — never mutates typed text or DSL.

import type { Edge, FlowNode, ParsedDiagram } from '../store/types';
import type { FlowReadabilityProblem } from '../utils/flowReadability';
import { parseDiagram } from './parser';
import { plainStepsToDSL, type PlainStepsTrace } from './plainSteps';

export interface ReadabilityLineTarget {
  /** 0-based line index in Type steps when a typed line matches, else null. */
  typedLineIndex: number | null;
  /** 1-based line number in the DSL source when a DSL line matches, else null. */
  dslLineNumber: number | null;
}

export interface ReadabilityLineMap {
  resolveTypedLine: (problem: FlowReadabilityProblem) => number | null;
}

function normalizeLabel(value: string | undefined): string {
  return (value ?? '').trim().toLowerCase();
}

function flowNodeLabel(node: FlowNode): string {
  return (node.properties.label || node.name || node.id).trim() || node.id;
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
 * Precompute lookup tables mapping Flow node IDs / labels and edge endpoints to
 * 0-based line indices in Type steps.
 */
export function buildReadabilityLineMap(
  stepsText: string,
  diagram: ParsedDiagram | null,
): ReadabilityLineMap {
  if (!stepsText.trim() || !diagram || diagram.mode !== 'flow') {
    return { resolveTypedLine: () => null };
  }

  const trace = makeTrace();
  let expected: ParsedDiagram;
  try {
    const expectedDsl = plainStepsToDSL(stepsText, { trace });
    expected = parseDiagram(expectedDsl);
  } catch {
    return { resolveTypedLine: () => null };
  }

  const expectedFlowNodes = expected.nodes.filter((n): n is FlowNode => n.type === 'flow');
  const expectedLabelById = new Map(expectedFlowNodes.map(n => [n.id, normalizeLabel(flowNodeLabel(n))]));

  const nodeLineById = new Map<string, number>(trace.nodeLines);
  const nodeLineByLabel = new Map<string, number>();
  for (const node of expectedFlowNodes) {
    const line = trace.nodeLines.get(node.id);
    if (line === undefined) continue;
    const key = normalizeLabel(flowNodeLabel(node));
    if (key && !nodeLineByLabel.has(key)) nodeLineByLabel.set(key, line);
  }

  const edgeLineByExact = new Map<string, number>(trace.edgeLines);
  const edgeLineByLower = new Map<string, number>();
  const edgeLineByEndpoints = new Map<string, number>();
  const edgeLineByLabelPair = new Map<string, number>();
  const edgeLineByLabelPairExact = new Map<string, number>();

  for (const [key, line] of trace.edgeLines.entries()) {
    const [from, to, ...labelParts] = key.split('|');
    const rawLabel = labelParts.join('|');
    const lowerLabel = normalizeLabel(rawLabel);
    const lowerKey = `${from}|${to}|${lowerLabel}`;
    if (!edgeLineByLower.has(lowerKey)) edgeLineByLower.set(lowerKey, line);
    const endpointKey = `${from}|${to}`;
    if (!edgeLineByEndpoints.has(endpointKey)) edgeLineByEndpoints.set(endpointKey, line);

    const fromLabel = expectedLabelById.get(from);
    const toLabel = expectedLabelById.get(to);
    if (fromLabel && toLabel) {
      const pairExact = `${fromLabel}|${toLabel}|${lowerLabel}`;
      if (!edgeLineByLabelPairExact.has(pairExact)) edgeLineByLabelPairExact.set(pairExact, line);
      const pairKey = `${fromLabel}|${toLabel}`;
      if (!edgeLineByLabelPair.has(pairKey)) edgeLineByLabelPair.set(pairKey, line);
    }
  }

  const actualNodeById = new Map(
    diagram.nodes
      .filter((n): n is FlowNode => n.type === 'flow')
      .map(n => [n.id, n]),
  );
  const actualEdgeById = new Map<string, Edge>(diagram.edges.map(e => [e.id, e]));

  const resolveNodeLine = (nodeId: string): number | null => {
    const byId = nodeLineById.get(nodeId);
    if (byId !== undefined) return byId;
    const actual = actualNodeById.get(nodeId);
    if (actual) {
      const byLabel = nodeLineByLabel.get(normalizeLabel(flowNodeLabel(actual)));
      if (byLabel !== undefined) return byLabel;
    }
    return null;
  };

  const resolveEdgeLine = (edgeId: string): number | null => {
    const edge = actualEdgeById.get(edgeId);
    if (!edge) return null;
    const label = edge.label ?? '';
    const lowerLabel = normalizeLabel(label);

    const exact = edgeLineByExact.get(`${edge.from}|${edge.to}|${label}`);
    if (exact !== undefined) return exact;
    const lower = edgeLineByLower.get(`${edge.from}|${edge.to}|${lowerLabel}`);
    if (lower !== undefined) return lower;
    const endpoints = edgeLineByEndpoints.get(`${edge.from}|${edge.to}`);
    if (endpoints !== undefined) return endpoints;

    const fromNode = actualNodeById.get(edge.from);
    const toNode = actualNodeById.get(edge.to);
    if (fromNode && toNode) {
      const fromLabel = normalizeLabel(flowNodeLabel(fromNode));
      const toLabel = normalizeLabel(flowNodeLabel(toNode));
      const pairExact = edgeLineByLabelPairExact.get(`${fromLabel}|${toLabel}|${lowerLabel}`);
      if (pairExact !== undefined) return pairExact;
      const pair = edgeLineByLabelPair.get(`${fromLabel}|${toLabel}`);
      if (pair !== undefined) return pair;
    }

    return resolveNodeLine(edge.to) ?? resolveNodeLine(edge.from);
  };

  return {
    resolveTypedLine(problem: FlowReadabilityProblem): number | null {
      const preferEdges = problem.kind !== 'node-overlap';
      if (preferEdges) {
        for (const edgeId of problem.edgeIds) {
          const line = resolveEdgeLine(edgeId);
          if (line !== null) return line;
        }
        for (const nodeId of problem.nodeIds) {
          const line = resolveNodeLine(nodeId);
          if (line !== null) return line;
        }
        return null;
      }

      for (const nodeId of problem.nodeIds) {
        const line = resolveNodeLine(nodeId);
        if (line !== null) return line;
      }
      for (const edgeId of problem.edgeIds) {
        const line = resolveEdgeLine(edgeId);
        if (line !== null) return line;
      }
      return null;
    },
  };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Find the best 1-based line number in Flow DSL source matching a readability
 * problem's offending edge or node (returns null if none matches).
 */
export function resolveReadabilityDslLine(
  problem: FlowReadabilityProblem,
  dslText: string,
  diagram: ParsedDiagram | null,
): number | null {
  if (!dslText.trim()) return null;
  const lines = dslText.split('\n');

  const findEdgeLine = (edge: Edge): number | null => {
    const pattern = new RegExp(
      `\\b${escapeRegExp(edge.from)}\\b\\s*->(?:\\|[^|]*\\|)?\\s*\\b${escapeRegExp(edge.to)}\\b`,
    );
    for (let i = 0; i < lines.length; i += 1) {
      if (pattern.test(lines[i])) return i + 1;
    }
    return null;
  };

  const findNodeLine = (nodeId: string): number | null => {
    const declPattern = new RegExp(`^\\s*(?:node|step|decision|start|end|gateway\\w*)\\s+${escapeRegExp(nodeId)}\\b`);
    let firstDecl: number | null = null;
    for (let i = 0; i < lines.length; i += 1) {
      if (declPattern.test(lines[i])) {
        // Prefer a pinned declaration (`at:`) when present, since pinned coords cause overlaps.
        const nextFew = lines.slice(i, i + 4).join('\n');
        if (/\bat\s*:/.test(nextFew)) return i + 1;
        if (firstDecl === null) firstDecl = i + 1;
      }
    }
    if (firstDecl !== null) return firstDecl;
    const mentionPattern = new RegExp(`\\b${escapeRegExp(nodeId)}\\b`);
    for (let i = 0; i < lines.length; i += 1) {
      if (mentionPattern.test(lines[i])) return i + 1;
    }
    return null;
  };

  const edgeById = new Map<string, Edge>((diagram?.edges ?? []).map(e => [e.id, e]));

  if (problem.kind !== 'node-overlap') {
    for (const edgeId of problem.edgeIds) {
      const edge = edgeById.get(edgeId);
      if (!edge) continue;
      const found = findEdgeLine(edge);
      if (found !== null) return found;
    }
  }
  for (const nodeId of problem.nodeIds) {
    const found = findNodeLine(nodeId);
    if (found !== null) return found;
  }
  for (const edgeId of problem.edgeIds) {
    const edge = edgeById.get(edgeId);
    if (!edge) continue;
    const found = findEdgeLine(edge) ?? findNodeLine(edge.to) ?? findNodeLine(edge.from);
    if (found !== null) return found;
  }
  return null;
}

export function resolveReadabilityLineTarget(
  problem: FlowReadabilityProblem,
  stepsText: string,
  dslText: string,
  diagram: ParsedDiagram | null,
): ReadabilityLineTarget {
  const map = buildReadabilityLineMap(stepsText, diagram);
  return {
    typedLineIndex: map.resolveTypedLine(problem),
    dslLineNumber: resolveReadabilityDslLine(problem, dslText, diagram),
  };
}
