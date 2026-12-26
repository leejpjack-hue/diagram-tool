import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { testTimeout } from './testTimeout';

// DT-COMPARE-14 (#206): visual overlay diff view between Baseline and Revised
// typed Flow workflows, highlighting added, removed, and modified/rerouted
// nodes & edges without mutating the user's active workflow.
test.describe.configure({ timeout: testTimeout(120_000) });

type W = Window & {
  monaco?: { editor?: { getEditors?: () => { getValue: () => string }[] } };
};

const BASELINE = [
  'Human: Ask question',
  'Model: Draft reply',
  'Tool: Legacy audit',
  'Human: Send reply',
].join('\n');

const REVISED = [
  'Human: Ask question',
  'Check: Draft reply',
  'Tool: Search docs',
  'Tool: Escalate review',
  'Human: Send reply',
].join('\n');

const getDsl = (p: Page) =>
  p.evaluate(() => (window as W).monaco?.editor?.getEditors?.()?.[0]?.getValue() ?? '');

const proof = async (p: Page, info: TestInfo, filename: string) => {
  const dir = process.env.DT206_PROOF_DIR;
  if (dir) mkdirSync(dir, { recursive: true });
  await p.screenshot({ path: dir ? join(dir, filename) : info.outputPath(filename), fullPage: false });
};

test('DT-COMPARE-14: overlay diff highlights added, removed, and modified nodes/edges and leaves active workflow untouched on exit', async ({ page }, info) => {
  await page.route(/^https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, r => r.abort());
  await page.route(/^https:\/\/www\.googletagmanager\.com\//, r => r.abort());
  await page.setViewportSize({ width: 1440, height: 900 });

  const externalRequests: string[] = [];
  page.on('request', r => {
    const u = r.url();
    const isLocal = u.startsWith('http://localhost:') || u.startsWith('http://127.0.0.1:');
    const isAllowedAsset =
      u.startsWith('https://cdn.jsdelivr.net/npm/monaco-editor@') ||
      /^https:\/\/fonts\.(?:googleapis|gstatic)\.com\//.test(u) ||
      /^https:\/\/www\.googletagmanager\.com\//.test(u) ||
      u.startsWith('data:') ||
      u.startsWith('blob:');
    if ((isLocal && u.includes('/api/skills/type-to-flow/run')) || (!isLocal && !isAllowedAsset)) {
      externalRequests.push(u);
    }
  });

  await page.goto('/app/');
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: /^Create( new)?$/ }).click();
  await page.getByRole('button', { name: 'Blank Workflow Open a clean DSL canvas.' }).click();
  await expect(page.getByRole('button', { name: '⌂ Boards' })).toBeVisible({ timeout: 20_000 });
  await page.waitForFunction(() => Boolean((window as W).monaco?.editor?.getEditors?.()?.length));

  // Build baseline workflow so the active board has a known state.
  await page.getByTestId('toggle-type-steps').click();
  const stepsInput = page.getByTestId('type-steps-input');
  await stepsInput.fill(BASELINE);
  await page.getByTestId('build-steps').click();
  await expect(page.locator('.react-flow__node')).toHaveCount(4);

  const dslBefore = await getDsl(page);
  const stepsBefore = await stepsInput.inputValue();

  // Open Compare mode and paste a Revised proposal.
  await page.getByTestId('toggle-compare').click();
  await expect(page.getByTestId('workflow-compare-panel')).toBeVisible();
  await page.getByTestId('compare-revised-input').fill(REVISED);

  // Canvas legend + visually distinct added/removed/modified nodes & edges appear.
  await expect(page.getByTestId('compare-canvas-legend')).toBeVisible();
  await expect(page.locator('.react-flow__node[data-compare-status="added"]')).toHaveCount(2);
  await expect(page.locator('.react-flow__node[data-compare-status="removed"]')).toHaveCount(1);
  await expect(page.locator('.react-flow__node[data-compare-status="modified"]')).toHaveCount(1);
  await expect(page.locator('g.react-flow__edge.compare-edge-added').first()).toBeVisible();
  await expect(page.locator('g.react-flow__edge.compare-edge-removed').first()).toBeVisible();

  // Plain-text diff summary lists added, removed, and modified entries.
  const summary = page.getByTestId('compare-diff-summary');
  await expect(summary).toContainText('Added step: "Search docs"');
  await expect(summary).toContainText('Removed step: "Legacy audit"');
  await expect(summary).toContainText('Modified step: "Draft reply"');

  const fitBtn = page.getByRole('button', { name: /Fit view/i }).first();
  if (await fitBtn.isVisible()) await fitBtn.click();
  await page.waitForTimeout(200);
  await proof(page, info, 'dt206-compare-overlay-desktop.png');

  // Exiting Compare mode restores the original 4-node board and leaves active workflow untouched.
  await page.getByTestId('exit-compare').click();
  await expect(page.getByTestId('workflow-compare-panel')).toHaveCount(0);
  await expect(page.getByTestId('compare-canvas-legend')).toHaveCount(0);
  await expect(page.locator('.react-flow__node')).toHaveCount(4);
  expect(await getDsl(page)).toBe(dslBefore);
  expect(await stepsInput.inputValue()).toBe(stepsBefore);
  await proof(page, info, 'dt206-compare-exited-desktop.png');

  // Mobile 390x844 check: Compare panel renders cleanly with 0px horizontal overflow.
  await page.setViewportSize({ width: 390, height: 844 });
  const editorTab = page.getByRole('tab', { name: 'Editor' });
  await editorTab.waitFor({ state: 'visible' });
  await editorTab.click();
  await page.getByTestId('toggle-compare').click();
  await page.getByTestId('compare-revised-input').fill(REVISED);
  await expect(page.getByTestId('compare-diff-summary')).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
  ).toBeLessThanOrEqual(0);
  await proof(page, info, 'dt206-compare-mobile.png');

  expect(externalRequests).toEqual([]);
});
