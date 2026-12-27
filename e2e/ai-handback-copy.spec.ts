import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { testTimeout } from './testTimeout';

// DT-DIFF-EXPORT-12 (#204) + DT-HAND-02 (#221): one-click copyable handback
// block starting with one fixed instruction line naming the number of changes,
// then the unchanged change list and workflow, with local-only confirmation.
test.describe.configure({ timeout: testTimeout(120_000) });

type W = Window & {
  monaco?: { editor?: { getEditors?: () => { getValue: () => string }[] } };
  __setDiagramDsl?: (t: string) => void;
};

const FLOW_STEPS = [
  'Human: Ask question',
  'Model: Draft reply',
  'Tool: Send reply',
].join('\n');

const SEQUENCE_MESSAGES = [
  'User asks Agent: plan my trip',
  'Agent calls Search tool: flights',
  'Search tool replies Agent: 3 options',
  'Agent tells User: book it',
].join('\n');

const getDsl = (p: Page) =>
  p.evaluate(() => (window as W).monaco?.editor?.getEditors?.()?.[0]?.getValue() ?? '');

const setDsl = (p: Page, s: string) =>
  p.evaluate(src => {
    (window as W).__setDiagramDsl?.(src);
  }, s);

const proof = async (p: Page, info: TestInfo, filename: string) => {
  const dir = process.env.DT221_PROOF_DIR ?? process.env.DT204_PROOF_DIR;
  if (dir) mkdirSync(dir, { recursive: true });
  await p.screenshot({ path: dir ? join(dir, filename) : info.outputPath(filename), fullPage: false });
};

