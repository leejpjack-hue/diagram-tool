// DT-COMPARE-14 (#206): local read-only diff and merged overlay builder between
// two typed Flow workflows (Baseline vs Revised). Never mutates board source.
import type { Edge, FlowNode, ParsedDiagram } from '../store/types';
import { parseDiagram } from './parser';
import { plainStepsToDSL, type PlainStepsTrace } from './plainSteps';

export type WorkflowDiffStatus = 'added' | 'removed' | 'modified' | 'unchanged';

export interface WorkflowDiffSummaryItem {
  status: Exclude<WorkflowDiffStatus, 'unchanged'>;
  target: 'node' | 'edge';
  id: string;
  text: string;
}

export interface WorkflowCompareCounts {
  addedNodes: number;
  removedNodes: number;
  modifiedNodes: number;
  addedEdges: number;
  removedEdges: number;
  modifiedEdges: number;
}

export type WorkflowCompareResult =
  | {
      ok: true;
      overlayDiagram: ParsedDiagram;
      nodeStatus: Record<string, WorkflowDiffStatus>;
      edgeStatus: Record<string, WorkflowDiffStatus>;
      counts: WorkflowCompareCounts;
      items: WorkflowDiffSummaryItem[];
      headline: string;
      plainTextSummary: string;
      hasChanges: boolean;
    }
  | { ok: false; error: string };

const flowNodesOf = (d: ParsedDiagram): FlowNode[] => d.nodes.filter((n): n is FlowNode => n.type === 'flow');
const nodeLabel = (n: FlowNode): string => (n.properties.label || n.name || n.id).trim() || n.id;
const nodeRole = (n: FlowNode): string => (n.properties.role ?? '').trim().toLowerCase();
const nodeKind = (n: FlowNode): string => n.properties.nodeType ?? (n.isStart ? 'start' : n.isEnd ? 'end' : 'step');
const nodeNote = (n: FlowNode): string => (n.properties.note ?? '').trim();
const edgeLabel = (e: Edge): string => (e.label ?? '').trim();
const formatEdgeRef = (from: string, to: string, label: string): string =>
  label ? `"${from}" → "${to}" (${label})` : `"${from}" → "${to}"`;

function parseTypedWorkflow(text: string, side: 'Baseline' | 'Revised') {
  const trimmed = text.trim();
  if (!trimmed) return { ok: false as const, error: `${side} typed workflow is empty. Paste or type at least one step.` };
  const trace: PlainStepsTrace = { nodeLines: new Map(), edgeLines: new Map(), loopEdges: new Set(), parallelGroups: [] };
  try {
    const diagram = parseDiagram(plainStepsToDSL(trimmed, { trace }));
    if (diagram.mode !== 'flow' || flowNodesOf(diagram).length === 0) {
      return { ok: false as const, error: `Could not parse any workflow steps from ${side}.` };
    }
    return { ok: true as const, diagram, trace };
  } catch (err) {
    return { ok: false as const, error: `${side} could not be parsed: ${err instanceof Error ? err.message : 'invalid steps'}` };
  }
}

