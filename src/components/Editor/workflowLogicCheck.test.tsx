import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DSLEditor } from './DSLEditor';
import { useDiagramStore } from '../../store/diagramStore';
import { parseDiagram } from '../../parser/parser';

const mockEditor = {
  revealLineInCenter: vi.fn(),
  setSelection: vi.fn(),
  focus: vi.fn(),
  getModel: vi.fn(() => ({
    getLineMaxColumn: () => 24,
  })),
  deltaDecorations: vi.fn(() => []),
};

vi.mock('@monaco-editor/react', () => ({
  default: ({
    value,
    onChange,
    onMount,
  }: {
    value?: string;
    onChange?: (v: string | undefined) => void;
    onMount?: (editor: typeof mockEditor) => void;
  }) => {
    onMount?.(mockEditor);
    return (
      <textarea
        data-testid="mock-monaco"
        value={value ?? ''}
        onChange={e => onChange?.(e.target.value)}
      />
    );
  },
}));

const CLEAN_FLOW_DSL = `diagram: flow
title: Support flow
ask_question -> draft_reply
draft_reply -> send_reply
node ask_question {
  label: "ask question"
  role: human
}
node draft_reply {
  label: "draft reply"
  role: model
}
node send_reply {
  label: "send reply"
  role: human
}
`;

const UNREACHABLE_FLOW_DSL = `${CLEAN_FLOW_DSL}
node audit_log {
  label: "audit log"
  role: tool
}
`;

const FIXED_FLOW_DSL = `${CLEAN_FLOW_DSL}
send_reply -> audit_log
node audit_log {
  label: "audit log"
  role: tool
}
`;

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
    logicHighlight: null,
    readbackHighlight: null,
    readabilityHighlight: null,
    compareOverlay: null,
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  mockEditor.revealLineInCenter.mockClear();
  mockEditor.setSelection.mockClear();
  mockEditor.focus.mockClear();
});