test('DT-DIFF-EXPORT-12: Copy for AI works on Flow and Sequence boards (no edits, human edits, remaining flags, mobile, local-only)', async ({ page }, info) => {
  await page.route(/^https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, r => r.abort());
  await page.route(/^https:\/\/www\.googletagmanager\.com\//, r => r.abort());
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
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

  // 1. Flow board: open Blank Workflow, build steps, verify "No local edits".
  await page.goto('/app/');
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: /^Create( new)?$/ }).click();
  await page.getByRole('button', { name: 'Blank Workflow Open a clean DSL canvas.' }).click();
  await expect(page.getByRole('button', { name: '⌂ Boards' })).toBeVisible({ timeout: 20_000 });
  await page.waitForFunction(() => Boolean((window as W).monaco?.editor?.getEditors?.()?.length));

  await page.getByTestId('toggle-type-steps').click();
  await page.getByTestId('type-steps-input').fill(FLOW_STEPS);
  await page.getByTestId('build-steps').click();
  await expect(page.getByTestId('design-check-status')).toHaveText('Matches your steps');

  await page.getByTestId('copy-for-ai').click();
  await expect(page.getByText('Copied workflow for AI (no local edits).')).toBeVisible();
  await expect(page.getByTestId('editor-copy-status')).toHaveText('Copied for AI (0 changes)');
  const flowInitial = await page.evaluate(() => navigator.clipboard.readText());
  expect(flowInitial.split('\n')[0]).toBe('Update the workflow using the version below (0 changes).');
  expect(flowInitial.indexOf('## Human edits')).toBeLessThan(flowInitial.indexOf('## Current workflow (Flow)'));
  expect(flowInitial).toContain('## Current workflow (Flow)');
  expect(flowInitial).toContain(FLOW_STEPS);
  expect(flowInitial).toContain('No local edits');
  expect(flowInitial).not.toContain('## Remaining Design-check flags');

  // 2. Flow board: drift two steps, apply Fix as text on one, copy from Changes panel.
  const flowDrifted = (await getDsl(page))
    .replace('label: "Draft reply"', 'label: "Old draft"')
    .replace('label: "Send reply"', 'label: "Deliver message"');
  await setDsl(page, flowDrifted);
  await expect(page.getByTestId('design-check-fix')).toHaveCount(2);

  await page.getByTestId('design-check-fix').first().click();
  await page.getByTestId('correction-suggestion').fill('Model: Draft final reply');
  await page.getByTestId('correction-apply').click();
  await expect(page.getByTestId('changes-copy-for-ai')).toBeVisible();
  await page.getByTestId('changes-copy-for-ai').click();
  await expect(page.getByText('Copied workflow and change list for AI.')).toBeVisible();
  await expect(page.getByTestId('editor-copy-status')).toHaveText('Copied for AI (3 changes)');

  const flowEdited = await page.evaluate(() => navigator.clipboard.readText());
  expect(flowEdited.split('\n')[0]).toBe('Update the workflow with the 3 changes listed below.');
  expect(flowEdited.indexOf('## Human edits')).toBeLessThan(flowEdited.indexOf('## Current workflow (Flow)'));
  expect(flowEdited).toContain('## Current workflow (Flow)');
  expect(flowEdited).toContain('Model: Draft final reply');
  expect(flowEdited).toContain('- Line 2: "Model: Draft reply" → "Model: Draft final reply"');
  expect(flowEdited).toContain('## Remaining Design-check flags');
  expect(flowEdited).toContain('Send reply');
  await page.getByTestId('changes-copy-for-ai').scrollIntoViewIfNeeded();
  await proof(page, info, process.env.DT221_PROOF_DIR ? 'dt221-handback-flow-desktop.png' : 'dt204-flow-copy-for-ai.png');

  // 3. Sequence board: switch via Home -> Blank Sequence, build messages, test no-edits + edits + flags.
  await page.getByRole('button', { name: '⌂ Boards' }).click();
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: /^Create( new)?$/ }).click();
  await page.getByRole('button', { name: 'Blank Sequence Open a clean DSL canvas.' }).click();
  await expect(page.getByRole('button', { name: '⌂ Boards' })).toBeVisible({ timeout: 20_000 });
  await page.waitForFunction(() => Boolean((window as W).monaco?.editor?.getEditors?.()?.length));
  await page.getByTestId('toggle-type-messages').click();

  await page.getByTestId('copy-for-ai').click();
  await expect(page.getByText('Copied workflow for AI (no local edits).')).toBeVisible();
  const seqInitial = await page.evaluate(() => navigator.clipboard.readText());
  expect(seqInitial.split('\n')[0]).toBe('Update the workflow using the version below (0 changes).');
  expect(seqInitial).toContain('## Current workflow (Sequence)');
  expect(seqInitial).toContain('No local edits');

  await page.getByTestId('type-messages-input').fill(SEQUENCE_MESSAGES);
  await page.getByTestId('build-messages').click();
  await expect(page.getByTestId('design-check-status')).toHaveText('Matches your messages');

  const seqDrifted = (await getDsl(page))
    .replace('User->>Agent: plan my trip', 'User->>Agent: book my hotel')
    .replace('Agent->>User: book it', 'Agent->>User: cancel it');
  await setDsl(page, seqDrifted);
  await expect(page.getByTestId('design-check-fix')).toHaveCount(2);

  await page.getByTestId('design-check-fix').first().click();
  await page.getByTestId('correction-suggestion').fill('User asks Agent: book a flight');
  await page.getByTestId('correction-apply').click();
  await expect(page.getByTestId('changes-copy-for-ai')).toBeVisible();
  await page.getByTestId('changes-copy-for-ai').click();
  await expect(page.getByText('Copied workflow and change list for AI.')).toBeVisible();
  await expect(page.getByTestId('editor-copy-status')).toHaveText('Copied for AI (2 changes)');

  const seqEdited = await page.evaluate(() => navigator.clipboard.readText());
  expect(seqEdited.split('\n')[0]).toBe('Update the workflow with the 2 changes listed below.');
  expect(seqEdited.indexOf('## Human edits')).toBeLessThan(seqEdited.indexOf('## Current workflow (Sequence)'));
  expect(seqEdited).toContain('## Current workflow (Sequence)');
  expect(seqEdited).toContain('User asks Agent: book a flight');
  expect(seqEdited).toContain('changed message User → Agent ("book my hotel" → "book a flight")');
  expect(seqEdited).toContain('## Remaining Design-check flags');
  expect(seqEdited).toContain('Line 4:');
  await page.getByTestId('changes-copy-for-ai').scrollIntoViewIfNeeded();
  await proof(page, info, process.env.DT221_PROOF_DIR ? 'dt221-handback-sequence-desktop.png' : 'dt204-sequence-copy-for-ai.png');

  // 4. Mobile 390x844 check: Copy for AI confirmation visible with 0px horizontal overflow.
  await page.setViewportSize({ width: 390, height: 844 });
  const editorTab = page.getByRole('tab', { name: 'Editor' });
  if (await editorTab.isVisible()) await editorTab.click();
  await expect(page.getByTestId('copy-for-ai')).toBeVisible();
  await page.getByTestId('copy-for-ai').click();
  await expect(page.getByTestId('editor-copy-status')).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
  ).toBeLessThanOrEqual(0);
  await proof(page, info, process.env.DT221_PROOF_DIR ? 'dt221-handback-mobile.png' : 'dt204-mobile-copy-for-ai.png');

  expect(externalRequests).toEqual([]);
});
