import { useEffect, useMemo, useState } from 'react';
import {
  analyzeFlowReadabilityFromDiagram,
  type FlowReadabilityProblem,
  type FlowReadabilityReport,
} from '../../utils/flowReadability';
import { buildReadabilityLineMap } from '../../parser/readabilityLineMap';
import { groupReadabilityProblems } from './readabilityGroups';
import type { IconStyleId } from '../Canvas/iconStyles';
import type { ParsedDiagram } from '../../store/types';

// DT-AI-READABLE-08 + DT-READABLE-FIX-13 + DT-FIX-02: local read-only
// readability report for Flow boards. Findings are grouped by type with counts
// (empty groups hidden); selecting any finding highlights the colliding
// element(s) on the canvas and jumps to its typed line without mutating source.
export function ReadabilityCheck({
  report,
  diagram,
  iconStyle,
  stepsText,
  selectedProblemId,
  onSelectProblem,
  onClearHighlight,
}: {
  report: FlowReadabilityReport | null;
  diagram: ParsedDiagram | null;
  iconStyle: IconStyleId;
  stepsText?: string;
  selectedProblemId: string | null;
  onSelectProblem: (problem: FlowReadabilityProblem) => void;
  onClearHighlight?: () => void;
}) {
  const [open, setOpen] = useState(true);

  const fallbackReport = useMemo(
    () => (report ? null : analyzeFlowReadabilityFromDiagram(diagram, iconStyle)),
    [report, diagram, iconStyle],
  );
  const active = report ?? fallbackReport;

  const groups = useMemo(
    () => (active ? groupReadabilityProblems(active.problems) : []),
    [active],
  );

  const lineMap = useMemo(
    () => buildReadabilityLineMap(stepsText ?? '', diagram),
    [stepsText, diagram],
  );

  // Clear stale highlight when a fix resolves the previously highlighted problem.
  useEffect(() => {
    if (!selectedProblemId || !onClearHighlight) return;
    if (!active || !active.problems.some(p => p.id === selectedProblemId)) {
      onClearHighlight();
    }
  }, [active, selectedProblemId, onClearHighlight]);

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
            className="rounded text-[11px] font-semibold text-indigo-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600"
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
      {open && groups.length > 0 && (
        <div
          id="readability-check-list"
          data-testid="readability-check-list"
          role="region"
          aria-label="Readability check"
          className="mt-1.5 space-y-2"
        >
          {groups.map(group => (
            <div
              key={group.key}
              data-testid="readability-check-group"
              data-group-kind={group.key}
              className="space-y-1"
            >
              <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-0.5">
                <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-600">
                  {group.label}
                </span>
                <span
                  data-testid="readability-check-group-count"
                  aria-label={`${group.label}: ${group.count}`}
                  className="rounded-full border border-amber-200 bg-amber-50 px-1.5 text-[10px] font-semibold tabular-nums text-amber-900"
                >
                  {group.count}
                </span>
              </div>
              <ul aria-label={group.label} className="space-y-1">
                {group.problems.map(problem => {
                  const isSelected = selectedProblemId === problem.id;
                  const lineIndex = lineMap.resolveTypedLine(problem);
                  return (
                    <li key={problem.id}>
                      <button
                        type="button"
                        data-testid="readability-check-row"
                        data-problem-kind={problem.kind}
                        data-line-index={lineIndex ?? undefined}
                        aria-pressed={isSelected}
                        onClick={() => onSelectProblem(problem)}
                        className={`flex w-full min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 rounded border px-1.5 py-1 text-left text-[11px] transition-colors motion-reduce:transition-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600 ${
                          isSelected
                            ? 'border-amber-400 bg-amber-100/80 text-amber-950'
                            : 'border-transparent text-amber-900 hover:bg-amber-50'
                        }`}
                      >
                        <span className="shrink-0 rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 font-semibold text-amber-800">
                          {problem.tag}
                        </span>
                        {lineIndex !== null && (
                          <span className="shrink-0 rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 font-semibold text-indigo-700">
                            Line {lineIndex + 1}
                          </span>
                        )}
                        <span className="min-w-0 break-words">{problem.message}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
