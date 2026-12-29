import { describe, expect, it } from 'vitest';
import { parseDiagram } from '../parser/parser';
import { plainStepsToDSL } from '../parser/plainSteps';
import type { FlowNode, ParsedDiagram } from '../store/types';
import {
  computeConnectionRouting,
} from '../components/Canvas/connectionRouting';
import { sideFromHandleId, slotFromHandleId } from '../components/Canvas/architectureHandleIds';
import { isUpstreamEdge } from '../components/Canvas/loopEdge';
import { layoutFlowDiagram, type FlowLayoutNode, type LayoutBox } from './flowLayout';
import {
  EDGE_LABEL_MAX_WIDTH,
  countEdgeNodeCrossings,
  countLabelCollisions,
  estimateEdgeLabelBox,
  inspectLabelCollisions,
  routeFlowEdges,
  segmentIntersectsBox,
  type FlowRouteEdgeInput,
  type RoutedFlowEdge,
} from './flowRouting';
import { SHIPPED_EXAMPLES } from '../examples/shippedExampleWorkflow';
import { FLOW_ROUTE_TEST_HOOK, installFlowRouteTestHook } from './flowRouteTestHook';

function flowNodeTypeOf(node: FlowNode): string {
  const kind = node.properties?.nodeType;
  if (node.isStart && !kind) return 'start';
  if (node.isEnd && !kind) return 'end';
  return kind ?? 'flow';
}

function layoutAndRoute(parsed: ParsedDiagram): {
  boxes: LayoutBox[];
  edges: RoutedFlowEdge[];
} {
  const direction = parsed.direction ?? 'TB';
  const flowNodes: FlowLayoutNode[] = parsed.nodes
    .filter((n): n is FlowNode => n.type === 'flow')
    .map(n => ({
      id: n.id,
      type: flowNodeTypeOf(n),
      label: n.properties.label ?? n.name,
      system: n.properties.system,
      duration: n.properties.duration,
      role: n.properties.role,
    }));

  const layout = layoutFlowDiagram(
    flowNodes,
    parsed.edges.map(e => ({ from: e.from, to: e.to, label: e.label })),
    { direction, pins: parsed.pins },
  );

  const boxes = Array.from(layout.boxes.values());
  const boxById = layout.boxes;

  const preparedEdges = parsed.edges.map(edge => {
    if (edge.sourceSide && edge.targetSide) return edge;
    const from = boxById.get(edge.from);
    const to = boxById.get(edge.to);
    if (!isUpstreamEdge(from, to, direction)) return edge;
    const side = direction === 'LR' ? ('top' as const) : ('left' as const);
    return { ...edge, sourceSide: side, targetSide: side };
  });

  const conn = computeConnectionRouting(
    preparedEdges,
    boxes.map(b => ({ id: b.id!, position: { x: b.x, y: b.y }, width: b.width, height: b.height })),
  );

  const inputs: FlowRouteEdgeInput[] = parsed.edges.map(edge => {
    const route = conn.edgeRoutes.get(edge.id);
    const sourceSide = sideFromHandleId(route?.sourceHandle);
    const targetSide = sideFromHandleId(route?.targetHandle);
    const sourceSlot = slotFromHandleId(route?.sourceHandle);
    const targetSlot = slotFromHandleId(route?.targetHandle);
    const srcSlots = conn.nodeSlots.get(edge.from);
    const tgtSlots = conn.nodeSlots.get(edge.to);
    return {
      id: edge.id,
      from: edge.from,
      to: edge.to,
      label: edge.label,
      sourceSide,
      targetSide,
      sourceSlot,
      sourceSlotCount: sourceSide
        ? Math.max(1, srcSlots?.source?.[sourceSide] ?? 0, srcSlots?.target?.[sourceSide] ?? 0)
        : 1,
      targetSlot,
      targetSlotCount: targetSide
        ? Math.max(1, tgtSlots?.source?.[targetSide] ?? 0, tgtSlots?.target?.[targetSide] ?? 0)
        : 1,
    };
  });

  const edges = routeFlowEdges(inputs, boxes, { direction });
  return { boxes, edges };
}

