// DT-LABEL-01 (#225) — pure helpers for 2-line clamp detection, single active
// popover coordination, and viewport/canvas-clamped popover placement.

export interface RectLike {
  top: number;
  bottom: number;
  left: number;
  width: number;
  height: number;
}

export interface ViewportLike {
  width: number;
  height: number;
  bounds?: { top: number; bottom: number; left: number; right: number };
}

export interface FullLabelPlacement {
  left: number;
  top: number;
  maxWidth: number;
  placement: 'above' | 'below';
}

const VIEWPORT_MARGIN = 12;
const ANCHOR_GAP = 8;
const MAX_POPOVER_WIDTH = 320;
const MIN_SPACE_ABOVE = 96;
const OVERFLOW_TOLERANCE_PX = 2;

export function isElementTextClamped(
  el: Pick<HTMLElement, 'scrollHeight' | 'clientHeight' | 'scrollWidth' | 'clientWidth'>,
): boolean {
  if (el.clientHeight <= 0 && el.clientWidth <= 0) return false;
  return (
    el.scrollHeight > el.clientHeight + OVERFLOW_TOLERANCE_PX ||
    el.scrollWidth > el.clientWidth + OVERFLOW_TOLERANCE_PX
  );
}

export function computeFullLabelPosition(
  anchor: RectLike,
  viewport: ViewportLike,
  measuredSize?: { width?: number; height?: number },
): FullLabelPlacement {
  const safeW = Math.max(200, viewport.width);
  const safeH = Math.max(200, viewport.height);
  const minLeft = Math.max(VIEWPORT_MARGIN, Math.round((viewport.bounds?.left ?? 0) + 8));
  const maxRight = Math.min(safeW - VIEWPORT_MARGIN, Math.round((viewport.bounds?.right ?? safeW) - 8));
  const minTop = Math.max(VIEWPORT_MARGIN, Math.round((viewport.bounds?.top ?? 0) + 8));
  const maxBottom = Math.min(safeH - VIEWPORT_MARGIN, Math.round((viewport.bounds?.bottom ?? safeH) - 8));

  const maxWidth = Math.max(160, Math.min(MAX_POPOVER_WIDTH, Math.max(160, maxRight - minLeft)));
  const boxW = Math.min(maxWidth, measuredSize?.width && measuredSize.width > 0 ? measuredSize.width : maxWidth);
  const neededH = (measuredSize?.height && measuredSize.height > 0 ? measuredSize.height : MIN_SPACE_ABOVE) + ANCHOR_GAP;

  const rawLeft = anchor.left + anchor.width / 2 - boxW / 2;
  const left = Math.round(Math.min(Math.max(minLeft, maxRight - boxW), Math.max(minLeft, rawLeft)));

  const spaceAbove = anchor.top - minTop;
  const spaceBelow = maxBottom - anchor.bottom;
  const placement: 'above' | 'below' =
    spaceAbove >= neededH || (spaceAbove > spaceBelow && spaceBelow < neededH) ? 'above' : 'below';

  const top =
    placement === 'above'
      ? Math.round(Math.max(minTop + (measuredSize?.height ?? 0), anchor.top - ANCHOR_GAP))
      : Math.round(Math.min(Math.max(minTop, maxBottom - (measuredSize?.height ?? 0)), anchor.bottom + ANCHOR_GAP));

  return { left, top, maxWidth, placement };
}

let activeLabelId: string | null = null;
const listeners = new Set<(activeId: string | null) => void>();

export function claimActiveFullLabel(id: string | null): void {
  if (activeLabelId === id) return;
  activeLabelId = id;
  listeners.forEach(fn => fn(activeLabelId));
}

export function releaseActiveFullLabel(id: string): void {
  if (activeLabelId !== id) return;
  activeLabelId = null;
  listeners.forEach(fn => fn(activeLabelId));
}

export function subscribeActiveFullLabel(fn: (activeId: string | null) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
