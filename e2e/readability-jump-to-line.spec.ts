import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { testTimeout } from './testTimeout';

// DT-READABLE-FIX-13 (#205): clicking a readability warning highlights the
// colliding element(s) on the canvas and scrolls/selects the matching typed
// line in the editor; fixing the line and re-running Build clears both.
test.describe.configure({ timeout: testTimeout(120_000) });

type W = Window & {
  monaco?: { editor?: { getEditors?: () => { getValue: () => string }[] } };
  __setDiagramDsl?: (t: string) => void;
};

const STEPS = [
  'Model: read the support ticket',
  'Draft a reply — reuse the last 3 tickets',
  'then Send the reply',
  'If it bounces then Retry once else Flag for review',
  'Tool: log the outcome',
].join('\n');

const getDsl = (p: Page) =>
  p.evaluate(() => (window as W).monaco?.editor?.getEditors?.()?.[0]?.getValue() ?? '');

const setDsl = (p: Page, s: string) =>
  p.evaluate(src => {
    (window as W).__setDiagramDsl?.(src);
  }, s);

const proof = async (p: Page, info: TestInfo, filename: string, envVar = 'DT205_PROOF_DIR') => {
  const dir = process.env[envVar];
  if (dir) mkdirSync(dir, { recursive: true });
  await p.screenshot({ path: dir ? join(dir, filename) : info.outputPath(filename), fullPage: false });
};

test('DT-READABLE-FIX-13: clicking a readability warning highlights colliding elements, jumps to its typed line, and clears after fix', async ({ page }, info) => {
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

  await page.getByTestId('toggle-type-steps').click();
  const input = page.getByTestId('type-steps-input');
  await input.fill(STEPS);
  await page.getByTestId('build-steps').click();
  await expect(page.getByTestId('readability-check-status')).toHaveText('Readable: no overlaps');

  // Pin two branch nodes on top of each other so Readability check flags node-overlap.
  const builtDsl = await getDsl(page);
  const overlapDsl = `${builtDsl}\nnode retry_once {\n  at: 180, 420\n}\nnode flag_for_review {\n  at: 210, 435\n}\n`;
  await setDsl(page, overlapDsl);

  const fitBtn = page.getByRole('button', { name: /Fit view/i }).first();
  if (await fitBtn.isVisible()) await fitBtn.click();

  const overlapRow = page.locator('[data-testid="readability-check-row"][data-problem-kind="node-overlap"]').first();
  await expect(overlapRow).toBeVisible({ timeout: 10_000 });
  await expect(overlapRow).toHaveAttribute('data-line-index', '3');
  await expect(overlapRow).toContainText('Line 4');

  // 1. Clicking the warning highlights colliding nodes on canvas AND selects Line 4 in Type steps.
  await overlapRow.click();
  await expect(overlapRow).toHaveAttribute('aria-pressed', 'true');
  const highlightedIds = await page
    .locator('.react-flow__node[data-readability-highlight="true"]')
    .evaluateAll(els => els.map(el => el.getAttribute('data-id')).sort());
  expect(highlightedIds).toEqual(['flag_for_review', 'retry_once']);

  const selectedLine = await input.evaluate((el: HTMLTextAreaElement) => ({
    focused: document.activeElement === el,
    selected: el.value.slice(el.selectionStart, el.selectionEnd),
  }));
  expect(selectedLine).toEqual({
    focused: true,
    selected: 'If it bounces then Retry once else Flag for review',
  });
  // Read-only jump: source text is untouched until the human edits.
  expect(await getDsl(page)).toBe(overlapDsl);
  await proof(page, info, 'dt205-readability-jump-desktop.png');

  // 2. Fixing the typed line and re-running Build clears both the highlight and the warning cleanly.
  await input.fill(
    STEPS.replace(
      'If it bounces then Retry once else Flag for review',
      'If it bounces then Retry delivery else Escalate to human',
    ),
  );
  await page.getByTestId('build-steps').click();

  await expect(page.getByTestId('readability-check-status')).toHaveText('Readable: no overlaps');
  await expect(page.getByTestId('readability-check-row')).toHaveCount(0);
  await expect(page.locator('.react-flow__node[data-readability-highlight="true"]')).toHaveCount(0);
  await proof(page, info, 'dt205-readability-cleared.png');

  // 3. Mobile 390x844 check: readability warning row with Line badge fits with 0px horizontal overflow.
  const fixedSteps = STEPS.replace(
    'If it bounces then Retry once else Flag for review',
    'If it bounces then Retry delivery else Escalate to human',
  );
  await page.setViewportSize({ width: 390, height: 844 });
  const editorTab = page.getByRole('tab', { name: 'Editor' });
  await editorTab.waitFor({ state: 'visible' });
  await editorTab.click();
  await page.getByTestId('toggle-type-steps').click();
  await page.getByTestId('type-steps-input').fill(fixedSteps);
  await page.getByTestId('build-steps').click();
  const mobileDsl = `${await getDsl(page)}\nnode retry_delivery {\n  at: 180, 420\n}\nnode escalate_to_human {\n  at: 210, 435\n}\n`;
  await setDsl(page, mobileDsl);
  await expect(page.locator('[data-testid="readability-check-row"][data-problem-kind="node-overlap"]').first()).toBeVisible({ timeout: 10_000 });
  await page.getByTestId('readability-check').scrollIntoViewIfNeeded();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
  ).toBeLessThanOrEqual(0);
  await proof(page, info, 'dt205-readability-mobile.png');

  expect(externalRequests).toEqual([]);
});

