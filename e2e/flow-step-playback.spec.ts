import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { testTimeout } from './testTimeout';

// DT-MOTION-01 (#213): Play steps through a typed Flow one step at a time,
// highlights the current node + typed source line, and never edits text.
test.describe.configure({ timeout: testTimeout(120_000) });

type W = Window & { monaco?: { editor?: { getEditors?: () => { getValue: () => string }[] } } };
const TYPED = [
  'Human: ask a question',
  'Model: draft a reply',
  'Check: review answer',
  'Human: send final reply',
].join('\n');

const getDsl = (p: Page) => p.evaluate(() => (window as W).monaco?.editor?.getEditors?.()?.[0]?.getValue() ?? '');
const proof = async (p: Page, info: TestInfo, file: string) => {
  const dir = process.env.DT213_PROOF_DIR;
  if (dir) mkdirSync(dir, { recursive: true });
  await p.screenshot({ path: dir ? join(dir, file) : info.outputPath(file), fullPage: false });
};

test('DT-MOTION-01: Play/Pause/Next/Prev step in typed order with node + typed line highlight and zero text edits', async ({ page }, info) => {
  await page.route(/^https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, r => r.abort());
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/app/');
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: /^Create( new)?$/ }).click();
  await page.getByRole('button', { name: 'Blank Workflow Open a clean DSL canvas.' }).click();
  await expect(page.getByText('title: Untitled Workflow')).toBeVisible({ timeout: 20_000 });
  await page.waitForFunction(() => Boolean((window as W).monaco?.editor?.getEditors?.()?.length));

  const net: string[] = [];
  page.on('request', r => {
    const u = r.url();
    const loc = u.startsWith('http://localhost:') || u.startsWith('http://127.0.0.1:');
    const ok = /^https:\/\/(?:cdn\.jsdelivr\.net\/npm\/monaco-editor@|fonts\.(?:googleapis|gstatic)\.com\/)|^(?:data|blob):/.test(u);
    if ((loc && u.includes('/api/')) || (!loc && !ok)) net.push(u);
  });

  await page.getByTestId('toggle-type-steps').click();
  const input = page.getByTestId('type-steps-input');
  await input.fill(TYPED);
  await page.getByTestId('build-steps').click();
  await expect(page.getByTestId('toast-item').filter({ hasText: 'Built 4 steps' })).toBeVisible();

  const dslBefore = await getDsl(page);

  // Start playback from the Flow Play control; editor stays visible beside the canvas.
  await page.getByTestId('flow-play-steps').click();
  await expect(page.getByTestId('editor-panel')).toHaveAttribute('data-walk-source', 'open');
  await expect(page.getByTestId('walk-through-overlay')).toBeVisible();
  await expect(page.getByTestId('walk-through-play')).toHaveText('Pause');

  // Auto-advance moves past Step 1 cleanly on its own; then Pause halts playback.
  await expect(page.getByTestId('walk-through-caption')).not.toContainText('Step 1 of 4', { timeout: 5000 });
  await page.getByTestId('walk-through-play').click();
  await expect(page.getByTestId('walk-through-play')).toHaveText('Play');
  const pausedIdx = Number(await page.getByTestId('flow-playback-marker').getAttribute('data-step-index'));
  expect(pausedIdx).toBeGreaterThanOrEqual(1);
  const pausedCaption = await page.getByTestId('walk-through-caption').textContent();
  await expect(page.getByTestId('walk-active-typed-line')).toHaveAttribute('data-line-index', String(pausedIdx));
  await page.waitForTimeout(1400);
  await expect(page.getByTestId('walk-through-caption')).toHaveText(pausedCaption!);

  // Prev steps back to Step 1 in typed order; verify Step 1 node, marker, and Line 1 highlight.
  for (let s = pausedIdx; s > 0; s -= 1) {
    await page.getByTestId('walk-through-prev').click();
  }
  await expect(page.getByTestId('walk-through-caption')).toContainText('Step 1 of 4');
  await expect(page.getByTestId('flow-playback-marker')).toContainText('Step 1');
  await expect(page.locator('.walk-through-node-current')).toContainText('ask a question');
  await expect(page.getByTestId('walk-active-typed-line')).toContainText('Line 1');
  await expect(page.getByTestId('walk-active-typed-line')).toContainText('Human: ask a question');
  await expect(page.locator('[data-testid="type-steps-preview-row"][data-line-index="0"]')).toHaveAttribute('data-playback-active', 'true');
  await proof(page, info, 'dt213-playback-step1.png');

  // Next advances through Step 2 and Step 3, keeping node marker and typed line in sync.
  await page.getByTestId('walk-through-next').click();
  await expect(page.getByTestId('walk-through-caption')).toContainText('Step 2 of 4');
  await expect(page.getByTestId('walk-active-typed-line')).toContainText('Line 2');
  await expect(page.getByTestId('walk-active-typed-line')).toContainText('Model: draft a reply');

  await page.getByTestId('walk-through-next').click();
  await expect(page.getByTestId('walk-through-caption')).toContainText('Step 3 of 4');
  await expect(page.getByTestId('flow-playback-marker')).toContainText('Step 3');
  await expect(page.getByTestId('walk-active-typed-line')).toContainText('Line 3');
  await expect(page.getByTestId('walk-active-typed-line')).toContainText('Check: review answer');
  await expect(page.locator('.walk-through-node-current')).toContainText('review answer');
  await proof(page, info, 'dt213-playback-step3-paused.png');

  await page.getByTestId('walk-through-prev').click();
  await expect(page.getByTestId('walk-active-typed-line')).toContainText('Line 2');
  await expect(page.locator('.walk-through-node-current')).toContainText('draft a reply');

  // Exit playback on desktop and verify text and DSL were never edited.
  await page.getByTestId('walk-through-exit').click();
  await expect(page.getByTestId('walk-through-overlay')).toHaveCount(0);
  await expect(page.getByTestId('flow-playback-marker')).toHaveCount(0);
  await expect(input).toHaveValue(TYPED);
  expect(await getDsl(page)).toBe(dslBefore);

  // Re-enter Play, switch to 390x844 mobile viewport, and verify controls stay inside viewport with 0px overflow.
  await page.getByTestId('flow-play-steps').click();
  await page.getByTestId('walk-through-play').click(); // pause for stable mobile screenshot
  await page.setViewportSize({ width: 390, height: 844 });
  const canvasTab = page.getByRole('tab', { name: 'Canvas' });
  if (await canvasTab.isVisible()) await canvasTab.click();
  await expect(page.getByTestId('walk-through-overlay')).toBeVisible();
  await expect(page.getByTestId('walk-through-play')).toBeVisible();
  await expect(page.getByTestId('walk-through-next')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await proof(page, info, 'dt213-playback-mobile.png');
  expect(net).toEqual([]);
});
