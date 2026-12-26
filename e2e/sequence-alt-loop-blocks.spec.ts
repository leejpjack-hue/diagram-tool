import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { testTimeout } from './testTimeout';

// DT-SEQ-GROUP-16 (#208): Typed Sequence alt/else and loop blocks render cleanly,
// join Sequence Design check + Fix-as-text without indentation drift, and Undo/Redo cleanly.
test.describe.configure({ timeout: testTimeout(120_000) });

type W = Window & { monaco?: { editor?: { getEditors?: () => { getValue: () => string }[] } }; __setDiagramDsl?: (t: string) => void };
const V1 = 'loop retry\n  User asks Agent: send request\nend';
const V2 = 'loop retry\n  User asks Agent: send request\n  alt ok\n    Agent calls Tool: run task\n  else fail\n    Agent replies User: show error\n  end\nend';
const getDsl = (p: Page) => p.evaluate(() => (window as W).monaco?.editor?.getEditors?.()?.[0]?.getValue() ?? '');
const setDsl = (p: Page, s: string) => p.evaluate(src => { (window as W).__setDiagramDsl?.(src); }, s);
const proof = async (p: Page, info: TestInfo, file: string) => {
  const dir = process.env.DT208_PROOF_DIR;
  if (dir) mkdirSync(dir, { recursive: true });
  await p.screenshot({ path: dir ? join(dir, file) : info.outputPath(file), fullPage: false });
};

test('DT-SEQ-GROUP-16: alt/loop blocks render without overlap, join Design check + Fix-as-text, and Undo/Redo cleanly', async ({ page }, info) => {
  await page.route(/^https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, r => r.abort());
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/app/');
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: /^Create( new)?$/ }).click();
  await page.getByRole('button', { name: 'Blank Sequence Open a clean DSL canvas.' }).click();
  await expect(page.getByRole('button', { name: '⌂ Boards' })).toBeVisible({ timeout: 20_000 });
  const editorTab = page.getByRole('tab', { name: 'Editor' });
  if (await editorTab.isVisible()) await editorTab.click();
  await page.waitForFunction(() => Boolean((window as W).monaco?.editor?.getEditors?.()?.length));
  await page.getByTestId('toggle-type-messages').click();

  const net: string[] = [];
  page.on('request', r => {
    const u = r.url();
    const loc = u.startsWith('http://localhost:') || u.startsWith('http://127.0.0.1:');
    const ok = /^https:\/\/(?:cdn\.jsdelivr\.net\/npm\/monaco-editor@|fonts\.(?:googleapis|gstatic)\.com\/)|^(?:data|blob):/.test(u);
    if ((loc && u.includes('/api/')) || (!loc && !ok)) net.push(u);
  });

  const input = page.getByTestId('type-messages-input');
  const canvas = page.locator('.sequence-canvas');

  await input.fill(V1);
  await page.getByTestId('build-messages').click();
  await expect(page.getByTestId('design-check-status')).toHaveText('Matches your messages');
  await expect(canvas.getByTestId('seq-frame')).toHaveCount(1);

  await input.fill(V2);
  await page.getByTestId('build-messages').click();
  await expect(page.getByTestId('design-check-status')).toHaveText('Matches your messages');
  await expect(canvas.getByTestId('seq-frame')).toHaveCount(2);
  for (const label of ['LOOP', 'retry', 'ALT', 'ok', '[fail]']) await expect(canvas.getByText(label, { exact: true })).toBeVisible();

  const geometry = await page.evaluate(() => {
    const xs = Array.from(document.querySelectorAll('[data-seq-lifeline]')).map(el => el.getBoundingClientRect().left);
    const pills = Array.from(document.querySelectorAll('[data-testid="seq-frame-pill"]')).map(el => el.getBoundingClientRect());
    const labels = Array.from(document.querySelectorAll('[data-testid="seq-frame-label"], [data-testid="seq-frame-else-label"]')).map(el => el.getBoundingClientRect());
    const msgs = Array.from(document.querySelectorAll('[data-testid="seq-message-label"]')).map(el => el.getBoundingClientRect());
    const hit = (a: DOMRect, b: DOMRect) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    return {
      lifelines: xs.length,
      pillCrossesLifeline: pills.some(p => p.right >= xs[0]),
      labelCrossesLifeline: labels.some(l => l.left <= xs[0] || l.right >= xs[1]),
      labelHitsMessage: labels.some(l => msgs.some(m => hit(l, m))),
      pillHitsMessage: pills.some(p => msgs.some(m => hit(p, m))),
    };
  });
  expect(geometry).toEqual({ lifelines: 3, pillCrossesLifeline: false, labelCrossesLifeline: false, labelHitsMessage: false, pillHitsMessage: false });
  await proof(page, info, 'dt208-alt-loop-rendered.png');

  const drifted = (await getDsl(page)).replace('\nloop retry\n', '\nloop backoff\n').replace('    Agent->>Tool: run task', 'Agent->>Tool: stale task');
  await setDsl(page, drifted);
  await expect(page.getByTestId('design-check-status')).toHaveText('2 differences');

  await page.locator('[data-testid="design-check-fix"][data-line-index="3"]').click();
  await page.getByTestId('correction-suggestion').fill('Agent calls Tool: run task v2');
  await page.getByTestId('correction-apply').click();
  expect((await input.inputValue()).split('\n')[3]).toBe('    Agent calls Tool: run task v2');
  expect(await getDsl(page)).toContain('\n    Agent->>Tool: run task v2\n');

  await page.locator('[data-testid="design-check-fix"][data-line-index="0"]').click();
  await page.getByTestId('correction-apply').click();
  await expect(page.getByTestId('design-check-status')).toHaveText('Matches your messages');
  const fixedDsl = await getDsl(page);
  expect(fixedDsl).toContain('\nloop retry\n');
  await page.getByTestId('design-check').scrollIntoViewIfNeeded();
  await proof(page, info, 'dt208-design-check-fix.png');

  const undoBtn = page.getByRole('button', { name: 'Undo (Ctrl+Z)' });
  const redoBtn = page.getByRole('button', { name: 'Redo (Ctrl+Shift+Z)' });
  await undoBtn.click();
  await expect(page.getByTestId('design-check-status')).toHaveText('1 difference');
  await undoBtn.click();
  await expect(input).toHaveValue(V2);
  await undoBtn.click();
  await expect(page.getByTestId('design-check-status')).toHaveText('Matches your messages');
  await undoBtn.click();
  await expect(input).toHaveValue(V1);
  await expect(canvas.getByTestId('seq-frame')).toHaveCount(1);

  await redoBtn.click();
  await expect(input).toHaveValue(V2);
  await expect(canvas.getByTestId('seq-frame')).toHaveCount(2);
  await redoBtn.click();
  await redoBtn.click();
  await redoBtn.click();
  await expect.poll(() => getDsl(page)).toBe(fixedDsl);
  await expect(page.getByTestId('design-check-status')).toHaveText('Matches your messages');
  expect(net).toEqual([]);

  await page.setViewportSize({ width: 390, height: 844 });
  const canvasTab = page.getByRole('tab', { name: 'Canvas' });
  if (await canvasTab.isVisible()) await canvasTab.click();
  await expect(canvas.getByTestId('seq-frame')).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await proof(page, info, 'dt208-alt-loop-mobile.png');
});
