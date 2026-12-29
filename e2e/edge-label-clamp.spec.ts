import { testTimeout } from './testTimeout';
import { expect, test, type Page } from '@playwright/test';
import type { FlowRouteGeometrySnapshot } from '../src/utils/flowRouteTestHook';

// DT-LABEL-02 (#226): Edge labels stay short, avoid covering nodes on shipped
// examples and verbose workflows, reveal full text on focus/hover/tap, and
// preserve #170 routing behaviour without mutating source text.

test.describe.configure({ timeout: testTimeout(90_000) });

const LONG_FORWARD_LABEL = 'Approved by regional compliance officer after secondary check';
const LONG_LOOP_LABEL = 'Retry draft after adding missing audit evidence from archive';

const VERBOSE_EDGES_DSL = `diagram: flow
title: Verbose Edge Labels Workflow
direction: TB
Draft -> Review
Review ->|"${LONG_FORWARD_LABEL}"| Send
Review ->|"No"| Escalate
Escalate ->|"${LONG_LOOP_LABEL}"| Draft
node Draft {
  role: model
  label: "Draft compliance reply"
}
node Review {
  type: decision
  role: check
  label: "Compliance ready?"
}
node Send {
  role: tool
  label: "Send reply"
}
node Escalate {
  role: human
  label: "Flag for review"
}
`;

interface Box {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

function boxesOverlap(a: Box, b: Box): boolean {
  const eps = 1;
  return a.x + eps < b.x + b.w && b.x + eps < a.x + a.w && a.y + eps < b.y + b.h && b.y + eps < a.y + a.h;
}

async function assertZeroDomEdgeLabelOverlaps(page: Page, context: string) {
  const labelBoxes: Box[] = await page.getByTestId('flow-edge-label').evaluateAll(els =>
    els.map(el => {
      const r = el.getBoundingClientRect();
      return { id: el.textContent?.trim() ?? '', x: r.x, y: r.y, w: r.width, h: r.height };
    }),
  );
  const nodeBoxes: Box[] = await page.locator('.react-flow__node[data-id]').evaluateAll(els =>
    els.map(el => {
      const r = el.getBoundingClientRect();
      return { id: el.getAttribute('data-id') ?? '', x: r.x, y: r.y, w: r.width, h: r.height };
    }),
  );
  for (const lbl of labelBoxes) {
    for (const nd of nodeBoxes) {
      expect(boxesOverlap(lbl, nd), `[${context}] Edge label "${lbl.id}" overlaps node "${nd.id}"`).toBe(false);
    }
  }
  for (let i = 0; i < labelBoxes.length; i++) {
    for (let j = i + 1; j < labelBoxes.length; j++) {
      expect(
        boxesOverlap(labelBoxes[i], labelBoxes[j]),
        `[${context}] Edge label "${labelBoxes[i].id}" overlaps "${labelBoxes[j].id}"`,
      ).toBe(false);
    }
  }
}

async function readRouteGeometry(page: Page): Promise<FlowRouteGeometrySnapshot> {
  await page.waitForFunction(
    () => typeof (window as unknown as { __flowRouteGeometry?: unknown }).__flowRouteGeometry === 'function',
  );
  return page.evaluate(() =>
    (window as unknown as { __flowRouteGeometry: () => FlowRouteGeometrySnapshot }).__flowRouteGeometry(),
  );
}

test('shipped examples place every edge label off nodes with zero crossings and zero collisions', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });

  const openButtons = [
    'shipped-example-open',
    'shipped-example-decision-open',
    'shipped-example-ai-agent-loop-open',
  ];

  for (const testId of openButtons) {
    await page.goto('/app/');
    await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible({ timeout: 15_000 });
    await page.getByTestId(testId).click();
    await expect(page.getByRole('button', { name: '⌂ Boards' })).toBeVisible({ timeout: 15_000 });
    await page.getByTestId('fit-to-screen').click();
    await page.waitForTimeout(400);

    const geom = await readRouteGeometry(page);
    expect(geom.edgeNodeCrossings, `Crossings on ${testId}`).toBe(0);
    expect(geom.labelCollisions, `Label collisions on ${testId}`).toBe(0);
    await assertZeroDomEdgeLabelOverlaps(page, testId);
  }
});

