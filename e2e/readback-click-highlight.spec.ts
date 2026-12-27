import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { testTimeout } from './testTimeout';

// DT-PLAIN-02 (#217): Clicking a readback sentence highlights its matching node
// on the Flow board and selects the matching typed line without editing source;
// the highlight clears on the next edit, and non-Flow modes hide the panel.
test.describe.configure({ timeout: testTimeout(120_000) });

const WORKFLOW = [
  'Human: ask a question',
  'Model: draft a reply',
  'If confident then Human: send reply else Human: review draft',
].join('\n');

const proof = async (page: Page, info: TestInfo, file: string) => {
  const dir = process.env.DT217_PROOF_DIR;
  if (dir) mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: dir ? join(dir, file) : info.outputPath(file), fullPage: false });
};

test('DT-PLAIN-02: clicking a readback sentence highlights its node and typed line, then clears on next edit', async ({ page }, info) => {
  await page.route(/^https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, r => r.abort());
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/app/');
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: /^Create( new)?$/ }).click();
  await page.getByRole('button', { name: 'Blank Workflow Open a clean DSL canvas.' }).click();
  await expect(page.getByText('title: Untitled Workflow')).toBeVisible({ timeout: 20_000 });

  await page.getByTestId('toggle-type-steps').click();
  const input = page.getByTestId('type-steps-input');
  await input.fill(WORKFLOW);
  await page.getByTestId('build-steps').click();
  await expect(page.getByTestId('toast-item').filter({ hasText: 'Built 5 steps' })).toBeVisible();

  const buttons = page.getByTestId('plain-readback-button');
  await expect(buttons).toHaveCount(5);

  // 1. Click sentence 2 ("Model: draft a reply.") -> node highlighted + line 2 selected, text unchanged.
  await buttons.nth(1).click();
  await expect(buttons.nth(1)).toHaveAttribute('aria-pressed', 'true');
  const highlightedNode = page.locator('.react-flow__node[data-readback-highlight="true"]');
  await expect(highlightedNode).toHaveCount(1);
  await expect(highlightedNode).toContainText('draft a reply');

  const selectedLine2 = await input.evaluate(el => {
    const ta = el as HTMLTextAreaElement;
    return ta.value.slice(ta.selectionStart, ta.selectionEnd);
  });
  expect(selectedLine2).toBe('Model: draft a reply');
  await expect(input).toHaveValue(WORKFLOW);

  await proof(page, info, 'dt217-readback-highlight-desktop.png');

  // 2. Click sentence 3 (decision) -> highlight moves to decision node and selects line 3.
  await buttons.nth(2).click();
  await expect(buttons.nth(2)).toHaveAttribute('aria-pressed', 'true');
  await expect(buttons.nth(1)).toHaveAttribute('aria-pressed', 'false');
  await expect(highlightedNode).toHaveCount(1);
  await expect(highlightedNode).toContainText('confident');

  const selectedLine3 = await input.evaluate(el => {
    const ta = el as HTMLTextAreaElement;
    return ta.value.slice(ta.selectionStart, ta.selectionEnd);
  });
  expect(selectedLine3).toBe('If confident then Human: send reply else Human: review draft');

  // 3. Next edit clears the highlight immediately.
  await input.fill(`${WORKFLOW}\nTool: log outcome`);
  await expect(highlightedNode).toHaveCount(0);
  await expect(buttons.nth(2)).toHaveAttribute('aria-pressed', 'false');

  // 4. Phone viewport (390x844): clicking a readback sentence works with 0px horizontal overflow.
  await page.getByTestId('build-steps').click();
  await expect(page.getByTestId('toast-item').filter({ hasText: 'Built 6 steps' })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  const editorTab = page.getByRole('tab', { name: 'Editor' });
  await expect(editorTab).toBeVisible();
  await editorTab.click();
  await buttons.nth(1).click();
  await expect(buttons.nth(1)).toHaveAttribute('aria-pressed', 'true');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await proof(page, info, 'dt217-readback-highlight-phone.png');

  // 5. Non-Flow modes hide the Readback panel.
  await page.getByRole('button', { name: /Architecture/i }).first().click();
  await expect(page.getByTestId('plain-readback-panel')).toHaveCount(0);
  await page.getByRole('button', { name: /Sequence/i }).first().click();
  await expect(page.getByTestId('plain-readback-panel')).toHaveCount(0);
});
