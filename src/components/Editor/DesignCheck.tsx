import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  compareStepsToBoard,
  formatDesignCheckFixRequest,
  type DesignCheckRow,
} from '../../parser/designCheck';
import type { ParsedDiagram } from '../../store/types';

// DT-AI-FIDELITY-04: local comparison between Type steps and the live Flow
// board. Clicking a line-linked row focuses that line. DT-AI-CORRECT-05:
// Fix as text selects the same line and lets the human apply a suggestion.
// DT-AI-HANDBACK-06: Copy fix request copies a short plain-text request with
// only the flagged differences to the local clipboard (never calls any AI).
export function DesignCheck({
  stepsText,
  diagram,
  onFocusLine,
  onFixAsText,
}: {
  stepsText: string;
  diagram: ParsedDiagram | null;
  onFocusLine: (lineIndex: number) => void;
  onFixAsText: (row: DesignCheckRow) => void;
}) {
  const [open, setOpen] = useState(true);
  const [copyFeedback, setCopyFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const lastFeedbackRef = useRef('');
  const result = useMemo(() => compareStepsToBoard(stepsText, diagram), [stepsText, diagram]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const fixRequest = useMemo(
    () => (result && result.rows.length > 0 ? formatDesignCheckFixRequest(result.rows, stepsText) : null),
    [result, stepsText],
  );

  const reportCopy = useCallback((ok: boolean, baseMessage: string) => {
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    // Differentiate repeated announcements so screen readers (e.g. VoiceOver)
    // re-announce repeat clicks on the same live region.
    const text = baseMessage === lastFeedbackRef.current ? `${baseMessage}\u00A0` : baseMessage;
    lastFeedbackRef.current = text;
    setCopyFeedback({ ok, text });
    copyTimerRef.current = window.setTimeout(() => {
      setCopyFeedback(null);
      copyTimerRef.current = null;
    }, 2000);
  }, []);

  const copyFixRequest = useCallback(async () => {
    if (!fixRequest) return;
    try {
      await navigator.clipboard.writeText(fixRequest);
      reportCopy(true, 'Copied fix request');
    } catch {
      reportCopy(false, 'Copy failed');
    }
  }, [fixRequest, reportCopy]);

  if (!result) return null;

  return (
    <div
      data-testid="design-check"
      className="mt-2 rounded border border-slate-200 bg-white/80 px-2 py-1.5"
    >
      <div className="flex items-center justify-between gap-2">
        {result.rows.length > 0 ? (
          <button
            type="button"
            data-testid="design-check-toggle"
            aria-expanded={open}
            aria-controls="design-check-list"
            onClick={() => setOpen(prev => !prev)}
            className="text-[11px] font-semibold text-indigo-700"
          >
            {open ? '▾' : '▸'} Design check
          </button>
        ) : (
          <span className="text-[11px] font-semibold text-slate-700">Design check</span>
        )}
        <p
          data-testid="design-check-status"
          aria-live="polite"
          className={`text-[11px] font-medium ${result.matches ? 'text-emerald-700' : 'text-amber-800'}`}
        >
          {result.summary}
        </p>
      </div>
      {fixRequest && (
        <div className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 border-t border-slate-100 pt-1.5">
          <button
            type="button"
            data-testid="design-check-copy-fix-request"
            onClick={() => void copyFixRequest()}
            className="min-h-6 rounded border border-indigo-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-indigo-700 transition-colors hover:border-indigo-400 hover:bg-indigo-50/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600"
          >
            Copy fix request
          </button>
          <span
            data-testid="design-check-copy-status"
            role="status"
            aria-live="polite"
            className={`text-[11px] font-medium transition-opacity duration-150 ${
              copyFeedback
                ? copyFeedback.ok
                  ? 'text-emerald-700 opacity-100'
                  : 'text-red-700 opacity-100'
                : 'opacity-0'
            }`}
          >
            {copyFeedback?.text ?? ''}
          </span>
        </div>
      )}
      {open && result.rows.length > 0 && (
        <ul
          id="design-check-list"
          data-testid="design-check-list"
          aria-label="Design check"
          className="mt-1 space-y-1"
        >
          {result.rows.map(row => {
            const rowClass =
              'flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-0.5 rounded px-1.5 py-1 text-left text-[11px]';
            const fixButton = row.lineIndex === undefined ? null : (
              <button
                type="button"
                data-testid="design-check-fix"
                data-check-kind={row.kind}
                data-line-index={row.lineIndex}
                onClick={() => onFixAsText(row)}
                className="shrink-0 rounded border border-indigo-200 bg-white px-1.5 py-0.5 text-[11px] font-semibold text-indigo-700 hover:border-indigo-400"
              >
                Fix as text
              </button>
            );
            if (row.lineIndex !== undefined) {
              return (
                <li key={row.id} className="flex items-start gap-1">
                  <button
                    type="button"
                    data-testid="design-check-row"
                    data-check-kind={row.kind}
                    data-line-index={row.lineIndex}
                    onClick={() => onFocusLine(row.lineIndex!)}
                    className={`${rowClass} text-amber-900 hover:bg-amber-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600`}
                  >
                    <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 font-semibold text-amber-800">
                      {row.tag}
                    </span>
                    <span>{row.message}</span>
                  </button>
                  {fixButton}
                </li>
              );
            }
            return (
              <li key={row.id} className="flex items-start gap-1">
                <div
                  data-testid="design-check-row"
                  data-check-kind={row.kind}
                  className={`${rowClass} text-slate-700`}
                >
                  <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-semibold text-slate-600">
                    {row.tag}
                  </span>
                  <span>{row.message}</span>
                </div>
                {fixButton}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
