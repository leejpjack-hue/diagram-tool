import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { SHIPPED_EXAMPLE } from '../src/examples/shippedExampleWorkflow';
import { plainStepsFromBoardSource } from '../src/parser/boardToPlainSteps';
import { flowStepList } from '../src/parser/flowToPlainSteps';
import { parseDiagram } from '../src/parser/parser';
import { testTimeout } from './testTimeout';

const FIXTURE_PATH = new URL('../fixtures/examples/shipped-example-workflow.json', import.meta.url);
const SHOTS = '/opt/cursor/artifacts';
const CLOUD_HOST = /teqcon|supabase\.co|diagram-tool\.com/i;
const STEPS = plainStepsFromBoardSource(SHIPPED_EXAMPLE.dsl);
const WALK = flowStepList(parseDiagram(SHIPPED_EXAMPLE.dsl));
const EDITED = STEPS.replace(WALK[0].line, 'Count the refund');

test.use({ viewport: { width: 1440, height: 900 } });

test.describe('shipped example workflow on Home', () => {
  test.describe.configure({ timeout: testTimeout(90_000) });

  test('Home lists it without a skill run, it can be walked and edited, and the golden fixture stays sealed', async ({ page }) => {
    const sealed = readFileSync(FIXTURE_PATH, 'utf8');
    const cloud: string[] = [];
    const skillRuns: string[] = [];
    page.on('request', request => {
      const url = request.url();
      if (CLOUD_HOST.test(url)) cloud.push(url);
      if (url.includes('/api/skills/type-to-flow/run')) skillRuns.push(url);
    });

    await page.goto('/app/');
    await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
    const card = page.getByTestId('shipped-example-card');
    await expect(card).toBeVisible();
    await expect(card.getByTestId('shipped-example-mark')).toHaveText('Example workflow');
    await expect(card).toContainText('Example: Approve a refund');
    await expect(card).toContainText('not a skill-authored board');
    await expect(card.getByTestId('skill-authored-mark')).toHaveCount(0);
    await expect(page.getByText('No boards here yet')).toBeVisible();
    await expect(card.getByTestId('shipped-example-reset')).toBeDisabled();

    mkdirSync(SHOTS, { recursive: true });
    await card.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(SHOTS, 'dt158-home-example.png') });

    await page.getByTestId('shipped-example-open').click();
    const input = page.getByTestId('type-steps-input');
    await expect(input).toBeVisible();
    await expect(input).toBeEditable();
    await expect(input).toHaveValue(STEPS);
    await expect(page.locator('.react-flow__node', { hasText: WALK[0].line })).toBeVisible();
    await expect(page.locator('.react-flow__node', { hasText: WALK[1].line })).toBeVisible();
    await expect(page.locator('.react-flow__node', { hasText: WALK[2].line })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Pin\b/i })).toHaveCount(0);
    await expect(page.getByText('Pin chrome')).toHaveCount(0);
    await page.screenshot({ path: join(SHOTS, 'dt158-example-open.png') });

    await page.getByTestId('walk-through').click();
    await expect(page.getByTestId('focused-walk')).toBeVisible();
    const caption = page.getByTestId('walk-through-caption');
    await expect(caption).toContainText(`Step 1 of ${WALK.length}`);
    await expect(caption).toContainText(WALK[0].line);
    await expect(page.locator('.walk-through-node-current')).toContainText(WALK[0].line);
    await page.screenshot({ path: join(SHOTS, 'dt158-example-walk-1.png') });

    await page.getByTestId('walk-through-next').click();
    await expect(caption).toContainText(`Step 2 of ${WALK.length}`);
    await expect(caption).toContainText(WALK[1].line);
    await expect(page.locator('.walk-through-node-current')).toContainText(WALK[1].line);
    await page.screenshot({ path: join(SHOTS, 'dt158-example-walk-2.png') });

    await page.keyboard.press('Escape');
    await expect(page.getByTestId('walk-through-overlay')).toHaveCount(0);
    await expect(input).toBeVisible();
    await expect(input).toHaveValue(STEPS);

    await input.fill(EDITED);
    await expect(page.locator('.react-flow__node', { hasText: 'Count the refund' })).toBeVisible();
    await expect(page.locator('.react-flow__node', { hasText: WALK[0].line })).toHaveCount(0);
    await expect(input).toHaveValue(EDITED);
    await page.screenshot({ path: join(SHOTS, 'dt158-example-edited.png') });
    expect(readFileSync(FIXTURE_PATH, 'utf8')).toBe(sealed);
    expect(sealed).toContain(WALK[0].line);
    expect(sealed).not.toContain('Count the refund');

    await page.getByRole('button', { name: '⌂ Boards' }).click();
    await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
    const listed = page.locator('section').filter({ has: page.getByRole('heading', { name: /All boards/ }) }).locator('article');
    await expect(listed.getByTestId('shipped-example-mark')).toHaveText('Example workflow');
    await expect(listed.getByRole('heading', { name: 'Approve a refund' })).toBeVisible();
    await expect(listed.getByTestId('skill-authored-mark')).toHaveCount(0);
    await expect(listed.getByTestId('human-authored-mark')).toHaveCount(0);

    await page.getByTestId('shipped-example-reset').click();
    await expect(page.getByTestId('toast-item').filter({ hasText: 'Example reset' })).toBeVisible();
    await page.getByTestId('shipped-example-open').click();
    await expect(page.getByTestId('type-steps-input')).toHaveValue(STEPS);
    await expect(page.locator('.react-flow__node', { hasText: WALK[0].line })).toBeVisible();
    await expect(page.locator('.react-flow__node', { hasText: 'Count the refund' })).toHaveCount(0);
    await page.screenshot({ path: join(SHOTS, 'dt158-example-reset.png') });
    expect(readFileSync(FIXTURE_PATH, 'utf8')).toBe(sealed);

    expect(skillRuns).toEqual([]);
    expect(cloud).toEqual([]);
  });
});
