// #158 / #185 / #203 — shipped example workflows. The JSON files are the sealed
// golden fixtures. Home copies each one into a local board. Edits and reset
// write that copy. Nothing in the app writes these files back.

import rawLinear from '../../fixtures/examples/shipped-example-workflow.json' with { type: 'json' };
import rawDecision from '../../fixtures/examples/shipped-example-decision.json' with { type: 'json' };
import rawAiAgentLoop from '../../fixtures/examples/shipped-example-ai-agent-loop.json' with { type: 'json' };

export interface ShippedExampleFixture {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly mode: 'flow';
  readonly dsl: string;
}

function seal(value: {
  id: string;
  title: string;
  description: string;
  mode: string;
  dsl: string;
}): ShippedExampleFixture {
  if (value.mode !== 'flow') {
    throw new Error('The shipped example is a flow workflow.');
  }
  return Object.freeze({
    id: value.id,
    title: value.title,
    description: value.description,
    mode: 'flow',
    dsl: value.dsl,
  });
}

export const SHIPPED_EXAMPLE: ShippedExampleFixture = seal(rawLinear);
export const SHIPPED_DECISION_EXAMPLE: ShippedExampleFixture = seal(rawDecision);
export const SHIPPED_AI_AGENT_LOOP_EXAMPLE: ShippedExampleFixture = seal(rawAiAgentLoop);
export const SHIPPED_EXAMPLES: readonly ShippedExampleFixture[] = Object.freeze([
  SHIPPED_EXAMPLE,
  SHIPPED_DECISION_EXAMPLE,
  SHIPPED_AI_AGENT_LOOP_EXAMPLE,
]);

export function shippedExampleById(templateSourceId?: string): ShippedExampleFixture | undefined {
  if (!templateSourceId) return undefined;
  return SHIPPED_EXAMPLES.find(example => example.id === templateSourceId);
}

export function isShippedExampleBoard(board: {
  templateSourceId?: string;
  skillAuthored?: boolean;
}): boolean {
  return shippedExampleById(board.templateSourceId) != null && board.skillAuthored !== true;
}

/** Fields that put a local copy back to its sealed example. */
export function shippedExampleResetPatch(
  example: ShippedExampleFixture = SHIPPED_EXAMPLE,
): { title: string; description: string; dslText: string } {
  return {
    title: example.title,
    description: example.description,
    dslText: example.dsl,
  };
}