function assertAllOrthogonal(edges: readonly RoutedFlowEdge[]) {
  for (const edge of edges) {
    expect(edge.points.length).toBeGreaterThanOrEqual(2);
    for (let i = 0; i < edge.points.length - 1; i++) {
      const a = edge.points[i];
      const b = edge.points[i + 1];
      const horizontal = Math.abs(b.y - a.y) < 0.5;
      const vertical = Math.abs(b.x - a.x) < 0.5;
      expect(horizontal || vertical, `Non-orthogonal segment on ${edge.id}: (${a.x},${a.y}) -> (${b.x},${b.y})`).toBe(true);
    }
  }
}

const DECISION_ELSE_STEPS = [
  'Model: read the support ticket',
  'Draft a reply — reuse the last 3 tickets',
  'then Send the reply',
  'If it bounces then Retry once else Flag for review',
  'Tool: log the outcome',
].join('\n');

const LOOP_STEPS = [
  'Model: draft reply',
  'Check: quality ok?',
  'If no then go back to draft reply',
  'Send',
].join('\n');

const PARALLEL_STEPS = [
  'Receive order',
  'Check stock and at the same time Check payment',
  'Ship order',
].join('\n');

const TWO_LOOPS_DSL = `diagram: flow
title: Two Loops Workflow
direction: TB
Draft -> Review
Review ->|Needs polish| Draft
Review ->|Approved| QA
QA ->|Bug found| Review
QA ->|Pass| Ship
Draft ->|Fast track| Ship
node Draft { role: model, label: "Draft release notes" }
node Review { role: check, label: "Peer review" }
node QA { role: tool, label: "Run QA suite" }
node Ship { label: "Publish release" }
`;

const SKIP_AHEAD_DSL = `diagram: flow
title: Forward Skip Spine
direction: TB
Step1 -> Step2
Step2 -> Step3
Step3 -> Step4
Step1 ->|Skip ahead| Step4
node Step1 { label: "Receive order" }
node Step2 { label: "Manual audit" }
node Step3 { label: "Manager sign-off" }
node Step4 { label: "Dispatch shipment" }
`;

const LARGE_24_NODE_DSL = `diagram: flow
title: Enterprise Claims Processing (24 nodes)
direction: TB
start Intake
Intake -> ValidateForm
ValidateForm -> LookupPolicy
LookupPolicy -> CheckDocs
CheckDocs -> PolicyActive
PolicyActive ->|Yes| ParallelFork
PolicyActive ->|No| RejectInactive
RejectInactive -> NotifyDenial
ParallelFork -> FraudCheck
ParallelFork -> CoverageCheck
ParallelFork -> DuplicateCheck
FraudCheck -> ParallelJoin
CoverageCheck -> ParallelJoin
DuplicateCheck -> ParallelJoin
ParallelJoin -> RiskScore
RiskScore ->|Low| AutoApprove
RiskScore ->|High| SeniorReview
SeniorReview -> NeedMoreInfo
NeedMoreInfo ->|Yes| RequestDocs
RequestDocs ->|Resubmit| ValidateForm
NeedMoreInfo ->|No| ManualDecision
ManualDecision ->|Approve| AutoApprove
ManualDecision ->|Deny| NotifyDenial
AutoApprove -> IssuePayout
IssuePayout -> ArchiveRecord
NotifyDenial -> ArchiveRecord
ArchiveRecord -> Done

node Intake { label: "Receive claim intake" }
node ValidateForm {
  role: check
  label: "Validate claim form fields"
}
node LookupPolicy {
  type: data
  label: "Policy & coverage store"
}
node CheckDocs {
  type: document
  label: "Attached medical & incident report"
}
node PolicyActive {
  type: decision
  label: "Is policy active on loss date?"
}
node RejectInactive {
  role: model
  label: "Draft inactive policy notice"
}
node ParallelFork {
  type: gatewayparallel
  label: "in parallel"
}
node FraudCheck {
  role: tool
  label: "Run automated fraud signals"
}
node CoverageCheck {
  role: model
  label: "Evaluate coverage exclusions carefully"
}
node DuplicateCheck {
  role: tool
  label: "Check duplicate claims"
}
node ParallelJoin {
  type: gatewayparallel
  label: "join"
}
node RiskScore {
  type: decision
  label: "Risk threshold check"
}
node AutoApprove {
  role: tool
  label: "Calculate approved payout"
}
node SeniorReview {
  role: human
  label: "Senior claims adjuster manual review"
}
node NeedMoreInfo {
  type: decision
  label: "Need more documents?"
}
node RequestDocs {
  role: human
  label: "Request missing evidence"
}
node ManualDecision {
  type: decision
  label: "Approve claim?"
}
node IssuePayout {
  role: tool
  label: "Trigger bank transfer"
}
node NotifyDenial {
  role: model
  label: "Send denial explanation"
}
node ArchiveRecord {
  type: data
  label: "Compliance audit ledger"
}
node Done {
  type: terminator
  label: "Claim closed"
}
`;

