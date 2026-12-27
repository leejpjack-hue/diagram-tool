// DT-PLAIN-01 (#216): deterministic, local-only plain-language readback of a
// Flow workflow built directly from the typed source or parsed Flow diagram.
// No network calls and no AI rewriting — every sentence uses the step's own
// words, and decisions read as "If … then … otherwise …" using typed branch
// labels.

import { parseDiagram } from './parser';
import { plainStepsToDSL, type PlainStepsTrace } from './plainSteps';
import type { FlowNode, FlowNodeRole, ParsedDiagram } from '../store/types';

export type ReadbackStepKind = 'step' | 'decision' | 'parallel' | 'data' | 'document';

export interface PlainReadbackSentence {
  /** 1-based sentence number. */
  number: number;
  /** Primary Flow node ID on the board for this step. */
  nodeId: string;
  /** All Flow node IDs represented by this sentence (multiple for parallel lines). */
  nodeIds: string[];
  /** 0-based line index in the Type steps source when known, else null. */
  lineIndex: number | null;
  kind: ReadbackStepKind;
  /** Plain-language sentence using the step's own words. */
  text: string;
}

export interface PlainReadbackResult {
  sentences: PlainReadbackSentence[];
  /** Numbered plain text ("1. ...\n2. ..."), one sentence per line. */
  plainText: string;
}

const ROLE_WORD: Record<FlowNodeRole, string> = {
  human: 'Human',
  model: 'Model',
  tool: 'Tool',
  check: 'Check',
};

const KIND_WORD: Partial<Record<NonNullable<FlowNode['properties']['nodeType']>, string>> = {
  data: 'Data',
  document: 'File',
};

function flowNodes(diagram: ParsedDiagram): FlowNode[] {
  return diagram.nodes.filter((n): n is FlowNode => n.type === 'flow');
}

function nodeLabel(n: FlowNode): string {
  return (n.properties.label || n.name || n.id).trim() || n.id;
}

