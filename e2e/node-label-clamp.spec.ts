import { testTimeout } from './testTimeout';
import { expect, test, type Page } from '@playwright/test';

// DT-LABEL-01 (#225): Long node labels wrap to at most two lines with an
// ellipsis, reveal full text on hover, focus, or tap, and never change the
// typed source.

test.describe.configure({ timeout: testTimeout(90_000) });

const LONG_STEP_LABEL =
  'Verify customer identity against external compliance watchlist, sanctions registry, and regional anti-money-laundering audit records';
const LONG_DECISION_LABEL =
  'the incoming corporate invoice exceeds the quarterly regional compliance approval threshold for automated settlement';

async function openBlankWorkflow(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/app/');
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Create new' }).click();
  await page.getByRole('button', { name: 'Blank Workflow Open a clean DSL canvas.' }).click();
  await expect(page.getByRole('button', { name: '⌂ Boards' })).toBeVisible({ timeout: 15_000 });
}

test('clamps long node labels to two lines with ellipsis, reveals full text on hover/focus/tap, and preserves typed source', async ({ page }) => {
  await openBlankWorkflow(page);

  const stepsText = [
    `Model: ${LONG_STEP_LABEL}`,
    `If ${LONG_DECISION_LABEL} then Escalate to compliance officer else Send reply`,
    'Close ticket',
  ].join('\n');

  const input = page.getByTestId('type-steps-input');
  if (!(await input.isVisible())) {
    await page.getByTestId('toggle-type-steps').click();
  }
  await input.fill(stepsText);
  await page.getByTestId('build-steps').click();
  await expect(page.getByTestId('toast-item').filter({ hasText: /Built/ })).toBeVisible();
  await expect(page.locator('.react-flow__node')).toHaveCount(5);

  await page.getByTestId('fit-to-screen').click();
  await page.waitForTimeout(450);

  // Must 1: Long process & decision labels are visually clamped to <= 2 lines with ellipsis.
  const longProcessLabel = page
    .locator('.react-flow__node [data-node-label-text="true"]')
    .filter({ hasText: LONG_STEP_LABEL })
    .first();
  await expect(longProcessLabel).toBeVisible();
  await expect(longProcessLabel).toHaveAttribute('data-label-clamped', 'true');

  const clampMetrics = await longProcessLabel.evaluate(el => {
    const style = window.getComputedStyle(el);
    const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.375;
    return {
      webkitLineClamp: style.getPropertyValue('-webkit-line-clamp').trim(),
      textOverflow: style.textOverflow,
      overflow: style.overflow,
      clientHeight: el.clientHeight,
      scrollHeight: el.scrollHeight,
      maxTwoLineHeight: lineHeight * 2 + 6,
    };
  });

  expect(clampMetrics.webkitLineClamp).toBe('2');
  expect(clampMetrics.textOverflow).toBe('ellipsis');
  expect(clampMetrics.overflow).toBe('hidden');
  expect(clampMetrics.scrollHeight).toBeGreaterThan(clampMetrics.clientHeight + 2);
  expect(clampMetrics.clientHeight).toBeLessThanOrEqual(clampMetrics.maxTwoLineHeight);

  // Long decision label is also clamped to 2 lines.
  const longDecisionLabel = page
    .locator('.react-flow__node-decision [data-node-label-text="true"]')
    .filter({ hasText: LONG_DECISION_LABEL })
    .first();
  await expect(longDecisionLabel).toHaveAttribute('data-label-clamped', 'true');

  // Short labels remain unclamped and never trigger a popover.
  const shortLabel = page
    .locator('.react-flow__node [data-node-label-text="true"]')
    .filter({ hasText: /^Close ticket$/ })
    .first();
  await expect(shortLabel).toHaveAttribute('data-label-clamped', 'false');

  const shortNode = page.locator('.react-flow__node[data-id]').filter({ hasText: /^Close ticket$/ }).first();
  await shortNode.hover();
  await expect(page.getByTestId('node-full-label-popover')).toHaveCount(0);

  const longNode = page.locator('.react-flow__node[data-id]').filter({ hasText: LONG_STEP_LABEL }).first();
  const popover = page.getByTestId('node-full-label-popover');

  // Must 2a: Hover reveals the full untruncated text; moving onto popover keeps it open; Escape dismisses.
  await longNode.hover();
  await expect(popover).toBeVisible();
  await expect(popover).toHaveText(LONG_STEP_LABEL);
  await popover.hover();
  await page.waitForTimeout(200);
  await expect(popover).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(popover).toHaveCount(0);

  // Move pointer clear before testing keyboard focus.
  await page.mouse.move(10, 10);

  // Must 2b: Keyboard focus reveals full text fully inside the visible canvas; capture desktop proof.
  await longNode.focus();
  await expect(popover).toBeVisible();
  await expect(popover).toHaveText(LONG_STEP_LABEL);

  const canvasRect = await page.locator('[data-canvas-target="primary"]').boundingBox();
  const desktopPopoverRect = await popover.boundingBox();
  expect(canvasRect).not.toBeNull();
  expect(desktopPopoverRect).not.toBeNull();
  expect(desktopPopoverRect!.y).toBeGreaterThanOrEqual(canvasRect!.y);
  expect(desktopPopoverRect!.y + desktopPopoverRect!.height).toBeLessThanOrEqual(900);

  if (process.env.CAPTURE_DT225_PROOF === '1') {
    await page.screenshot({ path: 'docs/walkthrough/dt225-label-clamp-desktop.png' });
  }

  // Blurring hides the focus popover.
  await longNode.evaluate(el => (el as HTMLElement).blur());
  await expect(popover).toHaveCount(0);

  // Must 3: Typed source (Type steps & DSL) is never mutated.
  await expect(input).toHaveValue(stepsText);
  const dslText = await page.evaluate(() => {
    const monaco = (window as unknown as {
      monaco?: { editor?: { getEditors?: () => Array<{ getValue: () => string }> } };
    }).monaco;
    return monaco?.editor?.getEditors?.()?.[0]?.getValue() ?? '';
  });
  expect(dslText).toContain(LONG_STEP_LABEL);
  expect(dslText).toContain(LONG_DECISION_LABEL);

  // Must 2c: Mobile (390x844) tap reveals full text inside viewport with 0px horizontal overflow.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(350);

  // Switch to the Diagram view on phone if mobile switcher is shown.
  const diagramBtn = page.getByRole('button', { name: /^(Diagram|Board|Canvas)$/i });
  if (await diagramBtn.isVisible().catch(() => false)) {
    await diagramBtn.click();
    await page.waitForTimeout(250);
  }
  const controlsFit = page.locator('.react-flow__controls-fitview');
  if (await controlsFit.isVisible().catch(() => false)) {
    await controlsFit.click();
    await page.waitForTimeout(350);
  }

  const mobileLongLabel = page
    .locator('.react-flow__node [data-node-label-text="true"]')
    .filter({ hasText: LONG_STEP_LABEL })
    .first();
  await expect(mobileLongLabel).toHaveAttribute('data-label-clamped', 'true');
  const mobileLongNode = page.locator('.react-flow__node[data-id]').filter({ hasText: LONG_STEP_LABEL }).first();
  await mobileLongNode.click();

  await expect(popover).toBeVisible();
  await expect(popover).toHaveText(LONG_STEP_LABEL);

  const mobileRect = await popover.boundingBox();
  expect(mobileRect).not.toBeNull();
  expect(mobileRect!.x).toBeGreaterThanOrEqual(0);
  expect(mobileRect!.x + mobileRect!.width).toBeLessThanOrEqual(390);

  const overflowPx = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflowPx).toBeLessThanOrEqual(0);

  if (process.env.CAPTURE_DT225_PROOF === '1') {
    await page.screenshot({ path: 'docs/walkthrough/dt225-label-clamp-phone.png' });
  }

  // Tapping outside on the canvas pane dismisses the popover.
  const pane = page.locator('.react-flow__pane');
  const paneBox = await pane.boundingBox();
  if (paneBox) {
    await page.mouse.click(paneBox.x + 12, paneBox.y + paneBox.height - 12);
  }
  await expect(popover).toHaveCount(0);
});
