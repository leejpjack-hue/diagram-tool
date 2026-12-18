// DT-AI-CORRECT-05 — one typed line corrects the board.
// Local only: no model call, no network. A suggestion is never applied by itself.
// Nodes and edges that are not listed as changes keep their source text.

import { formatFlowLabel } from '../utils/flowDSL';
import type { Edge, FlowNode, ParsedDiagram } from '../store/types';
import { flowSourceForPlainLabelEdits } from './boardToPlainSteps';
import { parseDiagram } from './parser';
import { plainStepsToDSL, type PlainStepsTrace } from './plainSteps';

export type CorrectionChangeOp = 'added' | 'removed' | 'changed';

export interface CorrectionNodeChange {
  op: CorrectionChangeOp;
  target: 'node';
  /** Board node id. Stable for a changed node; the new id for an added one. */
  id: string;
  /** Label after the fix (the removed label when op is removed). */
  label: string;
  kind: string;
  role: string;
  beforeLabel?: string;
}

export interface CorrectionEdgeChange {
  op: CorrectionChangeOp;
  target: 'edge';
  /** Visible labels after the fix (the removed labels when op is removed). */
  from: string;
  to: string;
  label: string;
  fromId: string;
  toId: string;
  beforeFromId?: string;
  beforeToId?: string;
  beforeLabel?: string;
}

export type CorrectionChange = CorrectionNodeChange | CorrectionEdgeChange;

export interface TypedLineCorrection {
  /** Type steps text with at most the chosen line replaced. */
  stepsText: string;
  dsl: string;
  changes: CorrectionChange[];
  lineIndex: number;
}

interface SnapNode {
  id: string;
  name: string;
  label: string;
  kind: string;
  role: string;
  lineIndex?: number;
  gateway: boolean;
  decision: boolean;
}

interface SnapEdge {
  fromId: string;
  toId: string;
  label: string;
}

/**
 * A suggested replacement for one Type steps line. Nothing here is applied.
 * An obvious, deterministic repair is offered when one is safe (a dropped
 * word such as `Check `, or a missing `else` target). Otherwise the current
 * line is returned for the human to accept or edit.
 */
export function suggestCorrectionLine(
  stepsText: string,
  lineIndex: number,
  context?: { message?: string; diagram?: ParsedDiagram | null },
): string | null {
  const line = stepsText.split('\n')[lineIndex];
  if (line === undefined) return null;
  return obviousLine(line, context?.message, context?.diagram) ?? line;
}

export function formatCorrectionChange(change: CorrectionChange): string {
  if (change.target === 'node') {
    const role = change.role ? change.role : '—';
    const label = change.op === 'changed' && change.beforeLabel && change.beforeLabel !== change.label
      ? `"${change.beforeLabel}" → "${change.label}"`
      : `"${change.label}"`;
    return `${change.op} node ${label} · kind ${change.kind} · role ${role}`;
  }
  const edgeLabel = change.label ? change.label : '—';
  return `${change.op} edge "${change.from}" → "${change.to}" · label ${edgeLabel}`;
}

/**
 * Apply one Type steps line to the board.
 * Other lines of the typed text stay as they are. Source slices for nodes and
 * edges that are not in the changes list stay byte-identical. Returns null
 * when the line cannot be applied without rewriting the rest.
 */
export function applyTypedLineCorrection(input: {
  dsl: string;
  stepsText: string;
  lineIndex: number;
  nextLine: string;
}): TypedLineCorrection | null {
  const nextSteps = replaceStepsLine(input.stepsText, input.lineIndex, input.nextLine);
  if (nextSteps === null) return null;

  const viaLabel = flowSourceForPlainLabelEdits(input.dsl, input.stepsText, nextSteps);
  if (viaLabel) {
    const changes = diffFlowSources(input.dsl, viaLabel);
    if (!changes || !untouchedSlicesMatch(input.dsl, viaLabel, changes)) return null;
    return { dsl: viaLabel, stepsText: nextSteps, changes, lineIndex: input.lineIndex };
  }

  const patched = patchLineOnBoard(input.dsl, nextSteps, input.lineIndex);
  if (!patched) return null;
  if (!untouchedSlicesMatch(input.dsl, patched.dsl, patched.changes)) return null;
  if (nextSteps === input.stepsText && patched.changes.length === 0) return null;
  return {
    dsl: patched.dsl,
    stepsText: nextSteps,
    changes: patched.changes,
    lineIndex: input.lineIndex,
  };
}

