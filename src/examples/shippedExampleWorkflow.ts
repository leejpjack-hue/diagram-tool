// #158 — one shipped example workflow. The JSON file is the sealed golden
// fixture. Home copies it into a local board. Edits and reset write that
// copy. Nothing in the app writes this file back.

import raw from '../../fixtures/examples/shipped-example-workflow.json' with { type: 'json' };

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

export const SHIPPED_EXAMPLE: ShippedExampleFixture = seal(raw);

export function isShippedExampleBoard(board: {
  templateSourceId?: string;
  skillAuthored?: boolean;
}): boolean {
  return board.templateSourceId === SHIPPED_EXAMPLE.id && board.skillAuthored !== true;
}

/** Fields that put a local copy back to the sealed example. */
export function shippedExampleResetPatch(): { title: string; description: string; dslText: string } {
  return {
    title: SHIPPED_EXAMPLE.title,
    description: SHIPPED_EXAMPLE.description,
    dslText: SHIPPED_EXAMPLE.dsl,
  };
}
