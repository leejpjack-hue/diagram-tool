import { testTimeout } from './testTimeout';
import { expect, test } from '@playwright/test';

// DT-AI-COST-01: paste an AI reply (Mermaid flowchart) into Type steps, then
// Build board. The conversion stays in the browser.
test.describe.configure({ timeout: testTimeout(90_000) });
test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

const DECISION = `flowchart TD
  A[Check the form] --> B{valid}
  B -->|Yes| C[Save]
  B -->|No| D[Ask again]
`;

test('paste AI reply then Build board', async ({ page }) => {
  await page.goto('/app/');
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();

  await page.getByRole('button', { name: 'Create new' }).click();
  await page.getByRole('button', { name: 'Blank Workflow Open a clean DSL canvas.' }).click();
  await expect(page.getByText('title: Untitled Workflow')).toBeVisible();

  const input = page.getByTestId('type-steps-input');
  if (!(await input.isVisible())) {
    await page.getByTestId('toggle-type-steps').click();
  }
  await expect(input).toBeVisible();

  await page.evaluate(async (value) => {
    await navigator.clipboard.writeText(value);
  }, DECISION);
  await page.getByTestId('paste-ai-reply').click();

  await expect(input).toHaveValue(/If valid/);
  await expect(input).toHaveValue(/else Ask again/);
  await expect(page.getByTestId('ai-reply-size')).toContainText(`Pasted ${DECISION.length} characters`);
  await expect(page.getByTestId('ai-reply-size')).toContainText('characters ÷ 4');

  await page.getByTestId('build-steps').click();
  await expect(page.getByTestId('toast-item').filter({ hasText: 'Built' })).toBeVisible();
  await expect(page.locator('.react-flow__node', { hasText: 'Check the form' })).toBeVisible();
  await expect(page.locator('.react-flow__node', { hasText: 'valid' })).toBeVisible();
  await expect(page.locator('.react-flow__node', { hasText: 'Save' })).toBeVisible();
  await expect(page.locator('.react-flow__node', { hasText: 'Ask again' })).toBeVisible();
});
