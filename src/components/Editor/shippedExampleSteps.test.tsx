import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DSLEditor } from './DSLEditor';
import { useDiagramStore } from '../../store/diagramStore';
import { parseDiagram } from '../../parser/parser';
import { plainStepsFromBoardSource } from '../../parser/boardToPlainSteps';
import { SHIPPED_EXAMPLE } from '../../examples/shippedExampleWorkflow';

vi.mock('@monaco-editor/react', () => ({
  default: () => <div data-testid="monaco-stub" />,
}));

const FIXTURE_PATH = join(process.cwd(), 'fixtures/examples/shipped-example-workflow.json');
const ORIGINAL_STEPS = 'Receive the request\nReview the request\nSend the refund';
const EDITED_STEPS = 'Count the refund\nReview the request\nSend the refund';

afterEach(() => {
  useDiagramStore.setState({
    dslText: 'diagram: architecture\ntitle: Reset\n',
    parsedDiagram: null,
    diagramMode: 'architecture',
    error: null,
    sourceWarning: null,
    skillAuthored: false,
    typeStepsFollowsCanvas: false,
    typeStepsHoldUntilEdit: false,
    typeStepsSeed: null,
    isReadOnlyShared: false,
  });
});

describe('shipped example text edits a copy (#158)', () => {
  it('keeps the sealed fixture until the person edits the steps', async () => {
    const sealed = readFileSync(FIXTURE_PATH, 'utf8');
    useDiagramStore.setState({
      dslText: SHIPPED_EXAMPLE.dsl,
      parsedDiagram: parseDiagram(SHIPPED_EXAMPLE.dsl),
      diagramMode: 'flow',
      error: null,
      sourceWarning: null,
      skillAuthored: false,
      typeStepsFollowsCanvas: true,
      typeStepsHoldUntilEdit: true,
      isReadOnlyShared: false,
    });
    useDiagramStore.getState().queueTypeStepsSeed(plainStepsFromBoardSource(SHIPPED_EXAMPLE.dsl));

    render(<DSLEditor />);

    const input = await screen.findByTestId('type-steps-input');
    await waitFor(() => {
      expect(input).toHaveValue(ORIGINAL_STEPS);
    });
    await new Promise(resolve => setTimeout(resolve, 250));
    expect(useDiagramStore.getState().dslText).toBe(SHIPPED_EXAMPLE.dsl);
    expect(useDiagramStore.getState().skillAuthored).toBe(false);
    expect(readFileSync(FIXTURE_PATH, 'utf8')).toBe(sealed);

    fireEvent.change(input, { target: { value: EDITED_STEPS } });
    await waitFor(() => {
      expect(useDiagramStore.getState().dslText).toContain('Count the refund');
    });
    expect(useDiagramStore.getState().dslText).not.toBe(SHIPPED_EXAMPLE.dsl);
    expect(SHIPPED_EXAMPLE.dsl).toContain('Receive the request');
    expect(SHIPPED_EXAMPLE.dsl).not.toContain('Count the refund');
    expect(readFileSync(FIXTURE_PATH, 'utf8')).toBe(sealed);
  });
});
