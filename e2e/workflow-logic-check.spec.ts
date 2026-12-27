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

const proof = async (page: Page, info: TestInfo, file: string) => {
  const dir = process.env.DT219_PROOF_DIR;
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
