import { testTimeout } from './testTimeout';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

// DT-AI-LAYOUT-02: Flow boards put branches side by side, size nodes to their
// labels, keep human `at:` pins, mirror in `direction: horizontal` (LR), and
// never overlap nodes.

test.describe.configure({ timeout: testTimeout(90_000) });

interface DomBox {
  id: string;
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

function proofPath(testInfo: TestInfo, filename: string): string {
  const dir = process.env.DT169_PROOF_DIR;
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

async function fitAndSettle(page: Page) {
  await page.getByTestId('fit-to-screen').click();
  await page.waitForTimeout(450);
}

async function collectNodeBoxes(page: Page): Promise<DomBox[]> {
  const locator = page.locator('.react-flow__node');
  const count = await locator.count();
  const boxes: DomBox[] = [];
  for (let i = 0; i < count; i++) {
    const el = locator.nth(i);
    const box = await el.boundingBox();
    const id = (await el.getAttribute('data-id')) ?? `node-${i}`;
    const text = ((await el.innerText()) ?? '').trim().replace(/\s+/g, ' ');
    if (box) {
      boxes.push({ id, text, x: box.x, y: box.y, width: box.width, height: box.height });
    }
  }
  return boxes;
}

function domBoxesIntersect(a: DomBox, b: DomBox): boolean {
  // 1 px tolerance for sub-pixel browser rounding at fractional zoom.
  const eps = 1;
  return (
    a.x + eps < b.x + b.width &&
    b.x + eps < a.x + a.width &&
    a.y + eps < b.y + b.height &&
    b.y + eps < a.y + a.height
  );
}

function assertZeroDomOverlaps(boxes: DomBox[]) {
  const hits: string[] = [];
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      if (domBoxesIntersect(boxes[i], boxes[j])) {
        hits.push(`${boxes[i].id} (${boxes[i].text}) vs ${boxes[j].id} (${boxes[j].text})`);
      }
    }
  }
  expect(hits, `Overlapping DOM nodes: ${hits.join('; ')}`).toEqual([]);
}

test('decision+else puts Retry once and Flag for review side by side on the same row with zero overlaps', async ({ page }, testInfo) => {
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
  const boxes = await collectNodeBoxes(page);
  expect(boxes).toHaveLength(7);
  assertZeroDomOverlaps(boxes);

  const byId = new Map(boxes.map(b => [b.id, b]));
  const read = byId.get('read_the_support_ticket')!;
  const draft = byId.get('draft_a_reply')!;
  const send = byId.get('send_the_reply')!;
  const decision = byId.get('it_bounces')!;
  const retry = byId.get('retry_once')!;
  const flag = byId.get('flag_for_review')!;

  expect(read && draft && send && decision && retry && flag).toBeTruthy();

  // Must 1: sibling branches share a row (same y) and sit side by side (different x, non-intersecting).
  expect(Math.abs(retry.y - flag.y)).toBeLessThanOrEqual(2);
  expect(retry.x + retry.width).toBeLessThan(flag.x);
  expect(domBoxesIntersect(retry, flag)).toBe(false);
  expect(retry.y).toBeGreaterThan(decision.y + decision.height);

  // Must 2: main spine keeps one center x.
  const spineCx = read.x + read.width / 2;
  for (const node of [draft, send, decision]) {
    expect(Math.abs((node.x + node.width / 2) - spineCx)).toBeLessThanOrEqual(2.5);
  }

  await page.screenshot({ path: proofPath(testInfo, 'dt169-decision-else-tb.png') });
});