export function compareTypedWorkflows(baselineText: string, revisedText: string): WorkflowCompareResult {
  const baseParsed = parseTypedWorkflow(baselineText, 'Baseline');
  if (!baseParsed.ok) return baseParsed;
  const revParsed = parseTypedWorkflow(revisedText, 'Revised');
  if (!revParsed.ok) return revParsed;

  const baseNodes = flowNodesOf(baseParsed.diagram);
  const revNodes = flowNodesOf(revParsed.diagram);
  const baseById = new Map(baseNodes.map(n => [n.id, n]));
  const baseToOverlayId = new Map<string, string>();
  const matchedBaseIds = new Set<string>();
  const matchedRevIds = new Set<string>();
  const nodeStatus: Record<string, WorkflowDiffStatus> = {};
  const edgeStatus: Record<string, WorkflowDiffStatus> = {};
  const items: WorkflowDiffSummaryItem[] = [];

  for (const rev of revNodes) {
    const base = baseById.get(rev.id);
    if (!base) continue;
    matchedBaseIds.add(base.id);
    matchedRevIds.add(rev.id);
    baseToOverlayId.set(base.id, rev.id);
    const diffs: string[] = [];
    if (nodeLabel(base) !== nodeLabel(rev)) diffs.push(`label: "${nodeLabel(base)}" → "${nodeLabel(rev)}"`);
    if (nodeRole(base) !== nodeRole(rev)) diffs.push(`role: ${nodeRole(base) || 'none'} → ${nodeRole(rev) || 'none'}`);
    if (nodeKind(base) !== nodeKind(rev)) diffs.push(`type: ${nodeKind(base)} → ${nodeKind(rev)}`);
    if (nodeNote(base) !== nodeNote(rev)) diffs.push('note updated');
    if (diffs.length > 0) {
      nodeStatus[rev.id] = 'modified';
      items.push({ status: 'modified', target: 'node', id: rev.id, text: `Modified step: "${nodeLabel(rev)}" (${diffs.join(', ')})` });
    } else {
      nodeStatus[rev.id] = 'unchanged';
    }
  }

  // Pair same-line in-place renames when line counts match.
  if (baselineText.trim().split('\n').length === revisedText.trim().split('\n').length) {
    const groupByLine = (nodes: FlowNode[], trace: PlainStepsTrace) => {
      const map = new Map<number, FlowNode[]>();
      for (const n of nodes) {
        const line = trace.nodeLines.get(n.id);
        if (line !== undefined) map.set(line, [...(map.get(line) ?? []), n]);
      }
      return map;
    };
    const baseByLine = groupByLine(baseNodes.filter(n => !matchedBaseIds.has(n.id)), baseParsed.trace);
    const revByLine = groupByLine(revNodes.filter(n => !matchedRevIds.has(n.id)), revParsed.trace);
    for (const [line, bList] of baseByLine.entries()) {
      const rList = revByLine.get(line);
      if (!rList || bList.length !== 1 || rList.length !== 1) continue;
      const [base, rev] = [bList[0], rList[0]];
      matchedBaseIds.add(base.id);
      matchedRevIds.add(rev.id);
      baseToOverlayId.set(base.id, rev.id);
      nodeStatus[rev.id] = 'modified';
      items.push({ status: 'modified', target: 'node', id: rev.id, text: `Modified step: "${nodeLabel(base)}" → "${nodeLabel(rev)}"` });
    }
  }

  const overlayNodes: FlowNode[] = revNodes.map(n => ({ ...n, properties: { ...n.properties } }));
  const usedIds = new Set(overlayNodes.map(n => n.id));

  for (const rev of revNodes) {
    if (matchedRevIds.has(rev.id)) continue;
    nodeStatus[rev.id] = 'added';
    items.push({ status: 'added', target: 'node', id: rev.id, text: `Added step: "${nodeLabel(rev)}"` });
  }

  for (const base of baseNodes) {
    if (matchedBaseIds.has(base.id)) continue;
    let overlayId = base.id;
    for (let suffix = 2; usedIds.has(overlayId); suffix += 1) overlayId = `${base.id}_removed_${suffix}`;
    usedIds.add(overlayId);
    baseToOverlayId.set(base.id, overlayId);
    overlayNodes.push({ ...base, id: overlayId, properties: { ...base.properties } });
    nodeStatus[overlayId] = 'removed';
    items.push({ status: 'removed', target: 'node', id: overlayId, text: `Removed step: "${nodeLabel(base)}"` });
  }

  const labelById = new Map(overlayNodes.map(n => [n.id, nodeLabel(n)]));
  const mappedBaseEdges = baseParsed.diagram.edges
    .map(edge => ({ edge, from: baseToOverlayId.get(edge.from) ?? edge.from, to: baseToOverlayId.get(edge.to) ?? edge.to, label: edgeLabel(edge) }))
    .filter(e => usedIds.has(e.from) && usedIds.has(e.to));
  const revEdges = revParsed.diagram.edges.filter(e => usedIds.has(e.from) && usedIds.has(e.to));

  const baseBySig = new Map<string, number[]>();
  mappedBaseEdges.forEach((e, idx) => {
    const key = `${e.from}|${e.to}|${e.label.toLowerCase()}`;
    baseBySig.set(key, [...(baseBySig.get(key) ?? []), idx]);
  });

  const claimedBase = new Set<number>();
  const claimedRev = new Set<number>();
  const overlayEdges: Edge[] = [];
  const usedEdgeIds = new Set<string>();
  const claimId = (preferred: string): string => {
    let id = preferred;
    for (let n = 2; usedEdgeIds.has(id); n += 1) id = `${preferred}_${n}`;
    usedEdgeIds.add(id);
    return id;
  };

  revEdges.forEach((edge, idx) => {
    const matchIdx = baseBySig.get(`${edge.from}|${edge.to}|${edgeLabel(edge).toLowerCase()}`)?.find(i => !claimedBase.has(i));
    if (matchIdx === undefined) return;
    claimedBase.add(matchIdx);
    claimedRev.add(idx);
    const id = claimId(edge.id);
    overlayEdges.push({ ...edge, id });
    edgeStatus[id] = 'unchanged';
  });

  revEdges.forEach((edge, idx) => {
    if (claimedRev.has(idx)) return;
    const matchIdx = mappedBaseEdges.findIndex((e, bIdx) => !claimedBase.has(bIdx) && e.from === edge.from && e.to === edge.to);
    const id = claimId(edge.id);
    overlayEdges.push({ ...edge, id });
    const fromLabel = labelById.get(edge.from) ?? edge.from;
    const toLabel = labelById.get(edge.to) ?? edge.to;
    if (matchIdx !== -1) {
      claimedBase.add(matchIdx);
      claimedRev.add(idx);
      edgeStatus[id] = 'modified';
      items.push({
        status: 'modified',
        target: 'edge',
        id,
        text: `Modified arrow: "${fromLabel}" → "${toLabel}" (${mappedBaseEdges[matchIdx].label || 'unlabeled'} → ${edgeLabel(edge) || 'unlabeled'})`,
      });
    } else {
      edgeStatus[id] = 'added';
      items.push({ status: 'added', target: 'edge', id, text: `Added arrow: ${formatEdgeRef(fromLabel, toLabel, edgeLabel(edge))}` });
    }
  });

  mappedBaseEdges.forEach((entry, idx) => {
    if (claimedBase.has(idx)) return;
    const id = claimId(`removed_${entry.edge.id}`);
    overlayEdges.push({ ...entry.edge, id, from: entry.from, to: entry.to });
    edgeStatus[id] = 'removed';
    items.push({
      status: 'removed',
      target: 'edge',
      id,
      text: `Removed arrow: ${formatEdgeRef(labelById.get(entry.from) ?? entry.from, labelById.get(entry.to) ?? entry.to, entry.label)}`,
    });
  });

  const count = (rec: Record<string, WorkflowDiffStatus>, s: WorkflowDiffStatus) => Object.values(rec).filter(v => v === s).length;
  const counts: WorkflowCompareCounts = {
    addedNodes: count(nodeStatus, 'added'),
    removedNodes: count(nodeStatus, 'removed'),
    modifiedNodes: count(nodeStatus, 'modified'),
    addedEdges: count(edgeStatus, 'added'),
    removedEdges: count(edgeStatus, 'removed'),
    modifiedEdges: count(edgeStatus, 'modified'),
  };
  const hasChanges = items.length > 0;
  const headline = hasChanges
    ? `+${counts.addedNodes + counts.addedEdges} added · −${counts.removedNodes + counts.removedEdges} removed · ~${counts.modifiedNodes + counts.modifiedEdges} modified`
    : 'No differences between Baseline and Revised.';

  return {
    ok: true,
    overlayDiagram: { ...revParsed.diagram, nodes: overlayNodes, edges: overlayEdges, pins: {} },
    nodeStatus,
    edgeStatus,
    counts,
    items,
    headline,
    plainTextSummary: hasChanges ? [headline, ...items.map(i => `- ${i.text}`)].join('\n') : headline,
    hasChanges,
  };
}
