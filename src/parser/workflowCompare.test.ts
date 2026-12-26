import { describe, expect, it } from 'vitest';
import { compareTypedWorkflows } from './workflowCompare';

const BASELINE = [
  'Human: Ask question',
  'Model: Draft reply',
  'Tool: Send email',
  'If it bounces then Retry once else Log ticket',
].join('\n');

describe('compareTypedWorkflows (DT-COMPARE-14, #206)', () => {
  it('reports no differences when Baseline and Revised match', () => {
    const result = compareTypedWorkflows(BASELINE, `${BASELINE}\n`);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.hasChanges).toBe(false);
    expect(result.items).toEqual([]);
    expect(result.headline).toBe('No differences between Baseline and Revised.');
    expect(result.plainTextSummary).toBe('No differences between Baseline and Revised.');
    expect(Object.values(result.nodeStatus).every(s => s === 'unchanged')).toBe(true);
    expect(Object.values(result.edgeStatus).every(s => s === 'unchanged')).toBe(true);
  });

  it('detects added, removed, modified, and rerouted steps and edges in a merged overlay diagram', () => {
    const baseline = [
      'Human: Ask question',
      'Model: Draft reply',
      'Tool: Legacy audit',
      'Human: Send reply',
    ].join('\n');

    const revised = [
      'Human: Ask question — include order id',
      'Check: Draft reply',
      'Tool: Search docs',
      'Human: Send reply',
    ].join('\n');

    // Equal line count with note change on line 1, role change on line 2,
    // and line 3 renamed (`Legacy audit` -> `Search docs` -> modified).
    const sameLen = compareTypedWorkflows(baseline, revised);
    expect(sameLen.ok).toBe(true);
    if (!sameLen.ok) return;
    expect(sameLen.hasChanges).toBe(true);
    expect(sameLen.nodeStatus['ask_question']).toBe('modified');
    expect(sameLen.nodeStatus['draft_reply']).toBe('modified');
    expect(sameLen.items.some(i => i.status === 'modified' && i.text.includes('note updated'))).toBe(true);
    expect(sameLen.items.some(i => i.status === 'modified' && i.text.includes('role: model → check'))).toBe(true);
    expect(sameLen.items.some(i => i.status === 'modified' && i.text.includes('"Legacy audit" → "Search docs"'))).toBe(true);

    // Different line count with a removed step, an added step, and rerouted arrows.
    const expanded = [
      'Human: Ask question',
      'Model: Draft reply',
      'Tool: Search docs',
      'Check: Policy check',
      'Human: Send reply',
    ].join('\n');
    const diff = compareTypedWorkflows(baseline, expanded);
    expect(diff.ok).toBe(true);
    if (!diff.ok) return;
    expect(diff.counts.addedNodes).toBe(2);
    expect(diff.counts.removedNodes).toBe(1);
    expect(diff.counts.addedEdges).toBeGreaterThanOrEqual(2);
    expect(diff.counts.removedEdges).toBeGreaterThanOrEqual(1);
    expect(diff.nodeStatus['legacy_audit']).toBe('removed');
    expect(diff.nodeStatus['search_docs']).toBe('added');
    expect(diff.nodeStatus['policy_check']).toBe('added');
    // Merged overlay includes both removed baseline nodes and newly added revised nodes.
    const overlayNodeIds = diff.overlayDiagram.nodes.map(n => n.id);
    expect(overlayNodeIds).toEqual(expect.arrayContaining(['legacy_audit', 'search_docs', 'policy_check']));
    expect(diff.plainTextSummary).toContain('Added step: "Search docs"');
    expect(diff.plainTextSummary).toContain('Removed step: "Legacy audit"');
  });

  it('returns an honest error without throwing when either side is empty', () => {
    const emptyBase = compareTypedWorkflows('   ', BASELINE);
    expect(emptyBase.ok).toBe(false);
    if (!emptyBase.ok) expect(emptyBase.error).toContain('Baseline');

    const emptyRev = compareTypedWorkflows(BASELINE, '');
    expect(emptyRev.ok).toBe(false);
    if (!emptyRev.ok) expect(emptyRev.error).toContain('Revised');
  });
});