describe('pure crossing & label-collision predicates (DT-AI-ROUTE-03 Must 1 & 2)', () => {
  it('detects segment-vs-rectangle intersections and excludes an edge’s own endpoints', () => {
    const startBox: LayoutBox = { id: 'a', x: 100, y: 0, width: 100, height: 50 };
    const middleBox: LayoutBox = { id: 'b', x: 100, y: 100, width: 100, height: 50 };
    const endBox: LayoutBox = { id: 'c', x: 100, y: 200, width: 100, height: 50 };

    expect(segmentIntersectsBox({ x: 150, y: 50 }, { x: 150, y: 200 }, middleBox)).toBe(true);
    expect(segmentIntersectsBox({ x: 240, y: 50 }, { x: 240, y: 200 }, middleBox)).toBe(false);

    const crossingEdge = {
      id: 'a_to_c',
      from: 'a',
      to: 'c',
      points: [
        { x: 150, y: 50 },
        { x: 150, y: 200 },
      ],
    };
    const routedAroundEdge = {
      id: 'a_to_c',
      from: 'a',
      to: 'c',
      points: [
        { x: 150, y: 50 },
        { x: 150, y: 75 },
        { x: 240, y: 75 },
        { x: 240, y: 175 },
        { x: 150, y: 175 },
        { x: 150, y: 200 },
      ],
    };

    expect(countEdgeNodeCrossings([crossingEdge], [startBox, middleBox, endBox])).toBe(1);
    expect(countEdgeNodeCrossings([routedAroundEdge], [startBox, middleBox, endBox])).toBe(0);
  });

  it('counts both edge-label vs node and edge-label vs edge-label collisions', () => {
    const node: LayoutBox = { id: 'n1', x: 100, y: 100, width: 120, height: 60 };
    const labelOnNode = { id: 'e1', labelBox: { x: 120, y: 110, width: 50, height: 24 } };
    const labelA = { id: 'e2', labelBox: { x: 300, y: 200, width: 60, height: 24 } };
    const labelB = { id: 'e3', labelBox: { x: 330, y: 210, width: 60, height: 24 } };
    const labelClear = { id: 'e4', labelBox: { x: 500, y: 200, width: 50, height: 24 } };

    expect(inspectLabelCollisions([labelOnNode, labelA, labelB, labelClear], [node])).toEqual({
      total: 2,
      labelVsNode: 1,
      labelVsLabel: 1,
    });
    expect(countLabelCollisions([labelA, labelClear], [node])).toBe(0);
  });
});

