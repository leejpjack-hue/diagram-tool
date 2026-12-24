import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { testTimeout } from './testTimeout';

// DT-SEQ-FIX-10: Sequence Fix as text, Changes, Undo, Copy fix request.
test.describe.configure({ timeout: testTimeout(120_000) });

type W = Window & { monaco?: { editor?: { getEditors?: () => { getValue: () => string }[] } }; __setDiagramDsl?: (t: string) => void };
const MESSAGES = 'User asks Agent: plan my trip\nAgent calls Search tool: flights\nSearch tool replies Agent: 3 options\nif no flights:\nAgent tells User: try other dates\nelse has flights:\nAgent tells User: book it\nend';
const getDsl = (p: Page) => p.evaluate(() => (window as W).monaco?.editor?.getEditors?.()?.[0]?.getValue() ?? '');
const setDsl = (p: Page, s: string) => p.evaluate(src => { (window as W).__setDiagramDsl?.(src); }, s);
const proof = async (p: Page, info: TestInfo, f: string) => {
  const dir = process.env.DT198_PROOF_DIR;
  if (dir) mkdirSync(dir, { recursive: true });
  await p.screenshot({ path: dir ? join(dir, f) : info.outputPath(f), fullPage: false });
};

test('DT-SEQ-FIX-10: Fix as text, Changes, Undo, Copy fix request, On board untouched, local-only', async ({ page }, info) => {
  await page.route(/^https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, r => r.abort());
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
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
    const u = r.url(), loc = u.startsWith('http://localhost:') || u.startsWith('http://127.0.0.1:');
    if ((loc && u.includes('/api/')) || (!loc && !u.startsWith('https://cdn.jsdelivr.net/npm/monaco-editor@') && !u.startsWith('data:') && !u.startsWith('blob:'))) net.push(u);
  });

  const input = page.getByTestId('type-messages-input');
  await input.fill(MESSAGES);
  await page.getByTestId('build-messages').click();
  await expect(page.getByTestId('design-check-status')).toHaveText('Matches your messages');
  await expect(page.getByTestId('design-check-copy-fix-request')).toHaveCount(0);

  const drifted = (await getDsl(page)).replace('User->>Agent: plan my trip', 'User->>Agent: book my hotel').replace('\nalt no flights\n', '\nalt sold out\n') + '\nAgent->>User: upsell offer\n';
  await setDsl(page, drifted);
  await expect(page.getByTestId('design-check-status')).toHaveText('3 differences');
  await expect(page.getByTestId('design-check-fix')).toHaveCount(2);

  await page.getByTestId('design-check-copy-fix-request').click();
  await expect(page.getByTestId('design-check-copy-status')).toContainText('Copied fix request');
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  for (const s of ['Reply in Type messages, not Mermaid or JSON.', '- Line 1:', '- Line 4:', '- On board:']) expect(copied).toContain(s);
  await page.getByTestId('design-check').scrollIntoViewIfNeeded();
  await proof(page, info, 'dt198-seq-copy-fix-request.png');

  await page.locator('[data-testid="design-check-fix"][data-line-index="0"]').click();
  const sug = page.getByTestId('correction-suggestion');
  await expect(sug).toHaveValue('User asks Agent: plan my trip');
  await sug.fill('User asks Agent: book a flight');
  expect(await input.inputValue()).toBe(MESSAGES);
  expect(await getDsl(page)).toBe(drifted);
  await expect(page.getByTestId('correction-changes')).toHaveCount(0);

  await page.getByTestId('correction-apply').click();
  await expect(page.getByTestId('correction-change')).toHaveCount(1);
  await expect(page.getByTestId('correction-change')).toContainText('"book my hotel" → "book a flight"');
  expect((await input.inputValue()).split('\n')[0]).toBe('User asks Agent: book a flight');
  const after = await getDsl(page);
  for (const s of ['User->>Agent: book a flight', 'alt sold out', 'Agent->>User: upsell offer']) expect(after).toContain(s);
  await page.getByTestId('correction-changes').scrollIntoViewIfNeeded();
  await proof(page, info, 'dt198-seq-fix-applied.png');

  await page.getByRole('button', { name: 'Undo (Ctrl+Z)' }).click();
  await expect(input).toHaveValue(MESSAGES);
  await expect.poll(() => getDsl(page)).toBe(drifted);
  await expect(page.getByTestId('correction-changes')).toHaveCount(0);
  expect(net).toEqual([]);

  await page.setViewportSize({ width: 390, height: 844 });
  await editorTab.waitFor({ state: 'visible' });
  await editorTab.click();
  await page.getByTestId('toggle-type-messages').click();
  await page.locator('[data-testid="design-check-fix"][data-line-index="0"]').click();
  await page.getByTestId('correction-suggestion-panel').scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await proof(page, info, 'dt198-seq-fix-mobile.png');
});
