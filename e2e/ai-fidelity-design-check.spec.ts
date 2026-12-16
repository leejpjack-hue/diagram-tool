import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { AI_PROMPT_TEXT } from '../src/components/Editor/aiPrompt';
import { parseDiagram } from '../src/parser/parser';
import typeToFlowSkill from '../skills/type-to-flow/scripts/type-to-flow.js';
import { testTimeout } from './testTimeout';

test.describe.configure({ timeout: testTimeout(120_000) });
test.use({ baseURL: process.env.PW_BASE_URL ?? 'http://localhost:5173' });

function workedExampleSteps(): string {
  const idx = AI_PROMPT_TEXT.indexOf('Example');
  const lineEnd = AI_PROMPT_TEXT.indexOf('\n', idx);
  return AI_PROMPT_TEXT.slice(lineEnd + 1).trim();
}

const PROBE_FIXTURES = [
  {
    name: 'decision+else',
    steps: workedExampleSteps(),
  },
  {
    name: 'parallel',
    steps: 'Check stock and at the same time Check payment',
  },
  {
    name: 'loop',
    steps: ['Start intake', 'If missing then go back to Start intake', 'Approve', 'Done'].join('\n'),
  },
  {
    name: 'bare role word',
    steps: 'Check document',
  },
] as const;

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

function graphSignature(dsl: string) {
  const parsed = parseDiagram(dsl);
  const flowNodes = parsed.nodes.filter(node => node.type === 'flow');
  const labelById = new Map(
    flowNodes.map(node => [node.id, (node.properties.label || node.name || node.id).trim()]),
  );
  const kindOf = (node: (typeof flowNodes)[number]) =>
    node.isStart
      ? 'start'
      : node.isEnd
        ? 'end'
        : node.properties.nodeType === 'decision'
          ? 'decision'
          : node.properties.nodeType ?? 'step';
  const nodes = flowNodes
    .map(node => `${labelById.get(node.id)}|${kindOf(node)}|${node.properties.role ?? ''}`)
    .sort();
  const edges = parsed.edges
    .map(
      edge =>
        `${labelById.get(edge.from) ?? edge.from}->${edge.label ?? ''}->${labelById.get(edge.to) ?? edge.to}`,
    )
    .sort();
  return { nodes, edges };
}

async function saveProof(page: Page, testInfo: TestInfo, filename: string) {
  const dir = process.env.DT171_PROOF_DIR;
  const target = dir ? join(dir, filename) : testInfo.outputPath(filename);
  if (dir) mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: target, fullPage: false });
}

test.beforeEach(async ({ page }) => {
  await page.route(/^https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, route => route.abort());
  // Back Run type-to-flow with the real checked-in skill converter script.
  await page.route('**/api/skills/type-to-flow/run', async route => {
    const body = route.request().postDataJSON() as { text?: string; title?: string };
    const value = await typeToFlowSkill(body);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(value),
    });
  });
});

for (const probe of PROBE_FIXTURES) {
  test(`Build board and Run type-to-flow produce the same nodes, kinds, and edges for ${probe.name}`, async ({
    page,
  }, testInfo) => {
    // 1. Build board
    await openBlankWorkflow(page);
    await page.getByTestId('toggle-type-steps').click();
    await page.getByTestId('type-steps-input').fill(probe.steps);
    await page.getByTestId('build-steps').click();

    await expect(page.getByTestId('design-check-status')).toHaveText('Matches your steps');
    await expect(page.getByTestId('design-check-row')).toHaveCount(0);
    const builtDsl = await editorSource(page);
    const builtSig = graphSignature(builtDsl);

    // 2. Run type-to-flow on a fresh board with the same Type steps text
    await openBlankWorkflow(page);
    await page.getByTestId('toggle-type-steps').click();
    await page.getByTestId('type-steps-input').fill(probe.steps);
    await page.getByTestId('run-type-to-flow').click();

    await expect(page.getByTestId('skill-mermaid-pane')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('ambiguity-list')).toHaveCount(0);
    // Typed text is not replaced by a board round-trip right after Run type-to-flow.
    await expect(page.getByTestId('type-steps-input')).toHaveValue(probe.steps);
    const skillDsl = await editorSource(page);
    const skillSig = graphSignature(skillDsl);

    expect(skillSig, `probe "${probe.name}"`).toEqual(builtSig);
    await expect(page.getByTestId('design-check-status')).toHaveText('Matches your steps');

    if (probe.name === 'decision+else') {
      await saveProof(page, testInfo, 'dt171-one-reading-worked-example.png');
    }
    if (probe.name === 'parallel') {
      await expect(page.locator('.react-flow__node', { hasText: 'Check stock' })).toBeVisible();
      await expect(page.locator('.react-flow__node', { hasText: 'Check payment' })).toBeVisible();
      await expect(page.locator('[data-role-chip="check"]')).toHaveCount(0);
      await page.getByTestId('fit-to-screen').click();
      await page.waitForTimeout(300);
      const zoomOut = page.getByTestId('rf__controls').getByRole('button', { name: 'Zoom Out' });
      await zoomOut.click();
      await zoomOut.click();
      await page.waitForTimeout(300);
      await saveProof(page, testInfo, 'dt171-parallel-bare-role.png');
    }
  });
}

