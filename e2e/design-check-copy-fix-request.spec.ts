import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { AI_PROMPT_TEXT } from '../src/components/Editor/aiPrompt';
import { testTimeout } from './testTimeout';

test.describe.configure({ timeout: testTimeout(120_000) });
test.use({ baseURL: process.env.PW_BASE_URL ?? 'http://localhost:5173' });

const CLOUD_OR_AI_HOST = /teqcon|supabase\.co|diagram-tool\.com|openai\.com|anthropic\.com|generativelanguage\.googleapis\.com/i;

function workedExampleSteps(): string {
  const idx = AI_PROMPT_TEXT.indexOf('Example');
  const lineEnd = AI_PROMPT_TEXT.indexOf('\n', idx);
  return AI_PROMPT_TEXT.slice(lineEnd + 1).trim();
}

async function openBlankWorkflow(page: Page) {
  await page.goto('/app/');
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Create new' }).click();
  await page.getByRole('button', { name: 'Blank Workflow Open a clean DSL canvas.' }).click();
  await expect(page.locator('.react-flow__node')).toHaveCount(3, { timeout: 20_000 });
  await expect.poll(() => editorSource(page), { timeout: 20_000 }).toContain('NextStep -> Done');
}

async function editorSource(page: Page): Promise<string> {
  return page.evaluate(() => {
    const monaco = (
      window as unknown as {
        monaco?: { editor?: { getEditors?: () => { getValue: () => string }[] } };
      }
    ).monaco;
    return monaco?.editor?.getEditors?.()?.[0]?.getValue() ?? '';
  });
}

async function setEditorSource(page: Page, dsl: string) {
  await page.evaluate(source => {
    (window as unknown as { __setDiagramDsl?: (text: string) => void }).__setDiagramDsl?.(source);
  }, dsl);
}

async function saveProof(page: Page, testInfo: TestInfo, filename: string) {
  const dir = process.env.DT184_PROOF_DIR;
  if (dir) {
    mkdirSync(dir, { recursive: true });
    await page.screenshot({ path: join(dir, filename) });
    return;
  }
  await page.screenshot({ path: testInfo.outputPath(filename) });
}

test.beforeEach(async ({ page }) => {
  await page.route(/^https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, route => route.abort());
});

test('DT-AI-HANDBACK-06: mismatched Design check offers Copy fix request with only the flagged rows, local-only', async ({
  page,
}, testInfo) => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  const outbound: string[] = [];
  let copyNetworkRequests: string[] = [];
  let trackingCopy = false;
  page.on('request', request => {
    const url = request.url();
    if (trackingCopy) copyNetworkRequests.push(url);
    if (CLOUD_OR_AI_HOST.test(url) || url.includes('/api/skills/type-to-flow/run')) {
      outbound.push(url);
    }
  });

  const steps = workedExampleSteps();
  await openBlankWorkflow(page);
  await page.getByTestId('toggle-type-steps').click();
  const input = page.getByTestId('type-steps-input');
  await input.fill(steps);
  await page.getByTestId('build-steps').click();

  // 1. Hidden when Design check says the board matches.
  await expect(page.getByTestId('design-check-status')).toHaveText('Matches your steps');
  await expect(page.getByTestId('design-check-copy-fix-request')).toHaveCount(0);
  await page.getByTestId('design-check').scrollIntoViewIfNeeded();
  await saveProof(page, testInfo, 'dt184-design-check-matches-hidden.png');

  // 2. Introduce exactly one flagged mismatch (missing No branch on line 4).
  await expect.poll(() => editorSource(page), { timeout: 20_000 }).toContain('it_bounces ->|"No"| flag_for_review');
  const builtDsl = await editorSource(page);
  const missingNoBranch = builtDsl.replace('it_bounces ->|"No"| flag_for_review\n', '');
  await setEditorSource(page, missingNoBranch);

  await expect(page.getByTestId('design-check-status')).toHaveText('1 difference');
  const flaggedRow = page.getByTestId('design-check-row');
  await expect(flaggedRow).toHaveCount(1);
  await expect(flaggedRow).toContainText('Missing No branch: "it bounces" → "Flag for review"');

  const copyBtn = page.getByTestId('design-check-copy-fix-request');
  await expect(copyBtn).toBeVisible();
  await expect(copyBtn).toHaveText('Copy fix request');
  copyNetworkRequests = [];
  trackingCopy = true;
  await copyBtn.click();
  await expect(page.getByTestId('design-check-copy-status')).toContainText('Copied fix request');
  trackingCopy = false;
  expect(copyNetworkRequests).toEqual([]);
  await page.getByTestId('design-check').scrollIntoViewIfNeeded();
  await saveProof(page, testInfo, 'dt184-copy-fix-request-single-diff.png');

  // 3. Clipboard contains format lock, single-line instruction, only that flagged row, and current Type steps.
  const singleClipboard = await page.evaluate(() => navigator.clipboard.readText());
  expect(singleClipboard).toContain('Reply in Type steps, not Mermaid or JSON.');
  expect(singleClipboard).toContain(
    'Return the full Type steps, change only the listed lines, and keep all other lines unchanged.',
  );
  expect(singleClipboard).toContain('- Line 4: Missing No branch: "it bounces" → "Flag for review"');
  expect(singleClipboard).toContain(steps);
  const [, diffAndRest] = singleClipboard.split('Flagged differences:\n');
  const [diffSection] = diffAndRest.split('\n\nCurrent Type steps:');
  expect(diffSection.split('\n').filter(Boolean)).toHaveLength(1);

  // 4. Copying does not mutate Type steps, board source, or Design check result.
  expect(await input.inputValue()).toBe(steps);
  expect(await editorSource(page)).toBe(missingNoBranch);
  await expect(page.getByTestId('design-check-status')).toHaveText('1 difference');
  await expect(page.getByTestId('design-check-row')).toHaveCount(1);

  // 5. Multi-row mismatch (renamed label) copies both flagged rows verbatim.
  const driftedLabel = builtDsl.replace('label: "Send the reply"', 'label: "Deliver reply"');
  await setEditorSource(page, driftedLabel);
  await expect(page.getByTestId('design-check-status')).toHaveText('2 differences');
  await expect(page.getByTestId('design-check-row')).toHaveCount(2);

  await copyBtn.click();
  await expect(page.getByTestId('design-check-copy-status')).toContainText('Copied fix request');
  await page.getByTestId('design-check').scrollIntoViewIfNeeded();
  await saveProof(page, testInfo, 'dt184-copy-fix-request-two-diffs.png');

  const multiClipboard = await page.evaluate(() => navigator.clipboard.readText());
  expect(multiClipboard).toContain('- Line 3: "Send the reply" is not on the board');
  expect(multiClipboard).toContain('- On board: "Deliver reply" — on the board, not in your steps');
  expect(multiClipboard).toContain(steps);

  // 6. Local only: no network request to cloud/AI/skills.
  expect(outbound).toEqual([]);
});
