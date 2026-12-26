import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DSLEditor } from './DSLEditor';
import { useDiagramStore } from '../../store/diagramStore';
import { plainSequenceToMermaid } from '../../parser/plainSequence';
import { renameParticipant } from '../Sequence/sequenceEdit';

vi.mock('@monaco-editor/react', () => ({ default: () => <div data-testid="monaco-stub" /> }));

const HANDWRITTEN = 'sequenceDiagram\ntitle Hand written\nparticipant A as Actor\nparticipant B as System\nA->>B: First message\n';
const MESSAGES = 'User asks Agent: plan my trip\nAgent calls Search tool: flights\nSearch tool replies Agent: 3 options\nif no flights:\nAgent tells User: try other dates\nelse has flights:\nAgent tells User: book it\nend';

function renderSequence(dsl = HANDWRITTEN) {
  useDiagramStore.setState({ dslText: dsl, parsedDiagram: null, diagramMode: 'sequence', error: null, sourceWarning: null, history: [], historyIndex: -1, isReadOnlyShared: false });
  return render(<DSLEditor />);
}

afterEach(() => { localStorage.removeItem('diagram-tool-type-messages-preview-open'); });

describe('Sequence Design check panel (DT-SEQ-CHECK-09)', () => {
  it('stays hidden before Build board, matches after Build, flags drift, and focuses typed lines read-only', () => {
    renderSequence();
    fireEvent.click(screen.getByTestId('toggle-type-messages'));
    const input = screen.getByTestId('type-messages-input') as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: MESSAGES } });
    expect(screen.queryByTestId('design-check')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('build-messages'));
    expect(screen.getByTestId('design-check')).toHaveAttribute('data-check-mode', 'sequence');
    expect(screen.getByTestId('design-check-status')).toHaveTextContent('Matches your messages');
    expect(screen.queryAllByTestId('design-check-row')).toHaveLength(0);

    const drifted = renameParticipant(useDiagramStore.getState().dslText, 'Search_tool', 'Flight API')
      .replace('User->>Agent: plan my trip', 'User->>Agent: book my hotel')
      .replace('\nalt no flights\n', '\nalt sold out\n')
      .replace('Agent->>User: book it\n', '') + '\nAgent->>User: upsell offer\n';
    act(() => { useDiagramStore.setState({ dslText: drifted }); });

    expect(screen.getByTestId('design-check-status')).toHaveTextContent('5 differences');
    const rows = screen.getAllByTestId('design-check-row');
    expect(rows).toHaveLength(5);
    expect(rows[4].tagName).toBe('DIV');

    fireEvent.click(rows[2]);
    expect(input.value.slice(input.selectionStart, input.selectionEnd)).toBe('if no flights:');
    expect(input.value).toBe(MESSAGES);
    expect(useDiagramStore.getState().dslText).toBe(drifted);

    // Editing typed messages updates Design check live; clearing hides it.
    fireEvent.change(input, { target: { value: '' } });
    expect(screen.queryByTestId('design-check')).not.toBeInTheDocument();
  });

  it('opens on a saved Type-messages board, toggles list visibility, and resets when leaving sequence mode', () => {
    renderSequence(`${plainSequenceToMermaid(MESSAGES, { title: 'Trip' })}\nAgent->>User: extra tip\n`);
    fireEvent.click(screen.getByTestId('toggle-type-messages'));
    expect(screen.getByTestId('design-check-status')).toHaveTextContent('1 difference');
    const toggle = screen.getByTestId('design-check-toggle');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('design-check-list')).not.toBeInTheDocument();

    act(() => { useDiagramStore.setState({ diagramMode: 'flow', dslText: 'diagram: flow\ntitle: X\n' }); });
    expect(screen.queryByTestId('design-check')).not.toBeInTheDocument();
    act(() => { useDiagramStore.setState({ diagramMode: 'sequence', dslText: HANDWRITTEN }); });
    expect(screen.queryByTestId('type-messages-box')).not.toBeInTheDocument();
  });

  it('applies Fix as text on Apply, leaves On board rows untouched, restores prior messages on Undo, and copies fix request', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    renderSequence();
    fireEvent.click(screen.getByTestId('toggle-type-messages'));
    const input = screen.getByTestId('type-messages-input') as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: MESSAGES } });
    fireEvent.click(screen.getByTestId('build-messages'));
    expect(screen.queryByTestId('design-check-copy-fix-request')).not.toBeInTheDocument();

    const drifted = useDiagramStore.getState().dslText.replace('User->>Agent: plan my trip', 'User->>Agent: book my hotel') + '\nAgent->>User: upsell offer\n';
    act(() => { useDiagramStore.setState({ dslText: drifted }); });
    expect(screen.getAllByTestId('design-check-row')[1].closest('li')?.querySelector('[data-testid="design-check-fix"]')).toBeNull();

    fireEvent.click(screen.getByTestId('design-check-copy-fix-request'));
    await waitFor(() => expect(screen.getByTestId('design-check-copy-status')).toHaveTextContent('Copied fix request'));
    const copied = writeText.mock.calls[0][0] as string;
    expect(copied).toContain('Reply in Type messages, not Mermaid or JSON.');
    expect(copied).toContain('- Line 1:');
    expect(copied).toContain('- On board:');

    fireEvent.click(screen.getAllByTestId('design-check-fix').find(b => b.getAttribute('data-line-index') === '0')!);
    const suggestion = screen.getByTestId('correction-suggestion') as HTMLInputElement;
    expect(suggestion.value).toBe('User asks Agent: plan my trip');

    // Invalid suggestion leaves Type messages, board DSL, and Changes untouched.
    fireEvent.change(suggestion, { target: { value: 'not a valid line' } });
    fireEvent.click(screen.getByTestId('correction-apply'));
    expect(input.value).toBe(MESSAGES);
    expect(useDiagramStore.getState().dslText).toBe(drifted);
    expect(screen.queryByTestId('correction-changes')).not.toBeInTheDocument();

    fireEvent.change(suggestion, { target: { value: 'User asks Agent: book a flight' } });
    expect(input.value).toBe(MESSAGES);
    expect(useDiagramStore.getState().dslText).toBe(drifted);

    fireEvent.click(screen.getByTestId('correction-apply'));
    expect(input.value.split('\n')[0]).toBe('User asks Agent: book a flight');
    expect(useDiagramStore.getState().dslText).toContain('User->>Agent: book a flight');
    expect(useDiagramStore.getState().dslText).toContain('Agent->>User: upsell offer');
    expect(screen.getAllByTestId('correction-change')).toHaveLength(1);

    act(() => { useDiagramStore.getState().undo(); });
    expect(input.value).toBe(MESSAGES);
    expect(useDiagramStore.getState().dslText).toBe(drifted);
    expect(screen.queryByTestId('correction-changes')).not.toBeInTheDocument();

    // External board edit clears Changes; read-only shared mode disables Apply; clipboard errors report Copy failed.
    fireEvent.click(screen.getAllByTestId('design-check-fix').find(b => b.getAttribute('data-line-index') === '0')!);
    fireEvent.click(screen.getByTestId('correction-apply'));
    expect(screen.getAllByTestId('correction-change')).toHaveLength(1);
    act(() => { useDiagramStore.setState({ dslText: useDiagramStore.getState().dslText.replace('\nalt no flights\n', '\nalt sold out\n') }); });
    expect(screen.queryByTestId('correction-changes')).not.toBeInTheDocument();

    act(() => { useDiagramStore.setState({ isReadOnlyShared: true }); });
    fireEvent.click(screen.getAllByTestId('design-check-fix')[0]);
    expect(screen.getByTestId('correction-apply')).toBeDisabled();

    writeText.mockRejectedValueOnce(new Error('denied'));
    fireEvent.click(screen.getByTestId('design-check-copy-fix-request'));
    await waitFor(() => expect(screen.getByTestId('design-check-copy-status')).toHaveTextContent('Copy failed'));
  });

  it('handles Undo and Redo cleanly across alt/loop block builds and Fix-as-text edits (DT-SEQ-GROUP-16)', () => {
    const V1 = 'loop retry\n  User asks Agent: ping\nend';
    const V2 = 'loop retry\n  User asks Agent: ping\n  alt ok\n    Agent calls Tool: run\n  else fail\n    Agent replies User: error\n  end\nend';
    renderSequence();
    fireEvent.click(screen.getByTestId('toggle-type-messages'));
    const input = screen.getByTestId('type-messages-input') as HTMLTextAreaElement;
    const build = (v: string) => { fireEvent.change(input, { target: { value: v } }); fireEvent.click(screen.getByTestId('build-messages')); return useDiagramStore.getState().dslText; };
    const dslV1 = build(V1);
    const dslV2 = build(V2);
    expect(dslV2).toContain('  alt ok\n    Agent->>Tool: run\n  else fail\n    Agent-->>User: error\n  end');
    expect(screen.getByTestId('design-check-status')).toHaveTextContent('Matches your messages');

    act(() => { useDiagramStore.getState().undo(); });
    expect(input.value).toBe(V1);
    expect(useDiagramStore.getState().dslText).toBe(dslV1);
    act(() => { useDiagramStore.getState().undo(); });
    expect(useDiagramStore.getState().dslText).toBe(HANDWRITTEN);
    expect(input.value).toBe('');
    expect(screen.queryByTestId('design-check')).not.toBeInTheDocument();

    act(() => { useDiagramStore.getState().redo(); });
    expect(input.value).toBe(V1);
    expect(screen.getByTestId('design-check-status')).toHaveTextContent('Matches your messages');
    act(() => { useDiagramStore.getState().redo(); });
    expect(input.value).toBe(V2);
    expect(useDiagramStore.getState().dslText).toBe(dslV2);

    const drifted = dslV2.replace('    Agent->>Tool: run', 'Agent->>Tool: stale');
    act(() => { useDiagramStore.getState().setDslText(drifted); });
    expect(screen.getByTestId('design-check-status')).toHaveTextContent('1 difference');

    fireEvent.click(screen.getAllByTestId('design-check-fix').find(b => b.getAttribute('data-line-index') === '3')!);
    fireEvent.change(screen.getByTestId('correction-suggestion'), { target: { value: 'Agent calls Tool: run v2' } });
    fireEvent.click(screen.getByTestId('correction-apply'));
    const fixedDsl = useDiagramStore.getState().dslText;
    expect(input.value.split('\n')[3]).toBe('    Agent calls Tool: run v2');
    expect(fixedDsl).toContain('\n    Agent->>Tool: run v2\n');
    expect(screen.getByTestId('design-check-status')).toHaveTextContent('Matches your messages');

    act(() => { useDiagramStore.getState().undo(); });
    expect(input.value).toBe(V2);
    expect(useDiagramStore.getState().dslText).toBe(drifted);
    expect(screen.getByTestId('design-check-status')).toHaveTextContent('1 difference');

    act(() => { useDiagramStore.getState().redo(); });
    expect(input.value.split('\n')[3]).toBe('    Agent calls Tool: run v2');
    expect(useDiagramStore.getState().dslText).toBe(fixedDsl);
    expect(screen.getByTestId('design-check-status')).toHaveTextContent('Matches your messages');
  });
});
