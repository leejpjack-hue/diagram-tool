import { describe, expect, it } from 'vitest';
import { parseDiagram } from '../parser/parser';
import { plainStepsToDSL } from '../parser/plainSteps';
import type { FlowNode, ParsedDiagram } from '../store/types';
import {
  FLOW_MIN_BOXES,
  FLOW_MIN_GAP,
  boxesOverlap,
  countNodeOverlaps,
  estimateFlowNodeBox,
  layoutFlowDiagram,
  type FlowLayoutNode,
  type LayoutBox,
} from './flowLayout';

function flowNodeTypeOf(node: FlowNode): string {
  const kind = node.properties?.nodeType;
  if (node.isStart && !kind) return 'start';
  if (node.isEnd && !kind) return 'end';
  return kind ?? 'flow';
}

function layoutParsedFlow(parsed: ParsedDiagram) {
  const nodes: FlowLayoutNode[] = parsed.nodes
    .filter((n): n is FlowNode => n.type === 'flow')
    .map(n => ({
      id: n.id,
      type: flowNodeTypeOf(n),
      label: n.properties.label ?? n.name,
      system: n.properties.system,
      duration: n.properties.duration,
      role: n.properties.role,
    }));
  const edges = parsed.edges.map(e => ({ from: e.from, to: e.to, label: e.label }));
  return layoutFlowDiagram(nodes, edges, {
    direction: parsed.direction ?? 'TB',
    pins: parsed.pins,
  });
}

function layoutSteps(steps: string, direction?: 'horizontal' | 'vertical') {
  let dsl = plainStepsToDSL(steps);
  if (direction === 'horizontal') {
    dsl = dsl.replace('direction: TB', 'direction: horizontal');
  }
  const parsed = parseDiagram(dsl);
  return { parsed, result: layoutParsedFlow(parsed) };
}

function centerX(box: LayoutBox): number {
  return box.x + box.width / 2;
}

function centerY(box: LayoutBox): number {
  return box.y + box.height / 2;
}

const LINEAR_STEPS = [
  'Receive ticket',
  'Verify account details',
  'Draft response',
  'Send reply',
  'Close ticket',
].join('\n');

const DECISION_ELSE_STEPS = [
  'Receive support ticket',
  'Draft a reply',
  'then Send the reply',
  'If it bounces then Retry once else Flag for review',
].join('\n');

const WORKED_EXAMPLE_STEPS = [
  'Model: read the support ticket',
  'Draft a reply — reuse the last 3 tickets',
  'then Send the reply',
  'If it bounces then Retry once else Flag for review',
  'Tool: log the outcome',
].join('\n');

const PARALLEL_STEPS = [
  'Receive order',
  'Check stock and at the same time Check payment',
  'Ship order',
].join('\n');

const LOOP_STEPS = [
  'Model: draft reply',
  'Check: quality ok?',
  'If no then go back to draft reply',
  'Send',
].join('\n');

const ROLE_PREFIXED_STEPS = [
  'Human: submit expense claim',
  'Data: receipt archive',
  'Model: extract line items',
  'Tool: check policy limits',
  'Check: manager review',
  'If over limit then Human: finance approval else Tool: schedule payout',
  'File: audit report',
].join('\n');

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
RequestDocs -> ValidateForm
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

describe('countNodeOverlaps & boxesOverlap (DT-AI-LAYOUT-02 Must 4)', () => {
  it('returns 0 for disjoint and edge-touching boxes and counts intersecting pairs', () => {
    const a: LayoutBox = { id: 'a', x: 0, y: 0, width: 100, height: 60 };
    const b: LayoutBox = { id: 'b', x: 100, y: 0, width: 100, height: 60 }; // touches edge only
    const c: LayoutBox = { id: 'c', x: 50, y: 20, width: 100, height: 60 }; // overlaps both a and b

    expect(boxesOverlap(a, b)).toBe(false);
    expect(boxesOverlap(a, b, FLOW_MIN_GAP)).toBe(true);
    expect(countNodeOverlaps([a, b])).toBe(0);
    expect(countNodeOverlaps([a, c])).toBe(1);
    expect(countNodeOverlaps([a, b, c])).toBe(2);
  });
});

