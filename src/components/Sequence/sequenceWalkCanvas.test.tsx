import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SequenceCanvas } from './SequenceCanvas';
import { useDiagramStore } from '../../store/diagramStore';

const SRC = `sequenceDiagram
participant A as Agent
participant B as Tool
participant C as Other
A->>+B: call
B-->>-A: done
C->>A: later
`;

function renderWalk(step: number | null = 0, walkPlaying = false) {
  useDiagramStore.setState({
    dslText: SRC,
    parsedDiagram: null,
    diagramMode: 'sequence',
    error: null,
    walkThroughStep: step,
    walkThroughStack: [],
    walkPlaying,
  });
  return render(<SequenceCanvas />);
}

afterEach(() => {
  vi.useRealTimers();
  useDiagramStore.setState({ walkThroughStep: null, walkThroughStack: [], walkPlaying: false });
});

describe('Sequence walk highlight', () => {
  it('highlights the current row, both headers, and the active bar, and dims the rest', () => {
    const { container } = renderWalk(0);
    expect(screen.getByTestId('walk-through-caption')).toHaveTextContent('1 · Agent → Tool: call');
    expect(screen.getByRole('button', { name: 'Export step as PNG' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Export step as SVG' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Export step as PDF' })).toBeEnabled();
    const current = container.querySelector('[data-walk-current="true"]');
    expect(current).not.toBeNull();
    expect(current).toHaveAttribute('data-walk-index', '0');
    expect(current).toHaveAttribute('opacity', '1');
    expect(container.querySelector('[data-walk-index="1"]')).toHaveAttribute('opacity', '0.35');
    expect(container.querySelectorAll('[data-seq-participant="A"][data-walk-header="hot"]')).toHaveLength(2);
    expect(container.querySelectorAll('[data-seq-participant="B"][data-walk-header="hot"]')).toHaveLength(2);
    expect(container.querySelectorAll('[data-seq-participant="C"][data-walk-header="dim"]')).toHaveLength(2);
    expect(container.querySelector('[data-walk-bar="hot"]')).not.toBeNull();

    fireEvent.click(screen.getByTestId('walk-through-next'));
    fireEvent.click(screen.getByTestId('walk-through-next'));
    expect(screen.getByTestId('walk-through-caption')).toHaveTextContent('3 · Other → Agent: later');
    expect(container.querySelector('[data-walk-current="true"]')).toHaveAttribute('data-walk-index', '2');
    expect(container.querySelector('[data-walk-bar="dim"]')).not.toBeNull();
    expect(container.querySelector('[data-walk-bar="hot"]')).toBeNull();
    expect(container.querySelectorAll('[data-seq-participant="C"][data-walk-header="hot"]')).toHaveLength(2);
    expect(container.querySelectorAll('[data-seq-participant="B"][data-walk-header="dim"]')).toHaveLength(2);
  });

  it('supports Play/Pause auto-advance and stops cleanly at the final Sequence step (DT-MOTION-03)', () => {
    vi.useFakeTimers();
    renderWalk(0, true);
    expect(screen.getByTestId('walk-through-play')).toHaveTextContent('Pause');
    expect(screen.getByTestId('walk-through-caption')).toHaveTextContent('1 · Agent → Tool: call');

    act(() => { vi.advanceTimersByTime(1150); });
    expect(screen.getByTestId('walk-through-caption')).toHaveTextContent('2 · Tool → Agent: done');

    fireEvent.click(screen.getByTestId('walk-through-play'));
    expect(screen.getByTestId('walk-through-play')).toHaveTextContent('Play');
    act(() => { vi.advanceTimersByTime(2400); });
    expect(screen.getByTestId('walk-through-caption')).toHaveTextContent('2 · Tool → Agent: done');

    fireEvent.click(screen.getByTestId('walk-through-play'));
    act(() => { vi.advanceTimersByTime(1150); });
    expect(screen.getByTestId('walk-through-caption')).toHaveTextContent('3 · Other → Agent: later');
    expect(screen.getByTestId('walk-through-play')).toHaveTextContent('Play');

    // Restart from step 1 when clicking Play at the end.
    fireEvent.click(screen.getByTestId('walk-through-play'));
    expect(screen.getByTestId('walk-through-caption')).toHaveTextContent('1 · Agent → Tool: call');
    expect(screen.getByTestId('walk-through-play')).toHaveTextContent('Pause');
  });
});
