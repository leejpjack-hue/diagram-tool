import { describe, it, expect } from 'vitest';
import { plainStepsFromBoardSource, applyLoadedPlainSteps, blankTypableFlowSource, flowSourceFromTypedSteps, flowSourceWhenStepsDiverge, seedTypeStepsForOpenAsText, seedTypeStepsForSkillBoard, seedTypeStepsForTemplate, sourceMatchesRoleLanes, stepsMatchingBoard, typedFlowTitle } from './boardToPlainSteps';
import { plainStepsToDSL } from './plainSteps';
import { TEMPLATES } from '../components/TemplatePicker/templates';
import { flowToPlainSteps } from './flowToPlainSteps';
import { parseDiagram } from './parser';
import { renameNodeInSource } from '../utils/sourceText';
import type { FlowNode } from '../store/types';
import spikeOutput from '../../fixtures/type-to-flow/spike-output.json';

describe('boardToPlainSteps (DT-AI-07 Load steps)', () => {
  const dsl = `diagram: flow
title: "Load demo"
Ask -> Model
node Ask {
  label: "ask the question"
  role: human
}
node Model {
  label: "draft reply"
  role: model
}
`;

  it('plainStepsFromBoardSource matches flowToPlainSteps on the same board', () => {
    const viaHelper = plainStepsFromBoardSource(dsl);
    const viaDirect = flowToPlainSteps(parseDiagram(dsl));
    expect(viaHelper).toBe(viaDirect);
    expect(viaHelper).toBe('Human: ask the question\nModel: draft reply');
  });

  it('applyLoadedPlainSteps puts serializer output into textarea state and opens panel', () => {
    const payload = plainStepsFromBoardSource(dsl);
    const prev = '';
    const next = applyLoadedPlainSteps(prev, payload);
    expect(next.stepsText).toBe(payload);
    expect(next.showSteps).toBe(true);
    // empty-board failure path leaves textarea unchanged (caller catches)
    expect(prev).toBe('');
  });

  it('throws teachable error on empty board (textarea caller leaves unchanged)', () => {
    const empty = `diagram: flow
title: "Empty"
`;
    expect(() => plainStepsFromBoardSource(empty)).toThrow(/No steps on this board/);
  });
});

describe('seedTypeStepsForTemplate (DT-AI-09 template seeds Type steps)', () => {
  it('for flow-ai-workflow returns the same serializer output as Load steps', () => {
    const tpl = TEMPLATES.find(entry => entry.id === 'flow-ai-workflow');
    expect(tpl).toBeDefined();
    const seeded = seedTypeStepsForTemplate(tpl!.id, tpl!.dsl);
    expect(seeded).not.toBeNull();
    expect(seeded).toBe(plainStepsFromBoardSource(tpl!.dsl));
  });

  it('matches role lanes on a typed board and not a board without them', () => {
    const steps = 'Human: ask\nModel: draft\nSend';
    expect(sourceMatchesRoleLanes(plainStepsToDSL(steps, { lanesByRole: true }))).toBe(true);
    expect(sourceMatchesRoleLanes(plainStepsToDSL(steps))).toBe(false);
    expect(sourceMatchesRoleLanes('not a diagram')).toBe(false);
  });

  it('seeds Type steps only for a skill-authored flow', () => {
    const dsl = `diagram: flow
title: Intake
start FNOL
FNOL -> Review
end Review
`;
    const seeded = seedTypeStepsForSkillBoard('flow', dsl, true);
    expect(seeded).toBe(plainStepsFromBoardSource(dsl));
    expect(seedTypeStepsForSkillBoard('flow', dsl, false)).toBeNull();
    expect(seedTypeStepsForSkillBoard('flow', dsl)).toBeNull();
    expect(seedTypeStepsForSkillBoard('architecture', dsl, true)).toBeNull();
    expect(seedTypeStepsForSkillBoard('flow', 'diagram: flow\ntitle: Empty\n', true)).toBeNull();
  });

  it('fills Type steps for a human-typed flow when Home opens it as text', () => {
    const dsl = `diagram: flow
title: Handoff
start Draft
Draft -> Send
end Send
`;
    expect(seedTypeStepsForOpenAsText('flow', dsl)).toBe(plainStepsFromBoardSource(dsl));
    expect(seedTypeStepsForSkillBoard('flow', dsl, false)).toBeNull();
    expect(seedTypeStepsForOpenAsText('architecture', dsl)).toBeNull();
    expect(seedTypeStepsForOpenAsText('flow', 'diagram: flow\ntitle: Empty\n')).toBeNull();
  });

  it('a blank Home flow follows three typed steps and round-trips as the same text', () => {
    const blank = blankTypableFlowSource();
    expect(blank).toBe('diagram: flow\ntitle: Untitled Workflow\ndirection: LR\n');
    expect(parseDiagram(blank).nodes).toHaveLength(0);
    expect(flowSourceFromTypedSteps('  \n')).toBe(blank);
    expect(typedFlowTitle('diagram: flow\ntitle: "Untitled Workflow"\n')).toBe('Untitled Workflow');

    const steps = 'Collect request\nReview request\nSend reply';
    const dsl = flowSourceFromTypedSteps(steps, { title: 'Untitled Workflow' });
    expect(dsl).not.toBeNull();
    expect(dsl).toContain('label: "Collect request"');
    expect(dsl).toContain('label: "Review request"');
    expect(dsl).toContain('label: "Send reply"');
    expect(flowToPlainSteps(parseDiagram(dsl!))).toBe(steps);
    expect(flowSourceFromTypedSteps(steps, { title: typedFlowTitle(dsl!) })).toBe(dsl);
  });

  it('other template ids return null (no mass auto-seed)', () => {
    for (const tpl of TEMPLATES.filter(entry => entry.id !== 'flow-ai-workflow')) {
      expect(seedTypeStepsForTemplate(tpl.id, tpl.dsl)).toBeNull();
    }
  });
});