describe('DT-AI-LAYOUT-02 Must 1 — branch siblings side by side (TB)', () => {
  it('places decision+else branches side by side on the same row with different x', () => {
    const { result } = layoutSteps(DECISION_ELSE_STEPS);
    const decision = result.boxes.get('it_bounces')!;
    const retry = result.boxes.get('retry_once')!;
    const flag = result.boxes.get('flag_for_review')!;

    expect(decision).toBeDefined();
    expect(retry).toBeDefined();
    expect(flag).toBeDefined();

    expect(retry.y).toBe(flag.y);
    expect(retry.x).not.toBe(flag.x);
    expect(retry.x + retry.width + FLOW_MIN_GAP).toBeLessThanOrEqual(flag.x);
    expect(retry.y).toBeGreaterThanOrEqual(decision.y + decision.height + FLOW_MIN_GAP);
    expect(countNodeOverlaps(Array.from(result.boxes.values()), FLOW_MIN_GAP)).toBe(0);
  });

  it('places parallel branches side by side on the same row between fork and join', () => {
    const { result } = layoutSteps(PARALLEL_STEPS);
    const fork = result.boxes.get('in_parallel')!;
    const stock = result.boxes.get('check_stock')!;
    const payment = result.boxes.get('check_payment')!;
    const join = result.boxes.get('join')!;

    expect(stock.y).toBe(payment.y);
    expect(stock.x).not.toBe(payment.x);
    expect(stock.x + stock.width + FLOW_MIN_GAP).toBeLessThanOrEqual(payment.x);
    expect(stock.y).toBeGreaterThanOrEqual(fork.y + fork.height + FLOW_MIN_GAP);
    expect(join.y).toBeGreaterThanOrEqual(stock.y + stock.height + FLOW_MIN_GAP);
    expect(countNodeOverlaps(Array.from(result.boxes.values()), FLOW_MIN_GAP)).toBe(0);
  });
});

describe('DT-AI-LAYOUT-02 Must 2 — spine stays straight', () => {
  it('keeps a linear workflow aligned on one straight spine column', () => {
    const { result } = layoutSteps(LINEAR_STEPS);
    const boxes = Array.from(result.boxes.values());
    expect(boxes.length).toBe(5);

    const spineCx = centerX(boxes[0]);
    for (let i = 1; i < boxes.length; i++) {
      expect(Math.abs(centerX(boxes[i]) - spineCx)).toBeLessThanOrEqual(1);
      expect(boxes[i].y).toBeGreaterThanOrEqual(boxes[i - 1].y + boxes[i - 1].height + FLOW_MIN_GAP);
    }
  });

  it('keeps linear steps of mixed widths and kinds centered on the same spine', () => {
    const parsed = parseDiagram(`diagram: flow
title: Mixed Spine
direction: TB
start Begin
Begin -> LongStep
LongStep -> Decide
Decide -> EndStep
node LongStep {
  label: "Validate customer identity and credit profile"
}
node Decide {
  type: decision
  label: "All checks passed?"
}
node EndStep {
  type: terminator
  label: "Done"
}
`);
    const result = layoutParsedFlow(parsed);
    const ids = ['begin', 'longstep', 'decide', 'endstep'];
    const cxs = ids.map(id => centerX(result.boxes.get(id)!));
    for (const cx of cxs) {
      expect(Math.abs(cx - cxs[0])).toBeLessThanOrEqual(1);
    }
    expect(countNodeOverlaps(Array.from(result.boxes.values()), FLOW_MIN_GAP)).toBe(0);
  });

  it('keeps fork, join, and post-join steps on the same spine in a parallel workflow', () => {
    const { result } = layoutSteps(PARALLEL_STEPS);
    const spineIds = ['receive_order', 'in_parallel', 'join', 'ship_order'];
    const cxs = spineIds.map(id => centerX(result.boxes.get(id)!));
    for (const cx of cxs) {
      expect(Math.abs(cx - cxs[0])).toBeLessThanOrEqual(1);
    }
  });
});

