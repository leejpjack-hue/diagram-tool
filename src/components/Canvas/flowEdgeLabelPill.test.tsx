import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { FlowEdgeLabelPill } from './FlowEdgeLabelPill';

vi.mock('@xyflow/react', async () => {
  const actual = await vi.importActual<typeof import('@xyflow/react')>('@xyflow/react');
  return {
    ...actual,
    EdgeLabelRenderer: ({ children }: { children: ReactNode }) => <div data-testid="mock-edge-label-renderer">{children}</div>,
  };
});

const LONG_EDGE_LABEL = 'Requires regional compliance officer approval before settlement';
const SECOND_LONG_EDGE_LABEL = 'Retry from planner after rate-limit backoff and context refresh';
const SHORT_EDGE_LABEL = 'Yes';

function mockWidths(widths: Record<string, { clientWidth: number; scrollWidth: number }>) {
  const cw = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return widths[this.textContent ?? '']?.clientWidth ?? 40;
  });
  const sw = vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return widths[this.textContent ?? '']?.scrollWidth ?? 40;
  });
  const ch = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(24);
  const sh = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(24);
  return () => { cw.mockRestore(); sw.mockRestore(); ch.mockRestore(); sh.mockRestore(); };
}

describe('FlowEdgeLabelPill (DT-LABEL-02)', () => {
  let restore: (() => void) | null = null;

  beforeEach(() => {
    restore = mockWidths({
      [LONG_EDGE_LABEL]: { clientWidth: 148, scrollWidth: 420 },
      [SECOND_LONG_EDGE_LABEL]: { clientWidth: 148, scrollWidth: 410 },
      [SHORT_EDGE_LABEL]: { clientWidth: 38, scrollWidth: 38 },
    });
  });

  afterEach(() => {
    cleanup();
    restore?.();
    restore = null;
    vi.useRealTimers();
  });

  it('keeps short labels non-interactive and unclamped while clamping long labels with ellipsis and focus support', () => {
    render(
      <div>
        <FlowEdgeLabelPill edgeId="e-short" label={SHORT_EDGE_LABEL} x={100} y={100} />
        <FlowEdgeLabelPill edgeId="e-long" label={LONG_EDGE_LABEL} x={260} y={140} />
      </div>,
    );

    const shortPill = screen.getByText(SHORT_EDGE_LABEL);
    const longPill = screen.getByText(LONG_EDGE_LABEL);

    expect(shortPill).toHaveAttribute('data-edge-label-clamped', 'false');
    expect(shortPill).not.toHaveAttribute('tabindex');
    expect(longPill).toHaveAttribute('data-edge-label-clamped', 'true');
    expect(longPill).toHaveAttribute('tabindex', '0');
    expect(longPill.style.maxWidth).toBe('148px');
    expect(longPill.style.textOverflow).toBe('ellipsis');
    expect(longPill.textContent).toBe(LONG_EDGE_LABEL);

    fireEvent.mouseEnter(shortPill);
    fireEvent.focus(shortPill);
    fireEvent.click(shortPill);
    expect(screen.queryByTestId('edge-full-label-popover')).not.toBeInTheDocument();
  });

  it('reveals the full edge label on keyboard focus and hides it on blur', () => {
    render(
      <div>
        <FlowEdgeLabelPill edgeId="e-long" label={LONG_EDGE_LABEL} x={260} y={140} />
        <button type="button">Outside</button>
      </div>,
    );

    const pill = screen.getByText(LONG_EDGE_LABEL);
    fireEvent.focus(pill);
    const popover = screen.getByTestId('edge-full-label-popover');
    expect(popover).toHaveAttribute('role', 'tooltip');
    expect(popover).toHaveAttribute('data-edge-id', 'e-long');
    expect(popover).toHaveTextContent(LONG_EDGE_LABEL);

    fireEvent.blur(pill, { relatedTarget: screen.getByRole('button', { name: 'Outside' }) });
    expect(screen.queryByTestId('edge-full-label-popover')).not.toBeInTheDocument();
  });

  it('reveals the full edge label on hover, stays open while hovering popover, and dismisses on Escape', () => {
    vi.useFakeTimers();
    render(<FlowEdgeLabelPill edgeId="e-long" label={LONG_EDGE_LABEL} x={260} y={140} />);

    const pill = screen.getByText(LONG_EDGE_LABEL);
    fireEvent.mouseEnter(pill);
    const popover = screen.getByTestId('edge-full-label-popover');
    expect(popover).toHaveTextContent(LONG_EDGE_LABEL);

    fireEvent.mouseLeave(pill);
    fireEvent.mouseEnter(popover);
    act(() => { vi.advanceTimersByTime(200); });
    expect(screen.getByTestId('edge-full-label-popover')).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('edge-full-label-popover')).not.toBeInTheDocument();
  });

  it('supports tap/click toggle, replaces any prior active popover, and dismisses on outside click', () => {
    render(
      <div>
        <FlowEdgeLabelPill edgeId="e-a" label={LONG_EDGE_LABEL} x={180} y={140} />
        <FlowEdgeLabelPill edgeId="e-b" label={SECOND_LONG_EDGE_LABEL} x={360} y={140} />
        <div data-testid="pane">Pane</div>
      </div>,
    );

    const first = screen.getByText(LONG_EDGE_LABEL);
    const second = screen.getByText(SECOND_LONG_EDGE_LABEL);

    fireEvent.click(first);
    expect(screen.getByTestId('edge-full-label-popover')).toHaveTextContent(LONG_EDGE_LABEL);

    fireEvent.click(second);
    expect(screen.getAllByTestId('edge-full-label-popover')).toHaveLength(1);
    expect(screen.getByTestId('edge-full-label-popover')).toHaveTextContent(SECOND_LONG_EDGE_LABEL);

    fireEvent.mouseDown(screen.getByTestId('pane'));
    expect(screen.queryByTestId('edge-full-label-popover')).not.toBeInTheDocument();

    fireEvent.click(first);
    expect(screen.getByTestId('edge-full-label-popover')).toHaveTextContent(LONG_EDGE_LABEL);
    fireEvent.click(first);
    expect(screen.queryByTestId('edge-full-label-popover')).not.toBeInTheDocument();
  });
});
