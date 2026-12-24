import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseDiagram } from '../parser/parser';
import { flowStepList } from '../parser/flowToPlainSteps';
import { plainStepsFromBoardSource } from '../parser/boardToPlainSteps';
import { plainStepsToDSL } from '../parser/plainSteps';
import { compareStepsToBoard } from '../parser/designCheck';
import { countNodeOverlaps, layoutFlowDiagram } from '../utils/flowLayout';
import { countEdgeNodeCrossings, countLabelCollisions, routeFlowEdges } from '../utils/flowRouting';
import { analyzeFlowReadabilityFromDiagram } from '../utils/flowReadability';
import {
  SHIPPED_AI_AGENT_LOOP_EXAMPLE,
  SHIPPED_DECISION_EXAMPLE,
  SHIPPED_EXAMPLE,
  SHIPPED_EXAMPLES,
  isShippedExampleBoard,
  shippedExampleById,
  shippedExampleResetPatch,
} from './shippedExampleWorkflow';

const FIXTURE_PATH = join(process.cwd(), 'fixtures/examples/shipped-example-workflow.json');
const DECISION_FIXTURE_PATH = join(process.cwd(), 'fixtures/examples/shipped-example-decision.json');
const AI_AGENT_LOOP_FIXTURE_PATH = join(process.cwd(), 'fixtures/examples/shipped-example-ai-agent-loop.json');

describe('sealed shipped example fixture (#158)', () => {
  it('matches the golden file and stays frozen', () => {
    const file = JSON.parse(readFileSync(FIXTURE_PATH, 'utf8')) as { dsl: string; id: string };
    expect(file.id).toBe(SHIPPED_EXAMPLE.id);
    expect(file.dsl).toBe(SHIPPED_EXAMPLE.dsl);
    expect(Object.isFrozen(SHIPPED_EXAMPLE)).toBe(true);
    expect(() => {
      (SHIPPED_EXAMPLE as { dsl: string }).dsl = 'diagram: flow\ntitle: Changed\n';
    }).toThrow(TypeError);
    expect(SHIPPED_EXAMPLE.dsl).toBe(file.dsl);
    expect(readFileSync(FIXTURE_PATH, 'utf8')).toContain('Receive the request');
  });

  it('is a walkable three-step flow and is not a skill board', () => {
    const parsed = parseDiagram(SHIPPED_EXAMPLE.dsl);
    expect(parsed.mode).toBe('flow');
    expect(flowStepList(parsed).map(step => step.line)).toEqual([
      'Receive the request',
      'Review the request',
      'Send the refund',
    ]);
    expect(plainStepsFromBoardSource(SHIPPED_EXAMPLE.dsl)).toBe(
      'Receive the request\nReview the request\nSend the refund',
    );
    expect(isShippedExampleBoard({ templateSourceId: SHIPPED_EXAMPLE.id })).toBe(true);
    expect(isShippedExampleBoard({ templateSourceId: SHIPPED_EXAMPLE.id, skillAuthored: true })).toBe(false);
    expect(isShippedExampleBoard({ templateSourceId: 'flow-ai-workflow' })).toBe(false);
    expect(JSON.stringify(SHIPPED_EXAMPLE)).not.toContain('skillAuthored');
  });

  it('a reset patch is a copy, so editing the patch leaves the fixture sealed', () => {
    const before = readFileSync(FIXTURE_PATH, 'utf8');
    const patch = shippedExampleResetPatch();
    patch.dslText = 'diagram: flow\ntitle: Edited copy\n\nCount -> Done\n';
    patch.title = 'Edited copy';
    expect(shippedExampleResetPatch().dslText).toBe(SHIPPED_EXAMPLE.dsl);
    expect(shippedExampleResetPatch().title).toBe('Example: Approve a refund');
    expect(readFileSync(FIXTURE_PATH, 'utf8')).toBe(before);
    expect(SHIPPED_EXAMPLE.dsl).toContain('Receive the request');
    expect(SHIPPED_EXAMPLE.dsl).not.toContain('Edited copy');
  });
});

