import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { SHIPPED_DECISION_EXAMPLE } from '../src/examples/shippedExampleWorkflow';
import { plainStepsFromBoardSource } from '../src/parser/boardToPlainSteps';
import { testTimeout } from './testTimeout';

const LINEAR_FIXTURE_PATH = new URL('../fixtures/examples/shipped-example-workflow.json', import.meta.url);
const DECISION_FIXTURE_PATH = new URL('../fixtures/examples/shipped-example-decision.json', import.meta.url);
const PROOF_DIR = process.env.DT185_PROOF_DIR;
const CLOUD_HOST = /teqcon|supabase\.co|diagram-tool\.com/i;
const STEPS = plainStepsFromBoardSource(SHIPPED_DECISION_EXAMPLE.dsl);
const EDITED = STEPS.replace('else Flag for review', 'else Escalate to manager');

test.use({
  viewport: { width: 1440, height: 900 },
  permissions: ['clipboard-read', 'clipboard-write'],
});

async function saveProof(page: Page, testInfo: TestInfo, filename: string) {
  if (PROOF_DIR) {
    mkdirSync(PROOF_DIR, { recursive: true });
    await page.screenshot({ path: join(PROOF_DIR, filename) });
    return;
  }
  await page.screenshot({ path: testInfo.outputPath(filename) });
}

