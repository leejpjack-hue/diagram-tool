import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { createBoard } from '../src/utils/localMcpBoards';
import { seedTypeStepsForSkillBoard } from '../src/parser/boardToPlainSteps';
import { flowStepList, type FlowStep } from '../src/parser/flowToPlainSteps';
import { parseDiagram } from '../src/parser/parser';
import type { FlowNode } from '../src/store/types';
import { testTimeout } from './testTimeout';

// #156 — a human walks a Home board for someone else. Same local walk,
// focused on the current step, with typable source one click away.
const SHOTS = '/opt/cursor/artifacts';
const CLOUD_HOST = /teqcon|supabase\.co|diagram-tool\.com/i;
const TYPED = 'Ask a question\nthen Draft an answer\nthen Send the reply';

const spike = JSON.parse(readFileSync(new URL('../fixtures/type-to-flow/spike-output.json', import.meta.url), 'utf8')) as {
  flow: { title: string };
  mermaid: string;
};

const skillParsed = parseDiagram(spike.mermaid);
const skillSteps: FlowStep[] = flowStepList(skillParsed);

function skillStepLabel(step: FlowStep): string {
  const node = skillParsed.nodes.find(candidate => candidate.id === step.id);
  if (!node || node.type !== 'flow') return step.id;
  const flow = node as FlowNode;
  return (flow.properties.label || flow.name || flow.id).trim() || flow.id;
}

function authorSkillBoard(): string {
  const dir = mkdtempSync(join(tmpdir(), 'diagram-tool-focused-walk-'));
  const created = createBoard({
    title: spike.flow.title,
    mode: 'flow',
    source: spike.mermaid,
  }, dir);
  return join(dir, created.filename);
}

async function openHome(page: Page) {
  await page.goto('/app/');
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
}

async function expectObviousStep(page: Page, label: string) {
  const current = page.locator('.walk-through-node-current');
  await expect(current).toHaveCount(1);
  await expect(current).toContainText(label);
  await expect(current).toHaveAttribute('data-walk-current', 'true');
  await expect(current).toHaveCSS('opacity', '1');
  await expect(current).toHaveCSS('outline-width', '4px');
  await expect(current).toHaveAttribute('style', /8px/);
  const other = page.locator('.react-flow__node:not(.walk-through-node-current)');
  await expect(other.first()).not.toHaveCSS('opacity', '1');
}

test.use({ viewport: { width: 1440, height: 900 } });

