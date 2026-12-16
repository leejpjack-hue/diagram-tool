import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseDiagram } from '../parser/parser';
import { flowStepList } from '../parser/flowToPlainSteps';
import { plainStepsFromBoardSource } from '../parser/boardToPlainSteps';
import {
  SHIPPED_EXAMPLE,
  isShippedExampleBoard,
  shippedExampleResetPatch,
} from './shippedExampleWorkflow';

const FIXTURE_PATH = join(process.cwd(), 'fixtures/examples/shipped-example-workflow.json');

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
