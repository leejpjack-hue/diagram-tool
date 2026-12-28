import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ClampedNodeLabel } from './ClampedNodeLabel';
import { computeFullLabelPosition, isElementTextClamped } from './clampedNodeLabelUtils';

const LONG_LABEL =
  'Verify customer identity against external compliance watchlist, sanctions registry, and regional anti-money-laundering audit records';
const SECOND_LONG =
  'Escalate suspicious international wire transfer request to senior financial crime compliance analyst for manual sign-off';
const SHORT_LABEL = 'Send reply';

function mockLabelMetrics(heights: Record<string, { clientHeight: number; scrollHeight: number }>) {
  const ch = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return heights[this.textContent ?? '']?.clientHeight ?? 20;
  });
  const sh = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return heights[this.textContent ?? '']?.scrollHeight ?? 20;
  });
  const cw = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(220);
  const sw = vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(220);
  return () => { ch.mockRestore(); sh.mockRestore(); cw.mockRestore(); sw.mockRestore(); };
}

describe('clampedNodeLabelUtils (DT-LABEL-01)', () => {
  it('detects clamping with a 2px subpixel tolerance', () => {
    expect(isElementTextClamped({ clientHeight: 36, scrollHeight: 38, clientWidth: 200, scrollWidth: 200 })).toBe(false);
    expect(isElementTextClamped({ clientHeight: 36, scrollHeight: 58, clientWidth: 200, scrollWidth: 200 })).toBe(true);
    expect(isElementTextClamped({ clientHeight: 20, scrollHeight: 20, clientWidth: 180, scrollWidth: 240 })).toBe(true);
    expect(isElementTextClamped({ clientHeight: 0, scrollHeight: 0, clientWidth: 0, scrollWidth: 0 })).toBe(false);
  });

  it('places popover above with room, flips below near canvas header, and clamps inside 390px phone viewport', () => {
    const above = computeFullLabelPosition(
      { top: 280, bottom: 348, left: 500, width: 280, height: 68 },
      { width: 1440, height: 900, bounds: { top: 84, bottom: 890, left: 300, right: 1440 } },
      { width: 300, height: 84 },
    );
    expect(above.placement).toBe('above');
    expect(above.top).toBe(272);

    const nearHeader = computeFullLabelPosition(
      { top: 148, bottom: 228, left: 500, width: 280, height: 80 },
      { width: 1440, height: 900, bounds: { top: 84, bottom: 890, left: 300, right: 1440 } },
      { width: 300, height: 88 },
    );
    expect(nearHeader.placement).toBe('below');
    expect(nearHeader.top).toBe(236);

    const phone = computeFullLabelPosition(
      { top: 32, bottom: 100, left: 10, width: 240, height: 68 },
      { width: 390, height: 844 },
      { width: 320, height: 80 },
    );
    expect(phone.placement).toBe('below');
    expect(phone.left).toBeGreaterThanOrEqual(12);
    expect(phone.left + phone.maxWidth).toBeLessThanOrEqual(378);
  });
});

describe('ClampedNodeLabel (DT-LABEL-01)', () => {
  let restore: (() => void) | null = null;

  beforeEach(() => {
    restore = mockLabelMetrics({
      [LONG_LABEL]: { clientHeight: 36, scrollHeight: 92 },
      [SECOND_LONG]: { clientHeight: 36, scrollHeight: 88 },
      [SHORT_LABEL]: { clientHeight: 18, scrollHeight: 18 },
    });
  });

  afterEach(() => {
    cleanup();
    restore?.();
    restore = null;
    vi.useRealTimers();
  });

  it('keeps full text in DOM with 2-line clamp styling and never opens a popover for short labels', () => {
    render(
      <div>
        <div className="react-flow__node" data-id="short" tabIndex={0}><ClampedNodeLabel text={SHORT_LABEL} /></div>
        <div className="react-flow__node" data-id="long" tabIndex={0}><ClampedNodeLabel text={LONG_LABEL} /></div>
      </div>,
    );
    const shortEl = screen.getByText(SHORT_LABEL);
    const longEl = screen.getByText(LONG_LABEL);
    expect(shortEl).toHaveAttribute('data-label-clamped', 'false');
    expect(longEl).toHaveAttribute('data-label-clamped', 'true');
    expect(longEl.textContent).toBe(LONG_LABEL);

    const shortHost = shortEl.closest('.react-flow__node')!;
    fireEvent.mouseEnter(shortHost);
    fireEvent.focusIn(shortHost);
    fireEvent.click(shortHost);
    expect(screen.queryByTestId('node-full-label-popover')).not.toBeInTheDocument();
  });

  it('reveals full text on hover, stays open when hovering popover, and dismisses on Escape', () => {
    vi.useFakeTimers();
    render(<div className="react-flow__node" data-id="long" tabIndex={0}><ClampedNodeLabel text={LONG_LABEL} /></div>);
    const host = screen.getByText(LONG_LABEL).closest('.react-flow__node')!;
    fireEvent.mouseEnter(host);

    const popover = screen.getByTestId('node-full-label-popover');
    expect(popover).toHaveAttribute('role', 'tooltip');
    expect(popover).toHaveTextContent(LONG_LABEL);

    fireEvent.mouseLeave(host);
    fireEvent.mouseEnter(popover);
    act(() => { vi.advanceTimersByTime(200); });
    expect(screen.getByTestId('node-full-label-popover')).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('node-full-label-popover')).not.toBeInTheDocument();
  });

  it('reveals full text on keyboard focus and closes on focusout', () => {
    render(
      <div>
        <div className="react-flow__node" data-id="long" tabIndex={0}><ClampedNodeLabel text={LONG_LABEL} /></div>
        <button type="button">Outside</button>
      </div>,
    );
    const host = screen.getByText(LONG_LABEL).closest('.react-flow__node')!;
    fireEvent.focusIn(host);
    expect(screen.getByTestId('node-full-label-popover')).toHaveTextContent(LONG_LABEL);
    fireEvent.focusOut(host, { relatedTarget: screen.getByRole('button', { name: 'Outside' }) });
    expect(screen.queryByTestId('node-full-label-popover')).not.toBeInTheDocument();
  });

  it('reveals full text on tap/click, replaces previous active popover, and closes on outside tap or second tap', () => {
    render(
      <div>
        <div className="react-flow__node" data-id="a" tabIndex={0}><ClampedNodeLabel text={LONG_LABEL} /></div>
        <div className="react-flow__node" data-id="b" tabIndex={0}><ClampedNodeLabel text={SECOND_LONG} /></div>
        <div data-testid="pane">Pane</div>
      </div>,
    );
    const first = screen.getByText(LONG_LABEL).closest('.react-flow__node')!;
    const second = screen.getByText(SECOND_LONG).closest('.react-flow__node')!;

    fireEvent.click(first);
    expect(screen.getByTestId('node-full-label-popover')).toHaveTextContent(LONG_LABEL);
    fireEvent.click(second);
    expect(screen.getAllByTestId('node-full-label-popover')).toHaveLength(1);
    expect(screen.getByTestId('node-full-label-popover')).toHaveTextContent(SECOND_LONG);

    fireEvent.mouseDown(screen.getByTestId('pane'));
    expect(screen.queryByTestId('node-full-label-popover')).not.toBeInTheDocument();

    fireEvent.click(first);
    expect(screen.getByTestId('node-full-label-popover')).toHaveTextContent(LONG_LABEL);
    fireEvent.click(first);
    expect(screen.queryByTestId('node-full-label-popover')).not.toBeInTheDocument();
  });
});
