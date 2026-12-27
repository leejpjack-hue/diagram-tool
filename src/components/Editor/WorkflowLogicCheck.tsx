import { useDeferredValue, useMemo, useState } from 'react';
import {
  analyzeWorkflowLogic,
  type WorkflowLogicFinding,
} from '../../parser/workflowLogicCheck';
import type { ParsedDiagram } from '../../store/types';

// DT-LOGIC-01 (#219) + DT-LOGIC-02 (#220): local-only workflow logic gap list
// for Flow boards (unreachable steps, missing decision branches, exitless loops).
// Renders nothing when the board has no logic gaps; clicking a finding
// highlights the node(s) on the canvas and selects its typed/DSL line without
// rewriting any source text.
export function WorkflowLogicCheck({
  diagram,
  stepsText,
  dslText,
  selectedFindingId,
  onSelectFinding,
}: {
  diagram: ParsedDiagram | null;
  stepsText: string;
  dslText: string;
  selectedFindingId: string | null;
  onSelectFinding: (finding: WorkflowLogicFinding) => void;
}) {
  const [open, setOpen] = useState(true);
  const deferredStepsText = useDeferredValue(stepsText);

  const report = useMemo(
    () => analyzeWorkflowLogic({
      diagram,
      stepsText: deferredStepsText,
      dslText,
    }),
    [diagram, deferredStepsText, dslText],
  );

  const count = report.findings.length;
  if (count === 0) return null;

  return (
    <section
      data-testid="workflow-logic-check"
      aria-label="Workflow logic check"
      className="mx-3 mb-2 shrink-0 rounded-md border border-rose-200 bg-rose-50/60 px-2.5 py-2 shadow-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          data-testid="logic-check-toggle"
          aria-expanded={open}
          aria-controls="logic-check-list"
          onClick={() => setOpen(prev => !prev)}
          className="text-[11px] font-semibold text-rose-800 hover:text-rose-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-rose-600"
        >
          {open ? '▾' : '▸'} Logic check
        </button>
        <span
          data-testid="logic-check-count"
          aria-live="polite"
          className="text-[11px] font-semibold text-rose-700 tabular-nums"
        >
          {count} {count === 1 ? 'gap' : 'gaps'}
        </span>
      </div>
      {open && (
        <ul
          id="logic-check-list"
          data-testid="logic-check-list"
          aria-label="Workflow logic findings"
          className="mt-1.5 max-h-36 space-y-1 overflow-y-auto pr-1"
        >
          {report.findings.map(finding => {
            const isSelected = selectedFindingId === finding.id;
            const lineLabel = finding.typedLineIndex !== null
              ? `Line ${finding.typedLineIndex + 1}`
              : finding.dslLineNumber !== null
                ? `DSL ${finding.dslLineNumber}`
                : null;
            return (
              <li key={finding.id}>
                <button
                  type="button"
                  data-testid="logic-check-row"
                  data-finding-kind={finding.kind}
                  data-node-id={finding.nodeId}
                  data-node-ids={finding.nodeIds.join(',')}
                  data-line-index={finding.typedLineIndex ?? undefined}
                  data-dsl-line={finding.dslLineNumber ?? undefined}
                  aria-pressed={isSelected}
                  onClick={() => onSelectFinding(finding)}
                  className={`flex w-full min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-0.5 rounded border px-2 py-1 text-left text-[11px] leading-snug transition-colors motion-reduce:transition-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-rose-600 ${
                    isSelected
                      ? 'border-rose-400 bg-rose-100 text-rose-950'
                      : 'border-rose-200/70 bg-white/90 text-rose-900 hover:border-rose-300 hover:bg-rose-50'
                  }`}
                >
                  <span
                    className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                      finding.kind === 'missing-branch'
                        ? 'border-amber-300 bg-amber-50 text-amber-900'
                        : 'border-rose-300 bg-rose-50 text-rose-800'
                    }`}
                  >
                    {finding.tag}
                  </span>
                  {lineLabel && (
                    <span className="shrink-0 rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
                      {lineLabel}
                    </span>
                  )}
                  <span className="min-w-0 break-words">{finding.message}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
