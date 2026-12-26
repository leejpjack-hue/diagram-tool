import { describe, expect, it } from 'vitest';
import { flowStepList } from './flowToPlainSteps';
import { parseDiagram } from './parser';
import { plainStepsToDSL } from './plainSteps';
import { buildStepPlaybackLineMap } from './stepPlayback';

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
});