test('colon-only roles keep bare Check in the label and set role check only with Check:', async ({ page }) => {
  await openBlankWorkflow(page);
  await page.getByTestId('toggle-type-steps').click();
  await page.getByTestId('type-steps-input').fill('Check document\nCheck: compliance');
  await page.getByTestId('build-steps').click();
  await expect(page.locator('.react-flow__node', { hasText: 'Check document' })).toBeVisible();
  await expect(page.locator('[data-role-chip="check"]')).toHaveCount(1);
});

test('Design check reports clean matches, flags invented nodes and missing branches, selects the line, and never rewrites source', async ({
  page,
}, testInfo) => {
  const steps = workedExampleSteps();

  await openBlankWorkflow(page);
  await page.getByTestId('toggle-type-steps').click();
  const input = page.getByTestId('type-steps-input');
  await input.fill(steps);
  // Before any build, Design check does not flag differences against the blank starter board.
  await expect(page.getByTestId('design-check')).toHaveCount(0);
  await page.getByTestId('build-steps').click();

  // Must 4: Clean case on DT-AI-17 worked example
  await expect(page.getByTestId('design-check-status')).toHaveText('Matches your steps');
  await expect(page.getByTestId('design-check-row')).toHaveCount(0);
  await saveProof(page, testInfo, 'dt171-design-check-clean.png');

  const builtDsl = await editorSource(page);

  // Must 5 & 6: Invented-node fixture produces exactly one "on the board, not in your steps" row
  // and never rewrites Type steps or DSL.
  const inventedDsl = `${builtDsl}\nlog_the_outcome -> upsell_offer\nnode upsell_offer {\n  label: "Upsell offer"\n}\n`;
  await setEditorSource(page, inventedDsl);

  await expect(page.getByTestId('design-check-status')).toHaveText('1 difference');
  const inventedRows = page.getByTestId('design-check-row');
  await expect(inventedRows).toHaveCount(1);
  await expect(inventedRows.first()).toContainText('Upsell offer');
  await expect(inventedRows.first()).toContainText('on the board, not in your steps');
  expect(await input.inputValue()).toBe(steps);
  expect(await editorSource(page)).toBe(inventedDsl);
  await saveProof(page, testInfo, 'dt171-design-check-invented-node.png');

  // Must 3: Missing label, missing branch relation, extra node, and click-to-select line.
  const driftedDsl = builtDsl
    .replace('label: "Send the reply"', 'label: "Deliver reply"')
    .replace('it_bounces ->|"No"| flag_for_review\n', '');
  await setEditorSource(page, driftedDsl);

  const missingStepRow = page.getByRole('button', { name: /"Send the reply" is not on the board/i });
  const missingBranchRow = page.getByRole('button', { name: /Missing No branch: "it bounces" → "Flag for review"/i });
  const extraNodeRow = page.getByTestId('design-check-row').filter({ hasText: 'Deliver reply' });

  await expect(missingStepRow).toBeVisible();
  await expect(missingBranchRow).toBeVisible();
  await expect(extraNodeRow).toContainText('on the board, not in your steps');
  await page.getByTestId('design-check').scrollIntoViewIfNeeded();
  await saveProof(page, testInfo, 'dt171-design-check-mismatches-list.png');

  // Click missing branch row → selects line 4 in Type steps textarea
  await missingBranchRow.click();
  await expect(input).toBeFocused();
  const selectedBranchLine = await input.evaluate(el => {
    const ta = el as HTMLTextAreaElement;
    return ta.value.slice(ta.selectionStart, ta.selectionEnd);
  });
  expect(selectedBranchLine).toBe('If it bounces then Retry once else Flag for review');
  await saveProof(page, testInfo, 'dt171-design-check-mismatches-click.png');

  // Click missing step row → selects line 3 in Type steps textarea
  await missingStepRow.click();
  const selectedStepLine = await input.evaluate(el => {
    const ta = el as HTMLTextAreaElement;
    return ta.value.slice(ta.selectionStart, ta.selectionEnd);
  });
  expect(selectedStepLine).toBe('then Send the reply');

  // Must 6: Source and typed steps remain untouched
  expect(await input.inputValue()).toBe(steps);
  expect(await editorSource(page)).toBe(driftedDsl);
});

test('Design check still flags board renames after Run type-to-flow', async ({ page }, testInfo) => {
  const steps = workedExampleSteps();

  await openBlankWorkflow(page);
  await page.getByTestId('toggle-type-steps').click();
  const input = page.getByTestId('type-steps-input');
  await input.fill(steps);
  await expect(page.getByTestId('design-check')).toHaveCount(0);

  await page.getByTestId('run-type-to-flow').click();
  await expect(page.getByTestId('skill-mermaid-pane')).toBeVisible({ timeout: 20_000 });
  await expect(input).toHaveValue(steps);
  await expect(page.getByTestId('design-check-status')).toHaveText('Matches your steps');
  await expect(page.getByTestId('design-check-row')).toHaveCount(0);

  // Rename "Send the reply" -> "Deliver reply" on the skill-authored board.
  const skillDsl = await editorSource(page);
  const renamedDsl = skillDsl.replace('label: "Send the reply"', 'label: "Deliver reply"');
  await setEditorSource(page, renamedDsl);

  await expect(page.getByTestId('design-check-status')).toHaveText('2 differences');
  const rows = page.getByTestId('design-check-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('"Send the reply" is not on the board');
  await expect(rows.nth(1)).toContainText('"Deliver reply" — on the board, not in your steps');
  await page.getByTestId('design-check').scrollIntoViewIfNeeded();
  await saveProof(page, testInfo, 'dt171-design-check-after-skill-rename.png');
});