describe('DT-AI-LAYOUT-02 Must 3 — size-aware boxes and >= 40 px gaps', () => {
  it('respects minimum boxes for every node kind and expands for long labels', () => {
    for (const [kind, min] of Object.entries(FLOW_MIN_BOXES)) {
      const shortBox = estimateFlowNodeBox({ type: kind, label: 'OK' });
      expect(shortBox.width).toBeGreaterThanOrEqual(min.width);
      expect(shortBox.height).toBeGreaterThanOrEqual(min.height);
    }

    const shortDecision = estimateFlowNodeBox({ type: 'decision', label: 'ok?' });
    const longDecision = estimateFlowNodeBox({
      type: 'decision',
      label: 'Does the invoice exceed the regional compliance limit?',
    });
    expect(shortDecision.width).toBeGreaterThanOrEqual(112);
    expect(shortDecision.height).toBeGreaterThanOrEqual(112);
    expect(longDecision.width).toBeGreaterThan(shortDecision.width);

    const shortProcess = estimateFlowNodeBox({ type: 'flow', label: 'Send' });
    const longProcess = estimateFlowNodeBox({
      type: 'flow',
      label: 'Verify customer identity against external compliance watchlist and sanctions database',
    });
    expect(longProcess.width).toBeGreaterThan(shortProcess.width);
    expect(longProcess.height).toBeGreaterThan(shortProcess.height);

    const longData = estimateFlowNodeBox({
      type: 'data',
      label: 'Historical customer support ticket archive',
    });
    expect(longData.width).toBeGreaterThan(FLOW_MIN_BOXES.data.width);

    // DT-LABEL-01 (#225): ultra-long 5+ line labels stay capped at 2 wrapped lines in box height.
    const twoLineProcess = estimateFlowNodeBox({
      type: 'flow',
      label: 'Verify customer identity against external compliance watchlist and sanctions database',
    });
    const ultraLongProcess = estimateFlowNodeBox({
      type: 'flow',
      label:
        'Verify customer identity against external compliance watchlist, global sanctions registry, PEP screening list, and regional anti-money-laundering audit records before approving settlement payout',
    });
    expect(ultraLongProcess.width).toBe(twoLineProcess.width);
    expect(ultraLongProcess.height).toBe(twoLineProcess.height);

    const ultraLongDecision = estimateFlowNodeBox({
      type: 'decision',
      label:
        'Does the incoming cross-border corporate invoice exceed the quarterly regional compliance approval threshold for automated instant settlement?',
    });
    expect(ultraLongDecision.width).toBe(longDecision.width);
    expect(ultraLongDecision.height).toBe(longDecision.height);
  });

  it('maintains >= 40 px gap around large decision diamonds and wide siblings', () => {
    const parsed = parseDiagram(`diagram: flow
title: Long Decision Labels
direction: TB
A -> D
D ->|Yes| B
D ->|No| C
B -> E
C -> E
node A {
  label: "Start compliance intake for corporate onboarding"
}
node D {
  type: decision
  label: "Does beneficial ownership exceed twenty-five percent?"
}
node B {
  label: "Run enhanced due diligence verification with external provider"
}
node C {
  label: "Proceed with standard automated KYC verification checks"
}
node E {
  label: "Record final onboarding outcome in audit ledger"
}
`);
    const result = layoutParsedFlow(parsed);
    const d = result.boxes.get('d')!;
    const b = result.boxes.get('b')!;
    const c = result.boxes.get('c')!;
    const e = result.boxes.get('e')!;

    expect(d.width).toBeGreaterThan(112);
    expect(b.y).toBe(c.y);
    expect(b.y - (d.y + d.height)).toBeGreaterThanOrEqual(FLOW_MIN_GAP);
    expect(c.x - (b.x + b.width)).toBeGreaterThanOrEqual(FLOW_MIN_GAP);
    expect(e.y - Math.max(b.y + b.height, c.y + c.height)).toBeGreaterThanOrEqual(FLOW_MIN_GAP);
    expect(countNodeOverlaps(Array.from(result.boxes.values()), FLOW_MIN_GAP)).toBe(0);
  });
});