describe('WorkflowLogicCheck in DSLEditor (DT-LOGIC-01)', () => {
  it('hides Logic check completely on clean Flow boards and makes zero network calls', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
    seedFlow(CLEAN_FLOW_DSL);
    render(<DSLEditor />);
    fetchSpy.mockClear();

    expect(screen.queryByTestId('workflow-logic-check')).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('lists unreachable steps, highlights the node and selects the typed line on click without mutating source, and clears when fixed', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
    seedFlow(UNREACHABLE_FLOW_DSL);
    render(<DSLEditor />);
    fetchSpy.mockClear();

    expect(screen.getByTestId('workflow-logic-check')).toBeInTheDocument();
    expect(screen.getByTestId('logic-check-count')).toHaveTextContent('1 gap');

    // Type matching steps (then close Type steps to prove click re-opens and selects the exact line).
    fireEvent.click(screen.getByTestId('toggle-type-steps'));
    const stepsInput = screen.getByTestId('type-steps-input') as HTMLTextAreaElement;
    const typedSteps = [
      'Human: ask question',
      'Model: draft reply',
      'Human: send reply',
      'Tool: audit log',
    ].join('\n');
    fireEvent.change(stepsInput, { target: { value: typedSteps } });
    fireEvent.click(screen.getByTestId('toggle-type-steps'));
    expect(screen.queryByTestId('type-steps-input')).toBeNull();

    const dslBefore = useDiagramStore.getState().dslText;
    const row = screen.getByTestId('logic-check-row');
    expect(row).toHaveTextContent('Unreachable');
    expect(row).toHaveTextContent('Line 4');
    expect(row).toHaveTextContent('audit log');

    // Clicking opens Type steps, highlights the unreachable node in store, and selects line 4 without editing source.
    fireEvent.click(row);
    expect(row).toHaveAttribute('aria-pressed', 'true');
    expect(useDiagramStore.getState().logicHighlight).toEqual({
      findingId: 'unreachable:audit_log',
      nodeIds: ['audit_log'],
    });
    const reopenedInput = screen.getByTestId('type-steps-input') as HTMLTextAreaElement;
    expect(reopenedInput.value.slice(reopenedInput.selectionStart, reopenedInput.selectionEnd)).toBe('Tool: audit log');
    expect(reopenedInput.value).toBe(typedSteps);
    expect(useDiagramStore.getState().dslText).toBe(dslBefore);

    // Clicking the same row again toggles highlight off.
    fireEvent.click(row);
    expect(useDiagramStore.getState().logicHighlight).toBeNull();
    expect(row).toHaveAttribute('aria-pressed', 'false');

    // Clicking again, then connecting the node in DSL removes the panel and clears highlight.
    fireEvent.click(row);
    expect(useDiagramStore.getState().logicHighlight?.nodeIds).toEqual(['audit_log']);
    act(() => {
      useDiagramStore.getState().setDslText(FIXED_FLOW_DSL);
      useDiagramStore.getState().setParsedDiagram(parseDiagram(FIXED_FLOW_DSL));
    });
    expect(useDiagramStore.getState().logicHighlight).toBeNull();
    expect(screen.queryByTestId('workflow-logic-check')).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('selects the DSL line in Monaco when no typed line matches, and hides on non-Flow modes', () => {
    seedFlow(UNREACHABLE_FLOW_DSL);
    render(<DSLEditor />);

    const row = screen.getByTestId('logic-check-row');
    expect(row).toHaveTextContent('DSL 18');

    fireEvent.click(row);
    expect(useDiagramStore.getState().logicHighlight).toEqual({
      findingId: 'unreachable:audit_log',
      nodeIds: ['audit_log'],
    });
    expect(mockEditor.revealLineInCenter).toHaveBeenCalledWith(18);
    expect(mockEditor.setSelection).toHaveBeenCalledWith({
      startLineNumber: 18,
      startColumn: 1,
      endLineNumber: 18,
      endColumn: 24,
    });
    expect(mockEditor.focus).toHaveBeenCalled();

    // Switching to Sequence hides Logic check and clears logicHighlight.
    act(() => {
      useDiagramStore.getState().setDiagramMode('sequence');
    });
    expect(useDiagramStore.getState().logicHighlight).toBeNull();
    expect(screen.queryByTestId('workflow-logic-check')).toBeNull();
  });

  it('flags missing decision branches and loops with no exit, highlights all cycle nodes, and selects typed lines without rewriting (DT-LOGIC-02)', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
    seedFlow(CLEAN_FLOW_DSL);
    render(<DSLEditor />);
    fetchSpy.mockClear();

    fireEvent.click(screen.getByTestId('toggle-type-steps'));
    const input = screen.getByTestId('type-steps-input') as HTMLTextAreaElement;

    // 1. Single-branch decision -> Missing branch finding links to Line 2 without mutating text.
    const missingBranchSteps = 'Human: ask question\nIf confident then Human: send reply';
    fireEvent.change(input, { target: { value: missingBranchSteps } });
    fireEvent.click(screen.getByTestId('build-steps'));

    const dslAfterBranchBuild = useDiagramStore.getState().dslText;
    const branchRow = screen.getByTestId('logic-check-row');
    expect(branchRow).toHaveAttribute('data-finding-kind', 'missing-branch');
    expect(branchRow).toHaveTextContent('Missing branch');
    expect(branchRow).toHaveTextContent('Line 2');
    fireEvent.click(branchRow);
    expect(useDiagramStore.getState().logicHighlight).toEqual({
      findingId: 'missing-branch:confident',
      nodeIds: ['confident'],
    });
    expect(input.value.slice(input.selectionStart, input.selectionEnd)).toBe('If confident then Human: send reply');
    expect(input.value).toBe(missingBranchSteps);
    expect(useDiagramStore.getState().dslText).toBe(dslAfterBranchBuild);

    // Adding the missing else branch clears the finding.
    fireEvent.change(input, {
      target: { value: `${missingBranchSteps}\nelse Human: review draft` },
    });
    fireEvent.click(screen.getByTestId('build-steps'));
    expect(screen.queryByTestId('workflow-logic-check')).toBeNull();

    // 2. Exitless loop -> No loop exit finding highlights all cycle nodes and links to Line 3.
    const loopSteps = 'Human: ask question\nModel: draft reply\ngo back to ask question';
    fireEvent.change(input, { target: { value: loopSteps } });
    fireEvent.click(screen.getByTestId('build-steps'));

    const dslAfterLoopBuild = useDiagramStore.getState().dslText;
    const loopRow = screen.getByTestId('logic-check-row');
    expect(loopRow).toHaveAttribute('data-finding-kind', 'loop-no-exit');
    expect(loopRow).toHaveTextContent('No loop exit');
    expect(loopRow).toHaveTextContent('Line 3');
    fireEvent.click(loopRow);
    expect(useDiagramStore.getState().logicHighlight?.nodeIds).toEqual(['ask_question', 'draft_reply']);
    expect(input.value.slice(input.selectionStart, input.selectionEnd)).toBe('go back to ask question');
    expect(input.value).toBe(loopSteps);
    expect(useDiagramStore.getState().dslText).toBe(dslAfterLoopBuild);

    // Adding an exit path clears the loop finding cleanly.
    fireEvent.change(input, {
      target: { value: 'Human: ask question\nModel: draft reply\nIf needs polish then go back to draft reply\nelse Human: send reply' },
    });
    fireEvent.click(screen.getByTestId('build-steps'));
    expect(screen.queryByTestId('workflow-logic-check')).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