/** Source text of one `node` block, or null when that name is not declared. */
export function flowNodeSourceSlice(dsl: string, nodeName: string): string | null {
  const match = nodeBlockAt(dsl, nodeName);
  return match ? match.text : null;
}

/** Source line of one flow edge, or null when that arrow is not written as its own line. */
export function flowEdgeSourceSlice(
  dsl: string,
  fromName: string,
  toName: string,
  label?: string,
): string | null {
  const want = label ?? '';
  for (const line of dsl.split('\n')) {
    const parsed = parseEdgeLine(line);
    if (!parsed) continue;
    if (parsed.from === fromName && parsed.to === toName && (parsed.label ?? '') === want) return line;
  }
  return null;
}

function replaceStepsLine(steps: string, lineIndex: number, nextLine: string): string | null {
  if (nextLine.includes('\n') || nextLine.includes('\r')) return null;
  const lines = steps.split('\n');
  if (lineIndex < 0 || lineIndex >= lines.length) return null;
  if (lines[lineIndex] === nextLine) return steps;
  const copy = lines.slice();
  copy[lineIndex] = nextLine;
  return copy.join('\n');
}

function emptyTrace(): PlainStepsTrace {
  return {
    nodeLines: new Map(),
    edgeLines: new Map(),
    loopEdges: new Set(),
    parallelGroups: [],
  };
}

function flowNodesOf(diagram: ParsedDiagram): FlowNode[] {
  return diagram.nodes.filter((node): node is FlowNode => node.type === 'flow');
}

function nodeKind(node: FlowNode): string {
  const kind = node.properties.nodeType;
  if (kind === 'decision' || kind === 'gatewayexclusive') return 'decision';
  if (kind === 'gatewayparallel') return 'gatewayparallel';
  if (!kind || kind === 'process') return 'step';
  return kind;
}

function nodeLabelOf(node: FlowNode): string {
  return (node.properties.label || node.name || node.id).trim() || node.id;
}

function snapOf(diagram: ParsedDiagram, trace?: PlainStepsTrace): SnapNode[] {
  return flowNodesOf(diagram).map(node => ({
    id: node.id,
    name: node.name,
    label: nodeLabelOf(node),
    kind: nodeKind(node),
    role: node.properties.role ?? '',
    lineIndex: trace?.nodeLines.get(node.id),
    gateway: node.properties.nodeType === 'gatewayparallel',
    decision: node.properties.nodeType === 'decision' || node.properties.nodeType === 'gatewayexclusive',
  }));
}

function edgesOf(diagram: ParsedDiagram): SnapEdge[] {
  const ids = new Set(flowNodesOf(diagram).map(node => node.id));
  return diagram.edges
    .filter(edge => ids.has(edge.from) && ids.has(edge.to))
    .map(edge => ({ fromId: edge.from, toId: edge.to, label: edge.label ?? '' }));
}

function words(label: string): string[] {
  return label.trim().toLowerCase().split(/\s+/).filter(Boolean);
}

function stepLabelOf(line: string): { prefix: string; label: string } {
  const prefix = line.match(/^(?:if|then|else)\s+/i)?.[0] ?? '';
  return { prefix, label: line.slice(prefix.length).trim() };
}

function withStepLabel(line: string, label: string): string {
  return `${stepLabelOf(line).prefix}${label}`;
}

/** `smaller` is every word of `larger`, and `larger` has at least one word more. */
function properWordSubset(smaller: string, larger: string): boolean {
  const small = words(smaller);
  const large = words(larger);
  if (small.length === 0 || small.length >= large.length) return false;
  const set = new Set(large);
  return small.every(word => set.has(word));
}

function boardLabels(diagram: ParsedDiagram | null | undefined): string[] {
  if (!diagram || diagram.mode !== 'flow') return [];
  return diagram.nodes
    .filter((node): node is FlowNode => node.type === 'flow' && node.properties.nodeType !== 'gatewayparallel')
    .map(nodeLabelOf);
}

/**
 * Obvious repairs only. Returns null when the current line should stand.
 * A longer board label that uniquely contains this step's words restores a
 * dropped word (`document` → `Check document`). A missing No-branch message
 * fills in `else <target>` when that clause is not already the line.
 */
