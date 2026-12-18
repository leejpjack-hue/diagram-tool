import { expect, test, type Page } from '@playwright/test';
import { testTimeout } from './testTimeout';

test.describe.configure({ timeout: testTimeout(120_000) });
test.use({ baseURL: process.env.PW_BASE_URL ?? 'http://localhost:5173' });

const STEPS = 'Receive request\nCheck document\nSend receipt';

async function openBlankWorkflow(page: Page) {
  await page.goto('/app/');
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Create new' }).click();
  await page.getByRole('button', { name: 'Blank Workflow Open a clean DSL canvas.' }).click();
  await expect(page.locator('.react-flow__node')).toHaveCount(3, { timeout: 20_000 });
  await expect.poll(() => editorSource(page), { timeout: 20_000 }).toContain('NextStep -> Done');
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

test.beforeEach(async ({ page }) => {
  await page.route(/^https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, route => route.abort());
});

test('flag → Fix as text → apply → Changes list shows one changed node', async ({ page }) => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await openBlankWorkflow(page);
  await page.getByTestId('toggle-type-steps').click();
  const input = page.getByTestId('type-steps-input');
  await input.fill(STEPS);
  await page.getByTestId('build-steps').click();
  await expect(page.getByTestId('design-check-status')).toHaveText('Matches your steps');

  await expect.poll(() => editorSource(page), { timeout: 20_000 }).toContain('label: "Check document"');
  const built = await editorSource(page);
  const drifted = built.replace('label: "Check document"', 'label: "document"');
  await setEditorSource(page, drifted);
  await expect(page.getByTestId('design-check-row').filter({ hasText: '"Check document" is not on the board' })).toBeVisible();

  await page.locator('[data-testid="design-check-fix"][data-line-index="1"]').click();
  await expect(input).toBeFocused();
  const selected = await input.evaluate(el => {
    const ta = el as HTMLTextAreaElement;
    return ta.value.slice(ta.selectionStart, ta.selectionEnd);
  });
  expect(selected).toBe('Check document');
  const suggestion = page.getByTestId('correction-suggestion');
  await expect(suggestion).toHaveValue('Check document');
  await expect(suggestion).toBeEditable();
  expect(await editorSource(page)).toBe(drifted);
  expect(await input.inputValue()).toBe(STEPS);
  await expect(page.getByTestId('correction-changes')).toHaveCount(0);

  await page.getByTestId('correction-apply').click();

  await expect(page.getByTestId('correction-change')).toHaveCount(1);
  const change = page.getByTestId('correction-change');
  await expect(change).toHaveAttribute('data-change-op', 'changed');
  await expect(change).toHaveAttribute('data-change-target', 'node');
  await expect(change).toHaveAttribute('data-node-label', 'Check document');
  expect(await input.inputValue()).toBe(STEPS);
  await expect.poll(() => editorSource(page)).toContain('label: "Check document"');
  await expect.poll(() => editorSource(page)).not.toContain('label: "document"');

  await page.getByTestId('copy-as-steps').click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(STEPS);
});
