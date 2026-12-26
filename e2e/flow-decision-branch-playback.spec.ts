import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { testTimeout } from './testTimeout';

// DT-MOTION-02 (#214): At a decision, playback pauses, shows both outgoing branch
// labels matching the typed text, and continues playback along the chosen branch.
test.describe.configure({ timeout: testTimeout(120_000) });

type W = Window & {
  monaco?: { editor?: { getEditors?: () => { getValue: () => string }[] } };
  __setDiagramDsl?: (t: string) => void;
};

const BRANCHED = [
  'Human: receive ticket',
  'If needs escalation',
  'then Human: page on-call',
  'else Model: draft reply',
  'Tool: send reply',
  'Human: close ticket',
].join('\n');

const CUSTOM_LABELS_DSL = `diagram: flow
title: Custom branch labels
Start -> Review
Review ->|approve| Ship
Review ->|reject| Refund
Ship -> Notify
node Start {
  label: "Receive order"
  role: human
}
node Review {
  type: decision
  label: "Check risk"
  role: check
}
node Ship {
  label: "Ship order"
  role: tool
}
node Refund {
  label: "Issue refund"
  role: human
}
node Notify {
  label: "Notify buyer"
  role: model
}
`;

const getDsl = (p: Page) => p.evaluate(() => (window as W).monaco?.editor?.getEditors?.()?.[0]?.getValue() ?? '');
const setDsl = (p: Page, s: string) => p.evaluate(src => { (window as W).__setDiagramDsl?.(src); }, s);
const proof = async (p: Page, info: TestInfo, file: string) => {
  const dir = process.env.DT214_PROOF_DIR;
  if (dir) mkdirSync(dir, { recursive: true });
  await p.screenshot({ path: dir ? join(dir, file) : info.outputPath(file), fullPage: false });
};

test('DT-MOTION-02: decision pauses playback, shows typed branch labels, and continues along chosen branch', async ({ page }, info) => {
  await page.route(/^https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, r => r.abort());
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/app/');
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: /^Create( new)?$/ }).click();
  await page.getByRole('button', { name: 'Blank Workflow Open a clean DSL canvas.' }).click();
  await expect(page.getByText('title: Untitled Workflow')).toBeVisible({ timeout: 20_000 });
  await page.waitForFunction(() => Boolean((window as W).monaco?.editor?.getEditors?.()?.length));

  const net: string[] = [];
  page.on('request', r => {
    const u = r.url();
    const loc = u.startsWith('http://localhost:') || u.startsWith('http://127.0.0.1:');
    const ok = /^https:\/\/(?:cdn\.jsdelivr\.net\/npm\/monaco-editor@|fonts\.(?:googleapis|gstatic)\.com\/)|^(?:data|blob):/.test(u);
    if ((loc && u.includes('/api/')) || (!loc && !ok)) net.push(u);
  });

  await page.getByTestId('toggle-type-steps').click();
  const input = page.getByTestId('type-steps-input');
  await input.fill(BRANCHED);
  await page.getByTestId('build-steps').click();
  await expect(page.getByTestId('toast-item').filter({ hasText: 'Built 6 steps' })).toBeVisible();
  const dslBefore = await getDsl(page);

  // 1. Start Play: advances from receive ticket to decision and pauses automatically.
  await page.getByTestId('flow-play-steps').click();
  await expect(page.getByTestId('walk-decision-prompt')).toBeVisible({ timeout: 5000 });
  await expect(page.getByTestId('walk-through-caption')).toContainText('needs escalation');
  await expect(page.getByTestId('walk-through-play')).toHaveText('Play');
  await expect(page.getByTestId('flow-playback-marker')).toHaveAttribute('data-decision-pause', 'true');
  await expect(page.getByTestId('walk-active-typed-line')).toContainText('Line 2');
  await expect(page.getByTestId('walk-active-typed-line')).toContainText('If needs escalation');
  await expect(page.getByTestId('walk-through-choose-0')).toHaveAttribute('data-branch-label', 'Yes');
  await expect(page.getByTestId('walk-through-choose-0')).toContainText('page on-call');
  await expect(page.getByTestId('walk-through-choose-1')).toHaveAttribute('data-branch-label', 'No');
  await expect(page.getByTestId('walk-through-choose-1')).toContainText('draft reply');

  // Stays paused at decision — never evaluates branches automatically.
  await page.waitForTimeout(1400);
  await expect(page.getByTestId('walk-through-caption')).toContainText('needs escalation');
  await proof(page, info, 'dt214-decision-paused.png');

  // 2. Choose "No -> draft reply": playback continues along No branch through send reply -> close ticket.
  await page.getByTestId('walk-through-choose-1').click();
  await expect(page.getByTestId('walk-through-caption')).toContainText('close ticket', { timeout: 6000 });
  await expect(page.getByTestId('walk-active-typed-line')).toContainText('Line 6');
  await expect(page.getByTestId('walk-active-typed-line')).toContainText('Human: close ticket');
  await expect(page.getByTestId('walk-through-play')).toHaveText('Play');
  await expect(page.locator('[data-testid="walk-through-node-trail"][data-node-id="page_on_call"]')).toHaveCount(0);
  await proof(page, info, 'dt214-branch-continued.png');

  // Exit and confirm text/DSL stayed untouched.
  await page.getByTestId('walk-through-exit').click();
  await expect(input).toHaveValue(BRANCHED);
  expect(await getDsl(page)).toBe(dslBefore);

  // 3. Custom-labelled decision edges ("approve" / "reject") match typed DSL labels exactly.
  await setDsl(page, CUSTOM_LABELS_DSL);
  await page.getByTestId('flow-play-steps').click();
  await expect(page.getByTestId('walk-decision-prompt')).toBeVisible({ timeout: 5000 });
  await expect(page.getByTestId('walk-through-choose-0')).toHaveAttribute('data-branch-label', 'approve');
  await expect(page.getByTestId('walk-through-choose-0')).toContainText('Ship order');
  await expect(page.getByTestId('walk-through-choose-1')).toHaveAttribute('data-branch-label', 'reject');
  await expect(page.getByTestId('walk-through-choose-1')).toContainText('Issue refund');

  // Mobile 390x844 layout check while paused at decision (0px horizontal overflow).
  await page.setViewportSize({ width: 390, height: 844 });
  const canvasTab = page.getByRole('tab', { name: 'Canvas' });
  if (await canvasTab.isVisible()) await canvasTab.click();
  await expect(page.getByTestId('walk-decision-prompt')).toBeVisible();
  await expect(page.getByTestId('walk-through-choose-0')).toBeVisible();
  await expect(page.getByTestId('walk-through-choose-1')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await proof(page, info, 'dt214-decision-mobile.png');

  // Pick "approve" and confirm playback continues along Ship order -> Notify buyer.
  await page.getByTestId('walk-through-choose-0').click();
  await expect(page.getByTestId('walk-through-caption')).toContainText('Notify buyer', { timeout: 6000 });
  await expect(page.getByTestId('walk-through-play')).toHaveText('Play');
  expect(net).toEqual([]);
});
