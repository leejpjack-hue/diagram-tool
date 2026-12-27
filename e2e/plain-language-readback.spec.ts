import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { testTimeout } from './testTimeout';

// DT-PLAIN-01 (#216): Board shows a numbered plain-language readback generated
// locally from the typed source (zero network calls, updates on text edits,
// decisions read as "If … then … otherwise …" using typed branch labels).
test.describe.configure({ timeout: testTimeout(120_000) });

type W = Window & { __setDiagramDsl?: (t: string) => void };

const TYPED_WORKFLOW = [
  'Human: ask a question',
  'If confident then Model: send reply else Human: review draft',
].join('\n');

const CUSTOM_BRANCH_DSL = `diagram: flow
title: Review loop
node Ask {
  label: "Ask question"
  role: human
}
node Draft {
  label: "Draft reply"
  role: model
}
node Quality {
  type: decision
  label: "Quality check passes"
  role: check
}
node Reply {
  label: "Send reply"
  role: human
}
Ask -> Draft
Draft -> Quality
Quality ->|"ok"| Reply
Quality ->|"retry"| Draft
`;

const proof = async (page: Page, info: TestInfo, file: string) => {
  const dir = process.env.DT216_PROOF_DIR;
  if (dir) mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: dir ? join(dir, file) : info.outputPath(file), fullPage: false });
};

test('DT-PLAIN-01: numbered plain-language readback updates locally with zero network calls', async ({ page }, info) => {
  await page.route(/^https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, r => r.abort());
  const readbackRequests: string[] = [];
  let trackingReadback = false;
  page.on('request', req => {
    if (!trackingReadback) return;
    const u = req.url();
    const loc = u.startsWith('http://localhost:') || u.startsWith('http://127.0.0.1:');
    const ok = /^https:\/\/(?:cdn\.jsdelivr\.net\/npm\/monaco-editor@|fonts\.(?:googleapis|gstatic)\.com\/|www\.googletagmanager\.com\/)|^(?:data|blob):/.test(u);
    if ((loc && u.includes('/api/') && !u.endsWith('/api/skills')) || (!loc && !ok)) {
      readbackRequests.push(u);
    }
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/app/');
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: /^Create( new)?$/ }).click();
  await page.getByRole('button', { name: 'Blank Workflow Open a clean DSL canvas.' }).click();
  await expect(page.getByText('title: Untitled Workflow')).toBeVisible({ timeout: 20_000 });

  // Starter workflow steps immediately appear in the local Readback panel.
  const panel = page.getByTestId('plain-readback-panel');
  await expect(panel).toBeVisible();
  await expect(page.getByTestId('plain-readback-count')).toHaveText('3 steps');

  // Typing steps immediately updates the numbered sentences locally with zero network calls.
  trackingReadback = true;
  await page.getByTestId('toggle-type-steps').click();
  const input = page.getByTestId('type-steps-input');
  await input.fill(TYPED_WORKFLOW);

  await expect(panel).toBeVisible();
  await expect(page.getByTestId('plain-readback-count')).toHaveText('4 steps');

  const items = page.getByTestId('plain-readback-item');
  await expect(items).toHaveCount(4);
  await expect(items.nth(0)).toContainText('Human: ask a question.');
  await expect(items.nth(1)).toContainText(
    'If confident (Yes), then Model: send reply; otherwise (No), Human: review draft.',
  );

  // Editing text updates Readback immediately without clicking Build board.
  await input.fill([
    'Human: ask support question',
    'If confident then Model: send reply else Human: escalate review',
  ].join('\n'));
  await expect(items.nth(0)).toContainText('Human: ask support question.');
  await expect(items.nth(1)).toContainText(
    'If confident (Yes), then Model: send reply; otherwise (No), Human: escalate review.',
  );

  // Build board and verify desktop visual proof.
  await page.getByTestId('build-steps').click();
  await expect(page.getByTestId('toast-item').filter({ hasText: 'Built 4 steps' })).toBeVisible();
  await panel.scrollIntoViewIfNeeded();
  await proof(page, info, 'dt216-readback-desktop.png');

  // Custom DSL branch labels ("ok" / "retry") update Readback cleanly.
  await page.evaluate(src => { (window as W).__setDiagramDsl?.(src); }, CUSTOM_BRANCH_DSL);
  await expect(items.nth(2)).toContainText(
    'If Quality check passes (ok), then Human: Send reply; otherwise (retry), go back to Draft reply.',
  );

  // Zero network calls made while typing, editing, building, or updating Readback.
  expect(readbackRequests).toEqual([]);
  trackingReadback = false;

  // Phone viewport (390x844): Readback wraps with 0px horizontal overflow.
  await page.setViewportSize({ width: 390, height: 844 });
  const editorTab = page.getByRole('tab', { name: 'Editor' });
  await expect(editorTab).toBeVisible();
  await editorTab.click();
  await panel.scrollIntoViewIfNeeded();
  await expect(panel).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await proof(page, info, 'dt216-readback-phone.png');

  // Switching away from Flow hides the Flow Readback panel.
  await page.getByRole('button', { name: /Sequence/i }).first().click();
  await expect(page.getByTestId('plain-readback-panel')).toHaveCount(0);
});