describe('DT-AI-ROUTE-03 Must 1 & 2 — zero edge-node crossings and zero label collisions across fixtures', () => {
  const cases: Array<[string, () => ParsedDiagram]> = [
    ['decision+else (worked example)', () => parseDiagram(plainStepsToDSL(DECISION_ELSE_STEPS))],
    ['loop', () => parseDiagram(plainStepsToDSL(LOOP_STEPS))],
    ['parallel', () => parseDiagram(plainStepsToDSL(PARALLEL_STEPS))],
    ['two loops', () => parseDiagram(TWO_LOOPS_DSL)],
    ['forward skip-ahead', () => parseDiagram(SKIP_AHEAD_DSL)],
    ['>= 20-node enterprise claims fixture', () => parseDiagram(LARGE_24_NODE_DSL)],
    [
      'decision+else LR (direction: horizontal)',
      () => parseDiagram(plainStepsToDSL(DECISION_ELSE_STEPS).replace('direction: TB', 'direction: horizontal')),
    ],
    [
      'two loops LR (direction: horizontal)',
      () => parseDiagram(TWO_LOOPS_DSL.replace('direction: TB', 'direction: horizontal')),
    ],
  ];

  for (const [name, build] of cases) {
    it(`routes ${name} with 0 edge-node crossings, 0 label collisions, and strictly orthogonal paths`, () => {
      const parsed = build();
      const { boxes, edges } = layoutAndRoute(parsed);

      expect(edges.length).toBeGreaterThan(0);
      assertAllOrthogonal(edges);
      expect(countEdgeNodeCrossings(edges, boxes)).toBe(0);
      expect(countLabelCollisions(edges, boxes)).toBe(0);
    });
  }
});

describe('DT-AI-ROUTE-03 Must 3 — separate return channels for multiple loops', () => {
  it('assigns two distinct return-channel offsets >= 16 px apart on a two-loop TB board', () => {
    const { boxes, edges } = layoutAndRoute(parseDiagram(TWO_LOOPS_DSL));
    const returns = edges.filter(e => e.isReturn);
    expect(returns).toHaveLength(2);
    expect(returns[0].returnChannel).toBeDefined();
    expect(returns[1].returnChannel).toBeDefined();
    expect(Math.abs(returns[0].returnChannel! - returns[1].returnChannel!)).toBeGreaterThanOrEqual(16);
    expect(countEdgeNodeCrossings(edges, boxes)).toBe(0);
    expect(countLabelCollisions(edges, boxes)).toBe(0);
  });

  it('assigns two distinct return-channel offsets >= 16 px apart on a two-loop LR board', () => {
    const lrDsl = TWO_LOOPS_DSL.replace('direction: TB', 'direction: horizontal');
    const { boxes, edges } = layoutAndRoute(parseDiagram(lrDsl));
    const returns = edges.filter(e => e.isReturn);
    expect(returns).toHaveLength(2);
    expect(Math.abs(returns[0].returnChannel! - returns[1].returnChannel!)).toBeGreaterThanOrEqual(16);
    expect(countEdgeNodeCrossings(edges, boxes)).toBe(0);
    expect(countLabelCollisions(edges, boxes)).toBe(0);
  });
});

describe('DT-AI-ROUTE-03 Must 4 — orthogonal, deterministic skip-ahead routing', () => {
  it('routes forward skip-ahead edges around intermediate spine nodes on a deterministic side', () => {
    const parsed = parseDiagram(SKIP_AHEAD_DSL);
    const first = layoutAndRoute(parsed);
    const second = layoutAndRoute(parsed);

    expect(first.edges).toEqual(second.edges);

    const skip = first.edges.find(e => e.from === 'step1' && e.to === 'step4')!;
    expect(skip).toBeDefined();
    expect(skip.isReturn).toBe(false);
    // Must bypass Step2 and Step3 via a side channel (more than a straight 2-point drop).
    expect(skip.points.length).toBeGreaterThanOrEqual(4);
    const step2 = first.boxes.find(b => b.id === 'step2')!;
    const bypassedSideX = skip.points.some(p => p.x > step2.x + step2.width);
    expect(bypassedSideX).toBe(true);
    expect(countEdgeNodeCrossings(first.edges, first.boxes)).toBe(0);
    expect(countLabelCollisions(first.edges, first.boxes)).toBe(0);
  });
});

