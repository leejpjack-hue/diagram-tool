import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DSLEditor } from './DSLEditor';
import { AI_PROMPT_TEXT } from './aiPrompt';
import { useDiagramStore } from '../../store/diagramStore';
import { parseDiagram } from '../../parser/parser';

vi.mock('@monaco-editor/react', () => ({
  default: () => <div data-testid="monaco-stub" />,
}));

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
  vi.useRealTimers();
});

describe('Design check panel (DT-AI-FIDELITY-04)', () => {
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
});
