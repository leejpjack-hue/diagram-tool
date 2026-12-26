// DT-MOTION-01 (#213): local, read-only mapping from Flow walk-through steps
// back to the typed source line in Type steps (0-based) and the Flow DSL line
// in Monaco (1-based). Never mutates typed text, DSL, or diagram state.

import type { FlowNode, ParsedDiagram } from '../store/types';
import type { FlowStep } from './flowToPlainSteps';
import { parseDiagram } from './parser';
import { plainStepsToDSL, type PlainStepsTrace } from './plainSteps';

export interface StepPlaybackLineTarget {
  /** 0-based line index in Type steps when a typed line matches, else null. */
  typedLineIndex: number | null;
  /** Trimmed raw text of the matching Type steps line, or null. */
  typedLineText: string | null;
  /** 1-based line number in the Flow DSL source when a declaration/edge matches, else null. */
  dslLineNumber: number | null;
}

export interface StepPlaybackLineMap {
  resolveStep: (step: FlowStep | null, prevStep?: FlowStep | null) => StepPlaybackLineTarget;
}

/** DT-MOTION-02 (#214): outgoing branch option shown when playback pauses at a decision. */
export interface PlaybackBranchChoice {
  edgeId: string;
  /** Exact edge label from the typed source/board (empty string if unlabelled). */
  edgeLabel: string;
  /** Target step display label. */
  targetLabel: string;
  /** Display text matching the typed edge label (or `→ Target` when unlabelled). */
  label: string;
  /** Target index in `walkSteps`, or -1 if unreachable. */
  index: number;
}

export interface PlaybackNextDecision {
  action: 'advance' | 'pause-decision' | 'stop';
  nextIndex?: number;
}

function normalizeLabel(value: string | undefined): string {
  return (value ?? '').trim().toLowerCase();
}

function flowNodeLabel(node: FlowNode): string {
  return (node.properties.label || node.name || node.id).trim() || node.id;
}

export function walkIndexOfTarget(
  diagram: ParsedDiagram | null,
  walkSteps: readonly FlowStep[],
  targetId: string,
): number {
  const direct = walkSteps.findIndex(s => s.id === targetId);
  if (direct >= 0 || !diagram) return direct;
  const seen = new Set<string>();
  let current = targetId;
  while (current && !seen.has(current)) {
    seen.add(current);
    const idx = walkSteps.findIndex(s => s.id === current);
    if (idx >= 0) return idx;
    const outs = diagram.edges.filter(e => e.from === current);
    if (outs.length !== 1) return -1;
    current = outs[0].to;
  }
  return -1;
}

/**
 * DT-MOTION-02: resolve outgoing branch choices for a node with 2+ outgoing edges.
 * Preserves board edge order and exact typed edge labels (plus target labels).
 */
export function playbackDecisionChoices(
  diagram: ParsedDiagram | null,
  walkSteps: readonly FlowStep[],
  currentNodeId: string | null,
): PlaybackBranchChoice[] | undefined {
  if (!diagram || !currentNodeId) return undefined;
  const outgoing = diagram.edges.filter(e => e.from === currentNodeId);
  if (outgoing.length < 2) return undefined;
  const labelOf = (id: string): string => {
    const node = diagram.nodes.find(n => n.id === id);
    return node && node.type === 'flow' ? flowNodeLabel(node) : node?.name ?? id;
  };
  return outgoing.map(edge => {
    const edgeLabel = edge.label?.trim() ?? '';
    const targetLabel = labelOf(edge.to);
    return {
      edgeId: edge.id,
      edgeLabel,
      targetLabel,
      label: edgeLabel || `→ ${targetLabel}`,
      index: walkIndexOfTarget(diagram, walkSteps, edge.to),
    };
  });
}

/**
 * DT-MOTION-02: determine the next playback action from the current Flow step.
 * Decisions (non-parallel nodes with 2+ outgoing edges) always pause so the reader
 * chooses a branch; single outgoing edges follow the chosen branch instead of
 * jumping sideways into an untaken sibling branch.
 */
export function resolvePlaybackAdvance(
  diagram: ParsedDiagram | null,
  walkSteps: readonly FlowStep[],
  walkIndex: number,
  followingBranch: boolean,
): PlaybackNextDecision {
  const currentStep = walkSteps[walkIndex];
  if (!diagram || !currentStep) return { action: 'stop' };
  const currentNode = diagram.nodes.find((n): n is FlowNode => n.type === 'flow' && n.id === currentStep.id);
  const outgoing = diagram.edges.filter(e => e.from === currentStep.id);
  const isParallelFork = currentNode?.properties.nodeType === 'gatewayparallel';

  if (isParallelFork) {
    return walkIndex + 1 < walkSteps.length
      ? { action: 'advance', nextIndex: walkIndex + 1 }
      : { action: 'stop' };
  }
  if (outgoing.length >= 2) {
    return { action: 'pause-decision' };
  }
  if (outgoing.length === 1) {
    const nextIndex = walkIndexOfTarget(diagram, walkSteps, outgoing[0].to);
    if (nextIndex >= 0 && nextIndex !== walkIndex) {
      return { action: 'advance', nextIndex };
    }
    return { action: 'stop' };
  }
  if (!followingBranch && diagram.edges.length === 0 && walkIndex + 1 < walkSteps.length) {
    return { action: 'advance', nextIndex: walkIndex + 1 };
  }
  return { action: 'stop' };
}

