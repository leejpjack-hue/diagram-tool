import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { testTimeout } from './testTimeout';

// DT-MOTION-03 (#215): Playback respects prefers-reduced-motion, stays reachable on phone
// width and via keyboard, and supports matching stepping on Sequence boards with no broken control.
test.describe.configure({ timeout: testTimeout(120_000) });

type W = Window & {
  monaco?: { editor?: { getEditors?: () => { getValue: () => string }[] } };
  __setDiagramDsl?: (t: string) => void;
};

const FLOW_TYPED = [
  'Human: ask a question',
  'Model: draft a reply',
  'Human: send final reply',
].join('\n');

const SEQ_TYPED = [
  'User asks Agent: plan trip',
  'Agent calls Tool: check flights',
  'Agent replies User: 3 options',
].join('\n');

const setDsl = (p: Page, s: string) => p.evaluate(src => { (window as W).__setDiagramDsl?.(src); }, s);
const proof = async (p: Page, info: TestInfo, file: string) => {
  const dir = process.env.DT215_PROOF_DIR;
  if (dir) mkdirSync(dir, { recursive: true });
  await p.screenshot({ path: dir ? join(dir, file) : info.outputPath(file), fullPage: false });
};

test('DT-MOTION-03: reduced motion jumps without transition, phone + keyboard controls work, and Sequence parity has no broken control', async ({ page }, info) => {
  await page.route(/^https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, r => r.abort());
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/app/');
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: /^Create( new)?$/ }).click();
  await page.getByRole('button', { name: 'Blank Workflow Open a clean DSL canvas.' }).click();
  await expect(page.getByText('title: Untitled Workflow')).toBeVisible({ timeout: 20_000 });

  await page.getByTestId('toggle-type-steps').click();
  await page.getByTestId('type-steps-input').fill(FLOW_TYPED);
  await page.getByTestId('build-steps').click();
  await expect(page.getByTestId('toast-item').filter({ hasText: 'Built 3 steps' })).toBeVisible();

  // 1. Reduced motion: marker transition is disabled (0s) while node & typed line highlighting stay active.
  await page.getByTestId('flow-play-steps').click();
  await page.getByTestId('walk-through-play').click(); // pause to inspect stably
  const prevBtn = page.getByTestId('walk-through-prev');
  while (await prevBtn.isEnabled()) await prevBtn.click();
  await expect(page.getByTestId('walk-through-caption')).toContainText('Step 1 of 3');
  const marker = page.getByTestId('flow-playback-marker');
  await expect(marker).toHaveAttribute('data-reduced-motion', 'true');
  const transitionDur = await marker.evaluate(el => getComputedStyle(el).transitionDuration);
  expect(transitionDur).toBe('0s');
  await expect(page.locator('.walk-through-node-current')).toHaveCount(1);
  await expect(page.getByTestId('walk-active-typed-line')).toBeVisible();
  await expect(page.getByTestId('flow-style-legend')).toHaveCount(0);

  // Keyboard stepping moves marker and typed line cleanly under reduced motion.
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('walk-through-caption')).toContainText('Step 2 of 3');
  await expect(page.getByTestId('walk-active-typed-line')).toContainText('Line 2');
  await proof(page, info, 'dt215-reduced-motion-desktop.png');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('walk-through-overlay')).toHaveCount(0);

  // 2. Phone width (390x844): tapping Play from Editor switches to Canvas with reachable, unclipped controls.
  await page.setViewportSize({ width: 390, height: 844 });
  const editorTab = page.getByRole('tab', { name: 'Editor' });
  await expect(editorTab).toBeVisible();
  await editorTab.click();
  await page.getByTestId('flow-play-steps').click();
  await expect(page.getByTestId('walk-through-overlay')).toBeVisible();
  await page.getByTestId('walk-through-play').click(); // pause for stable geometry check
  while (await prevBtn.isEnabled()) await prevBtn.click();
  await expect(page.getByTestId('walk-through-caption')).toContainText('Step 1 of 3');

  const phoneMetrics = await page.evaluate(() => {
    const overflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    const vw = window.innerWidth;
    const overlay = document.querySelector('[data-testid="walk-through-overlay"]')?.getBoundingClientRect();
    const ids = ['walk-through-play', 'walk-through-prev', 'walk-through-next', 'walk-through-exit'];
    const rects = ids.map(id => {
      const el = document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
      const r = el?.getBoundingClientRect();
      return { id, ok: Boolean(r && r.left >= 0 && r.right <= vw + 1 && r.height >= 34) };
    });
    return { overflow, overlayW: overlay?.width ?? 0, overlayH: overlay?.height ?? 0, rects };
  });
  expect(phoneMetrics.overflow).toBeLessThanOrEqual(0);
  expect(phoneMetrics.overlayW).toBeGreaterThanOrEqual(300);
  expect(phoneMetrics.overlayH).toBeLessThanOrEqual(230);
  for (const r of phoneMetrics.rects) expect(r.ok, `${r.id} reachable on phone`).toBe(true);
  await proof(page, info, 'dt215-flow-playback-phone.png');

  await page.getByTestId('walk-through-next').click();
  await expect(page.getByTestId('walk-through-caption')).toContainText('Step 2 of 3');
  await page.getByTestId('walk-through-exit').click();
  await expect(page.getByTestId('walk-through-overlay')).toHaveCount(0);

  // 3. Sequence board parity: hides Play when 0 messages (no broken control), steps cleanly when messages exist.
  await page.getByRole('button', { name: '⌂ Boards' }).click();
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: /^Create( new)?$/ }).click();
  await page.getByRole('button', { name: 'Blank Sequence Open a clean DSL canvas.' }).click();
  await expect(page.getByRole('button', { name: '⌂ Boards' })).toBeVisible({ timeout: 20_000 });
  await editorTab.click();
  await page.waitForFunction(() => Boolean((window as W).monaco?.editor?.getEditors?.()?.length));

  // Empty Sequence (no messages): Play button is hidden, never a broken control.
  await setDsl(page, 'sequenceDiagram\nparticipant User\n');
  await expect(page.getByTestId('sequence-play-steps')).toHaveCount(0);

  // Build 3-message Sequence and step via Play on 390x844 phone.
  await page.getByTestId('toggle-type-messages').click();
  await page.getByTestId('type-messages-input').fill(SEQ_TYPED);
  await page.getByTestId('build-messages').click();
  await expect(page.getByTestId('sequence-play-steps')).toBeVisible();
  await page.getByTestId('sequence-play-steps').click();

  await expect(page.getByTestId('walk-through-overlay')).toBeVisible();
  await expect(page.getByTestId('walk-through-caption')).not.toContainText('1 ·', { timeout: 5000 });
  await page.getByTestId('walk-through-play').click();
  await expect(page.getByTestId('walk-through-play')).toHaveText('Play');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await proof(page, info, 'dt215-sequence-playback-phone.png');
  await page.getByTestId('walk-through-exit').click();
  await expect(page.getByTestId('walk-through-overlay')).toHaveCount(0);
});
