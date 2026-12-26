import { describe, expect, it } from 'vitest';
import { flowStepList } from './flowToPlainSteps';
import { parseDiagram } from './parser';
import { plainStepsToDSL } from './plainSteps';
import { buildStepPlaybackLineMap, playbackDecisionChoices, resolvePlaybackAdvance } from './stepPlayback';

describe('buildStepPlaybackLineMap (DT-MOTION-01)', () => {
  it('maps typed linear, decision, and back-edge steps to exact 0-based typed lines and 1-based DSL lines', () => {
    const typed = [
      '',
      '1. Human: ask a question',
      '2. Model: draft a reply',
      'If reply is accurate',
      'then Human: send reply',
      'else go back to draft a reply',
    ].join('\n');
    const dsl = plainStepsToDSL(typed);
    const diagram = parseDiagram(dsl);
    const steps = flowStepList(diagram);
    const map = buildStepPlaybackLineMap(typed, dsl, diagram);

    const resolved = steps.map((step, i) => map.resolveStep(step, i > 0 ? steps[i - 1] : null));
    expect(resolved.map(r => r.typedLineIndex)).toEqual([1, 2, 3, 4, 5]);
    expect(resolved.map(r => r.typedLineText)).toEqual([
      '1. Human: ask a question',
      '2. Model: draft a reply',
      'If reply is accurate',
      'then Human: send reply',
      'else go back to draft a reply',
    ]);
    for (const r of resolved) {
      expect(r.dslLineNumber).toBeTypeOf('number');
      expect(r.dslLineNumber!).toBeGreaterThan(0);
    }
  });

  it('maps parallel fork steps to their typed line and falls back cleanly on hand-written DSL or non-flow boards', () => {
    const typed = [
      'Human: start task',
      'Tool: search docs and at the same time Tool: search tickets',
      'Model: summarize findings',
    ].join('\n');
    const dsl = plainStepsToDSL(typed);
    const diagram = parseDiagram(dsl);
    const steps = flowStepList(diagram);
    const map = buildStepPlaybackLineMap(typed, dsl, diagram);

    expect(steps.map(step => map.resolveStep(step).typedLineIndex)).toEqual([0, 1, 2]);
    expect(map.resolveStep(steps[1]).typedLineText).toContain('and at the same time');

    const handwrittenMap = buildStepPlaybackLineMap('', dsl, diagram);
    expect(handwrittenMap.resolveStep(steps[0]).typedLineIndex).toBeNull();
    expect(handwrittenMap.resolveStep(steps[0]).dslLineNumber).toBeGreaterThan(0);

    const arch = parseDiagram('diagram: architecture\nservice API {}');
    const archMap = buildStepPlaybackLineMap(typed, 'diagram: architecture\nservice API {}', arch);
    expect(archMap.resolveStep(steps[0])).toEqual({ typedLineIndex: null, typedLineText: null, dslLineNumber: null });
    expect(map.resolveStep(null)).toEqual({ typedLineIndex: null, typedLineText: null, dslLineNumber: null });
  });

  it('DT-MOTION-02: pauses at decisions with typed branch labels, follows chosen branch, and skips parallel fork pauses', () => {
    const branched = [
      'Human: receive ticket',
      'If needs escalation',
      'then Human: page on-call',
      'else Model: draft reply',
      'Tool: send reply',
    ].join('\n');
    const diagram = parseDiagram(plainStepsToDSL(branched));
    const steps = flowStepList(diagram);
    const decisionIdx = steps.findIndex(s => s.line.startsWith('If '));
    const yesIdx = steps.findIndex(s => s.line.includes('page on-call'));
    const noIdx = steps.findIndex(s => s.line.includes('draft reply'));
    const sendIdx = steps.findIndex(s => s.line.includes('send reply'));

    expect(resolvePlaybackAdvance(diagram, steps, 0, false)).toEqual({ action: 'advance', nextIndex: decisionIdx });
    expect(resolvePlaybackAdvance(diagram, steps, decisionIdx, false)).toEqual({ action: 'pause-decision' });
    expect(playbackDecisionChoices(diagram, steps, steps[decisionIdx].id)).toEqual([
      expect.objectContaining({ edgeLabel: 'Yes', targetLabel: 'page on-call', label: 'Yes', index: yesIdx }),
      expect.objectContaining({ edgeLabel: 'No', targetLabel: 'draft reply', label: 'No', index: noIdx }),
    ]);

    // Chosen Yes branch terminates cleanly without jumping sideways into No branch.
    expect(resolvePlaybackAdvance(diagram, steps, yesIdx, true)).toEqual({ action: 'stop' });
    // Chosen No branch follows draft reply -> send reply -> stop.
    expect(resolvePlaybackAdvance(diagram, steps, noIdx, true)).toEqual({ action: 'advance', nextIndex: sendIdx });
    expect(resolvePlaybackAdvance(diagram, steps, sendIdx, true)).toEqual({ action: 'stop' });

    // Custom typed DSL edge labels ("approve" / "reject") are preserved verbatim.
    const custom = parseDiagram(`diagram: flow
Check ->|approve| Ship
Check ->|reject| Refund
node Check { type: decision label: "Check risk" }
node Ship { label: "Ship order" }
node Refund { label: "Issue refund" }`);
    const customSteps = flowStepList(custom);
    expect(playbackDecisionChoices(custom, customSteps, customSteps[0].id)).toEqual([
      expect.objectContaining({ edgeLabel: 'approve', targetLabel: 'Ship order', label: 'approve' }),
      expect.objectContaining({ edgeLabel: 'reject', targetLabel: 'Issue refund', label: 'reject' }),
    ]);

    // Parallel gateway fork advances rather than pausing as a decision.
    const parallel = parseDiagram(plainStepsToDSL('Human: start\nTool: search docs and at the same time Tool: search tickets\nModel: summarize'));
    const parallelSteps = flowStepList(parallel);
    expect(resolvePlaybackAdvance(parallel, parallelSteps, 1, false)).toEqual({ action: 'advance', nextIndex: 2 });
  });
});
