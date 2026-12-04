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

// #154 — the shipped Walk through controls on a skill-authored Home board.
// The source is the type-to-flow skill's Mermaid, stored by local MCP create_board.
const spike = JSON.parse(readFileSync(new URL('../fixtures/type-to-flow/spike-output.json', import.meta.url), 'utf8')) as {
  flow: { title: string };
  mermaid: string;
};
const SOURCE = spike.mermaid;
const TITLE = spike.flow.title;
const CLOUD_HOST = /teqcon|supabase\.co|diagram-tool\.com/i;
const SHOTS = '/opt/cursor/artifacts';

const parsed = parseDiagram(SOURCE);
const walkSteps: FlowStep[] = flowStepList(parsed);
const sourceLines = walkSteps.map(step => step.line);
const textSource = seedTypeStepsForSkillBoard('flow', SOURCE, true);

function stepLabel(step: FlowStep): string {
  const node = parsed.nodes.find(candidate => candidate.id === step.id);
  if (!node || node.type !== 'flow') return step.id;
  const flow = node as FlowNode;
  return (flow.properties.label || flow.name || flow.id).trim() || flow.id;
}

function authorBoardFile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'diagram-tool-skill-walk-'));
  const created = createBoard({ title: TITLE, mode: 'flow', source: SOURCE }, dir);
  return join(dir, created.filename);
}

async function openHome(page: Page) {
  await page.goto('/app/');
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
}

test.use({ video: 'on', viewport: { width: 1440, height: 900 } });

test.describe('skill-authored Home board walk', () => {
  test.describe.configure({ timeout: testTimeout(90_000) });

  test.beforeEach(async ({ page }) => {
    await page.route(/^https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, route => route.abort());
  });

  test('shipped walk controls step a skill-authored board and highlights match the text', async ({ page }) => {
    if (!textSource) throw new Error('skill board did not seed Type steps');
    expect(textSource.split('\n')).toEqual(sourceLines);
    for (let index = 0; index < walkSteps.length; index += 1) {
      expect(sourceLines[index]).toContain(stepLabel(walkSteps[index]));
    }

    const cloud: string[] = [];
    page.on('request', request => {
      if (CLOUD_HOST.test(request.url())) cloud.push(request.url());
    });

    const path = authorBoardFile();
    const file = JSON.parse(readFileSync(path, 'utf8')) as { board: { skillAuthored?: boolean } };
    expect(file.board.skillAuthored).toBe(true);

    await openHome(page);
    await page.getByTestId('dashboard-import-file').setInputFiles(path);

    const card = page.locator('article').filter({
      has: page.getByRole('heading', { name: TITLE, exact: true }),
    });
    await expect(card.getByTestId('skill-authored-mark')).toHaveText('Written by a skill, editable as text');
    mkdirSync(SHOTS, { recursive: true });
    await card.screenshot({ path: join(SHOTS, 'skill-walk-home-card.png') });

    await card.getByRole('heading', { name: TITLE, exact: true }).click();
    const input = page.getByTestId('type-steps-input');
    await expect(input).toBeVisible();
    await expect(input).toHaveValue(textSource);
    await expect(page.locator('.react-flow__node')).toHaveCount(parsed.nodes.length);

    const walk = page.getByTestId('walk-through');
    await expect(walk).toBeEnabled();
    await walk.click();

    const caption = page.getByTestId('walk-through-caption');
    const shots = new Set([0, 2, walkSteps.length - 1]);

    for (let index = 0; index < walkSteps.length; index += 1) {
      if (index > 0) await page.getByTestId('walk-through-next').click();
      const step = walkSteps[index];
      const label = stepLabel(step);
      await expect(caption).toContainText(`Step ${index + 1} of ${walkSteps.length}`);
      await expect(caption).toContainText(label);
      expect(sourceLines[index]).toContain(label);

      const current = page.getByTestId(`rf__node-${step.id}`);
      await expect(current).toContainText(label);
      await expect(current).toHaveCSS('opacity', '1');

      const other = walkSteps.find(candidate => candidate.id !== step.id);
      if (other) {
        await expect(page.getByTestId(`rf__node-${other.id}`)).not.toHaveCSS('opacity', '1');
      }
      if (shots.has(index)) {
        await page.screenshot({ path: join(SHOTS, `skill-walk-step-${index + 1}.png`) });
      }
    }

    await expect(page.getByTestId('walk-through-next')).toBeDisabled();
    await page.getByTestId('walk-through-prev').click();
    const previous = walkSteps[walkSteps.length - 2];
    await expect(caption).toContainText(`Step ${walkSteps.length - 1} of ${walkSteps.length}`);
    await expect(caption).toContainText(stepLabel(previous));
    await expect(page.getByTestId(`rf__node-${previous.id}`)).toHaveCSS('opacity', '1');

    await page.getByTestId('walk-through-exit').click();
    await expect(page.getByTestId('walk-through-overlay')).toHaveCount(0);
    await expect(input).toHaveValue(textSource);
    await expect(page.getByRole('button', { name: /^Pin\b/i })).toHaveCount(0);
    await expect(page.getByText('Pin chrome')).toHaveCount(0);
    expect(cloud).toEqual([]);

    const video = page.video();
    await page.close();
    if (video) await video.saveAs(join(SHOTS, 'skill-authored-walk.webm'));
  });
});
