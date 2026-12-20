import { testTimeout } from './testTimeout';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

// DT-AI-READABLE-08: Local Flow readability check after Build board.
// Verifies clean "Readable: no overlaps", overlap detection & read-only canvas
// highlighting (no source/position mutation), intact Walk through, zero network
// calls, and Card-style checks on decision+else, loop, and parallel fixtures.

test.describe.configure({ timeout: testTimeout(120_000) });

const DECISION_ELSE_STEPS = [
  'Model: read the support ticket',
  'Draft a reply — reuse the last 3 tickets',
  'then Send the reply',
  'If it bounces then Retry once else Flag for review',
  'Tool: log the outcome',
].join('\n');

const LOOP_STEPS = [
  'Model: draft reply',
  'Check: quality ok?',
  'If no then go back to draft reply',
  'Send',
].join('\n');

const PARALLEL_STEPS = [
  'Receive order',
  'Check stock and at the same time Check payment',
  'Ship order',
].join('\n');

function proofPath(testInfo: TestInfo, filename: string): string {
  const dir = process.env.DT186_PROOF_DIR;
  if (dir) {
    mkdirSync(dir, { recursive: true });
    return join(dir, filename);
  }
  return testInfo.outputPath(filename);
}

async function openBlankWorkflow(page: Page) {
  await page.setViewportSize({ width: 1366, height: 820 });
  await page.goto('/app/');
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Create new' }).click();
  await page.getByRole('button', { name: 'Blank Workflow Open a clean DSL canvas.' }).click();
  await expect(page.getByRole('button', { name: '⌂ Boards' })).toBeVisible({ timeout: 15_000 });
}

async function buildSteps(page: Page, steps: string) {
  const input = page.getByTestId('type-steps-input');
  if (!(await input.isVisible())) {
    await page.getByTestId('toggle-type-steps').click();
  }
  await input.fill(steps);
  await page.getByTestId('build-steps').click();
  await expect(page.getByTestId('readability-check')).toBeVisible({ timeout: 10_000 });
}

async function fitAndSettle(page: Page) {
  // Let React Flow measure newly rendered nodes before fitting the viewport.
  await page.waitForTimeout(300);
  await page.getByTestId('fit-to-screen').click();
  await page.waitForTimeout(600);
}

async function readMonacoValue(page: Page): Promise<string> {
  return page.evaluate(() => {
    const monaco = (window as unknown as {
      monaco?: { editor?: { getEditors?: () => Array<{ getValue: () => string }> } };
    }).monaco;
    return monaco?.editor?.getEditors?.()?.[0]?.getValue() ?? '';
  });
}

async function setEditorDsl(page: Page, dsl: string) {
  await page.waitForFunction(() => typeof (window as unknown as { __setDiagramDsl?: unknown }).__setDiagramDsl === 'function');
  await page.evaluate(value => {
    (window as unknown as { __setDiagramDsl: (text: string) => void }).__setDiagramDsl(value);
  }, dsl);
}

async function switchToCardStyle(page: Page) {
  await page.getByTestId('icon-style-picker').click();
  await page.getByTestId('icon-style-option-card').click();
  await expect(page.locator('[data-icon-style]')).toHaveAttribute('data-icon-style', 'card');
}