describe('DT-AI-LAYOUT-02 Must 4 — zero overlaps across all required flow fixtures', () => {
  const stepFixtures: Array<[string, string]> = [
    ['linear', LINEAR_STEPS],
    ['decision_else', DECISION_ELSE_STEPS],
    ['worked_example', WORKED_EXAMPLE_STEPS],
    ['loop', LOOP_STEPS],
    ['parallel', PARALLEL_STEPS],
    ['role_prefixed', ROLE_PREFIXED_STEPS],
  ];

  for (const [name, steps] of stepFixtures) {
    it(`produces 0 overlaps and >= 40 px clearance for ${name}`, () => {
      const { result } = layoutSteps(steps);
      const boxes = Array.from(result.boxes.values());
      expect(boxes.length).toBeGreaterThan(0);
      expect(countNodeOverlaps(boxes)).toBe(0);
      expect(countNodeOverlaps(boxes, FLOW_MIN_GAP)).toBe(0);
    });
  }

  it('produces 0 overlaps and >= 40 px clearance for a >= 20-node multi-branch + parallel + loop fixture', () => {
    const parsed = parseDiagram(LARGE_24_NODE_DSL);
    const flowNodes = parsed.nodes.filter(n => n.type === 'flow');
    expect(flowNodes.length).toBeGreaterThanOrEqual(20);

    const result = layoutParsedFlow(parsed);
    const boxes = Array.from(result.boxes.values());
    expect(boxes.length).toBe(flowNodes.length);
    expect(countNodeOverlaps(boxes)).toBe(0);
    expect(countNodeOverlaps(boxes, FLOW_MIN_GAP)).toBe(0);

    // Parallel trio sits side by side on the same row.
    const fraud = result.boxes.get('fraudcheck')!;
    const coverage = result.boxes.get('coveragecheck')!;
    const dup = result.boxes.get('duplicatecheck')!;
    expect(fraud.y).toBe(coverage.y);
    expect(coverage.y).toBe(dup.y);
    expect(fraud.x).toBeLessThan(coverage.x);
    expect(coverage.x).toBeLessThan(dup.x);
  });
});

describe('DT-AI-LAYOUT-02 Must 5 — deterministic layout', () => {
  it('produces identical coordinates when run twice on the same source', () => {
    for (const dsl of [
      plainStepsToDSL(DECISION_ELSE_STEPS),
      plainStepsToDSL(PARALLEL_STEPS),
      plainStepsToDSL(LOOP_STEPS),
      LARGE_24_NODE_DSL,
    ]) {
      const parsedA = parseDiagram(dsl);
      const parsedB = parseDiagram(dsl);
      const first = layoutParsedFlow(parsedA);
      const second = layoutParsedFlow(parsedB);

      expect(Array.from(first.positions.entries())).toEqual(Array.from(second.positions.entries()));
      expect(Array.from(first.boxes.entries())).toEqual(Array.from(second.boxes.entries()));
    }
  });
});