describe('DT-AI-ROUTE-03 Must 7 — DEV-only geometry test hook', () => {
  it('installs window.__flowRouteGeometry only when enabled (DEV) and cleans up on unmount', () => {
    const host = window as Window & { [FLOW_ROUTE_TEST_HOOK]?: unknown };
    expect(installFlowRouteTestHook(() => ({
      nodes: [],
      edges: [],
      edgeNodeCrossings: 0,
      labelCollisions: 0,
      labelCollisionDetail: { total: 0, labelVsNode: 0, labelVsLabel: 0 },
      returnChannels: [],
    }), false)).toBeUndefined();
    expect(host[FLOW_ROUTE_TEST_HOOK]).toBeUndefined();

    const cleanup = installFlowRouteTestHook(() => ({
      nodes: [],
      edges: [],
      edgeNodeCrossings: 0,
      labelCollisions: 0,
      labelCollisionDetail: { total: 0, labelVsNode: 0, labelVsLabel: 0 },
      returnChannels: [],
    }), true);
    expect(typeof host[FLOW_ROUTE_TEST_HOOK]).toBe('function');
    cleanup?.();
    expect(host[FLOW_ROUTE_TEST_HOOK]).toBeUndefined();
  });
});

describe('DT-LABEL-02 — short edge label boxes and zero node overlap on shipped examples', () => {
  it('caps estimated edge label width to EDGE_LABEL_MAX_WIDTH while leaving short labels unchanged', () => {
    const shortBox = estimateEdgeLabelBox('Yes', 200, 100);
    const longBox = estimateEdgeLabelBox(
      'Requires regional compliance officer approval before automated wire payout',
      200,
      100,
    );
    expect(shortBox.width).toBeLessThan(EDGE_LABEL_MAX_WIDTH);
    expect(longBox.width).toBe(EDGE_LABEL_MAX_WIDTH);
  });

  it('places every edge label off all nodes across all shipped examples', () => {
    expect(SHIPPED_EXAMPLES.length).toBeGreaterThanOrEqual(3);
    for (const example of SHIPPED_EXAMPLES) {
      const parsed = parseDiagram(example.dsl);
      const { boxes, edges } = layoutAndRoute(parsed);
      expect(countEdgeNodeCrossings(edges, boxes), `Crossing on ${example.id}`).toBe(0);
      expect(countLabelCollisions(edges, boxes), `Label collision on ${example.id}`).toBe(0);
    }
  });

  it('keeps verbose forward and loop edge labels compact and clear of all nodes', () => {
    const verboseDsl = `diagram: flow
title: Verbose Edge Labels
direction: TB
Review -> Check
Check ->|"Approved by regional compliance officer after secondary verification"| Ship
Check ->|"Needs revision before final customer delivery sign-off"| Review
Check ->|"No"| Escalate
node Review { role: model, label: "Draft compliance notice" }
node Check { type: decision, role: check, label: "Ready to send?" }
node Ship { role: tool, label: "Send notice" }
node Escalate { role: human, label: "Escalate case" }
`;
    const parsed = parseDiagram(verboseDsl);
    const { boxes, edges } = layoutAndRoute(parsed);

    expect(countEdgeNodeCrossings(edges, boxes)).toBe(0);
    expect(countLabelCollisions(edges, boxes)).toBe(0);
    for (const edge of edges) {
      if (edge.labelBox) {
        expect(edge.labelBox.width).toBeLessThanOrEqual(EDGE_LABEL_MAX_WIDTH);
      }
    }
  });
});