test.describe('second shipped example workflow with decision and else branch (#185)', () => {
  test.describe.configure({ timeout: testTimeout(90_000) });

  test('Home offers it beside Approve a refund, opens a human-owned copy with decision + both branches, round-trips, passes Design check, and supports typed undo', async ({ page }, testInfo) => {
    const sealedLinear = readFileSync(LINEAR_FIXTURE_PATH, 'utf8');
    const sealedDecision = readFileSync(DECISION_FIXTURE_PATH, 'utf8');
    const cloud: string[] = [];
    const skillRuns: string[] = [];
    page.on('request', request => {
      const url = request.url();
      if (CLOUD_HOST.test(url)) cloud.push(url);
      if (url.includes('/api/skills/type-to-flow/run')) skillRuns.push(url);
    });

    await page.goto('/app/');
    await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();

    const linearCard = page.getByTestId('shipped-example-card');
    const decisionCard = page.getByTestId('shipped-example-decision-card');
    await expect(linearCard).toBeVisible();
    await expect(decisionCard).toBeVisible();
    await expect(linearCard).toContainText('Example: Approve a refund');
    await expect(decisionCard).toContainText('Example: Review a draft reply');
    await expect(decisionCard.getByTestId('shipped-example-mark')).toHaveText('Example workflow');
    await expect(decisionCard).toContainText('not a skill-authored board');
    await expect(decisionCard.getByTestId('skill-authored-mark')).toHaveCount(0);
    await expect(page.getByText('No boards here yet')).toBeVisible();
    await expect(linearCard.getByTestId('shipped-example-reset')).toBeDisabled();
    await expect(decisionCard.getByTestId('shipped-example-decision-reset')).toBeDisabled();
    await saveProof(page, testInfo, 'dt185-home-two-examples.png');

    await page.getByTestId('shipped-example-decision-open').click();
    await expect(page.getByRole('button', { name: '⌂ Boards' })).toBeVisible({ timeout: 15_000 });

    const input = page.getByTestId('type-steps-input');
    await expect(input).toBeVisible();
    await expect(input).toBeEditable();
    await expect(input).toHaveValue(STEPS);
    await expect(input).toHaveValue(/If Ready to send/);
    await expect(input).toHaveValue(/then Human: Send the reply/);
    await expect(input).toHaveValue(/else Flag for review/);

    // Decision node and both Yes / No branches are rendered side-by-side on the canvas.
    const decisionNode = page.locator('.react-flow__node-decision', { hasText: 'Ready to send' });
    await expect(decisionNode).toBeVisible();
    await expect(page.locator('.react-flow__node', { hasText: 'Receive the ticket' })).toBeVisible();
    await expect(page.locator('.react-flow__node', { hasText: 'Draft a reply' })).toBeVisible();
    const yesBranch = page.locator('.react-flow__node', { hasText: 'Send the reply' });
    const noBranch = page.locator('.react-flow__node', { hasText: 'Flag for review' });
    await expect(yesBranch).toBeVisible();
    await expect(noBranch).toBeVisible();
    await expect(page.locator('.flow-edge-label', { hasText: /^Yes$/ })).toBeVisible();
    await expect(page.locator('.flow-edge-label', { hasText: /^No$/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Pin\b/i })).toHaveCount(0);
    await expect(page.getByText('Pin chrome')).toHaveCount(0);

    // Wait briefly for fitView and verify both branches sit side by side.
    await page.getByTestId('fit-to-screen').click();
    await page.waitForTimeout(350);
    const yesBox = await yesBranch.boundingBox();
    const noBox = await noBranch.boundingBox();
    expect(yesBox && noBox).toBeTruthy();
    expect(Math.abs(yesBox!.y - noBox!.y)).toBeLessThan(12);
    expect(Math.abs(yesBox!.x - noBox!.x)).toBeGreaterThan(80);
    await saveProof(page, testInfo, 'dt185-decision-example-open.png');

    // Build board -> Design check passes with "Matches your steps".
    await page.getByTestId('build-steps').click();
    const designCheck = page.getByTestId('design-check');
    await expect(designCheck).toBeVisible();
    await expect(page.getByTestId('design-check-status')).toHaveText('Matches your steps');
    await expect(page.getByTestId('design-check-row')).toHaveCount(0);
    await designCheck.scrollIntoViewIfNeeded();
    await saveProof(page, testInfo, 'dt185-decision-design-check.png');

    // Round-trip: Build board -> Copy as steps returns the exact same steps.
    await page.getByRole('button', { name: 'Copy as steps' }).click();
    await expect.poll(async () => page.evaluate(() => navigator.clipboard.readText())).toBe(STEPS);

    // Edit one step on the local copy, then use typed undo (#157) + redo.
    await input.fill(EDITED);
    await expect(page.locator('.react-flow__node', { hasText: 'Escalate to manager' })).toBeVisible();
    await expect(page.locator('.react-flow__node', { hasText: 'Flag for review' })).toHaveCount(0);
    await expect(input).toHaveValue(EDITED);
    await saveProof(page, testInfo, 'dt185-decision-edited.png');

    await page.keyboard.press('Control+z');
    await expect(page.locator('.react-flow__node', { hasText: 'Flag for review' })).toBeVisible();
    await expect(page.locator('.react-flow__node', { hasText: 'Escalate to manager' })).toHaveCount(0);
    await expect(input).toHaveValue(STEPS);
    await saveProof(page, testInfo, 'dt185-decision-after-undo.png');

    await page.keyboard.press('Control+Shift+z');
    await expect(page.locator('.react-flow__node', { hasText: 'Escalate to manager' })).toBeVisible();
    await expect(input).toHaveValue(EDITED);

    // Return to Home: decision copy is listed as Example workflow (not skill-authored); reset restores it.
    await page.getByRole('button', { name: '⌂ Boards' }).click();
    await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible({ timeout: 15_000 });
    const listed = page
      .locator('section')
      .filter({ has: page.getByRole('heading', { name: /All boards/ }) })
      .locator('article');
    await expect(listed).toHaveCount(1);
    await expect(listed.getByTestId('shipped-example-mark')).toHaveText('Example workflow');
    await expect(listed.getByRole('heading', { name: 'Review a draft reply' })).toBeVisible();
    await expect(listed.getByTestId('skill-authored-mark')).toHaveCount(0);
    await expect(page.getByTestId('shipped-example-reset')).toBeDisabled();
    await expect(page.getByTestId('shipped-example-decision-reset')).not.toBeDisabled();

    await page.getByTestId('shipped-example-decision-reset').click();
    await expect(page.getByTestId('toast-item').filter({ hasText: 'Example reset' })).toBeVisible();
    await page.getByTestId('shipped-example-decision-open').click();
    await expect(page.getByTestId('type-steps-input')).toHaveValue(STEPS);
    await expect(page.locator('.react-flow__node', { hasText: 'Flag for review' })).toBeVisible();
    await expect(page.locator('.react-flow__node', { hasText: 'Escalate to manager' })).toHaveCount(0);

    // Neither golden fixture file was ever written back, and no network/skill call occurred.
    expect(readFileSync(LINEAR_FIXTURE_PATH, 'utf8')).toBe(sealedLinear);
    expect(readFileSync(DECISION_FIXTURE_PATH, 'utf8')).toBe(sealedDecision);
    expect(skillRuns).toEqual([]);
    expect(cloud).toEqual([]);
  });
});