test('parallel branches sit side by side and long decision/process labels expand without overlapping', async ({ page }, testInfo) => {
  await openBlankWorkflow(page);

  const steps = [
    'Receive customer order',
    'Check stock and at the same time Check payment',
    'If customer credit verification exceeds approval limit then Escalate to senior compliance officer else Ship order immediately',
  ].join('\n');

  const input = page.getByTestId('type-steps-input');
  if (!(await input.isVisible())) {
    await page.getByTestId('toggle-type-steps').click();
  }
  await input.fill(steps);
  await page.getByTestId('build-steps').click();
  await expect(page.getByTestId('toast-item').filter({ hasText: /Built/ })).toBeVisible();
  await expect(page.locator('.react-flow__node')).toHaveCount(8);

  await fitAndSettle(page);
  const boxes = await collectNodeBoxes(page);
  expect(boxes).toHaveLength(8);
  assertZeroDomOverlaps(boxes);

  const byId = new Map(boxes.map(b => [b.id, b]));
  const stock = byId.get('check_stock')!;
  const payment = byId.get('check_payment')!;
  expect(stock && payment).toBeTruthy();
  expect(Math.abs(stock.y - payment.y)).toBeLessThanOrEqual(2);
  expect(stock.x + stock.width).toBeLessThan(payment.x);

  // Long decision label expands its SVG diamond beyond the 112px minimum.
  const decisionSvgWidth = await page
    .locator('.react-flow__node-decision svg')
    .first()
    .evaluate(el => Number(el.getAttribute('width') ?? 0));
  expect(decisionSvgWidth).toBeGreaterThan(112);

  await page.screenshot({ path: proofPath(testInfo, 'dt169-parallel-and-long-labels.png') });
});

test('direction: horizontal stacks branches vertically and human at: pins win', async ({ page }, testInfo) => {
  await openBlankWorkflow(page);

  const lrDsl = `diagram: flow
title: Horizontal Branch Flow
direction: horizontal
Receive -> Check
Check -> Bounces
Bounces ->|Yes| Retry
Bounces ->|No| Flag
node Receive { label: "Receive order" }
node Check { label: "Check payment" }
node Bounces {
  type: decision
  label: "it bounces"
}
node Retry { label: "Retry once" }
node Flag { label: "Flag for review" }
`;

  await setEditorDsl(page, lrDsl);
  await expect(page.locator('.react-flow__node')).toHaveCount(5);
  await fitAndSettle(page);

  const lrBoxes = await collectNodeBoxes(page);
  expect(lrBoxes).toHaveLength(5);
  assertZeroDomOverlaps(lrBoxes);

  const lrById = new Map(lrBoxes.map(b => [b.id, b]));
  const bounces = lrById.get('bounces')!;
  const retry = lrById.get('retry')!;
  const flag = lrById.get('flag')!;

  // Must 7: LR stacks branches vertically in the same column to the right of the decision.
  expect(Math.abs(retry.x - flag.x)).toBeLessThanOrEqual(2);
  expect(retry.y + retry.height).toBeLessThan(flag.y);
  expect(retry.x).toBeGreaterThan(bounces.x + bounces.width);

  await page.screenshot({ path: proofPath(testInfo, 'dt169-decision-else-lr.png') });

  // Must 6: Human `at:` coordinate keeps the pinned node fixed while auto-layout places the rest.
  const pinnedDsl = `diagram: flow
title: Human Pin Wins
direction: TB
Receive -> Bounces
Bounces ->|Yes| Retry
Bounces ->|No| Flag
node Receive { label: "Receive order" }
node Bounces {
  type: decision
  label: "it bounces"
}
node Retry {
  label: "Retry once"
  at: 80, 480
}
node Flag { label: "Flag for review" }
`;

  await setEditorDsl(page, pinnedDsl);
  await expect(page.locator('.react-flow__node')).toHaveCount(4);
  await fitAndSettle(page);

  const pinnedBoxes = await collectNodeBoxes(page);
  expect(pinnedBoxes).toHaveLength(4);
  assertZeroDomOverlaps(pinnedBoxes);

  const pinnedTransform = await page.getByTestId('rf__node-retry').evaluate(el => el.style.transform);
  expect(pinnedTransform).toContain('80px, 480px');

  await page.screenshot({ path: proofPath(testInfo, 'dt169-pinned-human-wins.png') });
});

test('20+ node multi-branch workflow with parallel fork and loop renders with zero DOM overlaps', async ({ page }, testInfo) => {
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
AskDocs -> Validate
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

  const boxes = await collectNodeBoxes(page);
  expect(boxes).toHaveLength(21);
  assertZeroDomOverlaps(boxes);

  await page.screenshot({ path: proofPath(testInfo, 'dt169-large-flow.png') });
});
