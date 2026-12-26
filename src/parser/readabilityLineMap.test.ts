import { describe, expect, it } from 'vitest';
import { parseDiagram } from './parser';
import { plainStepsToDSL } from './plainSteps';
import {
  buildReadabilityLineMap,
  resolveReadabilityDslLine,
  resolveReadabilityLineTarget,
} from './readabilityLineMap';

const DECISION_STEPS = [
  'Model: read the support ticket',
  'Draft a reply — reuse the last 3 tickets',
  'then Send the reply',
  'If it bounces then Retry once else Flag for review',
  'Tool: log the outcome',
].join('\n');

describe('readabilityLineMap (DT-READABLE-FIX-13)', () => {
  it('maps node-overlap warnings to their exact typed line and prefers pinned at: DSL declarations', () => {
    const baseDsl = plainStepsToDSL(DECISION_STEPS, { title: 'Support' });
    const pinnedDsl = `${baseDsl}\nnode retry_once {\n  at: 180, 420\n}\nnode flag_for_review {\n  at: 210, 435\n}\n`;
    const diagram = parseDiagram(pinnedDsl);

    const problem = {
      id: 'node-overlap:retry_once:flag_for_review',
      kind: 'node-overlap' as const,
      tag: 'Nodes' as const,
      message: 'Nodes overlap: "Retry once" and "Flag for review"',
      nodeIds: ['retry_once', 'flag_for_review'],
      edgeIds: [],
    };

    const target = resolveReadabilityLineTarget(problem, DECISION_STEPS, pinnedDsl, diagram);
    expect(target.typedLineIndex).toBe(3); // 0-based line 4: "If it bounces then Retry once else Flag for review"
    expect(target.dslLineNumber).not.toBeNull();
    const dslLines = pinnedDsl.split('\n');
    expect(dslLines[target.dslLineNumber! - 1]).toContain('node retry_once');
    expect(dslLines[target.dslLineNumber!]).toContain('at: 180, 420');
  });

  it('maps arrow-through-node and label collision warnings via edgeIds to the matching typed branch line and DSL arrow line', () => {
    const dsl = plainStepsToDSL(DECISION_STEPS, { title: 'Support' });
    const diagram = parseDiagram(dsl);
    const noEdge = diagram.edges.find(e => e.from === 'it_bounces' && e.to === 'flag_for_review');
    expect(noEdge).toBeDefined();

    const arrowProblem = {
      id: `arrow-through-node:${noEdge!.id}:draft_a_reply`,
      kind: 'arrow-through-node' as const,
      tag: 'Arrow' as const,
      message: 'Arrow through node: "it bounces" → "Flag for review" (No) runs through "Draft a reply"',
      nodeIds: ['draft_a_reply'],
      edgeIds: [noEdge!.id],
    };
    const labelProblem = {
      id: `label-on-node:${noEdge!.id}:retry_once`,
      kind: 'label-on-node' as const,
      tag: 'Label' as const,
      message: 'Label on node: "No" sits on "Retry once"',
      nodeIds: ['retry_once'],
      edgeIds: [noEdge!.id],
    };

    const arrowTarget = resolveReadabilityLineTarget(arrowProblem, DECISION_STEPS, dsl, diagram);
    const labelTarget = resolveReadabilityLineTarget(labelProblem, DECISION_STEPS, dsl, diagram);
    expect(arrowTarget.typedLineIndex).toBe(3);
    expect(labelTarget.typedLineIndex).toBe(3);
    expect(arrowTarget.dslLineNumber).not.toBeNull();
    expect(dsl.split('\n')[arrowTarget.dslLineNumber! - 1]).toContain('it_bounces');
    expect(dsl.split('\n')[arrowTarget.dslLineNumber! - 1]).toContain('flag_for_review');
  });

  it('falls back to DSL lines when stepsText is empty or a node only exists in DSL, and handles invalid inputs safely', () => {
    const dsl = 'diagram: flow\ntitle: "Custom"\nnode extra_a {\n  label: "Extra A"\n}\nnode extra_b {\n  label: "Extra B"\n}\nextra_a -> extra_b\n';
    const diagram = parseDiagram(dsl);
    const problem = {
      id: 'node-overlap:extra_a:extra_b',
      kind: 'node-overlap' as const,
      tag: 'Nodes' as const,
      message: 'Nodes overlap: "Extra A" and "Extra B"',
      nodeIds: ['extra_a', 'extra_b'],
      edgeIds: [],
    };

    const emptyMap = buildReadabilityLineMap('', diagram);
    expect(emptyMap.resolveTypedLine(problem)).toBeNull();
    expect(resolveReadabilityDslLine(problem, dsl, diagram)).toBe(3);
    expect(resolveReadabilityLineTarget(problem, DECISION_STEPS, dsl, diagram)).toEqual({
      typedLineIndex: null,
      dslLineNumber: 3,
    });
    expect(resolveReadabilityLineTarget(problem, '', '', null)).toEqual({
      typedLineIndex: null,
      dslLineNumber: null,
    });
  });
});