function ensureSentenceEnd(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return '';
  return /[.?!]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

function shortStepPhrase(n: FlowNode): string {
  const label = nodeLabel(n);
  const kindWord = n.properties.nodeType ? KIND_WORD[n.properties.nodeType] : undefined;
  const role = n.properties.role;
  if (kindWord) return `${kindWord}: ${label}`;
  if (role && ROLE_WORD[role]) return `${ROLE_WORD[role]}: ${label}`;
  return label;
}

function fullStepPhrase(n: FlowNode): string {
  const base = shortStepPhrase(n);
  const note = n.properties.note?.trim();
  return note ? `${base} — ${note}` : base;
}

function branchCanCollapse(n: FlowNode): boolean {
  const kind = n.properties.nodeType;
  return kind === undefined || kind === 'data' || kind === 'document';
}

function readParallelFork(
  id: string,
  byId: Map<string, FlowNode>,
  outgoing: Map<string, { to: string; label?: string }[]>,
): { branches: FlowNode[]; join: FlowNode | null } | null {
  const node = byId.get(id);
  if (!node || node.properties.nodeType !== 'gatewayparallel') return null;
  const outs = outgoing.get(id) ?? [];
  if (outs.length < 2 || outs.some(edge => edge.label?.trim())) return null;
  const branches: FlowNode[] = [];
  for (const edge of outs) {
    const target = byId.get(edge.to);
    if (!target || !branchCanCollapse(target)) return null;
    branches.push(target);
  }
  const joinIds = branches.map(branch => {
    const branchOuts = outgoing.get(branch.id) ?? [];
    if (branchOuts.length === 0) return null;
    if (branchOuts.length !== 1) return undefined;
    const target = byId.get(branchOuts[0].to);
    if (!target || target.properties.nodeType !== 'gatewayparallel') return undefined;
    if (branchOuts[0].label?.trim()) return undefined;
    return target.id;
  });
  if (joinIds.some(joinId => joinId === undefined)) return null;
  if (joinIds.every(joinId => joinId === null)) return { branches, join: null };
  const joinId = joinIds[0];
  if (!joinId || joinIds.some(candidate => candidate !== joinId)) return null;
  const join = byId.get(joinId);
  if (!join) return null;
  return { branches, join };
}

function formatParallelBranches(branches: FlowNode[]): string {
  const phrases = branches.map(fullStepPhrase);
  if (phrases.length === 2) return `In parallel: ${phrases[0]} and ${phrases[1]}`;
  return `In parallel: ${phrases.slice(0, -1).join(', ')}, and ${phrases[phrases.length - 1]}`;
}

function stripLeadingIf(label: string): string {
  const stripped = label.replace(/^if\s+/i, '').trim();
  return stripped || label;
}

function formatDecisionSentence(
  node: FlowNode,
  outs: { to: string; label?: string }[],
  byId: Map<string, FlowNode>,
  seenBefore: Set<string>,
): string {
  const condition = stripLeadingIf(nodeLabel(node));
  const branches = outs
    .map(edge => {
      const target = byId.get(edge.to);
      if (!target) return null;
      const edgeLabel = edge.label?.trim() || '';
      const isBackEdge = seenBefore.has(target.id) || target.id === node.id;
      const targetText = isBackEdge ? `go back to ${nodeLabel(target)}` : shortStepPhrase(target);
      return { edgeLabel, targetText };
    })
    .filter((b): b is { edgeLabel: string; targetText: string } => b !== null);

  if (branches.length === 0) {
    return ensureSentenceEnd(`If ${condition}`);
  }

  const [first, ...rest] = branches;
  const firstClause = first.edgeLabel
    ? `If ${condition} (${first.edgeLabel}), then ${first.targetText}`
    : `If ${condition}, then ${first.targetText}`;

  if (rest.length === 0) {
    return ensureSentenceEnd(firstClause);
  }

  const restClauses = rest.map(b =>
    b.edgeLabel
      ? `otherwise (${b.edgeLabel}), ${b.targetText}`
      : `otherwise, ${b.targetText}`,
  );
  return ensureSentenceEnd([firstClause, ...restClauses].join('; '));
}

function createEmptyTrace(): PlainStepsTrace {
  return {
    nodeLines: new Map(),
    edgeLines: new Map(),
    loopEdges: new Set(),
    parallelGroups: [],
  };
}

interface StepsLineLookup {
  byId: Map<string, number>;
  byLabel: Map<string, number>;
}

function normalizeLabelKey(value: string): string {
  return value.trim().toLowerCase();
}

function lookupNodeLine(node: FlowNode, lookup: StepsLineLookup): number | null {
  const byId = lookup.byId.get(node.id);
  if (byId !== undefined) return byId;
  const byLabel = lookup.byLabel.get(normalizeLabelKey(nodeLabel(node)));
  return byLabel !== undefined ? byLabel : null;
}

function traceStepsLines(stepsText: string): StepsLineLookup {
  const empty: StepsLineLookup = { byId: new Map(), byLabel: new Map() };
  if (!stepsText.trim()) return empty;
  const trace = createEmptyTrace();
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

function buildFromDiagram(
  diagram: ParsedDiagram,
  nodeLines: StepsLineLookup,
): PlainReadbackResult {
  if (diagram.mode !== 'flow') return { sentences: [], plainText: '' };
  const nodes = flowNodes(diagram);
  if (nodes.length === 0) return { sentences: [], plainText: '' };

  const byId = new Map(nodes.map(n => [n.id, n]));
  const outgoing = new Map<string, { to: string; label?: string }[]>();
  const indeg = new Map<string, number>();
  for (const n of nodes) {
    outgoing.set(n.id, []);
    indeg.set(n.id, 0);
  }

  const edgeOrder: { from: string; to: string; label?: string }[] = [];
  for (const e of diagram.edges) {
    if (!byId.has(e.from) || !byId.has(e.to)) continue;
    outgoing.get(e.from)!.push({ to: e.to, label: e.label });
    indeg.set(e.to, (indeg.get(e.to) ?? 0) + 1);
    edgeOrder.push({ from: e.from, to: e.to, label: e.label });
  }

  // Deterministic Kahn topological order matching flowStepList.
  const queue: string[] = [];
  for (const n of nodes) {
    if ((indeg.get(n.id) ?? 0) === 0) queue.push(n.id);
  }

  const order: string[] = [];
  const placed = new Set<string>();
  const deg = new Map(indeg);
  while (queue.length > 0) {
    const id = queue.shift()!;
    if (placed.has(id)) continue;
    placed.add(id);
    order.push(id);
    for (const edge of outgoing.get(id) ?? []) {
      const next = (deg.get(edge.to) ?? 1) - 1;
      deg.set(edge.to, next);
      if (next <= 0 && !placed.has(edge.to)) queue.push(edge.to);
    }
  }

  for (const edge of edgeOrder) {
    if (!placed.has(edge.from)) {
      placed.add(edge.from);
      order.push(edge.from);
    }
    if (!placed.has(edge.to)) {
      placed.add(edge.to);
      order.push(edge.to);
    }
  }
  for (const n of nodes) {
    if (!placed.has(n.id)) {
      placed.add(n.id);
      order.push(n.id);
    }
  }

  const sentences: PlainReadbackSentence[] = [];
  const emitted = new Set<string>();

  for (const id of order) {
    if (emitted.has(id)) continue;
    const node = byId.get(id);
    if (!node) continue;

    // Parallel fork + branch nodes + optional join collapse into one sentence.
    const parallel = readParallelFork(id, byId, outgoing);
    if (parallel) {
      emitted.add(id);
      for (const b of parallel.branches) emitted.add(b.id);
      if (parallel.join) emitted.add(parallel.join.id);
      const firstBranch = parallel.branches[0];
      const lineIndex =
        lookupNodeLine(firstBranch, nodeLines) ??
        lookupNodeLine(node, nodeLines);
      sentences.push({
        number: sentences.length + 1,
        nodeId: firstBranch.id,
        nodeIds: parallel.branches.map(b => b.id),
        lineIndex,
        kind: 'parallel',
        text: ensureSentenceEnd(formatParallelBranches(parallel.branches)),
      });
      continue;
    }

    // Skip standalone synthetic parallel gateways that did not collapse above.
    if (node.properties.nodeType === 'gatewayparallel') {
      emitted.add(id);
      continue;
    }

    const outs = outgoing.get(id) ?? [];
    const isLoopOnlyStep =
      outs.length === 1 &&
      outs[0].label?.trim().toLowerCase() === 'loop' &&
      (emitted.has(outs[0].to) || outs[0].to === id);
    const isDecision =
      !isLoopOnlyStep &&
      (node.properties.nodeType === 'decision' ||
        (outs.length >= 2 && outs.every(edge => Boolean(edge.label?.trim()))));

    const lineIndex = lookupNodeLine(node, nodeLines);

    if (isDecision) {
      const text = formatDecisionSentence(node, outs, byId, emitted);
      emitted.add(id);
      sentences.push({
        number: sentences.length + 1,
        nodeId: id,
        nodeIds: [id],
        lineIndex,
        kind: 'decision',
        text,
      });
      continue;
    }

    // Non-decision step: keep its own words, and note explicit loop back-edge if any.
    const backTarget = outs
      .map(edge => byId.get(edge.to))
      .find((target): target is FlowNode => Boolean(target && (emitted.has(target.id) || target.id === id)));

    const basePhrase = fullStepPhrase(node);
    const text = backTarget
      ? ensureSentenceEnd(`${basePhrase}, then go back to ${nodeLabel(backTarget)}`)
      : ensureSentenceEnd(basePhrase);

    const kind: ReadbackStepKind =
      node.properties.nodeType === 'data'
        ? 'data'
        : node.properties.nodeType === 'document'
          ? 'document'
          : 'step';

    emitted.add(id);
    sentences.push({
      number: sentences.length + 1,
      nodeId: id,
      nodeIds: [id],
      lineIndex,
      kind,
      text,
    });
  }

  return {
    sentences,
    plainText: sentences.map(s => `${s.number}. ${s.text}`).join('\n'),
  };
}

/**
 * Generate a numbered plain-language readback locally from typed steps and/or
 * a parsed Flow diagram. Never makes network calls or mutates inputs.
 */
export function buildPlainReadback(input: {
  stepsText?: string;
  diagram?: ParsedDiagram | null;
  preferStepsText?: boolean;
}): PlainReadbackResult {
  const stepsText = input.stepsText ?? '';
  const diagram = input.diagram ?? null;

  const parseFromSteps = (): PlainReadbackResult | null => {
    if (!stepsText.trim()) return null;
    const trace = createEmptyTrace();
    try {
      const dsl = plainStepsToDSL(stepsText, { trace });
      const parsed = parseDiagram(dsl);
      if (parsed.mode !== 'flow' || flowNodes(parsed).length === 0) return null;
      const byLabel = new Map<string, number>();
      for (const node of flowNodes(parsed)) {
        const line = trace.nodeLines.get(node.id);
        if (line === undefined) continue;
        const key = normalizeLabelKey(nodeLabel(node));
        if (key && !byLabel.has(key)) byLabel.set(key, line);
      }
      return buildFromDiagram(parsed, { byId: trace.nodeLines, byLabel });
    } catch {
      return null;
    }
  };

  if (input.preferStepsText && stepsText.trim()) {
    const fromSteps = parseFromSteps();
    if (fromSteps) return fromSteps;
  }

  if (diagram && diagram.mode === 'flow' && flowNodes(diagram).length > 0) {
    const nodeLines = traceStepsLines(stepsText);
    return buildFromDiagram(diagram, nodeLines);
  }

  return parseFromSteps() ?? { sentences: [], plainText: '' };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * DT-PLAIN-02 (#217): locate the 1-based line number in Flow DSL matching one
 * of the sentence's node IDs (prefers node declaration lines over edge mentions).
 */
export function resolveReadbackDslLine(
  nodeIds: readonly string[],
  dslText: string,
): number | null {
  if (!dslText.trim() || nodeIds.length === 0) return null;
  const lines = dslText.split('\n');
  for (const nodeId of nodeIds) {
    if (!nodeId.trim()) continue;
    const escaped = escapeRegExp(nodeId);
    const declRe = new RegExp(`^\\s*(?:node|step|decision|start|end|gateway\\w*)\\s+${escaped}\\b`, 'i');
    for (let i = 0; i < lines.length; i += 1) {
      if (declRe.test(lines[i])) return i + 1;
    }
    const mentionRe = new RegExp(`\\b${escaped}\\b`, 'i');
    for (let i = 0; i < lines.length; i += 1) {
      if (mentionRe.test(lines[i])) return i + 1;
    }
  }
  return null;
}
