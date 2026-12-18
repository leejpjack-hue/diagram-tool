import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DSLEditor } from './DSLEditor';
import { useDiagramStore } from '../../store/diagramStore';
import { parseDiagram } from '../../parser/parser';
import { plainStepsFromBoardSource } from '../../parser/boardToPlainSteps';
import { SHIPPED_DECISION_EXAMPLE, SHIPPED_EXAMPLE } from '../../examples/shippedExampleWorkflow';

vi.mock('@monaco-editor/react', () => ({
  default: () => <div data-testid="monaco-stub" />,
}));

const FIXTURE_PATH = join(process.cwd(), 'fixtures/examples/shipped-example-workflow.json');
const DECISION_FIXTURE_PATH = join(process.cwd(), 'fixtures/examples/shipped-example-decision.json');
const ORIGINAL_STEPS = 'Receive the request\nReview the request\nSend the refund';
const EDITED_STEPS = 'Count the refund\nReview the request\nSend the refund';
const DECISION_ORIGINAL_STEPS = plainStepsFromBoardSource(SHIPPED_DECISION_EXAMPLE.dsl);
const DECISION_EDITED_STEPS = DECISION_ORIGINAL_STEPS.replace('else Flag for review', 'else Escalate to manager');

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
    history: [],
    historyIndex: -1,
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

describe('second shipped example edits, Design check, and typed undo (#185)', () => {
  it('supports Build board + Design check + typed undo/redo without mutating the sealed fixture', async () => {
    const sealed = readFileSync(DECISION_FIXTURE_PATH, 'utf8');
    useDiagramStore.setState({
      dslText: 'diagram: architecture\ntitle: Reset\n',
      parsedDiagram: null,
      diagramMode: 'architecture',
      error: null,
      sourceWarning: null,
      skillAuthored: false,
      typeStepsFollowsCanvas: true,
      typeStepsHoldUntilEdit: true,
      isReadOnlyShared: false,
      history: [],
      historyIndex: -1,
    });
    useDiagramStore.getState().setDslText(SHIPPED_DECISION_EXAMPLE.dsl);
    useDiagramStore.getState().setDiagramMode('flow');
    useDiagramStore.getState().setParsedDiagram(parseDiagram(SHIPPED_DECISION_EXAMPLE.dsl));
    useDiagramStore.getState().queueTypeStepsSeed(DECISION_ORIGINAL_STEPS);

    render(<DSLEditor />);

    const input = await screen.findByTestId('type-steps-input');
    await waitFor(() => {
      expect(input).toHaveValue(DECISION_ORIGINAL_STEPS);
    });
    await new Promise(resolve => setTimeout(resolve, 250));
    expect(useDiagramStore.getState().dslText).toBe(SHIPPED_DECISION_EXAMPLE.dsl);

    // Build board -> Design check shows "Matches your steps".
    fireEvent.click(screen.getByTestId('build-steps'));
    expect(screen.getByTestId('design-check-status')).toHaveTextContent('Matches your steps');
    expect(screen.queryAllByTestId('design-check-row')).toHaveLength(0);

    // Edit one step on the local copy.
    fireEvent.change(input, { target: { value: DECISION_EDITED_STEPS } });
    await waitFor(() => {
      expect(useDiagramStore.getState().dslText).toContain('Escalate to manager');
    });
    expect(useDiagramStore.getState().dslText).not.toContain('Flag for review');

    // Typed undo restores both DSL and Type steps textarea.
    act(() => {
      useDiagramStore.getState().undo();
    });
    await waitFor(() => {
      expect(input).toHaveValue(DECISION_ORIGINAL_STEPS);
    });
    expect(useDiagramStore.getState().dslText).toContain('Flag for review');
    expect(useDiagramStore.getState().dslText).not.toContain('Escalate to manager');

    // Redo re-applies the typed edit.
    act(() => {
      useDiagramStore.getState().redo();
    });
    await waitFor(() => {
      expect(input).toHaveValue(DECISION_EDITED_STEPS);
    });
    expect(useDiagramStore.getState().dslText).toContain('Escalate to manager');

    // Golden fixture stays sealed.
    expect(SHIPPED_DECISION_EXAMPLE.dsl).toContain('Flag for review');
    expect(SHIPPED_DECISION_EXAMPLE.dsl).not.toContain('Escalate to manager');
    expect(readFileSync(DECISION_FIXTURE_PATH, 'utf8')).toBe(sealed);
  });
});