test('decision+else readability check: clean state, overlap highlight without mutation, local-only, and Walk through intact', async ({ page }, testInfo) => {
  await page.route(/^https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, route => route.abort());
  await openBlankWorkflow(page);

  const outboundRequests: string[] = [];
  page.on('request', req => {
    const url = req.url();
    if (/\/api\/|openai\.com|anthropic\.com|generativelanguage\.googleapis\.com/i.test(url)) {
      outboundRequests.push(url);
    }
  });

  // Before Build board, Readability check is hidden.
  await expect(page.getByTestId('readability-check')).toHaveCount(0);

  // 1. Build clean decision+else board -> "Readable: no overlaps".
  await buildSteps(page, DECISION_ELSE_STEPS);
  await expect(page.locator('.react-flow__node')).toHaveCount(7);
  await fitAndSettle(page);

  await expect(page.getByTestId('readability-check-status')).toHaveText('Readable: no overlaps');
  await expect(page.getByTestId('readability-check-row')).toHaveCount(0);
  await page.screenshot({ path: proofPath(testInfo, 'dt186-clean-decision-else.png') });

  // 2. Introduce overlapping nodes (pinned) so Readability check flags them from rendered DOM geometry.
  const builtDsl = await readMonacoValue(page);
  expect(builtDsl).toContain('retry_once');
  expect(builtDsl).toContain('flag_for_review');
  const overlapDsl = `${builtDsl}\nnode retry_once {\n  at: 180, 420\n}\nnode flag_for_review {\n  at: 210, 435\n}\n`;
  await setEditorDsl(page, overlapDsl);
  await fitAndSettle(page);

  await expect(page.getByTestId('readability-check')).toHaveAttribute('data-readable', 'false');
  await expect(page.getByTestId('readability-check-status')).toContainText(/problem/);
  const overlapRow = page.locator('[data-testid="readability-check-row"][data-problem-kind="node-overlap"]').first();
  await expect(overlapRow).toBeVisible();
  await expect(overlapRow).toContainText('Retry once');
  await expect(overlapRow).toContainText('Flag for review');

  // Snapshot source text, Type steps value, and every rendered node bounding box before clicking the problem.
  const dslBefore = await readMonacoValue(page);
  const stepsBefore = await page.getByTestId('type-steps-input').inputValue();
  const boxesBefore = await page.locator('.react-flow__node[data-id]').evaluateAll(els =>
    els.map(el => {
      const r = el.getBoundingClientRect();
      return {
        id: el.getAttribute('data-id'),
        x: Math.round(r.x),
        y: Math.round(r.y),
        w: Math.round(r.width),
        h: Math.round(r.height),
      };
    }),
  );

  // 3. Selecting the problem highlights the named nodes on the canvas without changing source or positions.
  await overlapRow.click();
  await expect(overlapRow).toHaveAttribute('aria-pressed', 'true');
  const highlightedIds = await page.locator('.react-flow__node[data-readability-highlight="true"]').evaluateAll(els =>
    els.map(el => el.getAttribute('data-id')).sort(),
  );
  expect(highlightedIds).toEqual(['flag_for_review', 'retry_once']);

  const dslAfter = await readMonacoValue(page);
  const stepsAfter = await page.getByTestId('type-steps-input').inputValue();
  const boxesAfter = await page.locator('.react-flow__node[data-id]').evaluateAll(els =>
    els.map(el => {
      const r = el.getBoundingClientRect();
      return {
        id: el.getAttribute('data-id'),
        x: Math.round(r.x),
        y: Math.round(r.y),
        w: Math.round(r.width),
        h: Math.round(r.height),
      };
    }),
  );
  expect(dslAfter).toBe(dslBefore);
  expect(stepsAfter).toBe(stepsBefore);
  expect(boxesAfter).toEqual(boxesBefore);

  await page.screenshot({ path: proofPath(testInfo, 'dt186-overlap-highlighted.png') });

  // Also verify selecting an arrow-through-node problem highlights the offending arrow and node.
  const arrowRow = page.locator('[data-testid="readability-check-row"][data-problem-kind="arrow-through-node"]').first();
  if ((await arrowRow.count()) > 0) {
    await arrowRow.click();
    await expect(arrowRow).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.react-flow__edge.readability-highlight-edge')).toHaveCount(1);
    expect(await readMonacoValue(page)).toBe(dslBefore);
  }

  // 4. Walk through works unchanged and clears readability highlight.
  await page.getByTestId('walk-through').click();
  await expect(page.getByTestId('walk-through-overlay')).toBeVisible();
  await expect(page.locator('.react-flow__node[data-readability-highlight="true"]')).toHaveCount(0);
  await expect(page.getByTestId('walk-through-caption')).toContainText('read the support ticket');
  await page.getByTestId('walk-through-next').click();
  await expect(page.getByTestId('walk-through-caption')).toContainText('Draft a reply');
  await page.getByTestId('walk-through-next').click();
  await expect(page.getByTestId('walk-through-caption')).toContainText('Send the reply');
  await page.getByTestId('walk-through-next').click();
  await expect(page.getByTestId('walk-through-caption')).toContainText('it bounces');
  await page.getByTestId('walk-through-choose-1').click();
  await expect(page.getByTestId('walk-through-caption')).toContainText('Flag for review');

  // 5. Local only: zero AI/model/API network calls.
  expect(outboundRequests).toEqual([]);
});