test('DT-FIX-02: groups readability findings by type with counts, keeps findings clickable, and hides empty groups', async ({ page }, info) => {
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

  await page.getByTestId('toggle-type-steps').click();
  const input = page.getByTestId('type-steps-input');
  await input.fill(STEPS);
  await page.getByTestId('build-steps').click();
  await expect(page.getByTestId('readability-check-status')).toHaveText('Readable: no overlaps');
  // Must 3: clean board renders zero readability groups.
  await expect(page.getByTestId('readability-check-group')).toHaveCount(0);

  // Pin branch nodes together AND place an intermediate step on top of another arrow path
  // so multiple readability categories appear with counts, while empty groups stay hidden.
  const builtDsl = await getDsl(page);
  const groupedDsl = [
    builtDsl,
    'node retry_once { at: 180, 420 }',
    'node flag_for_review { at: 210, 435 }',
    'node log_the_outcome { at: 195, 290 }',
  ].join('\n');
  await setDsl(page, groupedDsl);

  const fitBtn = page.getByRole('button', { name: /Fit view/i }).first();
  if (await fitBtn.isVisible()) await fitBtn.click();

  const groups = page.getByTestId('readability-check-group');
  await expect(groups.first()).toBeVisible({ timeout: 10_000 });
  const groupCount = await groups.count();
  expect(groupCount).toBeGreaterThanOrEqual(2);

  // Must 1 & 3: every rendered group has a positive count matching its clickable rows, and all non-rendered kinds are hidden.
  const renderedKinds: string[] = [];
  for (let i = 0; i < groupCount; i += 1) {
    const group = groups.nth(i);
    const kind = await group.getAttribute('data-group-kind');
    expect(kind).toBeTruthy();
    renderedKinds.push(kind!);
    const rowCount = await group.getByTestId('readability-check-row').count();
    expect(rowCount).toBeGreaterThan(0);
    await expect(group.getByTestId('readability-check-group-count')).toHaveText(String(rowCount));
  }
  expect(renderedKinds).toContain('overlaps');
  for (const kind of ['overlaps', 'arrows-through-nodes', 'colliding-labels']) {
    if (!renderedKinds.includes(kind)) {
      await expect(page.locator(`[data-testid="readability-check-group"][data-group-kind="${kind}"]`)).toHaveCount(0);
    }
  }

  // Must 2: clicking findings across groups highlights on canvas and leaves source untouched.
  const overlapGroup = page.locator('[data-testid="readability-check-group"][data-group-kind="overlaps"]');
  const firstOverlapRow = overlapGroup.getByTestId('readability-check-row').first();
  await firstOverlapRow.click();
  await expect(firstOverlapRow).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.react-flow__node[data-readability-highlight="true"]')).toHaveCount(2);
  expect(await getDsl(page)).toBe(groupedDsl);

  await page.getByTestId('readability-check').scrollIntoViewIfNeeded();
  await proof(page, info, 'dt222-readability-groups-desktop.png', 'DT222_PROOF_DIR');

  // Phone 390x844: grouped readability findings fit with 0px horizontal overflow.
  await page.setViewportSize({ width: 390, height: 844 });
  const editorTab = page.getByRole('tab', { name: 'Editor' });
  await editorTab.waitFor({ state: 'visible' });
  await editorTab.click();
  await page.getByTestId('toggle-type-steps').click();
  await page.getByTestId('type-steps-input').fill(STEPS);
  await page.getByTestId('build-steps').click();
  const mobileBuilt = await getDsl(page);
  await setDsl(
    page,
    `${mobileBuilt}\nnode retry_once { at: 180, 420 }\nnode flag_for_review { at: 210, 435 }\nnode log_the_outcome { at: 195, 290 }\n`,
  );
  await expect(page.getByTestId('readability-check-group').first()).toBeVisible({ timeout: 10_000 });
  await page.getByTestId('readability-check').scrollIntoViewIfNeeded();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
  ).toBeLessThanOrEqual(0);
  await proof(page, info, 'dt222-readability-groups-phone.png', 'DT222_PROOF_DIR');

  expect(externalRequests).toEqual([]);
});
