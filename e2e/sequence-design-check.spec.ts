import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { testTimeout } from './testTimeout';

// DT-SEQ-CHECK-09: Sequence board built from Type messages gets a local Design check.
test.describe.configure({ timeout: testTimeout(120_000) });

const MESSAGES = [
  'User asks Agent: plan my trip',
  'Agent calls Search tool: flights',
  'Search tool replies Agent: 3 options',
  'if no flights:',
  'Agent tells User: try other dates',
  'else has flights:',
  'Agent tells User: book it',
  'end',
].join('\n');

async function openBlankSequence(page: Page) {
  await page.goto('/app/');
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: /^Create( new)?$/ }).click();
  await page.getByRole('button', { name: 'Blank Sequence Open a clean DSL canvas.' }).click();
  await expect(page.getByRole('button', { name: '⌂ Boards' })).toBeVisible({ timeout: 20_000 });
  const editorTab = page.getByRole('tab', { name: 'Editor' });
  if (await editorTab.isVisible()) {
    await editorTab.click();
  }
  await page.waitForFunction(() => {
    const monaco = (window as unknown as { monaco?: { editor?: { getEditors?: () => unknown[] } } }).monaco;
    return Boolean(monaco?.editor?.getEditors?.()?.length);
  });
  await expect(page.getByTestId('board-mode-status')).toHaveText('Sequence');
}

async function editorSource(page: Page): Promise<string> {
  return page.evaluate(() => {
    const monaco = (
      window as unknown as {
        monaco?: { editor?: { getEditors?: () => { getValue: () => string }[] } };
      }
    ).monaco;
    return monaco?.editor?.getEditors?.()?.[0]?.getValue() ?? '';
  });
}

async function setEditorSource(page: Page, dsl: string) {
  await page.evaluate(source => {
    (window as unknown as { __setDiagramDsl?: (text: string) => void }).__setDiagramDsl?.(source);
  }, dsl);
}

async function saveProof(page: Page, testInfo: TestInfo, filename: string) {
  const dir = process.env.DT197_PROOF_DIR;
  const target = dir ? join(dir, filename) : testInfo.outputPath(filename);
  if (dir) mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: target, fullPage: false });
}

test.beforeEach(async ({ page }) => {
  await page.route(/^https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, route => route.abort());
});

test('Sequence Design check reports clean matches, flags drift across participants/branches/messages, selects lines read-only, and makes no external calls', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openBlankSequence(page);

  const unexpectedRequests: string[] = [];
  page.on('request', req => {
    const url = req.url();
    const isLocalStatic = url.startsWith('http://localhost:') || url.startsWith('http://127.0.0.1:');
    const isApiCall = isLocalStatic && url.includes('/api/');
    const isMonacoCdn = url.startsWith('https://cdn.jsdelivr.net/npm/monaco-editor@');
    if (isApiCall) {
      unexpectedRequests.push(url);
      return;
    }
    if (!isLocalStatic && !isMonacoCdn && !url.startsWith('data:') && !url.startsWith('blob:')) {
      unexpectedRequests.push(url);
    }
  });

  await page.getByTestId('toggle-type-messages').click();
  const input = page.getByTestId('type-messages-input');
  await input.fill(MESSAGES);

  // Hidden before Build board.
  await expect(page.getByTestId('design-check')).toHaveCount(0);

  await page.getByTestId('build-messages').click();
  await expect(page.getByTestId('design-check-status')).toHaveText('Matches your messages');
  await expect(page.getByTestId('design-check-row')).toHaveCount(0);

  const desktopOverflowClean = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(desktopOverflowClean).toBeLessThanOrEqual(0);
  await saveProof(page, testInfo, 'dt197-seq-check-clean.png');

  const built = await editorSource(page);

  // Drift: rename participant, rename alt branch, edit message text, drop a message, add an invented board message.
  const drifted = built
    .replace('participant Search_tool as Search tool', 'participant Search_tool as Flight API')
    .replace('User->>Agent: plan my trip', 'User->>Agent: book my hotel')
    .replace('alt no flights', 'alt sold out')
    .replace('Agent->>User: book it\n', '')
    + '\nAgent->>User: upsell offer\n';

  await setEditorSource(page, drifted);

  await expect(page.getByTestId('design-check-status')).toHaveText('5 differences');
  const rows = page.getByTestId('design-check-row');
  await expect(rows).toHaveCount(5);
  await expect(rows.nth(0)).toContainText('Line 1');
  await expect(rows.nth(0)).toContainText('"book my hotel"');
  await expect(rows.nth(1)).toContainText('Line 2');
  await expect(rows.nth(1)).toContainText('"Search tool"');
  await expect(rows.nth(1)).toContainText('"Flight API"');
  await expect(rows.nth(2)).toContainText('Line 4');
  await expect(rows.nth(2)).toContainText('alt branch "no flights"');
  await expect(rows.nth(2)).toContainText('"sold out"');
  await expect(rows.nth(3)).toContainText('Line 7');
  await expect(rows.nth(3)).toContainText('Agent → User "book it" is not on the board');
  await expect(rows.nth(4)).toContainText('On board');
  await expect(rows.nth(4)).toContainText('Agent → User "upsell offer"');

  // Click a line-linked row -> focuses and selects that typed line without changing text or board source.
  await rows.nth(2).click();
  await expect(input).toBeFocused();
  const selected = await input.evaluate(el => {
    const ta = el as HTMLTextAreaElement;
    return ta.value.slice(ta.selectionStart, ta.selectionEnd);
  });
  expect(selected).toBe('if no flights:');
  expect(await input.inputValue()).toBe(MESSAGES);
  expect(await editorSource(page)).toBe(drifted);

  await page.getByTestId('design-check').scrollIntoViewIfNeeded();
  const desktopOverflowMismatches = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(desktopOverflowMismatches).toBeLessThanOrEqual(0);
  await saveProof(page, testInfo, 'dt197-seq-check-mismatches.png');

  // Local-only guarantee: no external AI or cloud host (or /api/ endpoint) contacted.
  expect(unexpectedRequests).toEqual([]);
});

test('Sequence Design check works at phone 390x844 with zero horizontal overflow', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openBlankSequence(page);

  await page.getByTestId('toggle-type-messages').click();
  await page.getByTestId('type-messages-input').fill(MESSAGES);
  await page.getByTestId('build-messages').click();
  await expect(page.getByTestId('design-check-status')).toHaveText('Matches your messages');

  const built = await editorSource(page);
  const drifted = built
    .replace('participant Search_tool as Search tool', 'participant Search_tool as Flight API')
    .replace('alt no flights', 'alt sold out')
    + '\nAgent->>User: upsell offer\n';
  await setEditorSource(page, drifted);

  await expect(page.getByTestId('design-check-status')).toHaveText('3 differences');
  await page.getByTestId('design-check').scrollIntoViewIfNeeded();

  const metrics = await page.evaluate(() => {
    const docOverflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    const panel = document.querySelector('[data-testid="design-check"]') as HTMLElement | null;
    const panelOverflow = panel ? panel.scrollWidth - panel.clientWidth : -1;
    const panelRight = panel ? panel.getBoundingClientRect().right : -1;
    return { docOverflow, panelOverflow, panelRight, vw: window.innerWidth };
  });

  expect(metrics.docOverflow).toBeLessThanOrEqual(0);
  expect(metrics.panelOverflow).toBeLessThanOrEqual(0);
  expect(metrics.panelRight).toBeLessThanOrEqual(metrics.vw + 1);
  await saveProof(page, testInfo, 'dt197-seq-check-mobile.png');
});
