import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { compareMessagesToBoard, type SequenceDesignCheckRow } from '../../parser/sequenceDesignCheck';
import { formatSequenceCorrectionChange, formatSequenceFixRequest, type SequenceCorrectionChange } from '../../parser/sequenceCorrection';

// DT-SEQ-CHECK-09 + DT-SEQ-FIX-10: local Sequence Design check with Fix as text, Changes, and Copy fix request.
export function SequenceDesignCheck({
  messagesText,
  boardSource,
  onFocusLine,
  onFixAsText,
  correctionDraft,
  onCorrectionDraftChange,
  onApplyCorrection,
  correctionChanges,
  isReadOnlyShared = false,
}: {
  messagesText: string;
  boardSource: string;
  onFocusLine: (lineIndex: number) => void;
  onFixAsText?: (row: SequenceDesignCheckRow) => void;
  correctionDraft?: { lineIndex: number; text: string } | null;
  onCorrectionDraftChange?: (text: string) => void;
  onApplyCorrection?: () => void;
  correctionChanges?: SequenceCorrectionChange[] | null;
  isReadOnlyShared?: boolean;
}) {
  const [open, setOpen] = useState(true);
  const [copyFeedback, setCopyFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const copyTimer = useRef<number | null>(null);
  const result = useMemo(() => compareMessagesToBoard(messagesText, boardSource), [messagesText, boardSource]);
  useEffect(() => () => { if (copyTimer.current !== null) window.clearTimeout(copyTimer.current); }, []);
  const fixRequest = useMemo(() => (result?.rows.length ? formatSequenceFixRequest(result.rows, messagesText) : null), [result, messagesText]);

  const copyFixRequest = useCallback(async () => {
    if (!fixRequest) return;
    if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    try { await navigator.clipboard.writeText(fixRequest); setCopyFeedback({ ok: true, text: 'Copied fix request' }); }
    catch { setCopyFeedback({ ok: false, text: 'Copy failed' }); }
    copyTimer.current = window.setTimeout(() => { setCopyFeedback(null); copyTimer.current = null; }, 2000);
  }, [fixRequest]);
  if (!result) return null;

  const rowClass = 'flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-0.5 rounded px-1.5 py-1 text-left text-[11px]';

  return (
    <div data-testid="design-check" data-check-mode="sequence" className="mt-2 min-w-0 rounded border border-slate-200 bg-white/80 px-2 py-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {result.rows.length > 0 ? (
          <button
            type="button"
            data-testid="design-check-toggle"
            aria-expanded={open}
            aria-controls="sequence-design-check-list"
            onClick={() => setOpen(v => !v)}
            className="text-[11px] font-semibold text-indigo-700"
          >
            {open ? '▾' : '▸'} Design check
          </button>
        ) : (
          <span className="text-[11px] font-semibold text-slate-700">Design check</span>
        )}
        <p data-testid="design-check-status" aria-live="polite" className={`text-[11px] font-medium ${result.matches ? 'text-emerald-700' : 'text-amber-800'}`}>
          {result.summary}
        </p>
      </div>
      {fixRequest && (
        <div className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 border-t border-slate-100 pt-1.5">
          <button type="button" data-testid="design-check-copy-fix-request" onClick={() => void copyFixRequest()} className="min-h-6 rounded border border-indigo-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-indigo-700 hover:border-indigo-400 hover:bg-indigo-50/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600">
            Copy fix request
          </button>
          <span data-testid="design-check-copy-status" role="status" aria-live="polite" className={`text-[11px] font-medium ${copyFeedback ? (copyFeedback.ok ? 'text-emerald-700' : 'text-red-700') : 'opacity-0'}`}>
            {copyFeedback?.text ?? ''}
          </span>
        </div>
      )}
      {open && result.rows.length > 0 && (
        <ul id="sequence-design-check-list" data-testid="design-check-list" aria-label="Design check" className="mt-1 space-y-1">
          {result.rows.map(row => {
            const linked = row.lineIndex !== undefined;
            const body = (
              <>
                <span className={`shrink-0 rounded border px-1.5 py-0.5 font-semibold ${linked ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-slate-200 bg-slate-50 text-slate-600'}`}>
                  {row.tag}
                </span>
                <span className="min-w-0 break-words">{row.message}</span>
              </>
            );
            return (
              <li key={row.id} className="flex min-w-0 items-start gap-1">
                {linked ? (
                  <button
                    type="button"
                    data-testid="design-check-row"
                    data-check-kind={row.kind}
                    data-line-index={row.lineIndex}
                    onClick={() => onFocusLine(row.lineIndex!)}
                    className={`${rowClass} text-amber-900 hover:bg-amber-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600`}
                  >
                    {body}
                  </button>
                ) : (
                  <div data-testid="design-check-row" data-check-kind={row.kind} className={`${rowClass} text-slate-700`}>
                    {body}
                  </div>
                )}
                {linked && onFixAsText && (
                  <button type="button" data-testid="design-check-fix" data-check-kind={row.kind} data-line-index={row.lineIndex} onClick={() => onFixAsText(row)} className="shrink-0 rounded border border-indigo-200 bg-white px-1.5 py-0.5 text-[11px] font-semibold text-indigo-700 hover:border-indigo-400">
                    Fix as text
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {correctionDraft && onCorrectionDraftChange && onApplyCorrection && (
        <form data-testid="correction-suggestion-panel" className="mt-2 min-w-0 rounded border border-indigo-200 bg-white px-2 py-1.5" onSubmit={e => { e.preventDefault(); onApplyCorrection(); }}>
          <label htmlFor="seq-correction-suggestion" className="block text-[11px] font-semibold text-indigo-700">Suggested line</label>
          <input id="seq-correction-suggestion" data-testid="correction-suggestion" value={correctionDraft.text} onChange={e => onCorrectionDraftChange(e.target.value)} className="mt-1 w-full min-w-0 rounded border border-indigo-200 bg-white px-2 py-1 font-mono text-xs text-slate-800" />
          <p className="mt-1 text-[11px] text-slate-500">Edit this line if you want, then apply it. Nothing is written until you apply.</p>
          <button type="submit" data-testid="correction-apply" disabled={isReadOnlyShared} className="mt-1 rounded-md bg-indigo-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-indigo-700 disabled:opacity-50">Apply</button>
        </form>
      )}
      {correctionChanges && correctionChanges.length > 0 && (
        <div className="mt-2 min-w-0">
          <p className="text-[11px] font-semibold text-slate-700">Changes</p>
          <ul data-testid="correction-changes" aria-label="Changes" className="mt-1 space-y-0.5">
            {correctionChanges.map((change, i) => (
              <li key={`${change.op}-${change.target}-${i}`} data-testid="correction-change" data-change-op={change.op} data-change-target={change.target} className="break-words text-[11px] text-slate-700">
                {formatSequenceCorrectionChange(change)}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
