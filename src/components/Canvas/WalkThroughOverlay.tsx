import { useEffect, useRef, useState } from 'react';
import { Panel } from '@xyflow/react';
import type { FlowNodeRole } from '../../store/types';

const ROLE_WORD: Record<FlowNodeRole, string> = {
  human: 'Human',
  model: 'Model',
  tool: 'Tool',
  check: 'Check',
};

export type WalkStepExportFormat = 'png' | 'svg' | 'pdf';

interface WalkThroughOverlayProps {
  step: number; // 1-based
  total: number;
  label: string;
  role?: FlowNodeRole;
  note?: string; // DT-AI-15: optional why-note, shown under the caption
  arrivedBy?: string; // DT-AI-18: `If “<source>”: <label>` when this step was reached via a labelled branch edge
  paths?: string; // DT-AI-18: `Yes → Retry once · No → Flag for review` when this step has 2+ outgoing edges
  choices?: { label: string; edgeLabel?: string; targetLabel?: string }[]; // DT-AI-19 + DT-MOTION-02: one choose button per outgoing edge
  onChoose?: (index: number) => void; // DT-AI-19: jump the walk to the chosen branch target
  pausedAtDecision?: boolean; // DT-MOTION-02: playback auto-paused at a decision awaiting branch choice
  pathText?: string; // DT-AI-22: numbered session-path labels for Copy path (undefined on non-flow boards)
  captionText?: string; // DT-ARCH-02: replaces the Flow "Step N of M — label" line
  /** CJK stack used while a walk movie is burning the Saturday captions. */
  captionFontFamily?: string;
  onPrev: () => void;
  onNext: () => void;
  onExit: () => void;
  /** DT-MOTION-01: optional Play/Pause auto-advance toggle (Flow boards). */
  playing?: boolean;
  onTogglePlay?: () => void;
  /** Local PNG/SVG/PDF of the stepped canvas. Omitted on boards that do not export a step. */
  onExportStep?: (format: WalkStepExportFormat) => void;
  /** Local MP4 of the whole walk, in the shipped step order. */
  onExportWalk?: () => void | Promise<unknown>;
  /**
   * #156 — the same walk, laid out for someone watching. The caption is
   * larger. Typable source is one click away when `onToggleSource` is set.
   */
  focused?: boolean;
  sourceOpen?: boolean;
  onToggleSource?: () => void;
  /**
   * DT-SEQ-03: `panel` sits in a React Flow panel (Flow and Architecture).
   * `anchor` is the same controls, positioned by the parent, for a canvas
   * that is not React Flow. The buttons, caption, and keys stay one component.
   */
  placement?: 'panel' | 'anchor';
}

const STEP_EXPORTS: WalkStepExportFormat[] = ['png', 'svg', 'pdf'];

/**
 * DT-AI-14 — read-only walk-through caption and controls, rendered as a React
 * Flow panel over the board. Prev/Next move one step; Esc exits. Left/Right
 * arrow keys are handled here while walk-through is active (same input-guard
 * pattern as the canvas F2 handler). Purely view state — nothing is edited.
 * Flow and sequence pass `onExportStep` to save the current view with the
 * existing PNG/SVG/PDF exporters.
 */
