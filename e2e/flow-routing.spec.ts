import { testTimeout } from './testTimeout';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FlowRouteGeometrySnapshot } from '../src/utils/flowRouteTestHook';

// DT-AI-ROUTE-03: Arrows and their labels route around nodes, multiple loops
// use separate return channels, Walk through highlights routed edges, and SVG
// export carries the same routed paths as the canvas.

test.describe.configure({ timeout: testTimeout(90_000) });

function proofPath(testInfo: TestInfo, filename: string): string {
  const dir = process.env.DT170_PROOF_DIR;
  if (dir) {
    mkdirSync(dir, { recursive: true });
    return join(dir, filename);
  }
  return testInfo.outputPath(filename);
}

async function openBlankWorkflow(page: Page) {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/app/');
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Create new' }).click();
  await page.getByRole('button', { name: 'Blank Workflow Open a clean DSL canvas.' }).click();
  await expect(page.getByRole('button', { name: '⌂ Boards' })).toBeVisible({ timeout: 15_000 });
}

async function setEditorDsl(page: Page, dsl: string) {
  await page.waitForFunction(() => {
    const monaco = (window as unknown as { monaco?: { editor?: { getEditors?: () => unknown[] } } }).monaco;
    return Boolean(monaco?.editor?.getEditors?.()?.length);
  });
  await page.waitForFunction(() => typeof (window as unknown as { __setDiagramDsl?: unknown }).__setDiagramDsl === 'function');
  await page.evaluate(value => {
    (window as unknown as { __setDiagramDsl: (text: string) => void }).__setDiagramDsl(value);
  }, dsl);
}

async function readRouteGeometry(page: Page): Promise<FlowRouteGeometrySnapshot> {
  await page.waitForFunction(
    () => typeof (window as unknown as { __flowRouteGeometry?: unknown }).__flowRouteGeometry === 'function',
  );
  return page.evaluate(() => {
    const fn = (window as unknown as { __flowRouteGeometry: () => FlowRouteGeometrySnapshot }).__flowRouteGeometry;
    return fn();
  });
}

async function fitAndSettle(page: Page) {
  await page.getByTestId('fit-to-screen').click();
  await page.waitForTimeout(450);
}

