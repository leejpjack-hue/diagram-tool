import { testTimeout } from './testTimeout';
import { expect, test, type Page } from '@playwright/test';

// DT-LABEL-04 (#228): Legend on the board lists only the node and edge kinds
// actually present on the current board, omits unused kinds, and updates live
// after edits.

test.describe.configure({ timeout: testTimeout(90_000) });

async function readFlowLegend(page: Page): Promise<{ nodeKinds: string[]; edgeKinds: string[] }> {
  const legend = page.getByTestId('flow-style-legend');
  await expect(legend).toHaveCount(1);
  const nodeKinds = await legend.locator('[data-legend-kind]').evaluateAll(els =>
    els.map(el => el.getAttribute('data-legend-kind') ?? ''),
  );
  const edgeKinds = await legend.locator('[data-legend-edge-kind]').evaluateAll(els =>
    els.map(el => el.getAttribute('data-legend-edge-kind') ?? ''),
  );
  return { nodeKinds, edgeKinds };
}

test('shipped Flow examples list only the symbols actually present on each board', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });

  // 1. Approve a refund (3 plain steps, no branches/loops) -> only "step".
  await page.goto('/app/');
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible({ timeout: 15_000 });
  await page.getByTestId('shipped-example-open').click();
  await expect(page.getByRole('button', { name: '⌂ Boards' })).toBeVisible({ timeout: 15_000 });
  expect(await readFlowLegend(page)).toEqual({ nodeKinds: ['step'], edgeKinds: [] });

  // 2. Review a draft reply -> agent, human, decision, step + Yes/No branches (no tool/check/data/start/end/loop).
  await page.goto('/app/');
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible({ timeout: 15_000 });
  await page.getByTestId('shipped-example-decision-open').click();
  await expect(page.getByRole('button', { name: '⌂ Boards' })).toBeVisible({ timeout: 15_000 });
  expect(await readFlowLegend(page)).toEqual({
    nodeKinds: ['agent', 'human', 'decision', 'step'],
    edgeKinds: ['yes', 'no'],
  });

  // 3. AI Agent Loop -> adds tool, check, and loop; still omits unused data, start, end.
  await page.goto('/app/');
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible({ timeout: 15_000 });
  await page.getByTestId('shipped-example-ai-agent-loop-open').click();
  await expect(page.getByRole('button', { name: '⌂ Boards' })).toBeVisible({ timeout: 15_000 });
  expect(await readFlowLegend(page)).toEqual({
    nodeKinds: ['agent', 'tool', 'check', 'human', 'decision', 'step'],
    edgeKinds: ['yes', 'no', 'loop'],
  });
});

test('legend updates live after edits on desktop and stays clean on 390x844 phone', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/app/');
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Create new' }).click();
  await page.getByRole('button', { name: 'Blank Workflow Open a clean DSL canvas.' }).click();
  await expect(page.getByRole('button', { name: '⌂ Boards' })).toBeVisible({ timeout: 15_000 });

  // Blank Workflow starter has Start + plain step nodes — lists only step & start, zero unused kinds.
  expect(await readFlowLegend(page)).toEqual({ nodeKinds: ['step', 'start'], edgeKinds: [] });

  const input = page.getByTestId('type-steps-input');
  if (!(await input.isVisible())) {
    await page.getByTestId('toggle-type-steps').click();
  }

  // Build a simple 2-step flow -> only "step".
  await input.fill('Receive ticket\nClose ticket');
  await page.getByTestId('build-steps').click();
  await expect(page.locator('.react-flow__node')).toHaveCount(2);
  expect(await readFlowLegend(page)).toEqual({ nodeKinds: ['step'], edgeKinds: [] });

  // Edit to add Human, Model, Tool, Decision, Yes/No branches, and Loop -> legend updates live.
  await input.fill([
    'Human: Receive ticket',
    'Model: Draft reply',
    'If reply ready? then Tool: Send reply else go back to Draft reply',
  ].join('\n'));
  await page.getByTestId('build-steps').click();
  await expect(page.locator('.react-flow__node')).toHaveCount(4);
  await page.getByTestId('fit-to-screen').click();
  await page.waitForTimeout(400);

  expect(await readFlowLegend(page)).toEqual({
    nodeKinds: ['agent', 'tool', 'human', 'decision'],
    edgeKinds: ['yes', 'no', 'loop'],
  });

  if (process.env.CAPTURE_DT228_PROOF === '1') {
    await page.screenshot({ path: 'docs/walkthrough/dt228-legend-used-desktop.png' });
  }

  // Edit again to remove Tool and Loop -> "tool" and "loop" immediately disappear from the legend.
  await input.fill([
    'Human: Receive ticket',
    'Model: Draft reply',
    'If reply ready? then Send reply else Flag for review',
  ].join('\n'));
  await page.getByTestId('build-steps').click();
  await expect(page.locator('.react-flow__node')).toHaveCount(5);

  expect(await readFlowLegend(page)).toEqual({
    nodeKinds: ['agent', 'human', 'decision', 'step'],
    edgeKinds: ['yes', 'no'],
  });

  // Phone (390x844): reduced legend stays compact with 0px horizontal overflow.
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

  expect(await readFlowLegend(page)).toEqual({
    nodeKinds: ['agent', 'human', 'decision', 'step'],
    edgeKinds: ['yes', 'no'],
  });
  const overflowPx = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflowPx).toBeLessThanOrEqual(0);

  if (process.env.CAPTURE_DT228_PROOF === '1') {
    await page.screenshot({ path: 'docs/walkthrough/dt228-legend-used-phone.png' });
  }
});

test('Architecture legend lists only used architecture kinds and updates after DSL edits', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/app/');
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Create new' }).click();
  await page.getByRole('button', { name: 'Blank Workflow Open a clean DSL canvas.' }).click();
  await expect(page.getByRole('button', { name: '⌂ Boards' })).toBeVisible({ timeout: 15_000 });

  await page.waitForFunction(() => typeof (window as unknown as { __setDiagramDsl?: unknown }).__setDiagramDsl === 'function');
  await page.evaluate(() => {
    (window as unknown as { __setDiagramDsl: (text: string) => void }).__setDiagramDsl(
      'diagram: architecture\ntitle: Arch Legend\nservice Api { connects: Db }\ndatabase Db {}\n',
    );
  });

  const archLegend = page.getByTestId('architecture-legend');
  await expect(archLegend).toBeVisible();
  expect(
    await archLegend.locator('[data-legend-kind]').evaluateAll(els =>
      els.map(el => el.getAttribute('data-legend-kind') ?? ''),
    ),
  ).toEqual(['service', 'database']);

  await page.evaluate(() => {
    (window as unknown as { __setDiagramDsl: (text: string) => void }).__setDiagramDsl(
      'diagram: architecture\ntitle: Arch Legend\nservice Api { connects: Events }\nqueue Events {}\n',
    );
  });
  await expect(archLegend.locator('[data-legend-kind="queue"]')).toBeVisible();
  await expect(archLegend.locator('[data-legend-kind="database"]')).toHaveCount(0);
});