export function WalkThroughOverlay({ step, total, label, role, note, arrivedBy, paths, choices, onChoose, pausedAtDecision = false, pathText, captionText, captionFontFamily, onPrev, onNext, onExit, playing = false, onTogglePlay, onExportStep, onExportWalk, focused = false, sourceOpen = false, onToggleSource, placement = 'panel' }: WalkThroughOverlayProps) {
  // DT-AI-22 — Copy path: writes the session path text to the clipboard and
  // briefly flips the label to "Copied". Failures are swallowed (silent), and
  // any pending reset timer is cleared on unmount.
  const [copied, setCopied] = useState(false);
  const [exportingWalk, setExportingWalk] = useState(false);
  const handleExportWalk = () => {
    if (!onExportWalk || exportingWalk) return;
    setExportingWalk(true);
    void Promise.resolve(onExportWalk()).finally(() => setExportingWalk(false));
  };
  const captionStyle = captionFontFamily
    ? { fontFamily: captionFontFamily, fontWeight: 600 }
    : undefined;
  const copyTimerRef = useRef<number | null>(null);
  useEffect(() => () => {
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
  }, []);
  const handleCopyPath = () => {
    if (!pathText) return;
    navigator.clipboard
      .writeText(pathText)
      .then(() => {
        setCopied(true);
        if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = window.setTimeout(() => {
          setCopied(false);
          copyTimerRef.current = null;
        }, 2000);
      })
      .catch(() => {
        // Clipboard blocked → stay silent on the board, no throw.
      });
  };

  // Caption kept as one span so steps without a note render exactly as
  // DT-AI-14 did; the note only wraps it in a column when present.
  const captionClass = focused
    ? 'sm:whitespace-nowrap text-lg font-bold text-slate-900'
    : 'sm:whitespace-nowrap text-xs font-semibold text-slate-800';
  const flowCaption = (
    <span data-testid="walk-through-caption" style={captionStyle} className={captionClass}>
      Step {step} of {total}
      {role && ROLE_WORD[role] ? (
        <span data-testid="walk-through-role" className="ml-1 text-indigo-600">· {ROLE_WORD[role]}</span>
      ) : null}
      <span className="ml-1 font-normal text-slate-600">— {label}</span>
    </span>
  );
  const caption = captionText
    ? (
      <span data-testid="walk-through-caption" style={captionStyle} className={captionClass}>
        {captionText}
      </span>
    )
    : flowCaption;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        onNext();
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        onPrev();
      } else if (event.key === ' ' && onTogglePlay && (!target || !['BUTTON', 'A', 'SELECT'].includes(target.tagName))) {
        event.preventDefault();
        onTogglePlay();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        onExit();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onNext, onPrev, onExit, onTogglePlay]);

  const exportRow = (onExportStep || onExportWalk) ? (
    <div className="walk-through-controls flex flex-wrap items-center gap-1 border-t border-slate-100 pt-1">
      {onExportStep ? (
        <>
          <span className="text-[10px] font-semibold text-slate-600">Export this step</span>
          {STEP_EXPORTS.map(format => (
            <button
              key={format}
              type="button"
              data-testid={`walk-through-export-${format}`}
              aria-label={`Export step as ${format.toUpperCase()}`}
              onClick={() => onExportStep(format)}
              className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold uppercase text-slate-700 hover:border-indigo-300 hover:text-indigo-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600"
            >
              {format}
            </button>
          ))}
        </>
      ) : null}
      {onExportWalk ? (
        <button
          type="button"
          data-testid="walk-through-export-mp4"
          aria-label="Export walk as MP4"
          disabled={exportingWalk}
          onClick={handleExportWalk}
          className="rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 hover:border-indigo-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600 disabled:cursor-wait disabled:opacity-60"
        >
          {exportingWalk ? 'Exporting MP4…' : 'Export walk as MP4'}
        </button>
      ) : null}
    </div>
  ) : null;

  const card = (
      <div
        data-testid="walk-through-overlay"
        data-focused-walk={focused ? 'true' : undefined}
        role="region"
        aria-label="Step playback"
        className="walk-through-chrome flex max-w-[calc(100vw-16px)] flex-col items-stretch gap-1 rounded-lg border border-indigo-200 bg-white/95 px-2.5 py-1.5 shadow-md backdrop-blur sm:max-w-[calc(100vw-24px)] sm:px-3 sm:py-2"
      >
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
        {note || arrivedBy || paths || (choices && choices.length >= 2) ? (
          <span className="flex flex-col items-start">
            {caption}
            {note ? (
              <span data-testid="walk-through-note" className="text-[11px] font-normal text-slate-500">
                {note}
              </span>
            ) : null}
            {arrivedBy ? (
              <span
                data-testid="walk-through-from"
                title={arrivedBy}
                className="max-w-[280px] truncate text-[11px] font-normal text-slate-500"
              >
                {arrivedBy}
              </span>
            ) : null}
            {paths ? (
              <span
                data-testid="walk-through-paths"
                title={paths}
                className="max-w-[280px] truncate text-[11px] font-normal text-slate-500"
              >
                {paths}
              </span>
            ) : null}
            {pausedAtDecision && choices && choices.length >= 2 ? (
              <span
                data-testid="walk-decision-prompt"
                role="status"
                aria-live="polite"
                className="mt-0.5 text-[11px] font-semibold text-amber-800"
              >
                Paused at decision — choose a branch to continue:
              </span>
            ) : null}
            {choices && choices.length >= 2 && onChoose ? (
              <span data-testid="walk-through-choose" className="mt-0.5 flex flex-wrap items-center gap-1">
                {choices.map((choice, i) => {
                  const fullTitle = choice.edgeLabel && choice.targetLabel
                    ? `${choice.edgeLabel} → ${choice.targetLabel}`
                    : choice.label;
                  return (
                    <button
                      key={i}
                      type="button"
                      data-testid={`walk-through-choose-${i}`}
                      data-branch-label={choice.edgeLabel ?? choice.label}
                      data-branch-target={choice.targetLabel ?? ''}
                      title={fullTitle}
                      onClick={() => onChoose(i)}
                      className={`max-w-[220px] truncate rounded-full border px-2 py-0.5 text-[11px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600 ${
                        pausedAtDecision
                          ? 'border-amber-400 bg-amber-50 text-amber-950 hover:border-amber-500 hover:bg-amber-100'
                          : 'border-indigo-200 bg-indigo-50 text-indigo-700 hover:border-indigo-300 hover:bg-indigo-100'
                      }`}
                    >
                      <span>{choice.label}</span>
                      {choice.edgeLabel && choice.targetLabel ? (
                        <span className="ml-1 font-normal opacity-80">→ {choice.targetLabel}</span>
                      ) : null}
                    </button>
                  );
                })}
              </span>
            ) : null}
          </span>
        ) : caption}
        <div className="walk-through-controls flex flex-wrap items-center gap-1 sm:gap-2">
        <span className="hidden h-4 w-px bg-slate-200 sm:inline-block" />
        {onToggleSource ? (
          <button
            type="button"
            data-testid="walk-source-toggle"
            aria-pressed={sourceOpen}
            onClick={onToggleSource}
            className="min-h-9 rounded-md border border-indigo-300 bg-indigo-50 px-2 py-1.5 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600 sm:min-h-0 sm:py-1"
          >
            {sourceOpen ? 'Hide source' : 'Show source'}
          </button>
        ) : null}
        <button
          type="button"
          data-testid="walk-through-copy-path"
          onClick={handleCopyPath}
          disabled={!pathText}
          className="min-h-9 rounded-md border border-slate-200 bg-white px-2 py-1.5 text-[11px] font-semibold text-slate-600 hover:border-indigo-300 hover:text-indigo-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:opacity-40 sm:min-h-0 sm:py-1"
        >
          {copied ? 'Copied' : 'Copy path'}
        </button>
        {onTogglePlay ? (
          <button
            type="button"
            data-testid="walk-through-play"
            onClick={onTogglePlay}
            className={`min-h-9 rounded-md px-2 py-1.5 text-[11px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600 sm:min-h-0 sm:py-1 ${
              playing
                ? 'border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                : 'border border-indigo-300 bg-indigo-50 text-indigo-700 hover:bg-indigo-100'
            }`}
          >
            {playing ? 'Pause' : 'Play'}
          </button>
        ) : null}
        <button
          type="button"
          data-testid="walk-through-prev"
          onClick={onPrev}
          disabled={step <= 1}
          className="min-h-9 rounded-md border border-slate-200 bg-white px-2 py-1.5 text-[11px] font-semibold text-slate-600 hover:border-indigo-300 hover:text-indigo-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:opacity-40 sm:min-h-0 sm:py-1"
        >
          Prev
        </button>
        <button
          type="button"
          data-testid="walk-through-next"
          onClick={onNext}
          disabled={step >= total}
          className="min-h-9 rounded-md border border-slate-200 bg-white px-2 py-1.5 text-[11px] font-semibold text-slate-600 hover:border-indigo-300 hover:text-indigo-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:opacity-40 sm:min-h-0 sm:py-1"
        >
          Next
        </button>
        <button
          type="button"
          data-testid="walk-through-exit"
          onClick={onExit}
          className="min-h-9 rounded-md bg-indigo-600 px-2 py-1.5 text-[11px] font-semibold text-white hover:bg-indigo-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600 sm:min-h-0 sm:py-1"
        >
          Exit
        </button>
        <span className="hidden whitespace-nowrap text-[10px] text-slate-600 sm:inline">←/→ keys · Esc to exit</span>
        </div>
        </div>
        {exportRow}
      </div>
  );

  if (placement === 'anchor') {
    return (
      <div className="pointer-events-auto absolute left-1/2 top-2 z-30 w-max max-w-[calc(100vw-16px)] -translate-x-1/2 sm:top-3">
        {card}
      </div>
    );
  }

  return (
    <Panel position="top-center" className="!mx-0 !my-2 w-max max-w-[calc(100vw-16px)] sm:!mx-0 sm:!my-3 sm:max-w-[calc(100vw-24px)]">
      {card}
    </Panel>
  );
}