test.describe('focused walk for a watcher', () => {
  test.describe.configure({ timeout: testTimeout(90_000) });

  test.beforeEach(async ({ page }) => {
    await page.route(/^https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, route => route.abort());
  });

  test('keyboard walks a typed Home board and the source is one click away', async ({ page }) => {
    const cloud: string[] = [];
    page.on('request', request => {
      if (CLOUD_HOST.test(request.url())) cloud.push(request.url());
    });

    await openHome(page);
    await page.getByRole('button', { name: 'Create new' }).click();
    await page.getByRole('button', { name: 'Blank Workflow Open a clean DSL canvas.' }).click();
    await expect(page.getByText('title: Untitled Workflow')).toBeVisible();

    await page.getByTestId('toggle-type-steps').click();
    const input = page.getByTestId('type-steps-input');
    await input.fill(TYPED);
    await page.getByTestId('build-steps').click();
    await expect(page.getByTestId('toast-item').filter({ hasText: 'Built 3 steps' })).toBeVisible();

    await page.getByTestId('walk-through').click();
    await expect(page.getByTestId('focused-walk')).toBeVisible();
    const caption = page.getByTestId('walk-through-caption');
    await expect(caption).toContainText('Step 1 of 3');
    await expect(caption).toContainText('Ask a question');
    await expectObviousStep(page, 'Ask a question');

    const editor = page.getByTestId('editor-panel');
    await expect(editor).toHaveAttribute('data-walk-source', 'closed');
    await expect(input).toBeHidden();
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: join(SHOTS, 'focused-walk-step-1.png') });

    await page.keyboard.press('ArrowRight');
    await expect(caption).toContainText('Step 2 of 3');
    await expect(caption).toContainText('Draft an answer');
    await expectObviousStep(page, 'Draft an answer');
    await page.screenshot({ path: join(SHOTS, 'focused-walk-step-2.png') });

    await page.keyboard.press('ArrowLeft');
    await expect(caption).toContainText('Step 1 of 3');
    await expectObviousStep(page, 'Ask a question');

    await page.getByTestId('walk-source-toggle').click();
    await expect(editor).toHaveAttribute('data-walk-source', 'open');
    await expect(input).toBeVisible();
    await expect(input).toHaveValue(TYPED);
    await input.focus();
    await page.keyboard.press('ArrowRight');
    await expect(caption).toContainText('Step 1 of 3');
    await page.screenshot({ path: join(SHOTS, 'focused-walk-source.png') });

    await page.getByTestId('walk-source-toggle').click();
    await expect(input).toBeHidden();
    await page.keyboard.press('ArrowRight');
    await expect(caption).toContainText('Step 2 of 3');

    await page.keyboard.press('Escape');
    await expect(page.getByTestId('walk-through-overlay')).toHaveCount(0);
    await expect(page.getByTestId('focused-walk')).toHaveCount(0);
    await expect(input).toBeVisible();
    await expect(input).toHaveValue(TYPED);
    await expect(page.getByRole('button', { name: /^Pin\b/i })).toHaveCount(0);
    await expect(page.getByText('Pin chrome')).toHaveCount(0);
    expect(cloud).toEqual([]);
  });

  test('keyboard walks a skill-authored Home board without pin chrome', async ({ page }) => {
    const source = seedTypeStepsForSkillBoard('flow', spike.mermaid, true);
    if (!source) throw new Error('skill board did not seed Type steps');
    const cloud: string[] = [];
    page.on('request', request => {
      if (CLOUD_HOST.test(request.url())) cloud.push(request.url());
    });

    await openHome(page);
    await page.getByTestId('dashboard-import-file').setInputFiles(authorSkillBoard());
    const card = page.locator('article').filter({
      has: page.getByRole('heading', { name: spike.flow.title, exact: true }),
    });
    await expect(card.getByTestId('skill-authored-mark')).toHaveText('Written by a skill, editable as text');
    await card.getByRole('heading', { name: spike.flow.title, exact: true }).click();

    const input = page.getByTestId('type-steps-input');
    await expect(input).toBeVisible();
    await expect(input).toHaveValue(source);

    await page.getByTestId('walk-through').click();
    await expect(page.getByTestId('focused-walk')).toBeVisible();
    const caption = page.getByTestId('walk-through-caption');
    await expect(caption).toContainText(`Step 1 of ${skillSteps.length}`);
    await expect(caption).toContainText(skillStepLabel(skillSteps[0]));
    await expect(input).toBeHidden();
    await expectObviousStep(page, skillStepLabel(skillSteps[0]));

    await page.keyboard.press('ArrowRight');
    await expect(caption).toContainText(`Step 2 of ${skillSteps.length}`);
    await expect(caption).toContainText(skillStepLabel(skillSteps[1]));
    await expectObviousStep(page, skillStepLabel(skillSteps[1]));

    await page.getByTestId('walk-source-toggle').click();
    await expect(input).toBeVisible();
    await expect(input).toHaveValue(source);

    await page.keyboard.press('Escape');
    await expect(page.getByTestId('walk-through-overlay')).toHaveCount(0);
    await expect(input).toBeVisible();
    await expect(input).toHaveValue(source);
    await expect(page.getByRole('button', { name: /^Pin\b/i })).toHaveCount(0);
    await expect(page.getByText('Pin chrome')).toHaveCount(0);
    expect(cloud).toEqual([]);
  });
});
