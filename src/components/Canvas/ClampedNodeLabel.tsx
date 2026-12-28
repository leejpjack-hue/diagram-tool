import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import {
  claimActiveFullLabel,
  computeFullLabelPosition,
  isElementTextClamped,
  releaseActiveFullLabel,
  subscribeActiveFullLabel,
  type FullLabelPlacement,
} from './clampedNodeLabelUtils';

export interface ClampedNodeLabelProps {
  text?: string;
  className?: string;
  style?: CSSProperties;
  cardPart?: string;
}

const HOVER_CLOSE_DELAY_MS = 140;
const DRAG_MOVE_THRESHOLD_PX = 6;

/**
 * DT-LABEL-01 (#225) — visually clamps node labels longer than two lines with
 * an ellipsis while preserving the full string in DOM and typed source.
 * Hover, keyboard focus, or tap on a clamped node opens a WCAG 1.4.13-compliant
 * (hoverable, Escape-dismissible, persistent) viewport-clamped full-text popover.
 */
export function ClampedNodeLabel({ text, className, style, cardPart }: ClampedNodeLabelProps) {
  const label = text ?? '';
  const instanceId = useId();
  const labelRef = useRef<HTMLSpanElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const [isClamped, setIsClamped] = useState(false);
  const [standaloneFocusable, setStandaloneFocusable] = useState(false);
  const [open, setOpen] = useState(false);
  const [placement, setPlacement] = useState<FullLabelPlacement | null>(null);
  const [hostNodeId, setHostNodeId] = useState<string | undefined>(undefined);

  const stateRef = useRef({
    hoverHost: false,
    hoverPopover: false,
    focused: false,
    tapped: false,
    dismissed: false,
    lastTouchAt: 0,
    downPos: null as { x: number; y: number } | null,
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
    s.hoverHost = false;
    s.hoverPopover = false;
    s.focused = false;
    s.tapped = false;
    setOpen(false);
    releaseActiveFullLabel(instanceId);
  }, [clearTimer, instanceId]);

  const measureAnchor = useCallback(() => {
    const el = labelRef.current;
    if (!el) return;
    const host = el.closest<HTMLElement>('.react-flow__node') ?? el;
    const rect = host.getBoundingClientRect();
    const canvasRect = host.closest<HTMLElement>('[data-canvas-target="primary"], .react-flow')?.getBoundingClientRect();
    const bounds =
      canvasRect && canvasRect.width > 0 && canvasRect.height > 0
        ? { top: canvasRect.top, bottom: canvasRect.bottom, left: canvasRect.left, right: canvasRect.right }
        : undefined;
    setHostNodeId(host.dataset.id);
    setPlacement(
      computeFullLabelPosition(
        { top: rect.top, bottom: rect.bottom, left: rect.left, width: rect.width, height: rect.height },
        { width: window.innerWidth, height: window.innerHeight, bounds },
        { width: popoverRef.current?.offsetWidth, height: popoverRef.current?.offsetHeight },
      ),
    );
  }, []);

  const openNow = useCallback(() => {
    if (!label.trim()) return;
    clearTimer();
    stateRef.current.dismissed = false;
    claimActiveFullLabel(instanceId);
    measureAnchor();
    setOpen(true);
  }, [clearTimer, instanceId, label, measureAnchor]);

  const scheduleHoverClose = useCallback(() => {
    clearTimer();
    stateRef.current.closeTimer = window.setTimeout(() => {
      const s = stateRef.current;
      s.closeTimer = null;
      if (!s.hoverHost && !s.hoverPopover && !s.focused && !s.tapped) setOpen(false);
    }, HOVER_CLOSE_DELAY_MS);
  }, [clearTimer]);

  useLayoutEffect(() => {
    const el = labelRef.current;
    if (!el) return;
    setStandaloneFocusable(!el.closest('.react-flow__node'));

    const check = () => {
      const clamped = Boolean(label.trim()) && isElementTextClamped(el);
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
  }, [label]);

  useEffect(() => {
    return subscribeActiveFullLabel(activeId => {
      if (activeId !== instanceId) {
        clearTimer();
        const s = stateRef.current;
        s.hoverHost = false;
        s.hoverPopover = false;
        s.focused = false;
        s.tapped = false;
        setOpen(false);
      }
    });
  }, [clearTimer, instanceId]);

  useEffect(() => {
    if (!isClamped || !labelRef.current) return;
    const host = labelRef.current.closest<HTMLElement>('.react-flow__node') ?? labelRef.current;
    const s = stateRef.current;

    const enter = (isTouch: boolean) => {
      if (isTouch || Date.now() - s.lastTouchAt < 450) return;
      s.hoverHost = true;
      if (!s.dismissed) openNow();
    };
    const leave = (isTouch: boolean) => {
      if (isTouch || Date.now() - s.lastTouchAt < 450) return;
      s.hoverHost = false;
      s.dismissed = false;
      scheduleHoverClose();
    };

    const handlers: Array<[string, EventListener]> = [
      ['pointerdown', e => {
        const pe = e as PointerEvent;
        if (pe.pointerType === 'touch') s.lastTouchAt = Date.now();
        s.downPos = { x: pe.clientX, y: pe.clientY };
      }],
      ['pointermove', e => {
        const pe = e as PointerEvent;
        if (!s.downPos) return;
        if (pe.pointerType !== 'touch' && pe.buttons === 0) { s.downPos = null; return; }
        if (Math.hypot(pe.clientX - s.downPos.x, pe.clientY - s.downPos.y) > DRAG_MOVE_THRESHOLD_PX) closeNow();
      }],
      ['pointercancel', () => { s.downPos = null; }],
      ['pointerenter', e => enter((e as PointerEvent).pointerType === 'touch')],
      ['pointerleave', e => leave((e as PointerEvent).pointerType === 'touch')],
      ['mouseenter', () => enter(false)],
      ['mouseleave', () => leave(false)],
      ['focusin', () => { s.focused = true; s.dismissed = false; openNow(); }],
      ['focusout', e => {
        const next = (e as FocusEvent).relatedTarget as Node | null;
        if (next && (host.contains(next) || popoverRef.current?.contains(next))) return;
        s.focused = false;
        s.dismissed = false;
        if (!s.hoverHost && !s.hoverPopover && !s.tapped) setOpen(false);
      }],
      ['click', e => {
        const me = e as MouseEvent;
        if (s.downPos) {
          const moved = Math.hypot(me.clientX - s.downPos.x, me.clientY - s.downPos.y);
          s.downPos = null;
          if (moved > DRAG_MOVE_THRESHOLD_PX) return;
        }
        if (s.tapped) closeNow();
        else { s.tapped = true; openNow(); }
      }],
      ['dblclick', () => closeNow()],
    ];

    handlers.forEach(([type, fn]) => host.addEventListener(type, fn));
    return () => {
      clearTimer();
      handlers.forEach(([type, fn]) => host.removeEventListener(type, fn));
    };
  }, [clearTimer, closeNow, isClamped, openNow, scheduleHoverClose]);

  useLayoutEffect(() => {
    if (open) measureAnchor();
  }, [open, label, measureAnchor]);

  useEffect(() => {
    if (!open) return;
    const host = labelRef.current?.closest<HTMLElement>('.react-flow__node') ?? labelRef.current;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        stateRef.current.dismissed = true;
        closeNow();
      }
    };
    const onOutside = (e: Event) => {
      const target = e.target as Node | null;
      if (target && !host?.contains(target) && !popoverRef.current?.contains(target)) closeNow();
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

  const popover = open && isClamped && placement && typeof document !== 'undefined'
    ? createPortal(
        <div
          ref={popoverRef}
          role="tooltip"
          data-testid="node-full-label-popover"
          data-node-id={hostNodeId}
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
          {label}
        </div>,
        document.body,
      )
    : null;

  return (
    <>
      <span
        ref={labelRef}
        className={className ? `node-label-clamp ${className}` : 'node-label-clamp'}
        style={style}
        tabIndex={isClamped && standaloneFocusable ? 0 : undefined}
        data-node-label-text="true"
        data-label-clamped={isClamped ? 'true' : 'false'}
        data-card-part={cardPart}
      >
        {label}
      </span>
      {popover}
    </>
  );
}
