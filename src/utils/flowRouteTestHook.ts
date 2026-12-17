// DT-AI-ROUTE-03 — DEV-only read-only geometry seam for Playwright verification.
// Production builds pass `import.meta.env.DEV` (false) and never install it.

import { canInstallDiagramDslTestHook } from './devTestHook';
import type { LayoutBox } from './flowLayout';
import type { LabelCollisionReport, RoutedFlowEdge } from './flowRouting';

export const FLOW_ROUTE_TEST_HOOK = '__flowRouteGeometry';

export interface FlowRouteGeometrySnapshot {
  nodes: LayoutBox[];
  edges: RoutedFlowEdge[];
  edgeNodeCrossings: number;
  labelCollisions: number;
  labelCollisionDetail: LabelCollisionReport;
  returnChannels: Array<{ id: string; channel: number }>;
}

export function installFlowRouteTestHook(
  getter: () => FlowRouteGeometrySnapshot,
  enabled = canInstallDiagramDslTestHook(),
): (() => void) | undefined {
  if (!enabled) return undefined;
  const host = window as Window & {
    [FLOW_ROUTE_TEST_HOOK]?: () => FlowRouteGeometrySnapshot;
  };
  host[FLOW_ROUTE_TEST_HOOK] = getter;
  return () => {
    delete host[FLOW_ROUTE_TEST_HOOK];
  };
}
