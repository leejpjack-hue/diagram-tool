import type {
  FlowReadabilityProblem,
  FlowReadabilityProblemKind,
} from '../../utils/flowReadability';

export type ReadabilityProblemGroupKey =
  | 'overlaps'
  | 'arrows-through-nodes'
  | 'colliding-labels';

export interface ReadabilityProblemGroup {
  key: ReadabilityProblemGroupKey;
  label: string;
  count: number;
  problems: FlowReadabilityProblem[];
}

const READABILITY_GROUP_ORDER: ReadonlyArray<{
  key: ReadabilityProblemGroupKey;
  label: string;
}> = [
  { key: 'overlaps', label: 'Overlaps' },
  { key: 'arrows-through-nodes', label: 'Arrows through nodes' },
  { key: 'colliding-labels', label: 'Colliding labels' },
];

function groupKeyForKind(kind: FlowReadabilityProblemKind): ReadabilityProblemGroupKey {
  if (kind === 'node-overlap') return 'overlaps';
  if (kind === 'arrow-through-node') return 'arrows-through-nodes';
  return 'colliding-labels';
}

/**
 * DT-FIX-02 (#222): group Flow readability findings into Overlaps, Arrows
 * through nodes, and Colliding labels with counts, omitting empty groups.
 * Preserves problem order within each group and never alters detection rules.
 */
export function groupReadabilityProblems(
  problems: readonly FlowReadabilityProblem[],
): ReadabilityProblemGroup[] {
  if (problems.length === 0) return [];
  const buckets = new Map<ReadabilityProblemGroupKey, FlowReadabilityProblem[]>();
  for (const problem of problems) {
    const key = groupKeyForKind(problem.kind);
    const list = buckets.get(key);
    if (list) list.push(problem);
    else buckets.set(key, [problem]);
  }
  const groups: ReadabilityProblemGroup[] = [];
  for (const meta of READABILITY_GROUP_ORDER) {
    const items = buckets.get(meta.key);
    if (!items || items.length === 0) continue;
    groups.push({
      key: meta.key,
      label: meta.label,
      count: items.length,
      problems: items,
    });
  }
  return groups;
}
