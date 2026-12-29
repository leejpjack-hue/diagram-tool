import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { applyBoardSource } from '../../utils/sourceText';
import { plainMessagesFromBoardSource } from '../../parser/plainSequence';
import { compareMessagesToBoard, type SequenceDesignCheckRow, type SequenceDesignCheckRowKind } from '../../parser/sequenceDesignCheck';
import { applySequenceLineCorrection, formatSequenceCorrectionChange, formatSequenceFixRequest, suggestSequenceCorrectionLine, type SequenceCorrectionChange } from '../../parser/sequenceCorrection';
import { useDiagramStore } from '../../store/diagramStore';

// DT-SEQ-CHECK-09 + DT-SEQ-FIX-10: local Sequence Design check with single-line Fix as text, Changes, Undo restore, and Copy fix request.
export function SequenceDesignCheck({
  messagesText,
  boardSource,
  onFocusLine,
  isReadOnlyShared = false,
  onCommitFix,
  onRestoreMessages,
  onFixError,
  onChangesChange,
  onCopyForAi,
}: {
  messagesText: string;
  boardSource: string;
  onFocusLine: (lineIndex: number) => void;
  isReadOnlyShared?: boolean;
  onCommitFix?: (nextMessages: string, nextDsl: string, warnings: string[]) => void;
  onRestoreMessages?: (restored: string) => void;
  onFixError?: (message: string) => void;
  onChangesChange?: (changes: SequenceCorrectionChange[] | null) => void;
  onCopyForAi?: () => void;
}) {
  const [open, setOpen] = useState(true);
  const [copyFeedback, setCopyFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [draft, setDraft] = useState<{ baseline: string; lineIndex: number; text: string; rowKind: SequenceDesignCheckRowKind; rowId: string } | null>(null);
  const [changes, setChanges] = useState<{ forMessages: string; forDsl: string; items: SequenceCorrectionChange[] } | null>(null);

  const copyTimer = useRef<number | null>(null);
  const lastFeedback = useRef('');
  const appliedDslRef = useRef<string | null>(null);
  const messagesByDslRef = useRef<Map<string, string>>(new Map());
  const restoreRef = useRef(onRestoreMessages);
  useEffect(() => { restoreRef.current = onRestoreMessages; }, [onRestoreMessages]);
  const changesChangeRef = useRef(onChangesChange);
  useEffect(() => { changesChangeRef.current = onChangesChange; }, [onChangesChange]);

  useEffect(() => () => { if (copyTimer.current !== null) window.clearTimeout(copyTimer.current); }, []);
  useEffect(() => useDiagramStore.subscribe((state, prev) => {
    if (state.diagramMode !== 'sequence') return;
    if (state.historyRestoreNonce !== prev.historyRestoreNonce) {
      appliedDslRef.current = null;
      setDraft(null);
      setChanges(null);
      const restored = messagesByDslRef.current.get(state.dslText) ?? plainMessagesFromBoardSource(state.dslText);
      if (restored !== null) restoreRef.current?.(restored);
    } else if (state.dslText !== prev.dslText && state.dslText !== appliedDslRef.current) {
      appliedDslRef.current = null;
      setChanges(null);
    }
  }), []);

  const result = useMemo(() => compareMessagesToBoard(messagesText, boardSource), [messagesText, boardSource]);
  const fixRequest = useMemo(() => (result?.rows.length ? formatSequenceFixRequest(result.rows, messagesText) : null), [result, messagesText]);

  const copyFixRequest = useCallback(async () => {
    if (!fixRequest) return;
    const report = (ok: boolean, baseMessage: string) => {
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
      const text = baseMessage === lastFeedback.current ? `${baseMessage}\u00A0` : baseMessage;
      lastFeedback.current = text;
      setCopyFeedback({ ok, text });
      copyTimer.current = window.setTimeout(() => { setCopyFeedback(null); copyTimer.current = null; }, 2000);
    };
    try { await navigator.clipboard.writeText(fixRequest); report(true, 'Copied fix request'); }
    catch { report(false, 'Copy failed'); }
  }, [fixRequest]);

  const beginFix = useCallback((row: SequenceDesignCheckRow) => {
    if (row.lineIndex === undefined) return;
    const suggestion = suggestSequenceCorrectionLine(messagesText, row.lineIndex);
    if (suggestion === null) return;
    onFocusLine(row.lineIndex);
    setDraft({ baseline: messagesText, lineIndex: row.lineIndex, text: suggestion, rowKind: row.kind, rowId: row.id });
  }, [messagesText, onFocusLine]);

  const activeDraft = draft && draft.baseline === messagesText ? draft : null;
  const activeChanges = changes && changes.forMessages === messagesText && changes.forDsl === boardSource ? changes.items : null;
  useEffect(() => {
    changesChangeRef.current?.(activeChanges);
    return () => {
      changesChangeRef.current?.(null);
    };
  }, [activeChanges]);

  const applyFix = useCallback(() => {
    if (!activeDraft || isReadOnlyShared || !onCommitFix) return;
    const current = useDiagramStore.getState().dslText;
    const fixed = applySequenceLineCorrection({
      dsl: current,
      messagesText,
      lineIndex: activeDraft.lineIndex,
      nextLine: activeDraft.text,
      rowKind: activeDraft.rowKind,
      rowId: activeDraft.rowId,
    });
    const applied = fixed ? applyBoardSource(fixed.dsl, 'sequence') : null;
    if (!fixed || !applied?.ok) {
      onFixError?.('That line could not be applied on its own. The board was left unchanged.');
      return;
    }
    if (messagesByDslRef.current.size > 40) messagesByDslRef.current.clear();
    messagesByDslRef.current.set(current, messagesText);
    messagesByDslRef.current.set(fixed.dsl, fixed.messagesText);
    appliedDslRef.current = fixed.dsl;
    setDraft(null);
    setChanges({ forMessages: fixed.messagesText, forDsl: fixed.dsl, items: fixed.changes });
    onCommitFix(fixed.messagesText, fixed.dsl, applied.warnings);
  }, [activeDraft, isReadOnlyShared, messagesText, onCommitFix, onFixError]);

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
            className="rounded text-[11px] font-semibold text-indigo-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600"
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
          <button
            type="button"
            data-testid="design-check-copy-fix-request"
            onClick={() => void copyFixRequest()}
            className="min-h-6 rounded border border-indigo-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-indigo-700 hover:border-indigo-400 hover:bg-indigo-50/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600"
          >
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
                {linked && onCommitFix && (
                  <button
                    type="button"
                    data-testid="design-check-fix"
                    data-check-kind={row.kind}
                    data-line-index={row.lineIndex}
                    onClick={() => beginFix(row)}
                    className="shrink-0 rounded border border-indigo-200 bg-white px-1.5 py-0.5 text-[11px] font-semibold text-indigo-700 hover:border-indigo-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600"
                  >
                    Fix as text
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {activeDraft && (
        <form data-testid="correction-suggestion-panel" className="mt-2 min-w-0 rounded border border-indigo-200 bg-white px-2 py-1.5" onSubmit={e => { e.preventDefault(); applyFix(); }}>
          <label htmlFor="seq-correction-suggestion" className="block text-[11px] font-semibold text-indigo-700">Suggested line</label>
          <input id="seq-correction-suggestion" data-testid="correction-suggestion" value={activeDraft.text} onChange={e => setDraft(prev => (prev ? { ...prev, text: e.target.value } : prev))} className="mt-1 w-full min-w-0 rounded border border-indigo-200 bg-white px-2 py-1 font-mono text-xs text-slate-800" />
          <p className="mt-1 text-[11px] text-slate-500">Edit this line if you want, then apply it. Nothing is written until you apply.</p>
          <button type="submit" data-testid="correction-apply" disabled={isReadOnlyShared} className="mt-1 rounded-md bg-indigo-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-indigo-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600 disabled:opacity-50">Apply</button>
        </form>
      )}
      {activeChanges && activeChanges.length > 0 && (
        <div className="mt-2 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] font-semibold text-slate-700">Changes</p>
            {onCopyForAi && (
              <button
                type="button"
                data-testid="changes-copy-for-ai"
                onClick={onCopyForAi}
                className="min-h-6 rounded border border-indigo-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-indigo-700 hover:border-indigo-400 hover:bg-indigo-50/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600"
              >
                Copy for AI
              </button>
            )}
          </div>
          <ul data-testid="correction-changes" aria-label="Changes" className="mt-1 space-y-0.5">
            {activeChanges.map((change, i) => (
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
