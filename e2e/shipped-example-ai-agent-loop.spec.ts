import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { SHIPPED_AI_AGENT_LOOP_EXAMPLE } from '../src/examples/shippedExampleWorkflow';
import { plainStepsFromBoardSource } from '../src/parser/boardToPlainSteps';
import { testTimeout } from './testTimeout';

const LINEAR_FIXTURE_PATH = new URL('../fixtures/examples/shipped-example-workflow.json', import.meta.url);
const DECISION_FIXTURE_PATH = new URL('../fixtures/examples/shipped-example-decision.json', import.meta.url);
const LOOP_FIXTURE_PATH = new URL('../fixtures/examples/shipped-example-ai-agent-loop.json', import.meta.url);
const PROOF_DIR = process.env.DT203_PROOF_DIR;
const CLOUD_HOST = /teqcon|supabase\.co|diagram-tool\.com/i;
const STEPS = plainStepsFromBoardSource(SHIPPED_AI_AGENT_LOOP_EXAMPLE.dsl);
const EDITED = STEPS.replace('else Done', 'else Finish');

test.use({
  viewport: { width: 1440, height: 900 },
});

async function saveProof(page: Page, testInfo: TestInfo, filename: string) {
  if (PROOF_DIR) {
    mkdirSync(PROOF_DIR, { recursive: true });
    await page.screenshot({ path: join(PROOF_DIR, filename) });
    return;
  }
  await page.screenshot({ path: testInfo.outputPath(filename) });
}

async function nodeBoxes(page: Page) {
  return page.locator('.react-flow__node').evaluateAll(nodes =>
    nodes.map(node => {
      const rect = node.getBoundingClientRect();
      return {
        id: node.getAttribute('data-id') ?? '',
        text: (node.textContent ?? '').replace(/\s+/g, ' ').trim(),
        x: rect.x,
        y: rect.y,
      };
    }),
  );
}

test.describe('AI Agent Loop starter on Home (#203)', () => {
  test.describe.configure({ timeout: testTimeout(90_000) });

  test('Home offers AI Agent Loop, opens a readable typable board, edits without layout drift, and Undo restores the starter', async ({ page }, testInfo) => {
    const sealedLinear = readFileSync(LINEAR_FIXTURE_PATH, 'utf8');
    const sealedDecision = readFileSync(DECISION_FIXTURE_PATH, 'utf8');
    const sealedLoop = readFileSync(LOOP_FIXTURE_PATH, 'utf8');
    const cloud: string[] = [];
    const skillRuns: string[] = [];
    page.on('request', request => {
      const url = request.url();
      if (CLOUD_HOST.test(url)) cloud.push(url);
      if (url.includes('/api/skills/type-to-flow/run')) skillRuns.push(url);
    });

    await page.goto('/app/');
    await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();

    const linearCard = page.getByTestId('shipped-example-card');
    const decisionCard = page.getByTestId('shipped-example-decision-card');
    const loopCard = page.getByTestId('shipped-example-ai-agent-loop-card');
    await expect(linearCard).toBeVisible();
    await expect(decisionCard).toBeVisible();
    await expect(loopCard).toBeVisible();
    await expect(loopCard).toContainText('AI Agent Loop');
    await expect(loopCard.getByTestId('shipped-example-mark')).toHaveText('Example workflow');
    await expect(loopCard).toContainText('not a skill-authored board');
    await expect(loopCard.getByTestId('skill-authored-mark')).toHaveCount(0);
    await expect(loopCard.getByTestId('shipped-example-ai-agent-loop-reset')).toBeDisabled();
    await saveProof(page, testInfo, 'dt203-home-ai-agent-loop.png');

    await page.getByTestId('shipped-example-ai-agent-loop-open').click();
    await expect(page.getByRole('button', { name: '⌂ Boards' })).toBeVisible({ timeout: 15_000 });

    const input = page.getByTestId('type-steps-input');
    await expect(input).toBeVisible();
    await expect(input).toBeEditable();
    await expect(input).toHaveValue(STEPS);
    await expect(page.locator('.react-flow__node', { hasText: 'User request' })).toBeVisible();
    await expect(page.locator('.react-flow__node', { hasText: 'Planner' })).toBeVisible();
    await expect(page.locator('.react-flow__node', { hasText: 'Tool call' })).toBeVisible();
    await expect(page.locator('.react-flow__node-decision', { hasText: 'Verifier' })).toBeVisible();
    await expect(page.locator('.react-flow__node', { hasText: 'Use fallback' })).toBeVisible();
    await expect(page.locator('.react-flow__node-decision', { hasText: 'Retry' })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Pin\b/i })).toHaveCount(0);
    await expect(page.getByText('Pin chrome')).toHaveCount(0);

    await page.getByTestId('fit-to-screen').click();
    await page.waitForTimeout(350);
    await expect(page.getByTestId('design-check-status')).toHaveText('Matches your steps');
    await expect(page.getByTestId('design-check-row')).toHaveCount(0);
    await expect(page.getByTestId('readability-check-status')).toHaveText('Readable: no overlaps');
    await expect(page.getByTestId('readability-check-row')).toHaveCount(0);
    await saveProof(page, testInfo, 'dt203-ai-agent-loop-open.png');

    const before = await nodeBoxes(page);
    expect(before.length).toBeGreaterThanOrEqual(8);

    await input.fill(EDITED);
    await expect(page.locator('.react-flow__node', { hasText: 'Finish' })).toBeVisible();
    await expect(page.locator('.react-flow__node', { hasText: /^Done$/ })).toHaveCount(0);
    await expect(input).toHaveValue(EDITED);
    await expect(page.getByTestId('design-check-status')).toHaveText('Matches your steps');
    await expect(page.getByTestId('readability-check-status')).toHaveText('Readable: no overlaps');
    await page.waitForTimeout(350);

    const after = await nodeBoxes(page);
    const beforeByText = new Map(before.map(box => [box.text, box]));
    for (const box of after) {
      if (box.text.includes('Finish')) continue;
      const previous = beforeByText.get(box.text);
      expect(previous, box.text).toBeTruthy();
      expect(Math.abs(box.x - previous!.x)).toBeLessThan(8);
      expect(Math.abs(box.y - previous!.y)).toBeLessThan(8);
    }
    await saveProof(page, testInfo, 'dt203-ai-agent-loop-edited.png');

    await page.keyboard.press('Control+z');
    await expect(page.locator('.react-flow__node', { hasText: 'Done' })).toBeVisible();
    await expect(page.locator('.react-flow__node', { hasText: 'Finish' })).toHaveCount(0);
    await expect(input).toHaveValue(STEPS);
    await expect(page.getByTestId('design-check-status')).toHaveText('Matches your steps');
    await saveProof(page, testInfo, 'dt203-ai-agent-loop-after-undo.png');

    expect(readFileSync(LINEAR_FIXTURE_PATH, 'utf8')).toBe(sealedLinear);
    expect(readFileSync(DECISION_FIXTURE_PATH, 'utf8')).toBe(sealedDecision);
    expect(readFileSync(LOOP_FIXTURE_PATH, 'utf8')).toBe(sealedLoop);
    expect(skillRuns).toEqual([]);
    expect(cloud).toEqual([]);
  });
});