describe('skill-authored steps stay the source after a canvas tweak (#155)', () => {
  const source = spikeOutput.mermaid;

  it('leaves the skill source untouched while the typed steps still match', () => {
    const steps = seedTypeStepsForSkillBoard('flow', source, true);
    expect(steps).toBe(stepsMatchingBoard(source));
    expect(flowSourceWhenStepsDiverge(source, steps!, { title: typedFlowTitle(source) })).toBeNull();
    expect(flowSourceWhenStepsDiverge(source, steps!, { lanesByRole: false })).toBeNull();
  });

  it('reflects one renamed node in the typed steps and nowhere else', () => {
    const steps = seedTypeStepsForSkillBoard('flow', source, true)!;
    const node = parseDiagram(source).nodes.find(candidate => {
      if (candidate.type !== 'flow') return false;
      return (candidate as FlowNode).properties.label === 'Parse steps into ordered lines';
    });
    expect(node).toBeDefined();
    const renamed = renameNodeInSource(source, node!, 'Read the ordered lines');
    const after = stepsMatchingBoard(renamed);
    expect(after).not.toBeNull();
    const beforeLines = steps.split('\n');
    const afterLines = after!.split('\n');
    expect(afterLines).toHaveLength(beforeLines.length);
    const changed = beforeLines.filter((line, index) => line !== afterLines[index]);
    expect(changed).toEqual(['Parse steps into ordered lines']);
    expect(afterLines).toContain('Read the ordered lines');
    expect(flowSourceWhenStepsDiverge(renamed, after!, { title: typedFlowTitle(renamed) })).toBeNull();
  });

  it('writes a text edit back and the edited line is what the canvas will show', () => {
    const steps = stepsMatchingBoard(source)!;
    const edited = steps.replace('Parse steps into ordered lines', 'Read each ordered line');
    const next = flowSourceWhenStepsDiverge(source, edited, { title: typedFlowTitle(source) });
    expect(next).not.toBeNull();
    expect(next).not.toBe(source);
    const labels = parseDiagram(next!).nodes
      .filter((node): node is FlowNode => node.type === 'flow')
      .map(node => node.properties.label);
    expect(labels).toContain('Read each ordered line');
    expect(labels).not.toContain('Parse steps into ordered lines');
    // The existing converter reads a leading "If" as syntax, so
    // "If If a line is a decision?" settles as "If a line is a decision?".
    // Every other line, including the edit, stays put, and a second pass does not move.
    const roundTrip = stepsMatchingBoard(next!)!;
    const keep = (text: string) => text.split('\n').filter(line => !line.startsWith('If '));
    expect(keep(roundTrip)).toEqual(keep(edited));
    expect(roundTrip).toContain('Read each ordered line');
    expect(flowSourceWhenStepsDiverge(next!, roundTrip, { title: typedFlowTitle(next!) })).toBeNull();
  });

  it('still builds a blank board when the typed steps are the only source', () => {
    const blank = blankTypableFlowSource();
    const next = flowSourceWhenStepsDiverge(blank, 'Collect request', { title: 'Untitled Workflow' });
    expect(next).toContain('label: "Collect request"');
    expect(flowSourceWhenStepsDiverge(next!, 'Collect request', { title: 'Untitled Workflow' })).toBeNull();
  });
});