test('clamps verbose edge labels to compact pills off nodes, reveals full label on focus/hover/tap, and keeps #170 routing & source intact', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/app/');
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Create new' }).click();
  await page.getByRole('button', { name: 'Blank Workflow Open a clean DSL canvas.' }).click();
  await expect(page.getByRole('button', { name: '⌂ Boards' })).toBeVisible({ timeout: 15_000 });

  await page.waitForFunction(() => {
    const w = window as unknown as {
      monaco?: { editor?: { getEditors?: () => unknown[] } };
      __setDiagramDsl?: unknown;
    };
    return Boolean(w.monaco?.editor?.getEditors?.()?.length && typeof w.__setDiagramDsl === 'function');
  });
  await page.evaluate(dsl => {
    (window as unknown as { __setDiagramDsl: (value: string) => void }).__setDiagramDsl(dsl);
  }, VERBOSE_EDGES_DSL);

  await expect(page.locator('.react-flow__node')).toHaveCount(4);
  await page.getByTestId('fit-to-screen').click();
  await page.waitForTimeout(450);

  // Must 1 & 3: zero crossings, zero label collisions, return channel preserved (#170), and zero DOM overlap.
  const geom = await readRouteGeometry(page);
  expect(geom.edgeNodeCrossings).toBe(0);
  expect(geom.labelCollisions).toBe(0);
  expect(geom.returnChannels).toHaveLength(1);
  await assertZeroDomEdgeLabelOverlaps(page, 'verbose-edges');

  // Long forward & loop edge labels are clamped with ellipsis and keyboard-focusable; short "No" stays unclamped.
  const forwardPill = page.getByTestId('flow-edge-label').filter({ hasText: LONG_FORWARD_LABEL }).first();
  const loopPill = page.getByTestId('flow-edge-label').filter({ hasText: LONG_LOOP_LABEL }).first();
  const shortPill = page.getByTestId('flow-edge-label').filter({ hasText: /^No$/ }).first();

  await expect(forwardPill).toHaveAttribute('data-edge-label-clamped', 'true');
  await expect(forwardPill).toHaveAttribute('tabindex', '0');
  await expect(loopPill).toHaveAttribute('data-edge-label-clamped', 'true');
  await expect(loopPill).toHaveAttribute('tabindex', '0');
  await expect(shortPill).toHaveAttribute('data-edge-label-clamped', 'false');

  const pillMetrics = await forwardPill.evaluate(el => {
    const cs = window.getComputedStyle(el);
    return {
      maxWidth: cs.maxWidth,
      textOverflow: cs.textOverflow,
      overflow: cs.overflow,
      clientWidth: el.clientWidth,
      scrollWidth: el.scrollWidth,
    };
  });
  expect(pillMetrics.maxWidth).toBe('148px');
  expect(pillMetrics.textOverflow).toBe('ellipsis');
  expect(pillMetrics.overflow).toBe('hidden');
  expect(pillMetrics.clientWidth).toBeLessThanOrEqual(148);
  expect(pillMetrics.scrollWidth).toBeGreaterThan(pillMetrics.clientWidth + 2);

  // Must 2: Keyboard focus reveals the full untruncated edge label inside the canvas bounds.
  const popover = page.getByTestId('edge-full-label-popover');
  await forwardPill.focus();
  await expect(popover).toBeVisible();
  await expect(popover).toHaveAttribute('role', 'tooltip');
  await expect(popover).toHaveText(LONG_FORWARD_LABEL);

  const canvasRect = await page.locator('[data-canvas-target="primary"]').boundingBox();
  const popRect = await popover.boundingBox();
  expect(canvasRect && popRect).toBeTruthy();
  expect(popRect!.y).toBeGreaterThanOrEqual(canvasRect!.y);
  expect(popRect!.y + popRect!.height).toBeLessThanOrEqual(900);

  if (process.env.CAPTURE_DT226_PROOF === '1') {
    await page.screenshot({ path: 'docs/walkthrough/dt226-edge-label-desktop.png' });
  }

  // Escape dismisses cleanly (WCAG 1.4.13) and blur resets focus.
  await page.keyboard.press('Escape');
  await expect(popover).toHaveCount(0);
  await forwardPill.evaluate(el => (el as HTMLElement).blur());

  // Hover on loop edge label reveals full loop label; moving onto popover keeps it open.
  await loopPill.hover();
  await expect(popover).toBeVisible();
  await expect(popover).toHaveText(LONG_LOOP_LABEL);
  await popover.hover();
  await page.waitForTimeout(200);
  await expect(popover).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(popover).toHaveCount(0);

  // DSL source is never mutated.
  const dslText = await page.evaluate(() => {
    const monaco = (window as unknown as {
      monaco?: { editor?: { getEditors?: () => Array<{ getValue: () => string }> } };
    }).monaco;
    return monaco?.editor?.getEditors?.()?.[0]?.getValue() ?? '';
  });
  expect(dslText).toContain(LONG_FORWARD_LABEL);
  expect(dslText).toContain(LONG_LOOP_LABEL);

  // Mobile (390x844): tap reveals full edge label inside viewport with 0px horizontal overflow.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(350);
  const canvasBtn = page.getByRole('button', { name: /^(Diagram|Board|Canvas)$/i });
  if (await canvasBtn.isVisible().catch(() => false)) {
    await canvasBtn.click();
    await page.waitForTimeout(250);
  }
  const controlsFit = page.locator('.react-flow__controls-fitview');
  if (await controlsFit.isVisible().catch(() => false)) {
    await controlsFit.click();
    await page.waitForTimeout(350);
  }

  const mobileForwardPill = page.getByTestId('flow-edge-label').filter({ hasText: LONG_FORWARD_LABEL }).first();
  await expect(mobileForwardPill).toHaveAttribute('data-edge-label-clamped', 'true');
  await mobileForwardPill.click();
  await expect(popover).toBeVisible();
  await expect(popover).toHaveText(LONG_FORWARD_LABEL);

  const mobilePopRect = await popover.boundingBox();
  expect(mobilePopRect).not.toBeNull();
  expect(mobilePopRect!.x).toBeGreaterThanOrEqual(0);
  expect(mobilePopRect!.x + mobilePopRect!.width).toBeLessThanOrEqual(390);
  const overflowPx = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflowPx).toBeLessThanOrEqual(0);

  if (process.env.CAPTURE_DT226_PROOF === '1') {
    await page.screenshot({ path: 'docs/walkthrough/dt226-edge-label-phone.png' });
  }

  const pane = page.locator('.react-flow__pane');
  const paneBox = await pane.boundingBox();
  if (paneBox) {
    await page.mouse.click(paneBox.x + 12, paneBox.y + paneBox.height - 12);
  }
  await expect(popover).toHaveCount(0);
});
