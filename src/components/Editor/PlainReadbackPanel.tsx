import { useDeferredValue, useMemo, useState } from 'react';
import { buildPlainReadback, type PlainReadbackSentence } from '../../parser/plainReadback';
import type { ParsedDiagram } from '../../store/types';

// DT-PLAIN-01 (#216) + DT-PLAIN-02 (#217): local-only numbered plain-language
// readback panel for Flow boards. Clicking a sentence highlights its matching
// node(s) on the canvas and selects its typed line without editing source.
export function PlainReadbackPanel({
  stepsText,
  diagram,
  preferStepsText,
  selectedSentenceNumber = null,
  onSelectSentence,
}: {
  stepsText: string;
  diagram: ParsedDiagram | null;
  preferStepsText: boolean;
  selectedSentenceNumber?: number | null;
  onSelectSentence?: (sentence: PlainReadbackSentence) => void;
}) {
  const [open, setOpen] = useState(true);
  const deferredStepsText = useDeferredValue(stepsText);

  const readback = useMemo(
    () => buildPlainReadback({
      stepsText: deferredStepsText,
      diagram,
      preferStepsText,
    }),
    [deferredStepsText, diagram, preferStepsText],
  );

  const count = readback.sentences.length;
  if (count === 0) return null;

  return (
    <section
      data-testid="plain-readback-panel"
      aria-label="Plain-language readback"
      className="mx-3 mb-2 rounded-md border border-slate-200 bg-white/95 px-2.5 py-2 shadow-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          data-testid="plain-readback-toggle"
          aria-expanded={open}
          aria-controls="plain-readback-list"
          onClick={() => setOpen(prev => !prev)}
          className="text-[11px] font-semibold text-indigo-700 hover:text-indigo-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600"
        >
          {open ? '▾' : '▸'} Readback
        </button>
        <span
          data-testid="plain-readback-count"
          aria-live="polite"
          className="text-[11px] font-medium text-slate-500 tabular-nums"
        >
          {count} {count === 1 ? 'step' : 'steps'}
        </span>
      </div>
      {open && (
        <ol
          id="plain-readback-list"
          data-testid="plain-readback-list"
          aria-label="Readback steps"
          className="mt-1.5 max-h-36 space-y-1 overflow-y-auto pr-1"
        >
          {readback.sentences.map(item => {
            const isSelected = selectedSentenceNumber === item.number;
            return (
              <li
                key={`${item.number}-${item.nodeId}`}
                data-testid="plain-readback-item"
                data-step-number={item.number}
                data-node-id={item.nodeId}
                data-line-index={item.lineIndex ?? undefined}
                data-step-kind={item.kind}
                data-readback-selected={isSelected ? 'true' : undefined}
              >
                <button
                  type="button"
                  data-testid="plain-readback-button"
                  aria-pressed={isSelected}
                  onClick={() => onSelectSentence?.(item)}
                  className={`flex w-full min-w-0 items-baseline gap-1.5 rounded border px-2 py-1 text-left text-[11px] leading-snug transition-colors motion-reduce:transition-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600 ${
                    isSelected
                      ? 'border-indigo-400 bg-indigo-50 text-indigo-950'
                      : 'border-slate-100 bg-slate-50/70 text-slate-800 hover:border-indigo-200 hover:bg-indigo-50/40'
                  }`}
                >
                  <span className="shrink-0 font-semibold text-indigo-700 tabular-nums">
                    {item.number}.
                  </span>
                  <span className="min-w-0 break-words">{item.text}</span>
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
