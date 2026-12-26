import { useEffect, useMemo, useState } from 'react';
import { compareTypedWorkflows, type WorkflowDiffStatus } from '../../parser/workflowCompare';
import { useDiagramStore } from '../../store/diagramStore';

const BADGE: Record<Exclude<WorkflowDiffStatus, 'unchanged'>, { text: string; cls: string }> = {
  added: { text: '+ Added', cls: 'border-emerald-300 bg-emerald-50 text-emerald-800' },
  removed: { text: '− Removed', cls: 'border-red-300 bg-red-50 text-red-800' },
  modified: { text: '~ Modified', cls: 'border-amber-300 bg-amber-50 text-amber-900' },
};

const BTN = 'min-h-6 rounded border bg-white px-2 py-0.5 text-[11px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600';
const AREA = 'w-full rounded border border-slate-300 bg-white p-2 font-mono text-xs text-slate-800 focus:border-indigo-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600';

// DT-COMPARE-14 (#206): local read-only overlay diff panel (Baseline vs Revised).
export function WorkflowComparePanel({
  initialBaseline,
  initialRevised,
  onExit,
  onNotify,
}: {
  initialBaseline: string;
  initialRevised: string;
  onExit: () => void;
  onNotify?: (kind: 'success' | 'error', message: string) => void;
}) {
  const setCompareOverlay = useDiagramStore(s => s.setCompareOverlay);
  const [baselineText, setBaselineText] = useState(initialBaseline);
  const [revisedText, setRevisedText] = useState(initialRevised);

  const comparison = useMemo(() => compareTypedWorkflows(baselineText, revisedText), [baselineText, revisedText]);

  useEffect(() => {
    setCompareOverlay(
      comparison.ok
        ? {
            overlayDiagram: comparison.overlayDiagram,
            nodeStatus: comparison.nodeStatus,
            edgeStatus: comparison.edgeStatus,
            summaryHeadline: comparison.headline,
          }
        : null,
    );
  }, [comparison, setCompareOverlay]);

  useEffect(() => () => { setCompareOverlay(null); }, [setCompareOverlay]);

  const copySummary = async () => {
    if (!comparison.ok) return;
    try {
      await navigator.clipboard.writeText(comparison.plainTextSummary);
      onNotify?.('success', 'Copied workflow diff summary.');
    } catch {
      onNotify?.('error', 'Could not copy diff summary.');
    }
  };

  return (
    <section data-testid="workflow-compare-panel" aria-label="Compare workflow versions" className="mx-3 mb-2 rounded-md border border-indigo-200 bg-indigo-50/70 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xs font-semibold text-indigo-900">Compare versions</h2>
        <div className="flex flex-wrap items-center gap-1.5">
          <button type="button" data-testid="compare-swap" onClick={() => { setBaselineText(revisedText); setRevisedText(baselineText); }} className={`${BTN} border-slate-200 text-slate-700 hover:border-indigo-300 hover:text-indigo-700`}>
            Swap
          </button>
          {comparison.ok && (
            <button type="button" data-testid="compare-copy-summary" onClick={() => void copySummary()} className={`${BTN} border-indigo-200 text-indigo-700 hover:border-indigo-400`}>
              Copy diff
            </button>
          )}
          <button type="button" data-testid="exit-compare" onClick={onExit} className={`${BTN} border-slate-300 text-slate-700 hover:border-slate-400 hover:bg-slate-50`}>
            Exit compare
          </button>
        </div>
      </div>

      <p className="mt-1 text-[11px] text-slate-600">Read-only overlay preview — exiting leaves your active workflow untouched.</p>

      <div className="mt-2 grid grid-cols-1 gap-2">
        <div>
          <label htmlFor="compare-baseline-input" className="mb-1 block text-[11px] font-semibold text-slate-700">Baseline typed workflow</label>
          <textarea id="compare-baseline-input" data-testid="compare-baseline-input" value={baselineText} onChange={e => setBaselineText(e.target.value)} rows={4} placeholder="Paste baseline typed steps..." className={AREA} />
        </div>
        <div>
          <label htmlFor="compare-revised-input" className="mb-1 block text-[11px] font-semibold text-slate-700">Revised typed workflow</label>
          <textarea id="compare-revised-input" data-testid="compare-revised-input" value={revisedText} onChange={e => setRevisedText(e.target.value)} rows={4} placeholder="Paste revised typed steps..." className={AREA} />
        </div>
      </div>

      {!comparison.ok ? (
        <p data-testid="compare-error" role="alert" className="mt-2 rounded border border-red-200 bg-red-50 px-2 py-1 text-[11px] font-medium text-red-700">
          {comparison.error}
        </p>
      ) : (
        <div data-testid="compare-diff-summary" aria-live="polite" className="mt-2 rounded border border-slate-200 bg-white/90 px-2 py-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-slate-700">Diff summary</span>
            <span data-testid="compare-diff-headline" className={`text-[11px] font-semibold ${comparison.hasChanges ? 'text-indigo-800' : 'text-emerald-700'}`}>
              {comparison.headline}
            </span>
          </div>
          {comparison.items.length > 0 && (
            <ul data-testid="compare-diff-list" aria-label="Workflow differences" className="mt-1.5 max-h-44 space-y-1 overflow-y-auto">
              {comparison.items.map(item => {
                const badge = BADGE[item.status];
                return (
                  <li key={`${item.status}-${item.target}-${item.id}`} data-testid="compare-diff-item" data-diff-status={item.status} data-diff-target={item.target} className="flex items-start gap-1.5 text-[11px] text-slate-800">
                    <span className={`shrink-0 rounded border px-1.5 py-0.5 font-semibold ${badge.cls}`}>{badge.text}</span>
                    <span className="min-w-0 break-words">{item.text}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