test('decision+else routes with zero crossings, clear labels, intact Walk through, and matching SVG export', async ({ page }, testInfo) => {
  await openBlankWorkflow(page);

  const steps = [
    'Model: read the support ticket',
    'Draft a reply — reuse the last 3 tickets',
    'then Send the reply',
    'If it bounces then Retry once else Flag for review',
    'Tool: log the outcome',
  ].join('\n');

  const input = page.getByTestId('type-steps-input');
  if (!(await input.isVisible())) {
    await page.getByTestId('toggle-type-steps').click();
  }
  await input.fill(steps);
  await page.getByTestId('build-steps').click();
  await expect(page.getByTestId('toast-item').filter({ hasText: /Built 7 steps/ })).toBeVisible();
  await expect(page.locator('.react-flow__node')).toHaveCount(7);
  await fitAndSettle(page);

  // Must 1, 2, 7: geometry helper on test hook reports 0 edge-node crossings and 0 label collisions.
  const geom = await readRouteGeometry(page);
  expect(geom.nodes).toHaveLength(7);
  expect(geom.edges).toHaveLength(6);
  expect(geom.edgeNodeCrossings).toBe(0);
  expect(geom.labelCollisions).toBe(0);

  // Canvas DOM SVG paths match our routed edge paths.
  const canvasPaths = await page.locator('.react-flow__edge-path').evaluateAll(els =>
    els.map(el => el.getAttribute('d') ?? ''),
  );
  for (const edge of geom.edges) {
    expect(canvasPaths, `Canvas missing routed path for ${edge.id}`).toContain(edge.path);
  }

  // Rendered DOM edge labels ("Yes", "No") do not overlap each other or any node.
  const labelBoxes = await page.getByTestId('flow-edge-label').evaluateAll(els =>
    els.map(el => {
      const r = el.getBoundingClientRect();
      return { text: el.textContent?.trim() ?? '', x: r.x, y: r.y, w: r.width, h: r.height };
    }),
  );
  expect(labelBoxes.map(l => l.text).sort()).toEqual(['No', 'Yes']);
  const nodeBoxes = await page.locator('.react-flow__node').evaluateAll(els =>
    els.map(el => {
      const r = el.getBoundingClientRect();
      return { id: el.getAttribute('data-id') ?? '', x: r.x, y: r.y, w: r.width, h: r.height };
    }),
  );
  const overlaps = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) =>
    a.x + 1 < b.x + b.w && b.x + 1 < a.x + a.w && a.y + 1 < b.y + b.h && b.y + 1 < a.y + a.h;
  for (const lbl of labelBoxes) {
    for (const nd of nodeBoxes) {
      expect(overlaps(lbl, nd), `Label "${lbl.text}" overlaps node "${nd.id}"`).toBe(false);
    }
  }
  expect(overlaps(labelBoxes[0], labelBoxes[1])).toBe(false);

  await page.screenshot({ path: proofPath(testInfo, 'dt170-decision-else-routed.png') });

  // Must 6: SVG export carries the exact same routed paths as the canvas.
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(page.getByTestId('export-portable-copy')).toBeVisible();
  await page.getByRole('button', { name: /Vector, free and portable/ }).click();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download SVG' }).click();
  const download = await downloadPromise;
  const svgFile = await download.path();
  expect(svgFile).toBeTruthy();
  const svgContent = readFileSync(svgFile!, 'utf8');
  expect(svgContent).toMatch(/<svg/i);
  for (const edge of geom.edges) {
    expect(svgContent, `Exported SVG missing routed path for ${edge.id}`).toContain(edge.path);
  }
  await page.getByRole('button', { name: 'Export', exact: true }).click();

  // Must 5: Walk through works unchanged and highlights edges from the routed edge set.
  const routedIds = new Set(geom.edges.map(e => e.id));
  await page.getByTestId('walk-through').click();
  await expect(page.getByTestId('walk-through-overlay')).toBeVisible();
  await page.getByTestId('walk-through-next').click();
  await page.getByTestId('walk-through-next').click();
  await page.getByTestId('walk-through-next').click();
  await expect(page.getByTestId('walk-through-caption')).toContainText('it bounces');
  await page.getByTestId('walk-through-choose-1').click();
  await expect(page.getByTestId('walk-through-caption')).toContainText('Flag for review');

  const activeEdgeId = await page.getByTestId('walk-through-edge-active').getAttribute('data-edge-id');
  expect(activeEdgeId).toBeTruthy();
  expect(routedIds.has(activeEdgeId!)).toBe(true);
  const trailEdgeIds = await page.getByTestId('walk-through-edge-trail').evaluateAll(els =>
    els.map(el => el.getAttribute('data-edge-id') ?? ''),
  );
  expect(trailEdgeIds.length).toBeGreaterThanOrEqual(3);
  for (const tid of trailEdgeIds) {
    expect(routedIds.has(tid)).toBe(true);
  }

  await page.screenshot({ path: proofPath(testInfo, 'dt170-walkthrough-routed.png') });
});

