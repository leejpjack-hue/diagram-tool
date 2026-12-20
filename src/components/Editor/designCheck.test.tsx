import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DSLEditor } from './DSLEditor';
import { AI_PROMPT_TEXT } from './aiPrompt';
import { useDiagramStore } from '../../store/diagramStore';
import { parseDiagram } from '../../parser/parser';
import { runTypeToFlow } from '../../utils/skillsHost';
import typeToFlowSkill from '../../../skills/type-to-flow/scripts/type-to-flow.js';

vi.mock('@monaco-editor/react', () => ({
  default: () => <div data-testid="monaco-stub" />,
}));

vi.mock('../../utils/skillsHost', async () => {
  const actual = await vi.importActual<typeof import('../../utils/skillsHost')>('../../utils/skillsHost');
  return {
    ...actual,
    runTypeToFlow: vi.fn(),
  };
});

const mockedRunTypeToFlow = vi.mocked(runTypeToFlow);

function workedExampleSteps(): string {
  const idx = AI_PROMPT_TEXT.indexOf('Example');
  const lineEnd = AI_PROMPT_TEXT.indexOf('\n', idx);
  return AI_PROMPT_TEXT.slice(lineEnd + 1).trim();
}

function setup() {
  const dsl = 'diagram: flow\ntitle: "Empty"\n';
  useDiagramStore.setState({
    dslText: dsl,
    parsedDiagram: parseDiagram(dsl),
    diagramMode: 'flow',
    error: null,
    sourceWarning: null,
    skillAuthored: false,
    typeStepsFollowsCanvas: false,
    typeStepsHoldUntilEdit: false,
    typeStepsSeed: null,
    isReadOnlyShared: false,
  });
  return render(<DSLEditor />);
}

afterEach(() => {
  mockedRunTypeToFlow.mockReset();
  vi.useRealTimers();
});

