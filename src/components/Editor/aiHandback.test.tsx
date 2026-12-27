import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DSLEditor } from './DSLEditor';
import { useDiagramStore } from '../../store/diagramStore';
import { plainStepsToDSL } from '../../parser/plainSteps';
import { plainSequenceToMermaid } from '../../parser/plainSequence';
import { parseDiagram } from '../../parser/parser';

vi.mock('@monaco-editor/react', () => ({ default: () => <div data-testid="monaco-stub" /> }));

const FLOW_STEPS = [
  'Human: Ask question',
  'Model: Draft reply',
  'Tool: Send reply',
].join('\n');

const SEQUENCE_MESSAGES = [
  'User asks Agent: plan my trip',
  'Agent calls Search tool: flights',
  'Search tool replies Agent: 3 options',
  'Agent tells User: book it',
].join('\n');

function setupFlow(dsl = plainStepsToDSL(FLOW_STEPS, { title: 'Support flow' })) {
  useDiagramStore.setState({
    dslText: dsl,
    parsedDiagram: parseDiagram(dsl),
    diagramMode: 'flow',
    error: null,
    sourceWarning: null,
    history: [],
    historyIndex: -1,
    isReadOnlyShared: false,
    typeStepsSeed: null,
    typeStepsFollowsCanvas: false,
    typeStepsHoldUntilEdit: false,
    skillAuthored: false,
  });
  return render(<DSLEditor />);
}

function setupSequence(dsl = plainSequenceToMermaid(SEQUENCE_MESSAGES, { title: 'Trip' })) {
  useDiagramStore.setState({
    dslText: dsl,
    parsedDiagram: null,
    diagramMode: 'sequence',
    error: null,
    sourceWarning: null,
    history: [],
    historyIndex: -1,
    isReadOnlyShared: false,
  });
  return render(<DSLEditor />);
}

const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');

afterEach(() => {
  vi.restoreAllMocks();
  if (originalClipboard) {
    Object.defineProperty(navigator, 'clipboard', originalClipboard);
  }
  localStorage.removeItem('diagram-tool-type-messages-preview-open');
});

