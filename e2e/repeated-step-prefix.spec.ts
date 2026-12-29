import { testTimeout } from './testTimeout';
import { expect, test, type Page } from '@playwright/test';

// DT-LABEL-03 (#227): A prefix repeated on all nodes of a board is hidden on
// the canvas only, the typed source stays unchanged, and a toggle shows the
// prefixes again.

test.describe.configure({ timeout: testTimeout(90_000) });

const PREFIXED_STEPS = [
  'Human: Step 1: Receive the support ticket',
  'Model: Step 2: Draft a reply',
  'If Step 3: Reply ready? then Step 4: Send the reply else Step 5: Flag for review',
].join('\n');

const PARTIAL_PREFIX_STEPS = [
  'Human: Step 1: Receive the support ticket',
  'Model: Step 2: Draft a reply',
  'If Step 3: Reply ready? then Step 4: Send the reply else Flag for review',
].join('\n');

async function openBlankWorkflow(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/app/');
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Create new' }).click();
  await page.getByRole('button', { name: 'Blank Workflow Open a clean DSL canvas.' }).click();
  await expect(page.getByRole('button', { name: '⌂ Boards' })).toBeVisible({ timeout: 15_000 });
}

test('hides repeated step prefixes on the canvas, keeps typed source unchanged, and toggles prefixes back on', async ({ page }) => {
  await openBlankWorkflow(page);

  const input = page.getByTestId('type-steps-input');
  if (!(await input.isVisible())) {
    await page.getByTestId('toggle-type-steps').click();
  }
  await input.fill(PREFIXED_STEPS);
  await page.getByTestId('build-steps').click();
  await expect(page.getByTestId('toast-item').filter({ hasText: /Built 5 steps/ })).toBeVisible();
  await expect(page.locator('.react-flow__node')).toHaveCount(5);

  await page.getByTestId('fit-to-screen').click();
  await page.waitForTimeout(400);

  const canvas = page.locator('[data-canvas-target="primary"]');
  const toggle = page.getByTestId('toggle-repeated-prefixes');

  // Must 1: Repeated prefix is hidden on the canvas only.
  await expect(canvas).toHaveAttribute('data-repeated-prefix-hidden', 'true');
  await expect(toggle).toBeVisible();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');

  const hiddenCanvasLabels = await page
    .locator('.react-flow__node [data-node-label-text="true"]')
    .allTextContents();
  expect(hiddenCanvasLabels.map(t => t.trim()).sort()).toEqual([
    'Draft a reply',
    'Flag for review',
    'Receive the support ticket',
    'Reply ready?',
    'Send the reply',
  ]);
  for (const label of hiddenCanvasLabels) {
    expect(label).not.toMatch(/^Step \d+:/i);
  }

  // Must 2: Typed source (Type steps & Monaco DSL) and Readback remain unchanged.
  await expect(input).toHaveValue(PREFIXED_STEPS);
  const dslBeforeToggle = await page.evaluate(() => {
    const monaco = (window as unknown as {
      monaco?: { editor?: { getEditors?: () => Array<{ getValue: () => string }> } };
    }).monaco;
    return monaco?.editor?.getEditors?.()?.[0]?.getValue() ?? '';
  });
  expect(dslBeforeToggle).toContain('Step 1: Receive the support ticket');
  expect(dslBeforeToggle).toContain('Step 5: Flag for review');
  await expect(page.getByTestId('plain-readback-panel')).toContainText('Step 1: Receive the support ticket');

  if (process.env.CAPTURE_DT227_PROOF === '1') {
    await page.screenshot({ path: 'docs/walkthrough/dt227-prefix-hidden-desktop.png' });
  }

  // Must 3: Toggling shows the prefixes again on the canvas without touching source.
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(canvas).toHaveAttribute('data-repeated-prefix-hidden', 'false');

  const shownCanvasLabels = await page
    .locator('.react-flow__node [data-node-label-text="true"]')
    .allTextContents();
  expect(shownCanvasLabels.map(t => t.trim()).sort()).toEqual([
    'Step 1: Receive the support ticket',
    'Step 2: Draft a reply',
    'Step 3: Reply ready?',
    'Step 4: Send the reply',
    'Step 5: Flag for review',
  ]);
  await expect(input).toHaveValue(PREFIXED_STEPS);

  if (process.env.CAPTURE_DT227_PROOF === '1') {
    await page.screenshot({ path: 'docs/walkthrough/dt227-prefix-shown-desktop.png' });
  }

  // Toggling back off hides the prefixes again.
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(canvas).toHaveAttribute('data-repeated-prefix-hidden', 'true');

  // When a prefix is NOT on all nodes, nothing is hidden and the toggle disappears.
  await input.fill(PARTIAL_PREFIX_STEPS);
  await page.getByTestId('build-steps').click();
  await expect(toggle).toHaveCount(0);
  await expect(canvas).toHaveAttribute('data-repeated-prefix-hidden', 'false');
  await expect(
    page.locator('.react-flow__node [data-node-label-text="true"]').filter({ hasText: 'Step 1: Receive the support ticket' }),
  ).toBeVisible();

  // Restore full repeated prefixes and verify phone (390x844) layout with 0px overflow.
  await input.fill(PREFIXED_STEPS);
  await page.getByTestId('build-steps').click();
  await expect(toggle).toBeVisible();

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

  await expect(canvas).toHaveAttribute('data-repeated-prefix-hidden', 'true');
  const mobileLabels = await page
    .locator('.react-flow__node [data-node-label-text="true"]')
    .allTextContents();
  for (const label of mobileLabels) {
    expect(label).not.toMatch(/^Step \d+:/i);
  }
  const overflowPx = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflowPx).toBeLessThanOrEqual(0);

  if (process.env.CAPTURE_DT227_PROOF === '1') {
    await page.screenshot({ path: 'docs/walkthrough/dt227-prefix-hidden-phone.png' });
  }
});