function obviousLine(line: string, message: string | undefined, diagram: ParsedDiagram | null | undefined): string | null {
  const { label } = stepLabelOf(line);
  if (label) {
    const longer = boardLabels(diagram).filter(candidate => properWordSubset(label, candidate));
    if (longer.length === 1) return withStepLabel(line, longer[0]);
  }
  const missingNo = message?.match(/Missing No branch: "[^"]*" → "([^"]+)"/);
  if (missingNo) {
    const target = missingNo[1];
    if (line.trim().toLowerCase().endsWith(`else ${target.toLowerCase()}`)) return null;
    if (/\belse\s+/i.test(line)) return line.replace(/\belse\s+.+$/i, `else ${target}`);
    return `${line.trimEnd()} else ${target}`;
  }
  return null;
}

/** One label dropped or gained words of the other ("document" / "Check document"). */
function labelsNear(a: string, b: string): boolean {
  const left = words(a);
  const right = words(b);
  if (left.length === 0 || right.length === 0) return false;
  const rightSet = new Set(right);
  const leftSet = new Set(left);
  const leftInRight = left.every(word => rightSet.has(word));
  const rightInLeft = right.every(word => leftSet.has(word));
  if (leftInRight === rightInLeft) return false;
  return leftInRight || rightInLeft;
}

function labelClass(label: string): string {
  const value = label.trim().toLowerCase();
  if (value === 'yes' || value === 'ok') return 'yes';
  if (value === 'no' || value === 'retry') return 'no';
  if (value === 'loop') return 'loop';
  return value;
}

function labelsCompatible(expected: string, actual: string): boolean {
  if (!expected) return actual === '';
  if (labelClass(expected) === 'yes') return labelClass(actual) === 'yes';
  if (labelClass(expected) === 'no') return labelClass(actual) === 'no';
  if (labelClass(expected) === 'loop') return labelClass(actual) === 'loop';
  return expected.trim().toLowerCase() === actual.trim().toLowerCase();
}

function typeValue(kind: string): string | null {
  if (kind === 'step') return null;
  if (kind === 'decision') return 'decision';
  if (kind === 'gatewayparallel') return 'gatewayparallel';
  return kind;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function nodeBlockAt(dsl: string, nodeName: string): { text: string; index: number } | null {
  const name = escapeRegex(nodeName);
  const blockRe = new RegExp(`node\\s+(?:"${name}"|${name})(?![A-Za-z0-9_])\\s*\\{[^}]*\\}`);
  const match = blockRe.exec(dsl);
  if (!match || match.index === undefined) return null;
  return { text: match[0], index: match.index };
}

function updateNodeBlock(dsl: string, nodeName: string, mutate: (body: string) => string): string | null {
  const name = escapeRegex(nodeName);
  const blockRe = new RegExp(`(node\\s+(?:"${name}"|${name})(?![A-Za-z0-9_])\\s*\\{)([^}]*)(\\})`);
  const match = blockRe.exec(dsl);
  if (!match || match.index === undefined) return null;
  const nextBody = mutate(match[2]);
  if (nextBody === match[2]) return dsl;
  return dsl.slice(0, match.index) + match[1] + nextBody + match[3] + dsl.slice(match.index + match[0].length);
}

function setLabelLine(body: string, label: string): string {
  const line = `label: ${formatFlowLabel(label)}`;
  const labelRe = /^([ \t]*)label:[ \t]*[^\n]*/m;
  if (labelRe.test(body)) {
    return body.replace(labelRe, (_full, indent: string) => `${indent}${line}`);
  }
  return `\n  ${line}${body}`;
}

function setBlockField(body: string, key: 'type' | 'role', value: string | null): string {
  const lineRe = new RegExp(`^([ \\t]*)${key}:[^\\n]*`, 'm');
  if (value === null) {
    if (!lineRe.test(body)) return body;
    return body.replace(new RegExp(`\\n[ \\t]*${key}:[^\\n]*`), '');
  }
  const nextLine = `${key}: ${value}`;
  if (lineRe.test(body)) {
    return body.replace(lineRe, (_full, indent: string) => `${indent}${nextLine}`);
  }
  const labelRe = /^([ \t]*label:[^\n]*\n)/m;
  if (labelRe.test(body)) return body.replace(labelRe, `$1  ${nextLine}\n`);
  return `\n  ${nextLine}${body}`;
}

function parseEdgeLine(line: string): { from: string; to: string; label?: string } | null {
  const match = line.trim().match(
    /^([A-Za-z_][A-Za-z0-9_]*)\s*->\s*(?:\|(?:"([^"]*)"|([^|]*))?\|)?\s*([A-Za-z_][A-Za-z0-9_]*)\s*(?:\{[^}]*\})?\s*$/,
  );
  if (!match) return null;
  const raw = match[2] ?? match[3]?.trim();
  return { from: match[1], to: match[4], label: raw || undefined };
}

function formatEdgeLine(from: string, to: string, label: string): string {
  if (!label) return `${from} -> ${to}`;
  return `${from} ->|${formatFlowLabel(label)}| ${to}`;
}

function appendNodeBlock(dsl: string, node: { id: string; label: string; kind: string; role: string }): string {
  const lines = [`node ${node.id} {`, `  label: ${formatFlowLabel(node.label)}`];
  const type = typeValue(node.kind);
  if (type) lines.push(`  type: ${type}`);
  if (node.role) lines.push(`  role: ${node.role}`);
  lines.push('}', '');
  return `${dsl.replace(/\s*$/, '')}\n\n${lines.join('\n')}`;
}

function coversLabels(connected: string[], needed: string[]): boolean {
  const remaining = [...connected];
  for (const label of needed) {
    const hit = remaining.indexOf(label);
    if (hit === -1) return false;
    remaining.splice(hit, 1);
  }
  return true;
}

function patchLineOnBoard(
  dsl: string,
  nextSteps: string,
  lineIndex: number,
): { dsl: string; changes: CorrectionChange[] } | null {
  const trace = emptyTrace();
  let expectedDiagram: ParsedDiagram;
  let actualDiagram: ParsedDiagram;
  try {
    expectedDiagram = parseDiagram(plainStepsToDSL(nextSteps, { trace }));
    actualDiagram = parseDiagram(dsl);
  } catch {
    return null;
  }
  if (expectedDiagram.mode !== 'flow' || actualDiagram.mode !== 'flow') return null;

  const expected = snapOf(expectedDiagram, trace);
  const actual = snapOf(actualDiagram);
  const expectedById = new Map(expected.map(node => [node.id, node]));
  const actualById = new Map(actual.map(node => [node.id, node]));
  const expectedEdges = edgesOf(expectedDiagram);
  const actualEdges = edgesOf(actualDiagram);

  const match = new Map<string, string>();
  const usedActual = new Set<string>();

  for (const exp of expected) {
    if (exp.gateway) continue;
    const candidates = actual.filter(act => !usedActual.has(act.id) && !act.gateway && act.label === exp.label);
    const chosen = candidates.find(act => act.decision === exp.decision) ?? candidates[0];
    if (!chosen) continue;
    match.set(exp.id, chosen.id);
    usedActual.add(chosen.id);
  }

  // Pair a step on this line with the one board node that dropped or gained
  // its words ("document" / "Check document"). Never pair two leftovers that
  // merely happen to be the only unmatched nodes.
  const nearExpected = expected.filter(node => !node.gateway && !match.has(node.id) && node.lineIndex === lineIndex);
  for (const exp of nearExpected) {
    const candidates = actual.filter(act => !usedActual.has(act.id) && !act.gateway && labelsNear(exp.label, act.label));
    if (candidates.length !== 1) continue;
    match.set(exp.id, candidates[0].id);
    usedActual.add(candidates[0].id);
  }

  const branchLabel = (id: string): string | undefined => {
    const actualId = match.get(id);
    if (actualId) return actualById.get(actualId)?.label;
    return expectedById.get(id)?.label;
  };

  const findGateway = (direction: 'out' | 'in', needed: string[]): SnapNode | undefined =>
    actual.find(candidate => {
      if (usedActual.has(candidate.id) || !candidate.gateway) return false;
      const connected = actualEdges
        .filter(edge => (direction === 'out' ? edge.fromId === candidate.id : edge.toId === candidate.id))
        .map(edge => actualById.get(direction === 'out' ? edge.toId : edge.fromId)?.label)
        .filter((label): label is string => Boolean(label));
      return coversLabels(connected, needed);
    });

  for (const group of trace.parallelGroups) {
    const needed = group.branchIds.map(branchLabel).filter((label): label is string => Boolean(label));
    if (needed.length < 2) continue;
    const fork = findGateway('out', needed);
    if (fork) {
      match.set(group.forkId, fork.id);
      usedActual.add(fork.id);
    }
    if (group.joinId) {
      const join = findGateway('in', needed);
      if (join) {
        match.set(group.joinId, join.id);
        usedActual.add(join.id);
      }
    }
  }

  const usedNames = new Set(actual.map(node => node.name));
  const allocated = new Map<string, string>();
  const alloc = (base: string): string => {
    let name = base || 'step';
    let n = 2;
    while (usedNames.has(name)) {
      name = `${base || 'step'}_${n}`;
      n += 1;
    }
    usedNames.add(name);
    allocated.set(base, name);
    return name;
  };

  const changes: CorrectionChange[] = [];

  for (const exp of expected) {
    if (exp.lineIndex !== lineIndex) continue;
    const actualId = match.get(exp.id);
    if (!actualId) {
      const id = alloc(exp.id);
      changes.push({ op: 'added', target: 'node', id, label: exp.label, kind: exp.kind, role: exp.role });
      continue;
    }
    const act = actualById.get(actualId);
    if (!act) continue;
    if (act.label === exp.label && act.kind === exp.kind && act.role === exp.role) continue;
    changes.push({
      op: 'changed',
      target: 'node',
      id: act.id,
      label: exp.label,
      kind: exp.kind,
      role: exp.role,
      beforeLabel: act.label,
    });
  }

  const resolveId = (expectedId: string): string | null => match.get(expectedId) ?? allocated.get(expectedId) ?? null;

  const onLine = (edge: SnapEdge): boolean => {
    const key = `${edge.fromId}|${edge.toId}|${edge.label}`;
    if (trace.edgeLines.get(key) === lineIndex) return true;
    if (trace.nodeLines.get(edge.fromId) === lineIndex) return true;
    if (trace.nodeLines.get(edge.toId) === lineIndex) return true;
    return false;
  };

  const expectedLineOfActual = (actualId: string): number | undefined => {
    for (const [expectedId, mapped] of match) {
      if (mapped === actualId) return expectedById.get(expectedId)?.lineIndex;
    }
    return undefined;
  };

  const usedActualEdge = new Set<number>();
  const satisfied = new Set<number>();
  expectedEdges.forEach((edge, index) => {
    const fromId = match.get(edge.fromId);
    const toId = match.get(edge.toId);
    if (!fromId || !toId) return;
    const hit = actualEdges.findIndex((actualEdge, edgeIndex) =>
      !usedActualEdge.has(edgeIndex)
      && actualEdge.fromId === fromId
      && actualEdge.toId === toId
      && labelsCompatible(edge.label, actualEdge.label),
    );
    if (hit === -1) return;
    usedActualEdge.add(hit);
    satisfied.add(index);
  });

  const labelOf = (id: string): string => actualById.get(id)?.label ?? expectedById.get(id)?.label ?? id;
  const nameOf = (id: string): string => actualById.get(id)?.name ?? id;

  expectedEdges.forEach((edge, index) => {
    if (satisfied.has(index) || !onLine(edge)) return;
    const fromId = resolveId(edge.fromId);
    const toId = resolveId(edge.toId);
    if (!fromId || !toId) return;
    const fromExisting = match.get(edge.fromId);
    const hit = fromExisting
      ? actualEdges.findIndex((actualEdge, edgeIndex) =>
        !usedActualEdge.has(edgeIndex)
        && actualEdge.fromId === fromExisting
        && labelClass(actualEdge.label) === labelClass(edge.label),
      )
      : -1;
    if (hit >= 0) {
      const actualEdge = actualEdges[hit];
      usedActualEdge.add(hit);
      if (actualEdge.toId === toId && labelsCompatible(edge.label, actualEdge.label)) return;
      changes.push({
        op: 'changed',
        target: 'edge',
        from: labelOf(fromId),
        to: labelOf(toId),
        label: edge.label,
        fromId,
        toId,
        beforeFromId: actualEdge.fromId,
        beforeToId: actualEdge.toId,
        beforeLabel: actualEdge.label,
      });
      return;
    }
    changes.push({
      op: 'added',
      target: 'edge',
      from: labelOf(fromId),
      to: labelOf(toId),
      label: edge.label,
      fromId,
      toId,
    });
  });

  actualEdges.forEach((edge, index) => {
    if (usedActualEdge.has(index)) return;
    // Only an arrow that stays inside this line (a sequential link a parallel
    // split replaces). Arrows into other steps are left for their own lines.
    if (expectedLineOfActual(edge.fromId) !== lineIndex || expectedLineOfActual(edge.toId) !== lineIndex) return;
    changes.push({
      op: 'removed',
      target: 'edge',
      from: labelOf(edge.fromId),
      to: labelOf(edge.toId),
      label: edge.label,
      fromId: edge.fromId,
      toId: edge.toId,
      beforeFromId: edge.fromId,
      beforeToId: edge.toId,
      beforeLabel: edge.label,
    });
  });

  if (changes.length === 0) return { dsl, changes };

  const lines = dsl.split('\n');
  const lineEdits: { index: number; next: string | null }[] = [];
  for (const change of changes) {
    if (change.target !== 'edge' || change.op === 'added') continue;
    const fromName = nameOf(change.beforeFromId ?? change.fromId);
    const toName = nameOf(change.beforeToId ?? change.toId);
    const previous = change.beforeLabel ?? '';
    const index = lines.findIndex(line => {
      const parsed = parseEdgeLine(line);
      return !!parsed && parsed.from === fromName && parsed.to === toName && (parsed.label ?? '') === previous;
    });
    if (index === -1) return null;
    if (change.op === 'removed') {
      lineEdits.push({ index, next: null });
      continue;
    }
    lineEdits.push({
      index,
      next: formatEdgeLine(nameOf(change.fromId), nameOf(change.toId), change.label),
    });
  }
  lineEdits.sort((a, b) => b.index - a.index);
  for (const edit of lineEdits) {
    if (edit.next === null) lines.splice(edit.index, 1);
    else lines[edit.index] = edit.next;
  }

  const addedEdgeLines = changes
    .filter((change): change is CorrectionEdgeChange => change.target === 'edge' && change.op === 'added')
    .map(change => formatEdgeLine(nameOf(change.fromId), nameOf(change.toId), change.label));
  if (addedEdgeLines.length > 0) {
    const insertAt = lines.findIndex(line => /^\s*node\s+/.test(line));
    lines.splice(insertAt === -1 ? lines.length : insertAt, 0, ...addedEdgeLines);
  }

  let next = lines.join('\n');
  for (const change of changes) {
    if (change.target !== 'node' || change.op !== 'changed') continue;
    const act = actualById.get(change.id);
    if (!act) return null;
    const patched = updateNodeBlock(next, act.name, body => {
      let out = body;
      if (act.label !== change.label) out = setLabelLine(out, change.label);
      if (act.kind !== change.kind) out = setBlockField(out, 'type', typeValue(change.kind));
      if (act.role !== change.role) out = setBlockField(out, 'role', change.role || null);
      return out;
    });
    if (patched === null || patched === next) return null;
    next = patched;
  }

  for (const change of changes) {
    if (change.target !== 'node' || change.op !== 'added') continue;
    next = appendNodeBlock(next, change);
  }

  try {
    if (parseDiagram(next).mode !== 'flow') return null;
  } catch {
    return null;
  }

  return { dsl: next, changes };
}

function diffFlowSources(before: string, after: string): CorrectionChange[] | null {
  let previous: ParsedDiagram;
  let next: ParsedDiagram;
  try {
    previous = parseDiagram(before);
    next = parseDiagram(after);
  } catch {
    return null;
  }
  if (previous.mode !== 'flow' || next.mode !== 'flow') return null;
  const beforeNodes = snapOf(previous);
  const afterNodes = snapOf(next);
  const beforeById = new Map(beforeNodes.map(node => [node.id, node]));
  const afterById = new Map(afterNodes.map(node => [node.id, node]));
  const changes: CorrectionChange[] = [];

  for (const node of afterNodes) {
    const prior = beforeById.get(node.id);
    if (!prior) {
      changes.push({ op: 'added', target: 'node', id: node.id, label: node.label, kind: node.kind, role: node.role });
      continue;
    }
    if (prior.label === node.label && prior.kind === node.kind && prior.role === node.role) continue;
    changes.push({
      op: 'changed',
      target: 'node',
      id: node.id,
      label: node.label,
      kind: node.kind,
      role: node.role,
      beforeLabel: prior.label,
    });
  }
  for (const node of beforeNodes) {
    if (afterById.has(node.id)) continue;
    changes.push({ op: 'removed', target: 'node', id: node.id, label: node.label, kind: node.kind, role: node.role });
  }

  const afterEdges = edgesOf(next);
  const beforeEdges = edgesOf(previous);
  const edgeKey = (edge: SnapEdge) => `${edge.fromId}|${edge.toId}|${edge.label}`;
  const afterKeys = new Set(afterEdges.map(edgeKey));
  const beforeKeys = new Set(beforeEdges.map(edgeKey));
  const labelOf = (id: string, nodes: Map<string, SnapNode>) => nodes.get(id)?.label ?? id;

  for (const edge of afterEdges) {
    if (beforeKeys.has(edgeKey(edge))) continue;
    const prior = beforeEdges.find(candidate =>
      candidate.fromId === edge.fromId
      && labelClass(candidate.label) === labelClass(edge.label)
      && !afterKeys.has(edgeKey(candidate)),
    );
    if (prior) {
      changes.push({
        op: 'changed',
        target: 'edge',
        from: labelOf(edge.fromId, afterById),
        to: labelOf(edge.toId, afterById),
        label: edge.label,
        fromId: edge.fromId,
        toId: edge.toId,
        beforeFromId: prior.fromId,
        beforeToId: prior.toId,
        beforeLabel: prior.label,
      });
      continue;
    }
    changes.push({
      op: 'added',
      target: 'edge',
      from: labelOf(edge.fromId, afterById),
      to: labelOf(edge.toId, afterById),
      label: edge.label,
      fromId: edge.fromId,
      toId: edge.toId,
    });
  }
  for (const edge of beforeEdges) {
    if (afterKeys.has(edgeKey(edge))) continue;
    const became = afterEdges.some(candidate =>
      candidate.fromId === edge.fromId
      && labelClass(candidate.label) === labelClass(edge.label)
      && !beforeKeys.has(edgeKey(candidate)),
    );
    if (became) continue;
    changes.push({
      op: 'removed',
      target: 'edge',
      from: labelOf(edge.fromId, beforeById),
      to: labelOf(edge.toId, beforeById),
      label: edge.label,
      fromId: edge.fromId,
      toId: edge.toId,
      beforeFromId: edge.fromId,
      beforeToId: edge.toId,
      beforeLabel: edge.label,
    });
  }
  return changes;
}

function edgeTouched(edge: Edge, changes: CorrectionChange[]): boolean {
  return changes.some(change => {
    if (change.target !== 'edge' || change.op === 'added') return false;
    const fromId = change.beforeFromId ?? change.fromId;
    const toId = change.beforeToId ?? change.toId;
    const label = change.beforeLabel ?? change.label;
    return edge.from === fromId && edge.to === toId && (edge.label ?? '') === label;
  });
}

function untouchedSlicesMatch(before: string, after: string, changes: CorrectionChange[]): boolean {
  let previous: ParsedDiagram;
  try {
    previous = parseDiagram(before);
  } catch {
    return false;
  }
  const touchedNodes = new Set(
    changes.filter((change): change is CorrectionNodeChange => change.target === 'node').map(change => change.id),
  );
  for (const node of flowNodesOf(previous)) {
    if (touchedNodes.has(node.id)) continue;
    if (flowNodeSourceSlice(after, node.name) !== flowNodeSourceSlice(before, node.name)) return false;
  }
  for (const edge of previous.edges) {
    if (edgeTouched(edge, changes)) continue;
    const from = flowNodesOf(previous).find(node => node.id === edge.from);
    const to = flowNodesOf(previous).find(node => node.id === edge.to);
    if (!from || !to) continue;
    const slice = flowEdgeSourceSlice(before, from.name, to.name, edge.label);
    if (slice === null) continue;
    if (flowEdgeSourceSlice(after, from.name, to.name, edge.label) !== slice) return false;
  }
  return true;
}
