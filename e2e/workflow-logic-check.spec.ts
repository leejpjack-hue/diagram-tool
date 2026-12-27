import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { testTimeout } from './testTimeout';

// DT-LOGIC-01 (#219): Local workflow logic check flags steps that no path
// reaches from the start, marks them passively on the Flow board, and
// highlights the node + selects its typed line on click without mutating source.
// Clean boards show no finding and make zero network calls.
test.describe.configure({ timeout: testTimeout(120_000) });

type W = Window & { __setDiagramDsl?: (t: string) => void };

const TYPED_STEPS = [
  'Human: ask a question',
  'Model: draft a reply',
  'Human: send reply',
  'Tool: audit log',
].join('\n');

const DSL_WITH_UNREACHABLE = `diagram: flow
title: Support workflow
direction: TB

ask_a_question -> draft_a_reply
draft_a_reply -> send_reply

node ask_a_question {
  label: "ask a question"
  role: human
}

node draft_a_reply {
  label: "draft a reply"
  role: model
}

node send_reply {
  label: "send reply"
  role: human
}

node audit_log {
  label: "audit log"
  role: tool
}
`;

const DSL_FIXED = DSL_WITH_UNREACHABLE.replace(
  'draft_a_reply -> send_reply',
  'draft_a_reply -> send_reply\nsend_reply -> audit_log',
);

const proof = async (page: Page, info: TestInfo, file: string, envVar = 'DT219_PROOF_DIR') => {
  const dir = process.env[envVar];
  if (dir) mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: dir ? join(dir, file) : info.outputPath(file), fullPage: false });
};

test('DT-LOGIC-01: flags unreachable steps on the board, jumps to node and typed line on click, and hides on clean boards', async ({ page }, info) => {
  await page.route(/^https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, r => r.abort());
  const logicRequests: string[] = [];
  let trackingLogic = false;
  page.on('request', req => {
    if (!trackingLogic) return;
    const u = req.url();
    const loc = u.startsWith('http://localhost:') || u.startsWith('http://127.0.0.1:');
    const ok = /^https:\/\/(?:cdn\.jsdelivr\.net\/npm\/monaco-editor@|fonts\.(?:googleapis|gstatic)\.com\/|www\.googletagmanager\.com\/)|^(?:data|blob):/.test(u);
    if ((loc && u.includes('/api/') && !u.endsWith('/api/skills')) || (!loc && !ok)) {
      logicRequests.push(u);
    }
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/app/');
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: /^Create( new)?$/ }).click();
  await page.getByRole('button', { name: 'Blank Workflow Open a clean DSL canvas.' }).click();
  await expect(page.getByText('title: Untitled Workflow')).toBeVisible({ timeout: 20_000 });

  // Must 3: clean starter board shows zero logic findings and zero canvas badges.
  await expect(page.getByTestId('workflow-logic-check')).toHaveCount(0);
  await expect(page.locator('.react-flow__node[data-logic-gap="unreachable"]')).toHaveCount(0);

  trackingLogic = true;

  // Build a connected typed workflow -> still zero findings.
  await page.getByTestId('toggle-type-steps').click();
  const input = page.getByTestId('type-steps-input');
  await input.fill(TYPED_STEPS);
  await page.getByTestId('build-steps').click();
  await expect(page.getByTestId('toast-item').filter({ hasText: 'Built 4 steps' })).toBeVisible();
  await expect(page.getByTestId('workflow-logic-check')).toHaveCount(0);
  await expect(page.locator('.react-flow__node[data-logic-gap="unreachable"]')).toHaveCount(0);

  // Must 1: introduce an unreachable step (`audit_log`) on the board.
  await page.evaluate(src => { (window as W).__setDiagramDsl?.(src); }, DSL_WITH_UNREACHABLE);

  const panel = page.getByTestId('workflow-logic-check');
  await expect(panel).toBeVisible();
  await expect(page.getByTestId('logic-check-count')).toHaveText('1 gap');
  const row = page.getByTestId('logic-check-row');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('Unreachable');
  await expect(row).toContainText('Line 4');
  await expect(row).toContainText('audit log');

  // Unreachable step is marked directly on the Flow board.
  const gapNode = page.locator('.react-flow__node[data-logic-gap="unreachable"]');
  await expect(gapNode).toHaveCount(1);
  await expect(gapNode).toContainText('audit log');

  // Must 2: clicking the finding highlights the node and selects its typed line without editing text.
  await row.click();
  await expect(row).toHaveAttribute('aria-pressed', 'true');
  const highlightedNode = page.locator('.react-flow__node[data-logic-highlight="true"]');
  await expect(highlightedNode).toHaveCount(1);
  await expect(highlightedNode).toContainText('audit log');

  const selectedTypedLine = await input.evaluate(el => {
    const ta = el as HTMLTextAreaElement;
    return ta.value.slice(ta.selectionStart, ta.selectionEnd);
  });
  expect(selectedTypedLine).toBe('Tool: audit log');
  await expect(input).toHaveValue(TYPED_STEPS);

  await panel.scrollIntoViewIfNeeded();
  await proof(page, info, 'dt219-logic-unreachable-desktop.png');

  // Phone viewport (390x844): finding wraps cleanly with 0px horizontal overflow.
  await page.setViewportSize({ width: 390, height: 844 });
  const editorTab = page.getByRole('tab', { name: 'Editor' });
  await expect(editorTab).toBeVisible();
  await editorTab.click();
  await panel.scrollIntoViewIfNeeded();
  await expect(panel).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await proof(page, info, 'dt219-logic-unreachable-phone.png');

  // Must 3 again: wiring the step removes the finding, highlight, and canvas badge.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(src => { (window as W).__setDiagramDsl?.(src); }, DSL_FIXED);
  await expect(panel).toHaveCount(0);
  await expect(gapNode).toHaveCount(0);
  await expect(highlightedNode).toHaveCount(0);

  expect(logicRequests).toEqual([]);
  trackingLogic = false;
});