function isBackEdgeStep(step: FlowStep): boolean {
  return /^(?:then |else )?go back to /i.test(step.line);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function findDslLineForStep(dslText: string, step: FlowStep, prevStep?: FlowStep | null): number | null {
  if (!dslText.trim()) return null;
  const lines = dslText.split('\n');

  if (isBackEdgeStep(step) && prevStep) {
    const edgeRe = new RegExp(`\\b${escapeRegExp(prevStep.id)}\\b\\s*->(?:\\|[^|]*\\|)?\\s*\\b${escapeRegExp(step.id)}\\b`);
    for (let i = 0; i < lines.length; i += 1) {
      if (edgeRe.test(lines[i])) return i + 1;
    }
  }

  const declRe = new RegExp(`^\\s*(?:node|step|decision|start|end|gateway\\w*)\\s+${escapeRegExp(step.id)}\\b`);
  for (let i = 0; i < lines.length; i += 1) {
    if (declRe.test(lines[i])) return i + 1;
  }

  const mentionRe = new RegExp(`\\b${escapeRegExp(step.id)}\\b`);
  for (let i = 0; i < lines.length; i += 1) {
    if (mentionRe.test(lines[i])) return i + 1;
  }
  return null;
}

export function buildStepPlaybackLineMap(
  stepsText: string,
  dslText: string,
  diagram: ParsedDiagram | null,
): StepPlaybackLineMap {
  const empty: StepPlaybackLineTarget = { typedLineIndex: null, typedLineText: null, dslLineNumber: null };
  if (!diagram || diagram.mode !== 'flow') {
    return { resolveStep: () => empty };
  }

  const rawTypedLines = stepsText.split('\n');
  const nodeLineById = new Map<string, number>();
  const nodeLineByLabel = new Map<string, number>();
  const loopLineByEndpoints = new Map<string, number>();
  const loopLineByTarget = new Map<string, number>();

  if (stepsText.trim()) {
    const trace: PlainStepsTrace = {
      nodeLines: new Map(),
      edgeLines: new Map(),
      loopEdges: new Set(),
      parallelGroups: [],
    };
    try {
      const expected = parseDiagram(plainStepsToDSL(stepsText, { trace }));
      for (const [id, line] of trace.nodeLines.entries()) nodeLineById.set(id, line);
      for (const group of trace.parallelGroups) {
        if (!nodeLineById.has(group.forkId)) nodeLineById.set(group.forkId, group.lineIndex);
      }
      const expectedFlowNodes = expected.nodes.filter((n): n is FlowNode => n.type === 'flow');
      for (const node of expectedFlowNodes) {
        const line = nodeLineById.get(node.id);
        if (line === undefined) continue;
        const key = normalizeLabel(flowNodeLabel(node));
        if (key && !nodeLineByLabel.has(key)) nodeLineByLabel.set(key, line);
      }
      for (const [key, line] of trace.edgeLines.entries()) {
        const [from, to] = key.split('|');
        const endpointKey = `${from}|${to}`;
        if (trace.loopEdges.has(key)) {
          if (!loopLineByEndpoints.has(endpointKey)) loopLineByEndpoints.set(endpointKey, line);
          if (!loopLineByTarget.has(to)) loopLineByTarget.set(to, line);
        }
      }
    } catch {
      // Unparseable Type steps: fall back cleanly to DSL line highlighting.
    }
  }

  const actualNodeById = new Map(
    diagram.nodes
      .filter((n): n is FlowNode => n.type === 'flow')
      .map(n => [n.id, n]),
  );

  const resolveTypedIndex = (step: FlowStep, prevStep?: FlowStep | null): number | null => {
    if (!stepsText.trim()) return null;
    if (isBackEdgeStep(step)) {
      if (prevStep) {
        const exactLoop = loopLineByEndpoints.get(`${prevStep.id}|${step.id}`);
        if (exactLoop !== undefined) return exactLoop;
      }
      const targetLoop = loopLineByTarget.get(step.id);
      if (targetLoop !== undefined) return targetLoop;
    }
    const byId = nodeLineById.get(step.id);
    if (byId !== undefined) return byId;
    const actual = actualNodeById.get(step.id);
    if (actual) {
      const byLabel = nodeLineByLabel.get(normalizeLabel(flowNodeLabel(actual)));
      if (byLabel !== undefined) return byLabel;
    }
    return null;
  };

  return {
    resolveStep(step: FlowStep | null, prevStep?: FlowStep | null): StepPlaybackLineTarget {
      if (!step) return empty;
      const typedLineIndex = resolveTypedIndex(step, prevStep);
      const typedLineText = typedLineIndex !== null ? (rawTypedLines[typedLineIndex]?.trim() ?? null) : null;
      const dslLineNumber = findDslLineForStep(dslText, step, prevStep);
      return { typedLineIndex, typedLineText, dslLineNumber };
    },
  };
}
