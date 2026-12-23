import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { testTimeout } from './testTimeout';

test.describe.configure({ timeout: testTimeout(120_000) });

type EditorWindow = Window & {
  monaco?: { editor?: { getEditors?: () => { getValue: () => string }[] } };
  __setDiagramDsl?: (text: string) => void;
};

const MESSAGES = 'User asks Agent: plan my trip\nAgent calls Search tool: flights\nSearch tool replies Agent: 3 options\nif no flights:\nAgent tells User: try other dates\nelse has flights:\nAgent tells User: book it\nend';

async function openSequenceWithMessages(page: Page) {
  await page.goto('/app/');
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: /^Create( new)?$/ }).click();
  await page.getByRole('button', { name: 'Blank Sequence Open a clean DSL canvas.' }).click();
  await expect(page.getByRole('button', { name: '⌂ Boards' })).toBeVisible({ timeout: 20_000 });
  const editorTab = page.getByRole('tab', { name: 'Editor' });
  if (await editorTab.isVisible()) await editorTab.click();
  await page.waitForFunction(() => Boolean((window as EditorWindow).monaco?.editor?.getEditors?.()?.length));
  await page.getByTestId('toggle-type-messages').click();
}

const getDsl = (page: Page) => page.evaluate(() => (window as EditorWindow).monaco?.editor?.getEditors?.()?.[0]?.getValue() ?? '');
const setDsl = (page: Page, dsl: string) => page.evaluate(src => { (window as EditorWindow).__setDiagramDsl?.(src); }, dsl);
const saveProof = async (page: Page, info: TestInfo, file: string) => {
  const dir = process.env.DT197_PROOF_DIR;
  if (dir) mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: dir ? join(dir, file) : info.outputPath(file), fullPage: false });
};

test.beforeEach(async ({ page }) => {
  await page.route(/^https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, route => route.abort());
});

test('Sequence Design check works locally on desktop 1440x900 and phone 390x844 with zero overflow', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openSequenceWithMessages(page);

  const unexpected: string[] = [];
  page.on('request', req => {
    const url = req.url();
    const local = url.startsWith('http://localhost:') || url.startsWith('http://127.0.0.1:');
    if ((local && url.includes('/api/')) || (!local && !url.startsWith('https://cdn.jsdelivr.net/npm/monaco-editor@') && !url.startsWith('data:') && !url.startsWith('blob:'))) unexpected.push(url);
  });

  const input = page.getByTestId('type-messages-input');
  await input.fill(MESSAGES);
  await expect(page.getByTestId('design-check')).toHaveCount(0);

  await page.getByTestId('build-messages').click();
  await expect(page.getByTestId('design-check-status')).toHaveText('Matches your messages');
  await expect(page.getByTestId('design-check-row')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await saveProof(page, info, 'dt197-seq-check-clean.png');

  const built = await getDsl(page);
  const drifted = built
    .replace('participant Search_tool as Search tool', 'participant Search_tool as Flight API')
    .replace('User->>Agent: plan my trip', 'User->>Agent: book my hotel')
    .replace('\nalt no flights\n', '\nalt sold out\n')
    .replace('Agent->>User: book it\n', '') + '\nAgent->>User: upsell offer\n';
  await setDsl(page, drifted);

  await expect(page.getByTestId('design-check-status')).toHaveText('5 differences');
  const rows = page.getByTestId('design-check-row');
  await expect(rows).toHaveCount(5);
  await expect(rows.nth(0)).toContainText('"book my hotel"');
  await expect(rows.nth(1)).toContainText('"Flight API"');
  await expect(rows.nth(2)).toContainText('"sold out"');
  await expect(rows.nth(3)).toContainText('Agent → User "book it" is not on the board');
  await expect(rows.nth(4)).toContainText('On board');

  await rows.nth(2).click();
  await expect(input).toBeFocused();
  expect(await input.evaluate(el => { const ta = el as HTMLTextAreaElement; return ta.value.slice(ta.selectionStart, ta.selectionEnd); })).toBe('if no flights:');
  expect(await input.inputValue()).toBe(MESSAGES);
  expect(await getDsl(page)).toBe(drifted);

  await page.getByTestId('design-check').scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await saveProof(page, info, 'dt197-seq-check-mismatches.png');
  expect(unexpected).toEqual([]);

  // Mobile 390x844 responsive check (remounts Editor tab -> refills from @type-messages)
  await page.setViewportSize({ width: 390, height: 844 });
  const editorTab = page.getByRole('tab', { name: 'Editor' });
  await editorTab.waitFor({ state: 'visible' });
  await editorTab.click();
  await page.getByTestId('toggle-type-messages').click();
  await expect(page.getByTestId('design-check-status')).toHaveText('5 differences');
  await page.getByTestId('design-check').scrollIntoViewIfNeeded();
  const mobile = await page.evaluate(() => {
    const panel = document.querySelector('[data-testid="design-check"]') as HTMLElement | null;
    return {
      docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      panelOverflow: panel ? panel.scrollWidth - panel.clientWidth : -1,
      panelRight: panel ? panel.getBoundingClientRect().right : -1,
      vw: window.innerWidth,
    };
  });
  expect(mobile.docOverflow).toBeLessThanOrEqual(0);
  expect(mobile.panelOverflow).toBeLessThanOrEqual(0);
  expect(mobile.panelRight).toBeLessThanOrEqual(mobile.vw + 1);
  await saveProof(page, info, 'dt197-seq-check-mobile.png');
});
