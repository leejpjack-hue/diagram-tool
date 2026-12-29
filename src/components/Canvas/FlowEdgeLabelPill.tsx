import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { EdgeLabelRenderer } from '@xyflow/react';
import { EDGE_LABEL_MAX_WIDTH } from '../../utils/flowRouting';
import {
  claimActiveFullLabel,
  computeFullLabelPosition,
  isElementTextClamped,
  releaseActiveFullLabel,
  subscribeActiveFullLabel,
  type FullLabelPlacement,
} from './clampedNodeLabelUtils';

export interface FlowEdgeLabelPillProps {
  edgeId: string;
  label: string;
  x: number;
  y: number;
  labelStyle?: CSSProperties & { fill?: string; opacity?: number };
  labelBgStyle?: CSSProperties & {
    fill?: string;
    stroke?: string;
    strokeWidth?: number;
  };
  borderRadius?: number;
  edgeOpacity?: number;
}

const HOVER_CLOSE_DELAY_MS = 140;

/**
 * DT-LABEL-02 (#226) — renders a compact single-line Flow edge label pill
 * (`<= EDGE_LABEL_MAX_WIDTH`, ellipsis overflow) while preserving the full
 * untruncated string in DOM and source. When shortened, keyboard focus, hover,
 * or tap opens a WCAG 1.4.13-compliant (hoverable, Escape-dismissible,
 * persistent) viewport-clamped popover showing the full edge label.
 */