describe('DT-DIFF-EXPORT-12: Copy for AI markdown handback (#204)', () => {
  it('copies Flow workflow with "No local edits" initially, then includes edits, Changes fixes, and remaining flags', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    setupFlow();
    fireEvent.click(screen.getByTestId('toggle-type-steps'));
    const input = screen.getByTestId('type-steps-input');
    fireEvent.change(input, { target: { value: FLOW_STEPS } });
    fireEvent.click(screen.getByTestId('build-steps'));

    // 1. No edits made yet → states "No local edits", no remaining flags section.
    fetchSpy.mockClear();
    fireEvent.click(screen.getByTestId('copy-for-ai'));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const initialMd = writeText.mock.calls[0][0] as string;
    expect(initialMd.split('\n')[0]).toBe('Update the workflow using the version below (0 changes).');
    expect(initialMd.indexOf('## Human edits')).toBeLessThan(initialMd.indexOf('## Current workflow (Flow)'));
    expect(initialMd).toContain('## Current workflow (Flow)');
    expect(initialMd).toContain(FLOW_STEPS);
    expect(initialMd).toContain('## Human edits\n\nNo local edits');
    expect(initialMd).not.toContain('## Remaining Design-check flags');
    expect(await screen.findByText('Copied workflow for AI (no local edits).')).toBeInTheDocument();
    expect(screen.getByTestId('editor-copy-status')).toHaveTextContent('Copied for AI (0 changes)');

    // 2. Drift the board on two steps, apply Fix as text on line 2, and copy from Changes panel.
    const drifted = useDiagramStore
      .getState()
      .dslText.replace('label: "Draft reply"', 'label: "Old draft"')
      .replace('label: "Send reply"', 'label: "Deliver message"');
    act(() => {
      useDiagramStore.setState({ dslText: drifted, parsedDiagram: parseDiagram(drifted) });
    });

    const fixButtons = screen.getAllByTestId('design-check-fix');
    fireEvent.click(fixButtons[0]);
    fireEvent.change(screen.getByTestId('correction-suggestion'), {
      target: { value: 'Model: Draft final reply' },
    });
    fireEvent.click(screen.getByTestId('correction-apply'));

    const changesCopyBtn = screen.getByTestId('changes-copy-for-ai');
    expect(changesCopyBtn).toHaveTextContent('Copy for AI');
    fireEvent.click(changesCopyBtn);
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));

    const editedMd = writeText.mock.calls[1][0] as string;
    const flowBulletCount = editedMd
      .split('## Current workflow')[0]
      .split('\n')
      .filter(line => line.startsWith('- ')).length;
    expect(flowBulletCount).toBe(3);
    expect(editedMd.split('\n')[0]).toBe(`Update the workflow with the ${flowBulletCount} changes listed below.`);
    expect(editedMd.indexOf('## Human edits')).toBeLessThan(editedMd.indexOf('## Current workflow (Flow)'));
    expect(editedMd).toContain('## Current workflow (Flow)');
    expect(editedMd).toContain('Model: Draft final reply');
    expect(editedMd).toContain('## Human edits');
    expect(editedMd).toContain('- Line 2: "Model: Draft reply" → "Model: Draft final reply"');
    expect(editedMd).toContain('## Remaining Design-check flags');
    expect(editedMd).toContain('Send reply');
    expect(await screen.findByText('Copied workflow and change list for AI.')).toBeInTheDocument();
    expect(screen.getByTestId('editor-copy-status')).toHaveTextContent(`Copied for AI (${flowBulletCount} changes)`);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('works on Sequence boards from both toolbar and Changes panel and reports clipboard failure honestly', async () => {
    const writeText = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('denied'));
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    setupSequence();
    fireEvent.click(screen.getByTestId('toggle-type-messages'));

    // 1. Freshly loaded Sequence board → "No local edits".
    fireEvent.click(screen.getByTestId('copy-for-ai'));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const initialMd = writeText.mock.calls[0][0] as string;
    expect(initialMd.split('\n')[0]).toBe('Update the workflow using the version below (0 changes).');
    expect(initialMd).toContain('## Current workflow (Sequence)');
    expect(initialMd).toContain('User asks Agent: plan my trip');
    expect(initialMd).toContain('No local edits');

    // 2. Drift two messages, fix the first via Fix as text, and copy from Sequence Changes panel.
    const drifted = useDiagramStore
      .getState()
      .dslText.replace('User->>Agent: plan my trip', 'User->>Agent: book my hotel')
      .replace('Agent->>User: book it', 'Agent->>User: cancel it');
    act(() => {
      useDiagramStore.setState({ dslText: drifted });
    });

    const fixButtons = screen.getAllByTestId('design-check-fix');
    fireEvent.click(fixButtons[0]);
    fireEvent.change(screen.getByTestId('correction-suggestion'), {
      target: { value: 'User asks Agent: book a flight' },
    });
    fireEvent.click(screen.getByTestId('correction-apply'));

    const changesCopyBtn = screen.getByTestId('changes-copy-for-ai');
    fireEvent.click(changesCopyBtn);
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));

    const editedMd = writeText.mock.calls[1][0] as string;
    expect(editedMd.split('\n')[0]).toBe('Update the workflow with the 2 changes listed below.');
    expect(editedMd.indexOf('## Human edits')).toBeLessThan(editedMd.indexOf('## Current workflow (Sequence)'));
    expect(editedMd).toContain('## Current workflow (Sequence)');
    expect(editedMd).toContain('User asks Agent: book a flight');
    expect(editedMd).toContain('- Line 1: "User asks Agent: plan my trip" → "User asks Agent: book a flight"');
    expect(editedMd).toContain('changed message User → Agent ("book my hotel" → "book a flight")');
    expect(editedMd).toContain('## Remaining Design-check flags');
    expect(editedMd).toContain('Line 4:');
    expect(screen.getByTestId('editor-copy-status')).toHaveTextContent('Copied for AI (2 changes)');

    // 3. Clipboard failure shows honest error toast and inline failure status.
    fireEvent.click(screen.getByTestId('copy-for-ai'));
    expect(await screen.findByText('Could not copy for AI. Check clipboard permissions.')).toBeInTheDocument();
    expect(screen.getByTestId('editor-copy-status')).toHaveTextContent('Copy failed');
  });
});