describe('Design check panel (DT-AI-FIDELITY-04)', () => {
  it('stays hidden before any build instead of comparing typed steps against a starter board', () => {
    const starter = 'diagram: flow\ntitle: "Untitled Workflow"\nstart Start\nStart -> NextStep\nNextStep -> Done\nend Done\n';
    useDiagramStore.setState({
      dslText: starter,
      parsedDiagram: parseDiagram(starter),
      diagramMode: 'flow',
      error: null,
      sourceWarning: null,
      skillAuthored: false,
      typeStepsFollowsCanvas: false,
      typeStepsHoldUntilEdit: false,
      typeStepsSeed: null,
      isReadOnlyShared: false,
    });
    render(<DSLEditor />);
    fireEvent.click(screen.getByTestId('toggle-type-steps'));
    fireEvent.change(screen.getByTestId('type-steps-input'), { target: { value: workedExampleSteps() } });

    expect(screen.queryByTestId('design-check')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('build-steps'));
    expect(screen.getByTestId('design-check-status')).toHaveTextContent('Matches your steps');
  });

  it('shows "Matches your steps" with zero rows after building the DT-AI-17 worked example', () => {
    setup();
    fireEvent.click(screen.getByTestId('toggle-type-steps'));
    const steps = workedExampleSteps();
    fireEvent.change(screen.getByTestId('type-steps-input'), { target: { value: steps } });
    fireEvent.click(screen.getByTestId('build-steps'));

    expect(screen.getByTestId('design-check-status')).toHaveTextContent('Matches your steps');
    expect(screen.queryAllByTestId('design-check-row')).toHaveLength(0);
  });

  it('flags one invented node without rewriting Type steps or DSL', () => {
    setup();
    fireEvent.click(screen.getByTestId('toggle-type-steps'));
    const steps = workedExampleSteps();
    fireEvent.change(screen.getByTestId('type-steps-input'), { target: { value: steps } });
    fireEvent.click(screen.getByTestId('build-steps'));

    const builtDsl = useDiagramStore.getState().dslText;
    const dslWithExtra = `${builtDsl}\nlog_the_outcome -> upsell_offer\nnode upsell_offer {\n  label: "Upsell offer"\n}\n`;
    act(() => {
      useDiagramStore.setState({
        dslText: dslWithExtra,
        parsedDiagram: parseDiagram(dslWithExtra),
      });
    });

    expect(screen.getByTestId('design-check-status')).toHaveTextContent('1 difference');
    const rows = screen.getAllByTestId('design-check-row');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent('Upsell offer');
    expect(rows[0]).toHaveTextContent('on the board, not in your steps');
    // Must 6: Design check is strictly read-only.
    expect((screen.getByTestId('type-steps-input') as HTMLTextAreaElement).value).toBe(steps);
    expect(useDiagramStore.getState().dslText).toBe(dslWithExtra);
  });

  it('clicking a flagged row selects the matching Type steps line without changing text or DSL', () => {
    setup();
    fireEvent.click(screen.getByTestId('toggle-type-steps'));
    const steps = workedExampleSteps();
    fireEvent.change(screen.getByTestId('type-steps-input'), { target: { value: steps } });
    fireEvent.click(screen.getByTestId('build-steps'));

    const dslWithoutNoBranch = useDiagramStore
      .getState()
      .dslText.replace('it_bounces ->|"No"| flag_for_review\n', '');
    act(() => {
      useDiagramStore.setState({
        dslText: dslWithoutNoBranch,
        parsedDiagram: parseDiagram(dslWithoutNoBranch),
      });
    });

    const missingBranchRow = screen.getByRole('button', { name: /Missing No branch/i });
    fireEvent.click(missingBranchRow);

    const input = screen.getByTestId('type-steps-input') as HTMLTextAreaElement;
    expect(input.value.slice(input.selectionStart, input.selectionEnd)).toBe(
      'If it bounces then Retry once else Flag for review',
    );
    expect(input.value).toBe(steps);
    expect(useDiagramStore.getState().dslText).toBe(dslWithoutNoBranch);
  });

  it('keeps user-typed steps for Design check after Run type-to-flow and later board edits', async () => {
    const steps = workedExampleSteps();
    const skillResponse = await typeToFlowSkill({ text: steps, title: 'Empty' });
    mockedRunTypeToFlow.mockResolvedValue(skillResponse);

    setup();
    fireEvent.click(screen.getByTestId('toggle-type-steps'));
    const input = screen.getByTestId('type-steps-input') as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: steps } });
    fireEvent.click(screen.getByTestId('run-type-to-flow'));

    await waitFor(() => {
      expect(screen.getByTestId('design-check-status')).toHaveTextContent('Matches your steps');
    });
    // Typed steps stay as typed right after Run type-to-flow (not overwritten by round-trip).
    expect(input.value).toBe(steps);
    expect(useDiagramStore.getState().skillAuthored).toBe(true);

    // Rename "Send the reply" -> "Deliver reply" on the skill-authored board.
    const renamedDsl = useDiagramStore
      .getState()
      .dslText.replace('label: "Send the reply"', 'label: "Deliver reply"');
    act(() => {
      useDiagramStore.setState({
        dslText: renamedDsl,
        parsedDiagram: parseDiagram(renamedDsl),
      });
    });

    // Wait for any microtask sync effects to flush.
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByTestId('design-check-status')).toHaveTextContent('2 differences');
    const rows = screen.getAllByTestId('design-check-row');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('"Send the reply" is not on the board');
    expect(rows[1]).toHaveTextContent('"Deliver reply" — on the board, not in your steps');
  });

  it('applies a suggested line only after Apply and lists one changed node', () => {
    setup();
    fireEvent.click(screen.getByTestId('toggle-type-steps'));
    const steps = 'Receive request\nCheck document\nSend receipt';
    fireEvent.change(screen.getByTestId('type-steps-input'), { target: { value: steps } });
    fireEvent.click(screen.getByTestId('build-steps'));

    const drifted = useDiagramStore.getState().dslText.replace('label: "Check document"', 'label: "document"');
    act(() => {
      useDiagramStore.setState({
        dslText: drifted,
        parsedDiagram: parseDiagram(drifted),
      });
    });

    const fix = screen.getAllByTestId('design-check-fix').find(button => button.getAttribute('data-line-index') === '1');
    expect(fix).toBeDefined();
    fireEvent.click(fix!);

    const suggestion = screen.getByTestId('correction-suggestion') as HTMLInputElement;
    expect(suggestion.value).toBe('Check document');
    const input = screen.getByTestId('type-steps-input') as HTMLTextAreaElement;
    expect(input.value).toBe(steps);
    expect(input.value.slice(input.selectionStart, input.selectionEnd)).toBe('Check document');
    expect(useDiagramStore.getState().dslText).toBe(drifted);
    expect(screen.queryByTestId('correction-changes')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('correction-apply'));

    expect(input.value).toBe(steps);
    expect(useDiagramStore.getState().dslText).toContain('label: "Check document"');
    expect(useDiagramStore.getState().dslText).not.toContain('label: "document"');
    const changes = screen.getAllByTestId('correction-change');
    expect(changes).toHaveLength(1);
    expect(changes[0]).toHaveAttribute('data-change-op', 'changed');
    expect(changes[0]).toHaveAttribute('data-change-target', 'node');
    expect(changes[0]).toHaveAttribute('data-node-label', 'Check document');
  });

  it('hides Fix as text on a row with no Type steps line', () => {
    setup();
    fireEvent.click(screen.getByTestId('toggle-type-steps'));
    const steps = workedExampleSteps();
    fireEvent.change(screen.getByTestId('type-steps-input'), { target: { value: steps } });
    fireEvent.click(screen.getByTestId('build-steps'));

    const withExtra = `${useDiagramStore.getState().dslText}\nnode upsell_offer {\n  label: "Upsell offer"\n}\n`;
    act(() => {
      useDiagramStore.setState({
        dslText: withExtra,
        parsedDiagram: parseDiagram(withExtra),
      });
    });

    const extra = screen.getByTestId('design-check-row');
    expect(extra).toHaveTextContent('on the board, not in your steps');
    expect(extra.closest('li')?.querySelector('[data-testid="design-check-fix"]')).toBeNull();
    expect(screen.queryByTestId('design-check-fix')).not.toBeInTheDocument();
  });

  it('prefills an obvious dropped-word line and does not apply it until Apply', () => {
    setup();
    fireEvent.click(screen.getByTestId('toggle-type-steps'));
    fireEvent.change(screen.getByTestId('type-steps-input'), {
      target: { value: 'Receive request\nCheck document\nSend receipt' },
    });
    fireEvent.click(screen.getByTestId('build-steps'));
    const built = useDiagramStore.getState().dslText;

    fireEvent.change(screen.getByTestId('type-steps-input'), {
      target: { value: 'Receive request\ndocument\nSend receipt' },
    });
    const fix = screen.getAllByTestId('design-check-fix').find(button => button.getAttribute('data-line-index') === '1');
    fireEvent.click(fix!);

    const suggestion = screen.getByTestId('correction-suggestion') as HTMLInputElement;
    expect(suggestion.value).toBe('Check document');
    expect(useDiagramStore.getState().dslText).toBe(built);
    fireEvent.change(suggestion, { target: { value: 'Check the form' } });
    expect(suggestion.value).toBe('Check the form');
    expect(useDiagramStore.getState().dslText).toBe(built);
    expect((screen.getByTestId('type-steps-input') as HTMLTextAreaElement).value).toBe(
      'Receive request\ndocument\nSend receipt',
    );
  });

  it('clears the Changes list when the board source changes or undo restores it', () => {
    useDiagramStore.getState().clearHistory();
    setup();
    fireEvent.click(screen.getByTestId('toggle-type-steps'));
    fireEvent.change(screen.getByTestId('type-steps-input'), {
      target: { value: 'Receive request\nCheck document\nSend receipt' },
    });
    fireEvent.click(screen.getByTestId('build-steps'));

    const drifted = useDiagramStore.getState().dslText.replace('label: "Check document"', 'label: "document"');
    act(() => {
      useDiagramStore.setState({
        dslText: drifted,
        parsedDiagram: parseDiagram(drifted),
      });
    });
    const fix = screen.getAllByTestId('design-check-fix').find(button => button.getAttribute('data-line-index') === '1');
    fireEvent.click(fix!);
    fireEvent.click(screen.getByTestId('correction-apply'));
    expect(screen.getByTestId('correction-changes')).toBeInTheDocument();
    const applied = useDiagramStore.getState().dslText;
    expect(applied).toContain('label: "Check document"');

    act(() => {
      useDiagramStore.getState().undo();
    });
    expect(useDiagramStore.getState().dslText).not.toBe(applied);
    expect(screen.queryByTestId('correction-changes')).not.toBeInTheDocument();

    fireEvent.click(screen.getAllByTestId('design-check-fix').find(button => button.getAttribute('data-line-index') === '1')!);
    fireEvent.click(screen.getByTestId('correction-apply'));
    expect(screen.getByTestId('correction-changes')).toBeInTheDocument();
    act(() => {
      useDiagramStore.getState().setDslText(`${useDiagramStore.getState().dslText}\n`);
    });
    expect(screen.queryByTestId('correction-changes')).not.toBeInTheDocument();
  });

  it('hides Copy fix request when matching and copies only flagged differences without mutating state (#184)', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    setup();
    fireEvent.click(screen.getByTestId('toggle-type-steps'));
    const steps = workedExampleSteps();
    const input = screen.getByTestId('type-steps-input') as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: steps } });
    fireEvent.click(screen.getByTestId('build-steps'));

    // Hidden when Design check says the board matches.
    expect(screen.getByTestId('design-check-status')).toHaveTextContent('Matches your steps');
    expect(screen.queryByTestId('design-check-copy-fix-request')).not.toBeInTheDocument();

    // Introduce exactly one flagged difference (missing No branch).
    const builtDsl = useDiagramStore.getState().dslText;
    const missingNoBranch = builtDsl.replace('it_bounces ->|"No"| flag_for_review\n', '');
    act(() => {
      useDiagramStore.setState({
        dslText: missingNoBranch,
        parsedDiagram: parseDiagram(missingNoBranch),
      });
    });

    const copyBtn = screen.getByTestId('design-check-copy-fix-request');
    expect(copyBtn).toHaveTextContent('Copy fix request');
    expect(screen.getByTestId('design-check-status')).toHaveTextContent('1 difference');

    fireEvent.click(copyBtn);
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1);
    });

    const copied = writeText.mock.calls[0][0] as string;
    expect(copied).toContain('Reply in Type steps, not Mermaid or JSON.');
    expect(copied).toContain(
      'Return the full Type steps, change only the listed lines, and keep all other lines unchanged.',
    );
    expect(copied).toContain('- Line 4: Missing No branch: "it bounces" → "Flag for review"');
    expect(copied).toContain(steps);

    // Status feedback is announced, and Type steps, board DSL, and Design check are untouched.
    expect(screen.getByTestId('design-check-copy-status')).toHaveTextContent('Copied fix request');
    expect(input.value).toBe(steps);
    expect(useDiagramStore.getState().dslText).toBe(missingNoBranch);
    expect(screen.getByTestId('design-check-status')).toHaveTextContent('1 difference');
    expect(screen.getAllByTestId('design-check-row')).toHaveLength(1);
    expect(mockedRunTypeToFlow).not.toHaveBeenCalled();

    // Once the board matches again, Copy fix request hides.
    act(() => {
      useDiagramStore.setState({
        dslText: builtDsl,
        parsedDiagram: parseDiagram(builtDsl),
      });
    });
    expect(screen.queryByTestId('design-check-copy-fix-request')).not.toBeInTheDocument();
  });

  it('shows Copy failed and keeps button interactive when clipboard rejects (#184)', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('denied'));
    Object.assign(navigator, { clipboard: { writeText } });
    setup();
    fireEvent.click(screen.getByTestId('toggle-type-steps'));
    const steps = 'Receive request\nCheck document\nSend receipt';
    fireEvent.change(screen.getByTestId('type-steps-input'), { target: { value: steps } });
    fireEvent.click(screen.getByTestId('build-steps'));

    const drifted = useDiagramStore.getState().dslText.replace('label: "Check document"', 'label: "document"');
    act(() => {
      useDiagramStore.setState({
        dslText: drifted,
        parsedDiagram: parseDiagram(drifted),
      });
    });

    const copyBtn = screen.getByTestId('design-check-copy-fix-request');
    fireEvent.click(copyBtn);
    await waitFor(() => {
      expect(screen.getByTestId('design-check-copy-status')).toHaveTextContent('Copy failed');
    });
    expect(copyBtn).not.toBeDisabled();
    expect(useDiagramStore.getState().dslText).toBe(drifted);
  });
});
