import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DSLEditor } from './DSLEditor';
import { useDiagramStore } from '../../store/diagramStore';
import { plainStepsToDSL } from '../../parser/plainSteps';
import { parseDiagram } from '../../parser/parser';

vi.mock('@monaco-editor/react', () => ({ default: () => <div data-testid="monaco-stub" /> }));

const BASELINE = [
  'Human: Ask question',
  'Model: Draft reply',
  'Tool: Legacy audit',
  'Human: Send reply',
].join('\n');

const REVISED = [
  'Human: Ask question',
  'Check: Draft reply',
  'Tool: Search docs',
  'Tool: Escalate review',
  'Human: Send reply',
].join('\n');

function setupFlowBoard(steps = BASELINE) {
  const dsl = plainStepsToDSL(steps, { title: 'Support flow' });
  useDiagramStore.setState({
    dslText: dsl,
    parsedDiagram: parseDiagram(dsl),
    diagramMode: 'flow',
    iconStyle: 'clean',
    error: null,
    sourceWarning: null,
    history: [],
    historyIndex: -1,
    isReadOnlyShared: false,
    typeStepsSeed: null,
    typeStepsFollowsCanvas: false,
    typeStepsHoldUntilEdit: false,
    skillAuthored: false,
    compareOverlay: null,
    readabilityHighlight: null,
    walkThroughStep: null,
    walkThroughStack: [],
  });
  return { dsl, view: render(<DSLEditor />) };
}

const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');

afterEach(() => {
  vi.restoreAllMocks();
  if (originalClipboard) {
    Object.defineProperty(navigator, 'clipboard', originalClipboard);
  }
  useDiagramStore.setState({ compareOverlay: null });
});

describe('DT-COMPARE-14: Workflow Compare mode (#206)', () => {
  it('compares current edits against the last loaded baseline, marks added/removed/modified items, and leaves active workflow untouched on exit', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const { dsl } = setupFlowBoard();
    fireEvent.click(screen.getByTestId('toggle-type-steps'));
    const stepsInput = screen.getByTestId('type-steps-input') as HTMLTextAreaElement;
    fireEvent.change(stepsInput, { target: { value: BASELINE } });
    fireEvent.click(screen.getByTestId('build-steps'));

    // Edit the typed workflow (without building) -> Compare picks up Baseline vs current edits automatically.
    fireEvent.change(stepsInput, { target: { value: REVISED } });
    const dslBefore = useDiagramStore.getState().dslText;
    const stepsBefore = stepsInput.value;

    fireEvent.click(screen.getByTestId('toggle-compare'));
    expect(screen.getByTestId('workflow-compare-panel')).toBeInTheDocument();
    expect((screen.getByTestId('compare-baseline-input') as HTMLTextAreaElement).value).toBe(BASELINE);
    expect((screen.getByTestId('compare-revised-input') as HTMLTextAreaElement).value).toBe(REVISED);

    // Overlay is published to store without mutating dslText or parsedDiagram.
    const overlay = useDiagramStore.getState().compareOverlay;
    expect(overlay).not.toBeNull();
    expect(overlay?.nodeStatus['draft_reply']).toBe('modified');
    expect(overlay?.nodeStatus['legacy_audit']).toBe('removed');
    expect(overlay?.nodeStatus['search_docs']).toBe('added');
    expect(overlay?.nodeStatus['escalate_review']).toBe('added');
    expect(useDiagramStore.getState().dslText).toBe(dslBefore);

    // Plain-text summary lists added, removed, and modified items.
    const items = screen.getAllByTestId('compare-diff-item');
    expect(items.some(i => i.getAttribute('data-diff-status') === 'added')).toBe(true);
    expect(items.some(i => i.getAttribute('data-diff-status') === 'removed')).toBe(true);
    expect(items.some(i => i.getAttribute('data-diff-status') === 'modified')).toBe(true);

    // Copy diff summary copies plain text.
    fireEvent.click(screen.getByTestId('compare-copy-summary'));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0][0]).toContain('Added step: "Search docs"');
    expect(writeText.mock.calls[0][0]).toContain('Removed step: "Legacy audit"');

    // Exiting Compare mode clears the overlay and leaves active workflow & DSL untouched.
    fireEvent.click(screen.getByTestId('exit-compare'));
    expect(screen.queryByTestId('workflow-compare-panel')).not.toBeInTheDocument();
    expect(useDiagramStore.getState().compareOverlay).toBeNull();
    expect(useDiagramStore.getState().dslText).toBe(dslBefore);
    expect(stepsInput.value).toBe(stepsBefore);
    expect(dsl).toContain('legacy_audit');
  });

  it('supports pasting custom Baseline/Revised text and swapping versions cleanly', () => {
    setupFlowBoard();
    fireEvent.click(screen.getByTestId('toggle-compare'));
    const baseInput = screen.getByTestId('compare-baseline-input') as HTMLTextAreaElement;
    const revInput = screen.getByTestId('compare-revised-input') as HTMLTextAreaElement;

    fireEvent.change(baseInput, { target: { value: 'Human: Start\nHuman: Finish' } });
    fireEvent.change(revInput, { target: { value: 'Human: Start\nModel: Check\nHuman: Finish' } });
    expect(screen.getByTestId('compare-diff-headline')).toHaveTextContent(/\+3 added/);

    fireEvent.click(screen.getByTestId('compare-swap'));
    expect(baseInput.value).toBe('Human: Start\nModel: Check\nHuman: Finish');
    expect(revInput.value).toBe('Human: Start\nHuman: Finish');
    expect(useDiagramStore.getState().compareOverlay?.nodeStatus['check']).toBe('removed');
  });
});