describe('sealed decision-and-else example fixture (#185)', () => {
  const EXPECTED_STEPS = [
    'Human: Receive the ticket',
    'Model: Draft a reply',
    'If Ready to send',
    'then Human: Send the reply',
    'else Flag for review',
  ].join('\n');

  it('registers beside the linear example, matches its golden file, and stays frozen', () => {
    const file = JSON.parse(readFileSync(DECISION_FIXTURE_PATH, 'utf8')) as { dsl: string; id: string };
    expect(file.id).toBe(SHIPPED_DECISION_EXAMPLE.id);
    expect(file.dsl).toBe(SHIPPED_DECISION_EXAMPLE.dsl);
    expect(SHIPPED_DECISION_EXAMPLE.id).not.toBe(SHIPPED_EXAMPLE.id);
    expect(SHIPPED_EXAMPLES).toEqual([SHIPPED_EXAMPLE, SHIPPED_DECISION_EXAMPLE, SHIPPED_AI_AGENT_LOOP_EXAMPLE]);
    expect(Object.isFrozen(SHIPPED_EXAMPLES)).toBe(true);
    expect(Object.isFrozen(SHIPPED_DECISION_EXAMPLE)).toBe(true);
    expect(shippedExampleById(SHIPPED_DECISION_EXAMPLE.id)).toBe(SHIPPED_DECISION_EXAMPLE);
    expect(() => {
      (SHIPPED_DECISION_EXAMPLE as { dsl: string }).dsl = 'diagram: flow\ntitle: Changed\n';
    }).toThrow(TypeError);
    expect(SHIPPED_DECISION_EXAMPLE.dsl).toBe(file.dsl);
  });

  it('contains one decision with Yes/No branches and is not skill-authored', () => {
    const parsed = parseDiagram(SHIPPED_DECISION_EXAMPLE.dsl);
    expect(parsed.mode).toBe('flow');
    const flowNodes = parsed.nodes.filter(node => node.type === 'flow');
    const decisions = flowNodes.filter(node => node.properties.nodeType === 'decision');
    expect(decisions).toHaveLength(1);
    expect(decisions[0].properties.label).toBe('Ready to send');

    const decisionEdges = parsed.edges.filter(edge => edge.from === decisions[0].id);
    expect(decisionEdges.map(edge => edge.label).sort()).toEqual(['No', 'Yes']);

    expect(plainStepsFromBoardSource(SHIPPED_DECISION_EXAMPLE.dsl)).toBe(EXPECTED_STEPS);
    expect(flowStepList(parsed).map(step => step.line)).toEqual(EXPECTED_STEPS.split('\n'));

    expect(isShippedExampleBoard({ templateSourceId: SHIPPED_DECISION_EXAMPLE.id })).toBe(true);
    expect(isShippedExampleBoard({ templateSourceId: SHIPPED_DECISION_EXAMPLE.id, skillAuthored: true })).toBe(false);
    expect(JSON.stringify(SHIPPED_DECISION_EXAMPLE)).not.toContain('skillAuthored');
  });

  it('round-trips Build board -> Copy as steps and passes Design check with matches', () => {
    const steps = plainStepsFromBoardSource(SHIPPED_DECISION_EXAMPLE.dsl);
    const initialParsed = parseDiagram(SHIPPED_DECISION_EXAMPLE.dsl);
    expect(compareStepsToBoard(steps, initialParsed)).toEqual({
      matches: true,
      summary: 'Matches your steps',
      rows: [],
    });

    const rebuiltDsl = plainStepsToDSL(steps, { title: 'Review a draft reply' });
    expect(plainStepsFromBoardSource(rebuiltDsl)).toBe(steps);
    expect(compareStepsToBoard(steps, parseDiagram(rebuiltDsl))).toEqual({
      matches: true,
      summary: 'Matches your steps',
      rows: [],
    });

    // Single-line `If … then … else …` builds the same decision and branches and also matches.
    const singleLine = [
      'Human: Receive the ticket',
      'Model: Draft a reply',
      'If Ready to send then Human: Send the reply else Flag for review',
    ].join('\n');
    expect(plainStepsFromBoardSource(plainStepsToDSL(singleLine, { title: 'Review a draft reply' }))).toBe(steps);
    expect(compareStepsToBoard(singleLine, initialParsed)).toEqual({
      matches: true,
      summary: 'Matches your steps',
      rows: [],
    });
  });

  it('lays out and routes cleanly with zero overlaps, crossings, or label collisions', () => {
    const parsed = parseDiagram(SHIPPED_DECISION_EXAMPLE.dsl);
    const flowNodes = parsed.nodes
      .filter(node => node.type === 'flow')
      .map(node => ({
        id: node.id,
        type: node.properties.nodeType ?? 'flow',
        label: node.properties.label ?? node.name,
        role: node.properties.role,
      }));
    const layout = layoutFlowDiagram(flowNodes, parsed.edges, { direction: 'TB' });
    const boxes = [...layout.boxes.values()];
    expect(countNodeOverlaps(boxes)).toBe(0);
    const yesBox = layout.boxes.get('send_the_reply');
    const noBox = layout.boxes.get('flag_for_review');
    expect(yesBox && noBox).toBeTruthy();
    expect(yesBox!.x).not.toBe(noBox!.x);
    expect(yesBox!.y).toBe(noBox!.y);

    const routeInputs = parsed.edges.map((edge, index) => ({
      id: `edge-${index}`,
      from: edge.from,
      to: edge.to,
      label: edge.label,
    }));
    const routed = [...routeFlowEdges(routeInputs, boxes, { direction: 'TB' }).values()];
    expect(countEdgeNodeCrossings(routed, boxes)).toBe(0);
    expect(countLabelCollisions(routed, boxes)).toBe(0);
  });

  it('returns an isolated reset patch that leaves the sealed fixture untouched', () => {
    const before = readFileSync(DECISION_FIXTURE_PATH, 'utf8');
    const patch = shippedExampleResetPatch(SHIPPED_DECISION_EXAMPLE);
    patch.dslText = 'diagram: flow\ntitle: Mutated\n\nA -> B\n';
    patch.title = 'Mutated';
    expect(shippedExampleResetPatch(SHIPPED_DECISION_EXAMPLE).dslText).toBe(SHIPPED_DECISION_EXAMPLE.dsl);
    expect(shippedExampleResetPatch(SHIPPED_DECISION_EXAMPLE).title).toBe('Example: Review a draft reply');
    expect(readFileSync(DECISION_FIXTURE_PATH, 'utf8')).toBe(before);
  });
});

