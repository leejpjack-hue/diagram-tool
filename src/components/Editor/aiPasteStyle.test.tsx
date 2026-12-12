import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DSLEditor } from './DSLEditor';
import { useDiagramStore } from '../../store/diagramStore';

vi.mock('@monaco-editor/react', () => ({
  default: ({ value, onChange }: { value?: string; onChange?: (value: string) => void }) => (
    <textarea
      data-testid="monaco-stub"
      value={value ?? ''}
      onChange={e => onChange?.(e.target.value)}
    />
  ),
}));

const BLANK_FLOW = 'diagram: flow\ntitle: Untitled Workflow\ndirection: LR\n';
const PASTED_FLOW = 'diagram: flow\ntitle: Pasted AI reply\nDraft -> Send\nnode Draft { label: Draft reply }\nnode Send { label: Send it }\n';

function freshBoard() {
  useDiagramStore.setState({
    dslText: BLANK_FLOW,
    parsedDiagram: null,
    diagramMode: 'flow',
    iconStyle: 'clean',
    styleChosen: false,
    isReadOnlyShared: false,
    skillAuthored: false,
    history: [],
    historyIndex: -1,
  } as unknown as Parameters<typeof useDiagramStore.setState>[0]);
}

describe('DT-STYLE-02 pasted AI reply takes the Card style', () => {
  beforeEach(freshBoard);

  it('applies Card when flow content arrives through a paste', () => {
    render(<DSLEditor />);
    const editor = screen.getByTestId('monaco-stub');
    fireEvent.paste(editor);
    fireEvent.change(editor, { target: { value: PASTED_FLOW } });
    expect(useDiagramStore.getState().iconStyle).toBe('card');
  });

  it('keeps Clean when the same DSL is typed, not pasted', () => {
    render(<DSLEditor />);
    const editor = screen.getByTestId('monaco-stub');
    fireEvent.change(editor, { target: { value: PASTED_FLOW } });
    expect(useDiagramStore.getState().iconStyle).toBe('clean');
  });

  it('never overrides a style the person picked', () => {
    freshBoard();
    useDiagramStore.setState({ styleChosen: true });
    render(<DSLEditor />);
    const editor = screen.getByTestId('monaco-stub');
    fireEvent.paste(editor);
    fireEvent.change(editor, { target: { value: PASTED_FLOW } });
    expect(useDiagramStore.getState().iconStyle).toBe('clean');
  });

  it('applies Card to a flow built from steps pasted into Type steps', () => {
    render(<DSLEditor />);
    fireEvent.click(screen.getByTestId('toggle-type-steps'));
    const input = screen.getByTestId('type-steps-input');
    fireEvent.paste(input);
    fireEvent.change(input, { target: { value: 'Model: draft reply\nTool: send it' } });
    fireEvent.click(screen.getByTestId('build-steps'));
    expect(useDiagramStore.getState().iconStyle).toBe('card');
  });

  it('keeps Clean for steps a person typed into Type steps', () => {
    render(<DSLEditor />);
    fireEvent.click(screen.getByTestId('toggle-type-steps'));
    const input = screen.getByTestId('type-steps-input');
    fireEvent.change(input, { target: { value: 'Model: draft reply\nTool: send it' } });
    fireEvent.click(screen.getByTestId('build-steps'));
    expect(useDiagramStore.getState().iconStyle).toBe('clean');
  });
});