test('DT-LOGIC-02: flags decisions with a missing branch and loops with no exit, links to typed lines without rewrite, and clears when fixed', async ({ page }, info) => {
  await page.route(/^https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, r => r.abort());
  const logicRequests: string[] = [];
  let trackingLogic = false;
  page.on('request', req => {
    if (!trackingLogic) return;
    const u = req.url();
    const loc = u.startsWith('http://localhost:') || u.startsWith('http://127.0.0.1:');
    const ok = /^https:\/\/(?:cdn\.jsdelivr\.net\/npm\/monaco-editor@|fonts\.(?:googleapis|gstatic)\.com\/|www\.googletagmanager\.com\/)|^(?:data|blob):/.test(u);
    if ((loc && u.includes('/api/') && !u.endsWith('/api/skills')) || (!loc && !ok)) {
      logicRequests.push(u);
    }
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/app/');
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: /^Create( new)?$/ }).click();
  await page.getByRole('button', { name: 'Blank Workflow Open a clean DSL canvas.' }).click();
  await expect(page.getByText('title: Untitled Workflow')).toBeVisible({ timeout: 20_000 });

  trackingLogic = true;
  await page.getByTestId('toggle-type-steps').click();
  const input = page.getByTestId('type-steps-input');
  const panel = page.getByTestId('workflow-logic-check');

  // 1. Standalone exitless loop: flags ONLY `No loop exit` (not missing-branch), highlights all cycle nodes, selects Line 3.
  const pureLoopSteps = [
    'Human: ask a question',
    'Model: draft a reply',
    'go back to ask a question',
  ].join('\n');
  await input.fill(pureLoopSteps);
  await page.getByTestId('build-steps').click();

  await expect(panel).toBeVisible();
  await expect(page.getByTestId('logic-check-count')).toHaveText('1 gap');
  const pureLoopRow = page.getByTestId('logic-check-row');
  await expect(pureLoopRow).toHaveCount(1);
  await expect(pureLoopRow).toHaveAttribute('data-finding-kind', 'loop-no-exit');
  await expect(pureLoopRow).toContainText('No loop exit');
  await expect(pureLoopRow).toContainText('Line 3');
  await expect(page.locator('.react-flow__node[data-logic-gap="loop-no-exit"]')).toHaveCount(2);

  await pureLoopRow.click();
  await expect(page.locator('.react-flow__node[data-logic-highlight="true"]')).toHaveCount(2);
  const selectedLoopLine = await input.evaluate(el => {
    const ta = el as HTMLTextAreaElement;
    return ta.value.slice(ta.selectionStart, ta.selectionEnd);
  });
  expect(selectedLoopLine).toBe('go back to ask a question');
  await expect(input).toHaveValue(pureLoopSteps);

  // 2. Decision missing its `else` branch AND looping back without an exit: flags both `Missing branch` and `No loop exit`.
  const branchAndLoopSteps = [
    'Human: ask a question',
    'Model: draft a reply',
    'If needs polish then go back to draft a reply',
  ].join('\n');
  await input.fill(branchAndLoopSteps);
  await page.getByTestId('build-steps').click();

  await expect(page.getByTestId('logic-check-count')).toHaveText('2 gaps');
  const missingBranchRow = page.locator('[data-testid="logic-check-row"][data-finding-kind="missing-branch"]');
  const noExitRow = page.locator('[data-testid="logic-check-row"][data-finding-kind="loop-no-exit"]');
  await expect(missingBranchRow).toHaveCount(1);
  await expect(noExitRow).toHaveCount(1);
  await expect(missingBranchRow).toContainText('Missing branch');
  await expect(missingBranchRow).toContainText('Line 3');
  await expect(page.locator('.react-flow__node[data-logic-gap="missing-branch"]')).toHaveCount(1);
  await expect(page.locator('.react-flow__node[data-logic-gap="loop-no-exit"]')).toHaveCount(1);

  await missingBranchRow.click();
  await expect(page.locator('.react-flow__node[data-logic-highlight="true"]')).toHaveCount(1);
  await expect(page.locator('.react-flow__node[data-logic-highlight="true"]')).toContainText('needs polish');
  const selectedDecisionLine = await input.evaluate(el => {
    const ta = el as HTMLTextAreaElement;
    return ta.value.slice(ta.selectionStart, ta.selectionEnd);
  });
  expect(selectedDecisionLine).toBe('If needs polish then go back to draft a reply');
  await expect(input).toHaveValue(branchAndLoopSteps);

  await panel.scrollIntoViewIfNeeded();
  await proof(page, info, 'dt220-logic-branch-loop-desktop.png', 'DT220_PROOF_DIR');

  // 3. Phone viewport (390x844): both findings wrap cleanly with 0px horizontal overflow.
  await page.setViewportSize({ width: 390, height: 844 });
  const editorTab = page.getByRole('tab', { name: 'Editor' });
  await expect(editorTab).toBeVisible();
  await editorTab.click();
  await panel.scrollIntoViewIfNeeded();
  await expect(panel).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await proof(page, info, 'dt220-logic-branch-loop-phone.png', 'DT220_PROOF_DIR');

  // 4. Adding the missing `else` exit branch clears both findings and canvas badges.
  await page.setViewportSize({ width: 1440, height: 900 });
  if (!(await input.isVisible())) {
    await page.getByTestId('toggle-type-steps').click();
  }
  await input.fill(`${branchAndLoopSteps}\nelse Human: send reply`);
  await page.getByTestId('build-steps').click();
  await expect(panel).toHaveCount(0);
  await expect(page.locator('.react-flow__node[data-logic-gap]')).toHaveCount(0);
  await expect(page.locator('.react-flow__node[data-logic-highlight="true"]')).toHaveCount(0);

  expect(logicRequests).toEqual([]);
  trackingLogic = false;
});
