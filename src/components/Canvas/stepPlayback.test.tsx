import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReactFlowProvider } from '@xyflow/react';
import { DiagramCanvas } from './DiagramCanvas';
import { DSLEditor } from '../Editor/DSLEditor';
import { useDiagramStore } from '../../store/diagramStore';
import { parseDiagram } from '../../parser/parser';

vi.mock('@monaco-editor/react', () => ({ default: () => <div data-testid="monaco-stub" /> }));

const EMPTY_FLOW = 'diagram: flow\ntitle: "Playback test"\n';
const TYPED = [
  'Human: ask a question',
  'Model: draft a reply',
  'Check: verify facts',
  'Human: send answer',
].join('\n');

function setup() {
  const parsed = parseDiagram(EMPTY_FLOW);
  useDiagramStore.setState({
    dslText: EMPTY_FLOW,
    parsedDiagram: parsed,
    diagramMode: 'flow',
    walkThroughStep: null,
    walkThroughStack: [],
    walkPlaying: false,
    walkKeepSourceOpen: false,
    selectedNodeId: null,
    error: null,
    history: [],
    historyIndex: -1,
  });
  return render(
    <ReactFlowProvider>
      <DSLEditor />
      <DiagramCanvas />
    </ReactFlowProvider>,
  );
}

beforeEach(() => {
  class ResizeObserverMock {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= ResizeObserverMock;
});

afterEach(() => {
  vi.useRealTimers();
  useDiagramStore.setState({ walkThroughStep: null, walkThroughStack: [], walkPlaying: false, walkKeepSourceOpen: false });
});

describe('DT-MOTION-01: Flow step playback tied to typed source lines', () => {
  it('steps via Play/Pause/Next/Prev in typed order, highlights node + typed line, and never edits text', () => {
    vi.useFakeTimers();
    const { container } = setup();

    fireEvent.click(screen.getByTestId('toggle-type-steps'));
    const input = screen.getByTestId('type-steps-input') as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: TYPED } });
    fireEvent.click(screen.getByTestId('build-steps'));
    act(() => { vi.advanceTimersByTime(150); });

    const dslBefore = useDiagramStore.getState().dslText;
    const historyBefore = useDiagramStore.getState().history;

    const playToolbarBtn = screen.getByTestId('flow-play-steps');
    expect(playToolbarBtn).toHaveTextContent('Play');
    expect(playToolbarBtn).not.toHaveAttribute('aria-pressed');
    fireEvent.click(playToolbarBtn);

    expect(useDiagramStore.getState().walkKeepSourceOpen).toBe(true);
    expect(screen.getByTestId('walk-through-caption')).toHaveTextContent('Step 1 of 4');
    expect(screen.getByTestId('walk-through-play')).toHaveTextContent('Pause');
    expect(screen.getByTestId('walk-through-play')).not.toHaveAttribute('aria-pressed');
    expect(screen.getByTestId('walk-active-typed-line')).toHaveAttribute('data-line-index', '0');
    expect(screen.getByTestId('walk-active-typed-line')).toHaveTextContent('Human: ask a question');
    expect(input).toHaveAttribute('data-active-line', '0');
    expect(container.querySelector('[data-testid="type-steps-preview-row"][data-line-index="0"]')).toHaveAttribute('data-playback-active', 'true');
    expect(container.querySelector('[data-walk-current="true"]')).toHaveTextContent('ask a question');
    expect(screen.getByTestId('flow-playback-marker')).toHaveTextContent('Step 1');

    // Auto-advances one step after interval.
    act(() => { vi.advanceTimersByTime(1150); });
    expect(screen.getByTestId('walk-through-caption')).toHaveTextContent('Step 2 of 4');
    expect(screen.getByTestId('walk-active-typed-line')).toHaveAttribute('data-line-index', '1');
    expect(screen.getByTestId('walk-active-typed-line')).toHaveTextContent('Model: draft a reply');
    expect(screen.getByTestId('flow-playback-marker')).toHaveTextContent('Step 2');

    // Pause halts auto-advance.
    fireEvent.click(screen.getByTestId('walk-through-play'));
    expect(screen.getByTestId('walk-through-play')).toHaveTextContent('Play');
    act(() => { vi.advanceTimersByTime(2500); });
    expect(screen.getByTestId('walk-through-caption')).toHaveTextContent('Step 2 of 4');

    // Next and Prev step manually and update both node and typed line highlight.
    fireEvent.click(screen.getByTestId('walk-through-next'));
    expect(screen.getByTestId('walk-through-caption')).toHaveTextContent('Step 3 of 4');
    expect(screen.getByTestId('walk-active-typed-line')).toHaveAttribute('data-line-index', '2');
    expect(screen.getByTestId('walk-active-typed-line')).toHaveTextContent('Check: verify facts');

    fireEvent.click(screen.getByTestId('walk-through-prev'));
    expect(screen.getByTestId('walk-through-caption')).toHaveTextContent('Step 2 of 4');
    expect(screen.getByTestId('walk-active-typed-line')).toHaveAttribute('data-line-index', '1');

    // Space resumes playback to the final step, where it auto-stops cleanly.
    fireEvent.keyDown(window, { key: ' ' });
    expect(screen.getByTestId('walk-through-play')).toHaveTextContent('Pause');
    act(() => { vi.advanceTimersByTime(1150); });
    act(() => { vi.advanceTimersByTime(1150); });
    expect(screen.getByTestId('walk-through-caption')).toHaveTextContent('Step 4 of 4');
    expect(screen.getByTestId('walk-active-typed-line')).toHaveAttribute('data-line-index', '3');
    expect(screen.getByTestId('walk-through-play')).toHaveTextContent('Play');

    // Pressing Play at the end restarts cleanly at step 1.
    fireEvent.click(screen.getByTestId('walk-through-play'));
    expect(screen.getByTestId('walk-through-caption')).toHaveTextContent('Step 1 of 4');
    expect(screen.getByTestId('walk-through-play')).toHaveTextContent('Pause');

    // Exit clears marker and line highlight; text and undo history were never modified.
    fireEvent.click(screen.getByTestId('walk-through-exit'));
    expect(screen.queryByTestId('walk-active-typed-line')).toBeNull();
    expect(screen.queryByTestId('flow-playback-marker')).toBeNull();
    expect(input.value).toBe(TYPED);
    expect(useDiagramStore.getState().dslText).toBe(dslBefore);
    expect(useDiagramStore.getState().history).toBe(historyBefore);
  });
});