describe('sealed AI Agent Loop example fixture (#203)', () => {
  const EXPECTED_STEPS = [
    'Human: User request',
    'Model: Planner',
    'Tool: Tool call',
    'If Check: Verifier',
    'then Return the result',
    'else Use fallback',
    'If Retry',
    'then go back to Planner',
    'else Done',
  ].join('\n');

  it('registers beside the existing examples, matches its golden file, and stays frozen', () => {
    const file = JSON.parse(readFileSync(AI_AGENT_LOOP_FIXTURE_PATH, 'utf8')) as { dsl: string; id: string; title: string };
    expect(file.id).toBe(SHIPPED_AI_AGENT_LOOP_EXAMPLE.id);
    expect(file.title).toBe('AI Agent Loop');
    expect(file.dsl).toBe(SHIPPED_AI_AGENT_LOOP_EXAMPLE.dsl);
    expect(SHIPPED_AI_AGENT_LOOP_EXAMPLE.id).not.toBe(SHIPPED_EXAMPLE.id);
    expect(SHIPPED_AI_AGENT_LOOP_EXAMPLE.id).not.toBe(SHIPPED_DECISION_EXAMPLE.id);
    expect(SHIPPED_EXAMPLES).toEqual([SHIPPED_EXAMPLE, SHIPPED_DECISION_EXAMPLE, SHIPPED_AI_AGENT_LOOP_EXAMPLE]);
    expect(Object.isFrozen(SHIPPED_AI_AGENT_LOOP_EXAMPLE)).toBe(true);
    expect(shippedExampleById(SHIPPED_AI_AGENT_LOOP_EXAMPLE.id)).toBe(SHIPPED_AI_AGENT_LOOP_EXAMPLE);
    expect(() => {
      (SHIPPED_AI_AGENT_LOOP_EXAMPLE as { dsl: string }).dsl = 'diagram: flow\ntitle: Changed\n';
    }).toThrow(TypeError);
    expect(SHIPPED_AI_AGENT_LOOP_EXAMPLE.dsl).toBe(file.dsl);
    expect(plainStepsToDSL(EXPECTED_STEPS, { title: 'AI Agent Loop' })).toBe(SHIPPED_AI_AGENT_LOOP_EXAMPLE.dsl);
  });

  it('is a typable user request → planner → tool call → verifier loop with retry and fallback', () => {
    const parsed = parseDiagram(SHIPPED_AI_AGENT_LOOP_EXAMPLE.dsl);
    expect(parsed.mode).toBe('flow');
    const flowNodes = parsed.nodes.filter(node => node.type === 'flow');
    expect(flowNodes.map(node => node.properties.label)).toEqual([
      'User request',
      'Planner',
      'Tool call',
      'Verifier',
      'Return the result',
      'Use fallback',
      'Retry',
      'Done',
    ]);
    expect(flowNodes.find(node => node.properties.label === 'Verifier')?.properties.nodeType).toBe('decision');
    expect(flowNodes.find(node => node.properties.label === 'Retry')?.properties.nodeType).toBe('decision');
    expect(plainStepsFromBoardSource(SHIPPED_AI_AGENT_LOOP_EXAMPLE.dsl)).toBe(EXPECTED_STEPS);
    expect(flowStepList(parsed).map(step => step.line)).toEqual(EXPECTED_STEPS.split('\n'));
    expect(isShippedExampleBoard({ templateSourceId: SHIPPED_AI_AGENT_LOOP_EXAMPLE.id })).toBe(true);
    expect(isShippedExampleBoard({ templateSourceId: SHIPPED_AI_AGENT_LOOP_EXAMPLE.id, skillAuthored: true })).toBe(false);
    expect(JSON.stringify(SHIPPED_AI_AGENT_LOOP_EXAMPLE)).not.toContain('skillAuthored');
  });

  it('round-trips Build board and passes Design check with matches', () => {
    const steps = plainStepsFromBoardSource(SHIPPED_AI_AGENT_LOOP_EXAMPLE.dsl);
    const initialParsed = parseDiagram(SHIPPED_AI_AGENT_LOOP_EXAMPLE.dsl);
    expect(compareStepsToBoard(steps, initialParsed)).toEqual({
      matches: true,
      summary: 'Matches your steps',
      rows: [],
    });
    const rebuiltDsl = plainStepsToDSL(steps, { title: 'AI Agent Loop' });
    expect(rebuiltDsl).toBe(SHIPPED_AI_AGENT_LOOP_EXAMPLE.dsl);
    expect(compareStepsToBoard(steps, parseDiagram(rebuiltDsl))).toEqual({
      matches: true,
      summary: 'Matches your steps',
      rows: [],
    });
  });

  it('lays out and routes cleanly with zero overlaps, crossings, or label collisions', () => {
    const parsed = parseDiagram(SHIPPED_AI_AGENT_LOOP_EXAMPLE.dsl);
    const flowNodes = parsed.nodes
      .filter(node => node.type === 'flow')
      .map(node => ({
        id: node.id,
        type: node.properties.nodeType ?? 'flow',
        label: node.properties.label ?? node.name,
        role: node.properties.role,
      }));
    const layout = layoutFlowDiagram(flowNodes, parsed.edges, { direction: 'TB' });
    const boxes = [...layout.boxes.values()];
    expect(countNodeOverlaps(boxes)).toBe(0);
    const routeInputs = parsed.edges.map((edge, index) => ({
      id: `edge-${index}`,
      from: edge.from,
      to: edge.to,
      label: edge.label,
    }));
    const routed = [...routeFlowEdges(routeInputs, boxes, { direction: 'TB' }).values()];
    expect(countEdgeNodeCrossings(routed, boxes)).toBe(0);
    expect(countLabelCollisions(routed, boxes)).toBe(0);
    expect(analyzeFlowReadabilityFromDiagram(parsed, 'clean')).toEqual({
      readable: true,
      summary: 'Readable: no overlaps',
      problems: [],
    });
  });

  it('keeps unedited node positions when one step is renamed', () => {
    const edited = EXPECTED_STEPS.replace('else Done', 'else Finish');
    const before = parseDiagram(SHIPPED_AI_AGENT_LOOP_EXAMPLE.dsl);
    const after = parseDiagram(plainStepsToDSL(edited, { title: 'AI Agent Loop' }));
    const layoutOf = (parsed: typeof before) => layoutFlowDiagram(
      parsed.nodes.filter(node => node.type === 'flow').map(node => ({
        id: node.id,
        type: node.properties.nodeType ?? 'flow',
        label: node.properties.label ?? node.name,
        role: node.properties.role,
      })),
      parsed.edges,
      { direction: 'TB' },
    );
    const beforeLayout = layoutOf(before);
    const afterLayout = layoutOf(after);
    for (const id of ['user_request', 'planner', 'tool_call', 'verifier', 'return_the_result', 'use_fallback', 'retry']) {
      expect(afterLayout.boxes.get(id)).toEqual(beforeLayout.boxes.get(id));
    }
    expect(afterLayout.boxes.get('finish')).toBeTruthy();
    expect(compareStepsToBoard(edited, after)?.matches).toBe(true);
    expect(analyzeFlowReadabilityFromDiagram(after, 'clean')?.readable).toBe(true);
  });

  it('returns an isolated reset patch that leaves the sealed fixture untouched', () => {
    const before = readFileSync(AI_AGENT_LOOP_FIXTURE_PATH, 'utf8');
    const patch = shippedExampleResetPatch(SHIPPED_AI_AGENT_LOOP_EXAMPLE);
    patch.dslText = 'diagram: flow\ntitle: Mutated\n\nA -> B\n';
    patch.title = 'Mutated';
    expect(shippedExampleResetPatch(SHIPPED_AI_AGENT_LOOP_EXAMPLE).dslText).toBe(SHIPPED_AI_AGENT_LOOP_EXAMPLE.dsl);
    expect(shippedExampleResetPatch(SHIPPED_AI_AGENT_LOOP_EXAMPLE).title).toBe('AI Agent Loop');
    expect(readFileSync(AI_AGENT_LOOP_FIXTURE_PATH, 'utf8')).toBe(before);
  });
});