describe('DT-AI-LAYOUT-02 Must 6 — human at: positions win', () => {
  it('keeps pinned node coordinates untouched and lays out the rest without overlap', () => {
    const dsl = `diagram: flow
title: Pinned Decision Flow
direction: TB
Receive -> Decide
Decide ->|Yes| Retry
Decide ->|No| Flag
node Receive {
  label: "Receive order"
  at: 120, 60
}
node Decide {
  type: decision
  label: "it bounces"
}
node Retry {
  label: "Retry once"
  at: 640, 420
}
node Flag {
  label: "Flag for review"
}
`;
    const parsed = parseDiagram(dsl);
    const result = layoutParsedFlow(parsed);

    expect(result.positions.get('receive')).toEqual({ x: 120, y: 60 });
    expect(result.positions.get('retry')).toEqual({ x: 640, y: 420 });
    expect(result.positions.get('decide')).toBeDefined();
    expect(result.positions.get('flag')).toBeDefined();
    expect(countNodeOverlaps(Array.from(result.boxes.values()))).toBe(0);
    expect(countNodeOverlaps(Array.from(result.boxes.values()), FLOW_MIN_GAP)).toBe(0);
  });

  it('nudges an unpinned node clear when a human pin lands on its default spot', () => {
    const unpinned = parseDiagram(`diagram: flow
title: Baseline
direction: TB
A -> B -> C
`);
    const base = layoutParsedFlow(unpinned);
    const defaultB = base.positions.get('b')!;

    // Pin A directly onto B's default auto-layout coordinate.
    const collidingPin = parseDiagram(`diagram: flow
title: Colliding Pin
direction: TB
A -> B -> C
node A {
  at: ${defaultB.x}, ${defaultB.y}
}
`);
    const laid = layoutParsedFlow(collidingPin);
    // Pinned node A keeps its exact human position.
    expect(laid.positions.get('a')).toEqual(defaultB);
    // Unpinned B and C clear A with >= 40 px gap.
    expect(countNodeOverlaps(Array.from(laid.boxes.values()), FLOW_MIN_GAP)).toBe(0);
  });
});

describe('DT-AI-LAYOUT-02 Must 7 — LR direction (direction: horizontal)', () => {
  it('stacks decision+else branches vertically in the same column to the right of the decision', () => {
    const { parsed, result } = layoutSteps(DECISION_ELSE_STEPS, 'horizontal');
    expect(parsed.direction).toBe('LR');

    const decision = result.boxes.get('it_bounces')!;
    const retry = result.boxes.get('retry_once')!;
    const flag = result.boxes.get('flag_for_review')!;

    expect(retry.x).toBe(flag.x);
    expect(retry.y).not.toBe(flag.y);
    expect(retry.y + retry.height + FLOW_MIN_GAP).toBeLessThanOrEqual(flag.y);
    expect(retry.x).toBeGreaterThanOrEqual(decision.x + decision.width + FLOW_MIN_GAP);
    expect(countNodeOverlaps(Array.from(result.boxes.values()), FLOW_MIN_GAP)).toBe(0);
  });

  it('stacks parallel branches vertically in LR and keeps the horizontal spine straight', () => {
    const { result } = layoutSteps(PARALLEL_STEPS, 'horizontal');
    const order = result.boxes.get('receive_order')!;
    const fork = result.boxes.get('in_parallel')!;
    const stock = result.boxes.get('check_stock')!;
    const payment = result.boxes.get('check_payment')!;
    const join = result.boxes.get('join')!;
    const ship = result.boxes.get('ship_order')!;

    expect(stock.x).toBe(payment.x);
    expect(stock.y + stock.height + FLOW_MIN_GAP).toBeLessThanOrEqual(payment.y);
    expect(Math.abs(centerY(order) - centerY(fork))).toBeLessThanOrEqual(1);
    expect(Math.abs(centerY(order) - centerY(join))).toBeLessThanOrEqual(1);
    expect(Math.abs(centerY(order) - centerY(ship))).toBeLessThanOrEqual(1);
    expect(order.x).toBeLessThan(fork.x);
    expect(fork.x).toBeLessThan(stock.x);
    expect(stock.x).toBeLessThan(join.x);
    expect(join.x).toBeLessThan(ship.x);
    expect(countNodeOverlaps(Array.from(result.boxes.values()), FLOW_MIN_GAP)).toBe(0);
  });
});
