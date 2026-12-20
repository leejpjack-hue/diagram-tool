import { useMemo, useState } from 'react';
import {
  analyzeFlowReadabilityFromDiagram,
  type FlowReadabilityProblem,
  type FlowReadabilityReport,
} from '../../utils/flowReadability';
import type { IconStyleId } from '../Canvas/iconStyles';
import type { ParsedDiagram } from '../../store/types';

// DT-AI-READABLE-08: local read-only readability report for Flow boards.
// Shows either "Readable: no overlaps" or a count + selectable problem list
// naming the nodes, arrows, or labels involved. Selecting a problem highlights
// the named items on the canvas without changing source text or positions.
export function ReadabilityCheck({
  report,
  diagram,
  iconStyle,
  selectedProblemId,
  onSelectProblem,
}: {
  report: FlowReadabilityReport | null;
  diagram: ParsedDiagram | null;
  iconStyle: IconStyleId;
  selectedProblemId: string | null;
  onSelectProblem: (problem: FlowReadabilityProblem) => void;
}) {
  const [open, setOpen] = useState(true);

  const fallbackReport = useMemo(
    () => (report ? null : analyzeFlowReadabilityFromDiagram(diagram, iconStyle)),
    [report, diagram, iconStyle],
  );
  const active = report ?? fallbackReport;

  if (!active || !diagram || diagram.mode !== 'flow') return null;

  return (
    <div
      data-testid="readability-check"
      data-readable={active.readable ? 'true' : 'false'}
      className="mt-2 rounded border border-slate-200 bg-white/80 px-2 py-1.5"
    >
      <div className="flex items-center justify-between gap-2">
        {active.problems.length > 0 ? (
          <button
            type="button"
            data-testid="readability-check-toggle"
            aria-expanded={open}
            aria-controls="readability-check-list"
            onClick={() => setOpen(prev => !prev)}
            className="text-[11px] font-semibold text-indigo-700"
          >
            {open ? '▾' : '▸'} Readability check
          </button>
        ) : (
          <span className="text-[11px] font-semibold text-slate-700">Readability check</span>
        )}
        <p
          data-testid="readability-check-status"
          aria-live="polite"
          className={`text-[11px] font-medium ${active.readable ? 'text-emerald-700' : 'text-amber-800'}`}
        >
          {active.summary}
        </p>
      </div>
      {open && active.problems.length > 0 && (
        <ul
          id="readability-check-list"
          data-testid="readability-check-list"
          aria-label="Readability check"
          className="mt-1 space-y-1"
        >
          {active.problems.map(problem => {
            const isSelected = selectedProblemId === problem.id;
            return (
              <li key={problem.id}>
                <button
                  type="button"
                  data-testid="readability-check-row"
                  data-problem-kind={problem.kind}
                  aria-pressed={isSelected}
                  onClick={() => onSelectProblem(problem)}
                  className={`flex w-full min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 rounded border px-1.5 py-1 text-left text-[11px] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600 ${
                    isSelected
                      ? 'border-amber-400 bg-amber-100/80 text-amber-950'
                      : 'border-transparent text-amber-900 hover:bg-amber-50'
                  }`}
                >
                  <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 font-semibold text-amber-800">
                    {problem.tag}
                  </span>
                  <span>{problem.message}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