export function FlowEdgeLabelPill({
  edgeId,
  label,
  x,
  y,
  labelStyle,
  labelBgStyle,
  borderRadius = 6,
  edgeOpacity = 1,
}: FlowEdgeLabelPillProps) {
  const cleanLabel = label.trim();
  const instanceId = useId();
  const pillRef = useRef<HTMLDivElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const [isClamped, setIsClamped] = useState(false);
  const [open, setOpen] = useState(false);
  const [placement, setPlacement] = useState<FullLabelPlacement | null>(null);

  const stateRef = useRef({
    hoverPill: false,
    hoverPopover: false,
    focused: false,
    tapped: false,
    dismissed: false,
    lastTouchAt: 0,
    closeTimer: null as number | null,
  });

  const clearTimer = useCallback(() => {
    if (stateRef.current.closeTimer !== null) {
      window.clearTimeout(stateRef.current.closeTimer);
      stateRef.current.closeTimer = null;
    }
  }, []);

  const closeNow = useCallback(() => {
    clearTimer();
    const s = stateRef.current;
    s.hoverPill = false;
    s.hoverPopover = false;
    s.focused = false;
    s.tapped = false;
    setOpen(false);
    releaseActiveFullLabel(instanceId);
  }, [clearTimer, instanceId]);

  const measureAnchor = useCallback(() => {
    const el = pillRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const canvasRect = el.closest<HTMLElement>('[data-canvas-target="primary"], .react-flow')?.getBoundingClientRect();
    const bounds =
      canvasRect && canvasRect.width > 0 && canvasRect.height > 0
        ? { top: canvasRect.top, bottom: canvasRect.bottom, left: canvasRect.left, right: canvasRect.right }
        : undefined;
    setPlacement(
      computeFullLabelPosition(
        { top: rect.top, bottom: rect.bottom, left: rect.left, width: rect.width, height: rect.height },
        { width: window.innerWidth, height: window.innerHeight, bounds },
        { width: popoverRef.current?.offsetWidth, height: popoverRef.current?.offsetHeight },
      ),
    );
  }, []);

  const openNow = useCallback(() => {
    if (!cleanLabel) return;
    clearTimer();
    stateRef.current.dismissed = false;
    claimActiveFullLabel(instanceId);
    measureAnchor();
    setOpen(true);
  }, [cleanLabel, clearTimer, instanceId, measureAnchor]);

  const scheduleHoverClose = useCallback(() => {
    clearTimer();
    stateRef.current.closeTimer = window.setTimeout(() => {
      const s = stateRef.current;
      s.closeTimer = null;
      if (!s.hoverPill && !s.hoverPopover && !s.focused && !s.tapped) setOpen(false);
    }, HOVER_CLOSE_DELAY_MS);
  }, [clearTimer]);

  useLayoutEffect(() => {
    const el = pillRef.current;
    if (!el) return;
    const check = () => {
      const clamped = Boolean(cleanLabel) && isElementTextClamped(el);
      setIsClamped(prev => (prev === clamped ? prev : clamped));
      if (!clamped) setOpen(false);
    };
    check();

    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(check) : null;
    ro?.observe(el);
    let cancelled = false;
    document.fonts?.ready?.then(() => { if (!cancelled) check(); }).catch(() => {});
    return () => {
      cancelled = true;
      ro?.disconnect();
    };
  }, [cleanLabel]);

  useEffect(() => {
    return subscribeActiveFullLabel(activeId => {
      if (activeId !== instanceId) {
        clearTimer();
        const s = stateRef.current;
        s.hoverPill = false;
        s.hoverPopover = false;
        s.focused = false;
        s.tapped = false;
        setOpen(false);
      }
    });
  }, [clearTimer, instanceId]);

  useLayoutEffect(() => {
    if (open) measureAnchor();
  }, [open, cleanLabel, x, y, measureAnchor]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        stateRef.current.dismissed = true;
        closeNow();
      }
    };
    const onOutside = (e: Event) => {
      const target = e.target as Node | null;
      if (target && !pillRef.current?.contains(target) && !popoverRef.current?.contains(target)) {
        closeNow();
      }
    };

    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('pointerdown', onOutside, true);
    document.addEventListener('mousedown', onOutside, true);
    window.addEventListener('wheel', closeNow, { passive: true });
    window.addEventListener('resize', closeNow);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('pointerdown', onOutside, true);
      document.removeEventListener('mousedown', onOutside, true);
      window.removeEventListener('wheel', closeNow);
      window.removeEventListener('resize', closeNow);
    };
  }, [open, closeNow]);

  useEffect(() => () => { clearTimer(); releaseActiveFullLabel(instanceId); }, [clearTimer, instanceId]);

  if (!cleanLabel) return null;

  const labelOpacity = typeof labelStyle?.opacity === 'number' ? labelStyle.opacity : edgeOpacity;

  const popover = open && isClamped && placement && typeof document !== 'undefined'
    ? createPortal(
        <div
          ref={popoverRef}
          role="tooltip"
          data-testid="edge-full-label-popover"
          data-edge-id={edgeId}
          data-placement={placement.placement}
          className="node-full-label-popover walk-export-hide"
          style={{
            left: placement.left,
            top: placement.top,
            maxWidth: placement.maxWidth,
            transform: placement.placement === 'above' ? 'translateY(-100%)' : undefined,
          }}
          onMouseEnter={() => { stateRef.current.hoverPopover = true; clearTimer(); }}
          onMouseLeave={() => { stateRef.current.hoverPopover = false; scheduleHoverClose(); }}
        >
          {cleanLabel}
        </div>,
        document.body,
      )
    : null;

  return (
    <>
      <EdgeLabelRenderer>
        <div
          ref={pillRef}
          className="nodrag nopan flow-edge-label"
          data-testid="flow-edge-label"
          data-edge-id={edgeId}
          data-edge-label-clamped={isClamped ? 'true' : 'false'}
          tabIndex={isClamped ? 0 : undefined}
          style={{
            position: 'absolute',
            transform: `translate(-50%, -50%) translate(${x}px, ${y}px)`,
            pointerEvents: isClamped ? 'all' : 'none',
            maxWidth: EDGE_LABEL_MAX_WIDTH,
            boxSizing: 'border-box',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            background: labelBgStyle?.fill ?? '#FDFDFD',
            border: labelBgStyle?.stroke ? `${labelBgStyle.strokeWidth ?? 1}px solid ${labelBgStyle.stroke}` : undefined,
            borderRadius,
            padding: '3px 8px',
            color: labelStyle?.fill ?? '#1E293B',
            fontWeight: labelStyle?.fontWeight ?? 700,
            fontSize: labelStyle?.fontSize ?? 11,
            fontFamily: labelStyle?.fontFamily ?? "'JetBrains Mono', monospace",
            lineHeight: '16px',
            opacity: labelOpacity,
            zIndex: 5,
          }}
          onPointerDown={e => {
            if (!isClamped) return;
            if (e.pointerType === 'touch') stateRef.current.lastTouchAt = Date.now();
          }}
          onMouseEnter={() => {
            if (!isClamped || Date.now() - stateRef.current.lastTouchAt < 450) return;
            stateRef.current.hoverPill = true;
            if (!stateRef.current.dismissed) openNow();
          }}
          onMouseLeave={() => {
            if (!isClamped || Date.now() - stateRef.current.lastTouchAt < 450) return;
            stateRef.current.hoverPill = false;
            stateRef.current.dismissed = false;
            scheduleHoverClose();
          }}
          onFocus={() => {
            if (!isClamped) return;
            stateRef.current.focused = true;
            stateRef.current.dismissed = false;
            openNow();
          }}
          onBlur={e => {
            if (!isClamped) return;
            const next = e.relatedTarget as Node | null;
            if (next && (pillRef.current?.contains(next) || popoverRef.current?.contains(next))) return;
            const s = stateRef.current;
            s.focused = false;
            s.dismissed = false;
            if (!s.hoverPill && !s.hoverPopover && !s.tapped) setOpen(false);
          }}
          onClick={e => {
            if (!isClamped) return;
            e.stopPropagation();
            if (stateRef.current.tapped) closeNow();
            else {
              stateRef.current.tapped = true;
              openNow();
            }
          }}
        >
          {cleanLabel}
        </div>
      </EdgeLabelRenderer>
      {popover}
    </>
  );
}
