import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DSLEditor } from './DSLEditor';
import { useDiagramStore } from '../../store/diagramStore';
import { plainSequenceToMermaid } from '../../parser/plainSequence';
import { renameParticipant } from '../Sequence/sequenceEdit';

vi.mock('@monaco-editor/react', () => ({
  default: () => <div data-testid="monaco-stub" />,
}));

const HANDWRITTEN = `sequenceDiagram
title Hand written
participant A as Actor
participant B as System
A->>B: First message
`;

const SAMPLE_MESSAGES = [
  'User asks Agent: plan my trip',
  'Agent calls Search tool: flights',
  'Search tool replies Agent: 3 options',
  'if no flights:',
  'Agent tells User: try other dates',
  'else has flights:',
  'Agent tells User: book it',
  'end',
].join('\n');

function renderSequence(dsl = HANDWRITTEN) {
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

afterEach(() => {
  localStorage.removeItem('diagram-tool-type-messages-preview-open');
});

describe('Sequence Design check panel (DT-SEQ-CHECK-09)', () => {
  it('stays hidden before Build board on a hand-written board and shows "Matches your messages" after Build', () => {
    renderSequence();
    fireEvent.click(screen.getByTestId('toggle-type-messages'));
    fireEvent.change(screen.getByTestId('type-messages-input'), {
      target: { value: SAMPLE_MESSAGES },
    });

    expect(screen.queryByTestId('design-check')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('build-messages'));
    const panel = screen.getByTestId('design-check');
    expect(panel).toHaveAttribute('data-check-mode', 'sequence');
    expect(screen.getByTestId('design-check-status')).toHaveTextContent('Matches your messages');
    expect(screen.queryAllByTestId('design-check-row')).toHaveLength(0);
    // Out of scope for #197 (Fix as text / Copy fix request belong to #198).
    expect(screen.queryByTestId('design-check-fix')).not.toBeInTheDocument();
    expect(screen.queryByTestId('design-check-copy-fix-request')).not.toBeInTheDocument();
  });

  it('flags renamed participants, changed branches, missing/changed messages, and invented board messages without mutating inputs', () => {
    renderSequence();
    fireEvent.click(screen.getByTestId('toggle-type-messages'));
    fireEvent.change(screen.getByTestId('type-messages-input'), {
      target: { value: SAMPLE_MESSAGES },
    });
    fireEvent.click(screen.getByTestId('build-messages'));

    const built = useDiagramStore.getState().dslText;
    const drifted = renameParticipant(built, 'Search_tool', 'Flight API')
      .replace('User->>Agent: plan my trip', 'User->>Agent: book my hotel')
      .replace('alt no flights', 'alt sold out')
      .replace('Agent->>User: book it\n', '')
      + '\nAgent->>User: upsell offer\n';

    act(() => {
      useDiagramStore.setState({ dslText: drifted });
    });

    expect(screen.getByTestId('design-check-status')).toHaveTextContent('5 differences');
    const rows = screen.getAllByTestId('design-check-row');
    expect(rows).toHaveLength(5);

    expect(rows[0]).toHaveTextContent('Line 1');
    expect(rows[0]).toHaveTextContent('"plan my trip"');
    expect(rows[0]).toHaveTextContent('"book my hotel"');

    expect(rows[1]).toHaveTextContent('Line 2');
    expect(rows[1]).toHaveTextContent('"Search tool"');
    expect(rows[1]).toHaveTextContent('"Flight API"');

    expect(rows[2]).toHaveTextContent('Line 4');
    expect(rows[2]).toHaveTextContent('alt branch "no flights"');
    expect(rows[2]).toHaveTextContent('"sold out"');

    expect(rows[3]).toHaveTextContent('Line 7');
    expect(rows[3]).toHaveTextContent('Agent → User "book it" is not on the board');

    expect(rows[4]).toHaveTextContent('On board');
    expect(rows[4]).toHaveTextContent('Agent → User "upsell offer"');
    expect(rows[4].tagName).toBe('DIV');

    // Clicking a line-linked row focuses and selects that typed line without modifying text or board source.
    fireEvent.click(rows[2]);
    const input = screen.getByTestId('type-messages-input') as HTMLTextAreaElement;
    expect(input.value).toBe(SAMPLE_MESSAGES);
    expect(input.value.slice(input.selectionStart, input.selectionEnd)).toBe('if no flights:');
    expect(useDiagramStore.getState().dslText).toBe(drifted);

    fireEvent.click(rows[0]);
    expect(input.value.slice(input.selectionStart, input.selectionEnd)).toBe('User asks Agent: plan my trip');
    expect(input.value).toBe(SAMPLE_MESSAGES);
    expect(useDiagramStore.getState().dslText).toBe(drifted);
  });

  it('opens directly onto Design check for a saved board built with Type messages and toggles list visibility', () => {
    const built = plainSequenceToMermaid(SAMPLE_MESSAGES, { title: 'Trip' });
    const withExtra = `${built}\nAgent->>User: extra tip\n`;
    renderSequence(withExtra);

    fireEvent.click(screen.getByTestId('toggle-type-messages'));
    expect(screen.getByTestId('design-check-status')).toHaveTextContent('1 difference');
    expect(screen.getByTestId('design-check-list')).toBeInTheDocument();

    const toggle = screen.getByTestId('design-check-toggle');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('design-check-list')).not.toBeInTheDocument();
  });
});
