import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DSLEditor } from './DSLEditor';
import { useDiagramStore } from '../../store/diagramStore';
import { parseDiagram } from '../../parser/parser';

vi.mock('@monaco-editor/react', () => ({
  default: ({ value, onChange }: { value?: string; onChange?: (v: string | undefined) => void }) => (
    <textarea
      data-testid="mock-monaco"
      value={value ?? ''}
      onChange={e => onChange?.(e.target.value)}
    />
  ),
}));

const BLANK_FLOW = 'diagram: flow\ntitle: Blank Flow\n';

function seedFlow(dslText: string) {
  useDiagramStore.setState({
    dslText,
    diagramMode: 'flow',
    parsedDiagram: parseDiagram(dslText),
    error: null,
    isReadOnlyShared: false,
    typeStepsFollowsCanvas: false,
    typeStepsHoldUntilEdit: false,
    skillAuthored: false,
    typeStepsSeed: null,
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('PlainReadbackPanel in DSLEditor (DT-PLAIN-01)', () => {
  it('updates locally without network calls when typing steps and decisions, and hides when empty or non-flow', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
    seedFlow(BLANK_FLOW);
    render(<DSLEditor />);
    fetchSpy.mockClear();

    // Blank Flow board has no steps yet -> Readback panel stays hidden.
    expect(screen.queryByTestId('plain-readback-panel')).toBeNull();

    // Type steps with a decision -> Readback renders immediately with numbered sentences.
    fireEvent.click(screen.getByTestId('toggle-type-steps'));
    const input = screen.getByTestId('type-steps-input');
    fireEvent.change(input, {
      target: {
        value: 'Human: ask question\nIf confident then Model: send reply else Human: review draft',
      },
    });

    expect(screen.getByTestId('plain-readback-panel')).toBeInTheDocument();
    expect(screen.getByTestId('plain-readback-count')).toHaveTextContent('4 steps');
    const items = screen.getAllByTestId('plain-readback-item');
    expect(items.map(el => el.textContent)).toEqual([
      '1.Human: ask question.',
      '2.If confident (Yes), then Model: send reply; otherwise (No), Human: review draft.',
      '3.Model: send reply.',
      '4.Human: review draft.',
    ]);

    // Editing the typed text updates Readback immediately.
    fireEvent.change(input, {
      target: {
        value: 'Human: ask support question\nIf confident then Model: send reply else Human: escalate',
      },
    });
    expect(screen.getAllByTestId('plain-readback-item')[0]).toHaveTextContent('Human: ask support question.');
    expect(screen.getAllByTestId('plain-readback-item')[1]).toHaveTextContent(
      'If confident (Yes), then Model: send reply; otherwise (No), Human: escalate.',
    );

    // Toggle collapses and re-expands the list cleanly.
    const toggle = screen.getByTestId('plain-readback-toggle');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('plain-readback-list')).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getByTestId('plain-readback-list')).toBeInTheDocument();

    // No network request triggered by typing or reading back.
    expect(fetchSpy).not.toHaveBeenCalled();

    // Switching to Sequence hides the Flow Readback panel.
    act(() => {
      useDiagramStore.setState({ diagramMode: 'sequence' });
    });
    expect(screen.queryByTestId('plain-readback-panel')).toBeNull();
  });

  it('reads custom DSL branch labels directly from the Flow board and updates on DSL edits', () => {
    const customDsl = `diagram: flow
title: Triage
node Check {
  type: decision
  label: "Needs specialist"
  role: check
}
node Route {
  label: "Assign specialist"
  role: tool
}
node Close {
  label: "Auto resolve"
  role: model
}
Check ->|"escalate"| Route
Check ->|"resolved"| Close
`;
    seedFlow(customDsl);
    render(<DSLEditor />);

    const items = screen.getAllByTestId('plain-readback-item');
    expect(items[0]).toHaveTextContent(
      'If Needs specialist (escalate), then Tool: Assign specialist; otherwise (resolved), Model: Auto resolve.',
    );

    // Editing the board DSL updates the readback immediately.
    const updatedDsl = customDsl.replace('"resolved"', '"closed"').replace('Auto resolve', 'Close ticket');
    act(() => {
      useDiagramStore.setState({
        dslText: updatedDsl,
        parsedDiagram: parseDiagram(updatedDsl),
      });
    });
    expect(screen.getAllByTestId('plain-readback-item')[0]).toHaveTextContent(
      'If Needs specialist (escalate), then Tool: Assign specialist; otherwise (closed), Model: Close ticket.',
    );
  });

  it('highlights the matching node and selects the typed line on click, then clears on next edit (DT-PLAIN-02)', () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
    seedFlow(BLANK_FLOW);
    render(<DSLEditor />);

    fireEvent.click(screen.getByTestId('toggle-type-steps'));
    const input = screen.getByTestId('type-steps-input') as HTMLTextAreaElement;
    const steps = 'Human: ask question\nModel: draft reply\nHuman: send reply';
    fireEvent.change(input, { target: { value: steps } });
    fireEvent.click(screen.getByTestId('build-steps'));

    const dslBefore = useDiagramStore.getState().dslText;
    const buttons = screen.getAllByTestId('plain-readback-button');
    expect(buttons).toHaveLength(3);

    // Click sentence 2 -> highlights matching node and selects exact line 2 without mutating source.
    fireEvent.click(buttons[1]);
    expect(buttons[1]).toHaveAttribute('aria-pressed', 'true');
    const highlight = useDiagramStore.getState().readbackHighlight;
    expect(highlight).not.toBeNull();
    expect(highlight?.sentenceNumber).toBe(2);
    expect(highlight?.nodeIds).toEqual(['draft_reply']);
    expect(input.value.slice(input.selectionStart, input.selectionEnd)).toBe('Model: draft reply');
    expect(input.value).toBe(steps);
    expect(useDiagramStore.getState().dslText).toBe(dslBefore);

    // Next edit in Type steps immediately clears the highlight.
    fireEvent.change(input, { target: { value: `${steps}\nTool: log audit` } });
    expect(useDiagramStore.getState().readbackHighlight).toBeNull();
    expect(screen.getAllByTestId('plain-readback-button')[1]).toHaveAttribute('aria-pressed', 'false');

    // Click sentence 1, then edit board DSL -> highlight clears; switching mode hides panel & clears highlight.
    fireEvent.click(screen.getAllByTestId('plain-readback-button')[0]);
    expect(useDiagramStore.getState().readbackHighlight?.sentenceNumber).toBe(1);
    act(() => {
      useDiagramStore.getState().setDslText(`${dslBefore}\n`);
    });
    expect(useDiagramStore.getState().readbackHighlight).toBeNull();

    fireEvent.click(screen.getAllByTestId('plain-readback-button')[0]);
    expect(useDiagramStore.getState().readbackHighlight?.sentenceNumber).toBe(1);
    act(() => {
      useDiagramStore.getState().setDiagramMode('sequence');
    });
    expect(useDiagramStore.getState().readbackHighlight).toBeNull();
    expect(screen.queryByTestId('plain-readback-panel')).toBeNull();
  });

  it('copies only the numbered readback sentences to clipboard and shows confirmation (DT-PLAIN-03)', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    seedFlow(BLANK_FLOW);
    render(<DSLEditor />);
    fetchSpy.mockClear();

    fireEvent.click(screen.getByTestId('toggle-type-steps'));
    fireEvent.change(screen.getByTestId('type-steps-input'), {
      target: {
        value: 'Human: ask question\nIf confident then Model: send reply else Human: review draft',
      },
    });

    const copyBtn = screen.getByTestId('plain-readback-copy');
    expect(copyBtn).toHaveTextContent('Copy');
    fireEvent.click(copyBtn);

    const expectedPlainText = [
      '1. Human: ask question.',
      '2. If confident (Yes), then Model: send reply; otherwise (No), Human: review draft.',
      '3. Model: send reply.',
      '4. Human: review draft.',
    ].join('\n');

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(expectedPlainText);
      expect(copyBtn).toHaveTextContent('Copied');
      expect(screen.getByTestId('plain-readback-copy-status')).toHaveTextContent('Copied readback');
    });

    // Copied text contains strictly the numbered readback sentences (no headers or fences).
    const copiedPayload = writeText.mock.calls[0][0] as string;
    expect(copiedPayload).not.toContain('```');
    expect(copiedPayload).not.toContain('##');
    expect(copiedPayload.split('\n')).toHaveLength(4);
    expect(fetchSpy).not.toHaveBeenCalled();

    // Clipboard rejection shows clear failure confirmation without throwing.
    writeText.mockRejectedValueOnce(new Error('denied'));
    fireEvent.click(copyBtn);
    await waitFor(() => {
      expect(copyBtn).toHaveTextContent('Copy failed');
      expect(screen.getByTestId('plain-readback-copy-status')).toHaveTextContent('Could not copy readback');
    });
  });
});
