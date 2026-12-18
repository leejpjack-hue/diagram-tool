import { useMemo, useState } from 'react';
import { compareStepsToBoard, type DesignCheckRow } from '../../parser/designCheck';
import type { ParsedDiagram } from '../../store/types';

// DT-AI-FIDELITY-04: local comparison between Type steps and the live Flow
// board. Clicking a line-linked row focuses that line. DT-AI-CORRECT-05:
// Fix as text selects the same line and lets the human apply a suggestion.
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
  const result = useMemo(() => compareStepsToBoard(stepsText, diagram), [stepsText, diagram]);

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
            const fixButton = (
              <button
                type="button"
                data-testid="design-check-fix"
                data-check-kind={row.kind}
                {...(row.lineIndex !== undefined ? { 'data-line-index': row.lineIndex } : {})}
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