test('two loops use separate return channels >= 16 px apart and forward skip edges bypass spine nodes', async ({ page }, testInfo) => {
  await openBlankWorkflow(page);

  const dsl = `diagram: flow
title: Two Loops & Forward Skip
direction: TB
Draft -> Review
Review ->|Needs polish| Draft
Review ->|Approved| QA
QA ->|Bug found| Review
QA ->|Pass| Ship
Draft ->|Fast track| Ship
node Draft {
  role: model
  label: "Draft release notes"
}
node Review {
  role: check
  label: "Peer review"
}
node QA {
  role: tool
  label: "Run QA suite"
}
node Ship {
  label: "Publish release"
}
`;

  await setEditorDsl(page, dsl);
  await expect(page.locator('.react-flow__node')).toHaveCount(4);
  await fitAndSettle(page);

  const geom = await readRouteGeometry(page);
  expect(geom.edgeNodeCrossings).toBe(0);
  expect(geom.labelCollisions).toBe(0);
  expect(geom.returnChannels).toHaveLength(2);
  expect(Math.abs(geom.returnChannels[0].channel - geom.returnChannels[1].channel)).toBeGreaterThanOrEqual(16);

  const skipEdge = geom.edges.find(e => e.from === 'draft' && e.to === 'ship')!;
  expect(skipEdge).toBeDefined();
  expect(skipEdge.isReturn).toBe(false);
  expect(skipEdge.points.length).toBeGreaterThanOrEqual(4);

  await page.screenshot({ path: proofPath(testInfo, 'dt170-two-loops-and-skip.png') });
});

test('21-node multi-branch + parallel + loop workflow routes with zero crossings and zero label collisions', async ({ page }, testInfo) => {
  await openBlankWorkflow(page);

  const largeDsl = `diagram: flow
title: Claims Workflow (21 nodes)
direction: TB
start Intake
Intake -> Validate
Validate -> LookupPolicy
LookupPolicy -> CheckDocs
CheckDocs -> PolicyCheck
PolicyCheck ->|Yes| Fork
PolicyCheck ->|No| Reject
Reject -> NotifyDenial
Fork -> Fraud
Fork -> Coverage
Fork -> Duplicate
Fraud -> Join
Coverage -> Join
Duplicate -> Join
Join -> Risk
Risk ->|Low| AutoPay
Risk ->|High| Review
Review -> NeedInfo
NeedInfo ->|Yes| AskDocs
AskDocs ->|Resubmit| Validate
NeedInfo ->|No| FinalDecision
FinalDecision ->|Approve| AutoPay
FinalDecision ->|Deny| NotifyDenial
AutoPay -> IssuePayout
IssuePayout -> Archive
NotifyDenial -> Archive
Archive -> Close

node Intake { label: "Claim intake" }
node Validate {
  role: check
  label: "Validate claim fields"
}
node LookupPolicy {
  type: data
  label: "Policy store"
}
node CheckDocs {
  type: document
  label: "Incident report"
}
node PolicyCheck {
  type: decision
  label: "Policy active?"
}
node Reject {
  role: model
  label: "Prepare rejection"
}
node NotifyDenial {
  role: model
  label: "Send denial notice"
}
node Fork {
  type: gatewayparallel
  label: "in parallel"
}
node Fraud {
  role: tool
  label: "Fraud check"
}
node Coverage {
  role: model
  label: "Coverage check"
}
node Duplicate {
  role: tool
  label: "Duplicate check"
}
node Join {
  type: gatewayparallel
  label: "join"
}
node Risk {
  type: decision
  label: "Risk level?"
}
node AutoPay {
  role: tool
  label: "Approve payout"
}
node IssuePayout {
  role: tool
  label: "Issue transfer"
}
node Review {
  role: human
  label: "Adjuster review"
}
node NeedInfo {
  type: decision
  label: "Need docs?"
}
node AskDocs {
  role: human
  label: "Request evidence"
}
node FinalDecision {
  type: decision
  label: "Approve claim?"
}
node Archive {
  type: data
  label: "Audit ledger"
}
node Close {
  type: terminator
  label: "Closed"
}
`;

  await setEditorDsl(page, largeDsl);
  await expect(page.locator('.react-flow__node')).toHaveCount(21);
  await fitAndSettle(page);

  const geom = await readRouteGeometry(page);
  expect(geom.nodes).toHaveLength(21);
  expect(geom.edgeNodeCrossings).toBe(0);
  expect(geom.labelCollisions).toBe(0);

  await page.screenshot({ path: proofPath(testInfo, 'dt170-large-flow-routed.png') });
});
