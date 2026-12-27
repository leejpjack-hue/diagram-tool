import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { testTimeout } from './testTimeout';

// DT-PLAIN-03 (#218): Copy the readback as plain text for a chat AI — puts
// only the numbered readback sentences on the clipboard, shows confirmation,
// and makes no network call.
test.describe.configure({ timeout: testTimeout(120_000) });
test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

const WORKFLOW = [
  'Human: ask a question',
  'If confident then Model: send reply else Human: review draft',
].join('\n');

const EXPECTED_CLIPBOARD = [
  '1. Human: ask a question.',
  '2. If confident (Yes), then Model: send reply; otherwise (No), Human: review draft.',
  '3. Model: send reply.',
  '4. Human: review draft.',
].join('\n');

const proof = async (page: Page, info: TestInfo, file: string) => {
  const dir = process.env.DT218_PROOF_DIR;
  if (dir) mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: dir ? join(dir, file) : info.outputPath(file), fullPage: false });
};

test('DT-PLAIN-03: Copy puts only the numbered readback sentences on clipboard with confirmation', async ({ page }, info) => {
  await page.route(/^https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, r => r.abort());
  const net: string[] = [];
  let tracking = false;
  page.on('request', req => {
    if (!tracking) return;
    const u = req.url();
    const loc = u.startsWith('http://localhost:') || u.startsWith('http://127.0.0.1:');
    const ok = /^https:\/\/(?:cdn\.jsdelivr\.net\/npm\/monaco-editor@|fonts\.(?:googleapis|gstatic)\.com\/|www\.googletagmanager\.com\/)|^(?:data|blob):/.test(u);
    if ((loc && u.includes('/api/') && !u.endsWith('/api/skills')) || (!loc && !ok)) {
      net.push(u);
    }
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/app/');
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: /^Create( new)?$/ }).click();
  await page.getByRole('button', { name: 'Blank Workflow Open a clean DSL canvas.' }).click();
  await expect(page.getByText('title: Untitled Workflow')).toBeVisible({ timeout: 20_000 });

  await page.getByTestId('toggle-type-steps').click();
  await page.getByTestId('type-steps-input').fill(WORKFLOW);
  await page.getByTestId('build-steps').click();
  await expect(page.getByTestId('toast-item').filter({ hasText: 'Built 4 steps' })).toBeVisible();

  tracking = true;
  const copyBtn = page.getByTestId('plain-readback-copy');
  await expect(copyBtn).toBeVisible();
  await copyBtn.click();

  // Confirmation shown on button and toast, clipboard contains ONLY the numbered readback sentences.
  await expect(copyBtn).toHaveText('Copied');
  await expect(page.getByTestId('toast-item').filter({ hasText: 'Copied readback.' })).toBeVisible();
  const clipText = await page.evaluate(() => navigator.clipboard.readText());
  expect(clipText).toBe(EXPECTED_CLIPBOARD);
  expect(net).toEqual([]);
  await proof(page, info, 'dt218-readback-copy-desktop.png');

  // Phone viewport (390x844): Copy control stays reachable with 0px horizontal overflow.
  tracking = false;
  await page.setViewportSize({ width: 390, height: 844 });
  const editorTab = page.getByRole('tab', { name: 'Editor' });
  await expect(editorTab).toBeVisible();
  await editorTab.click();
  await copyBtn.click();
  await expect(copyBtn).toHaveText('Copied');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await proof(page, info, 'dt218-readback-copy-phone.png');
});