test('Card style fixtures (decision+else, loop, parallel) match manual readability checks', async ({ page }, testInfo) => {
  await page.route(/^https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, route => route.abort());
  await openBlankWorkflow(page);
  await page.setViewportSize({ width: 1440, height: 1380 });
  await switchToCardStyle(page);

  const dismissToasts = async () => {
    const closeBtns = page.getByTestId('toast-item').getByRole('button', { name: '×' });
    const count = await closeBtns.count();
    for (let i = count - 1; i >= 0; i--) {
      await closeBtns.nth(i).click().catch(() => {});
    }
  };

  // 1. decision+else in Card style -> Readable: no overlaps
  await buildSteps(page, DECISION_ELSE_STEPS);
  await expect(page.locator('.react-flow__node')).toHaveCount(7);
  await dismissToasts();
  await fitAndSettle(page);
  await page.getByTestId('readability-check').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('readability-check-status')).toHaveText('Readable: no overlaps');
  await expect(page.getByTestId('readability-check-row')).toHaveCount(0);
  await page.screenshot({ path: proofPath(testInfo, 'dt186-card-decision-else.png') });

  // 2. loop in Card style -> Readable: no overlaps
  await buildSteps(page, LOOP_STEPS);
  await expect(page.locator('.react-flow__node')).toHaveCount(4);
  await dismissToasts();
  await fitAndSettle(page);
  await page.getByTestId('readability-check').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('readability-check-status')).toHaveText('Readable: no overlaps');
  await expect(page.getByTestId('readability-check-row')).toHaveCount(0);
  await page.screenshot({ path: proofPath(testInfo, 'dt186-card-loop.png') });

  // 3. parallel in Card style -> 1 genuine arrow-through-node problem ("Check payment" -> "join" runs through "Check stock")
  await buildSteps(page, PARALLEL_STEPS);
  await expect(page.locator('.react-flow__node')).toHaveCount(6);
  await dismissToasts();
  await fitAndSettle(page);
  await page.getByTestId('readability-check').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('readability-check-status')).toHaveText('1 problem');
  const parallelRow = page.getByTestId('readability-check-row');
  await expect(parallelRow).toHaveCount(1);
  await expect(parallelRow).toHaveAttribute('data-problem-kind', 'arrow-through-node');
  await expect(parallelRow).toContainText('Check payment');
  await expect(parallelRow).toContainText('join');
  await expect(parallelRow).toContainText('Check stock');

  // Click the problem row so the highlighted arrow and crossed node are shown cleanly in the proof screenshot.
  const parallelDslBefore = await readMonacoValue(page);
  await parallelRow.click();
  await expect(parallelRow).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.react-flow__node[data-readability-highlight="true"]')).toHaveCount(1);
  await expect(page.locator('.react-flow__edge.readability-highlight-edge')).toHaveCount(1);
  expect(await readMonacoValue(page)).toBe(parallelDslBefore);
  await page.screenshot({ path: proofPath(testInfo, 'dt186-card-parallel.png') });
});
