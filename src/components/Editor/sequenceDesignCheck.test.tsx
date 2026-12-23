import { act, fireEvent, render, screen } from '@testing-library/react';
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
});
