import { useMemo, useState } from 'react';
import { compareMessagesToBoard } from '../../parser/sequenceDesignCheck';

// DT-SEQ-CHECK-09: local, read-only comparison between Type messages and the
// live Sequence board. Clicking a line-linked row focuses that typed line
// without changing the typed messages or the board source.
export function SequenceDesignCheck({
  messagesText,
  boardSource,
  onFocusLine,
}: {
  messagesText: string;
  boardSource: string;
  onFocusLine: (lineIndex: number) => void;
}) {
  const [open, setOpen] = useState(true);
  const result = useMemo(
    () => compareMessagesToBoard(messagesText, boardSource),
    [messagesText, boardSource],
  );

  if (!result) return null;

  return (
    <div
      data-testid="design-check"
      data-check-mode="sequence"
      className="mt-2 min-w-0 rounded border border-slate-200 bg-white/80 px-2 py-1.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        {result.rows.length > 0 ? (
          <button
            type="button"
            data-testid="design-check-toggle"
            aria-expanded={open}
            aria-controls="sequence-design-check-list"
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
      {open && result.rows.length > 0 && (
        <ul
          id="sequence-design-check-list"
          data-testid="design-check-list"
          aria-label="Design check"
          className="mt-1 space-y-1"
        >
          {result.rows.map(row => {
            const rowClass =
              'flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-0.5 rounded px-1.5 py-1 text-left text-[11px]';
            if (row.lineIndex !== undefined) {
              return (
                <li key={row.id} className="flex min-w-0 items-start gap-1">
                  <button
                    type="button"
                    data-testid="design-check-row"
                    data-check-kind={row.kind}
                    data-line-index={row.lineIndex}
                    onClick={() => onFocusLine(row.lineIndex!)}
                    className={`${rowClass} text-amber-900 hover:bg-amber-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600`}
                  >
                    <span className="shrink-0 rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 font-semibold text-amber-800">
                      {row.tag}
                    </span>
                    <span className="min-w-0 break-words">{row.message}</span>
                  </button>
                </li>
              );
            }
            return (
              <li key={row.id} className="flex min-w-0 items-start gap-1">
                <div
                  data-testid="design-check-row"
                  data-check-kind={row.kind}
                  className={`${rowClass} text-slate-700`}
                >
                  <span className="shrink-0 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-semibold text-slate-600">
                    {row.tag}
                  </span>
                  <span className="min-w-0 break-words">{row.message}</span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
