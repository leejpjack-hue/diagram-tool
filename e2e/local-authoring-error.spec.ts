import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { testTimeout } from './testTimeout';

const FIXTURE = fileURLToPath(new URL('../fixtures/authoring/failed-local-source.board.json', import.meta.url));
const CLOUD_HOST = /teqcon|supabase\.co|diagram-tool\.com/i;
const SHOTS = '/opt/cursor/artifacts';

async function openHome(page: Page) {
  await page.goto('/app/');
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
}

test.describe('failed local authoring on Home', () => {
  test.describe.configure({ timeout: testTimeout(60_000) });

  test('the failing fixture shows a local error and adds no board', async ({ page }) => {
    const cloud: string[] = [];
    page.on('request', request => {
      if (CLOUD_HOST.test(request.url())) cloud.push(request.url());
    });

    await openHome(page);
    await page.getByTestId('dashboard-import-file').setInputFiles(FIXTURE);

    const alert = page.getByTestId('local-authoring-error');
    await expect(alert).toBeVisible();
    await expect(alert).toContainText('Local skill or MCP authoring failed.');
    await expect(alert).toContainText(/Expected/i);
    await expect(alert).not.toContainText(/cloud|retry|remote agent/i);
    await expect(alert.getByRole('button')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Broken intake' })).toHaveCount(0);
    await expect(page.getByText('No boards here yet')).toBeVisible();
    expect(cloud).toEqual([]);

    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: `${SHOTS}/local-authoring-error-home.png` });
    await page.getByText('No boards here yet').scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${SHOTS}/local-authoring-error-no-board.png` });
  });

  test('a failed skill run returns to Home with the same local error and no extra board', async ({ page }) => {
    const cloud: string[] = [];
    page.on('request', request => {
      if (CLOUD_HOST.test(request.url())) cloud.push(request.url());
    });
    await page.route('**/api/skills/type-to-flow/run', route => route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'Skill unavailable.' }),
    }));

    await openHome(page);
    await page.getByTestId('home-blank-flow').click();
    await expect(page.getByTestId('type-steps-input')).toBeVisible();
    await page.getByTestId('type-steps-input').fill('Receive request');
    await expect(page.locator('.react-flow__node', { hasText: 'Receive request' })).toBeVisible();
    await page.getByTestId('run-type-to-flow').click();
    await expect(page.getByText('Skill unavailable.')).toBeVisible();

    await page.getByRole('button', { name: '⌂ Boards' }).click();
    await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
    const alert = page.getByTestId('local-authoring-error');
    await expect(alert).toBeVisible();
    await expect(alert).toContainText('Local skill or MCP authoring failed. Skill unavailable.');
    await expect(alert).not.toContainText(/cloud|retry|remote agent/i);
    await expect(alert.getByRole('button')).toHaveCount(0);
    await expect(page.locator('article')).toHaveCount(1);
    await expect(page.getByRole('heading', { name: 'Untitled Workflow' })).toHaveCount(1);
    await expect(page.getByRole('heading', { name: 'Broken intake' })).toHaveCount(0);
    expect(cloud).toEqual([]);

    mkdirSync(SHOTS, { recursive: true });
    await expect(page.getByText('Board created')).toHaveCount(0);
    await page.screenshot({ path: `${SHOTS}/local-authoring-error-skill-home.png` });
    await page.getByRole('heading', { name: 'Untitled Workflow' }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${SHOTS}/local-authoring-error-skill-no-extra-board.png` });
  });
});
