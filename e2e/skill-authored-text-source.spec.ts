import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { createBoard } from '../src/utils/localMcpBoards';
import { seedTypeStepsForSkillBoard, stepsMatchingBoard } from '../src/parser/boardToPlainSteps';
import { parseDiagram } from '../src/parser/parser';
import type { FlowNode } from '../src/store/types';
import { testTimeout } from './testTimeout';

// #155 — after the shipped walk, one canvas tweak updates the typable steps,
// and editing those steps updates the canvas. Same skill fixture as #154.
const spike = JSON.parse(readFileSync(new URL('../fixtures/type-to-flow/spike-output.json', import.meta.url), 'utf8')) as {
  flow: { title: string };
  mermaid: string;
};
const SOURCE = spike.mermaid;
const TITLE = spike.flow.title;
const OLD_LABEL = 'Parse steps into ordered lines';
const CANVAS_LABEL = 'Read the ordered lines';
const TYPED_LABEL = 'Read each ordered line';
const CLOUD_HOST = /teqcon|supabase\.co|diagram-tool\.com/i;
const SHOTS = '/opt/cursor/artifacts';

const parsed = parseDiagram(SOURCE);
const textSource = seedTypeStepsForSkillBoard('flow', SOURCE, true);
const labelNode = parsed.nodes.find(candidate => {
  if (candidate.type !== 'flow') return false;
  return (candidate as FlowNode).properties.label === OLD_LABEL;
});

function authorBoardFile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'diagram-tool-skill-text-'));
  const created = createBoard({ title: TITLE, mode: 'flow', source: SOURCE }, dir);
  return join(dir, created.filename);
}

async function openHome(page: Page) {
  await page.goto('/app/');
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
}

async function editorSource(page: Page): Promise<string> {
  return page.evaluate(() => {
    const monaco = (window as unknown as {
      monaco?: { editor?: { getEditors?: () => { getValue: () => string }[] } };
    }).monaco;
    return monaco?.editor?.getEditors?.()?.[0]?.getValue() ?? '';
  });
}

test.use({ viewport: { width: 1440, height: 900 } });

test.describe('skill-authored text stays the source after a walk', () => {
  test.describe.configure({ timeout: testTimeout(90_000) });

  test.beforeEach(async ({ page }) => {
    await page.route(/^https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, route => route.abort());
  });

  test('a canvas rename updates the typed steps, then a text edit updates the canvas', async ({ page }) => {
    if (!textSource || !labelNode) throw new Error('skill board did not seed Type steps');
    const cloud: string[] = [];
    page.on('request', request => {
      if (CLOUD_HOST.test(request.url())) cloud.push(request.url());
    });

    const path = authorBoardFile();
    await openHome(page);
    await page.getByTestId('dashboard-import-file').setInputFiles(path);

    const card = page.locator('article').filter({
      has: page.getByRole('heading', { name: TITLE, exact: true }),
    });
    await expect(card.getByTestId('skill-authored-mark')).toHaveText('Written by a skill, editable as text');
    await card.getByRole('heading', { name: TITLE, exact: true }).click();

    const input = page.getByTestId('type-steps-input');
    await expect(input).toBeVisible();
    await expect(input).toHaveValue(textSource);
    await expect(page.locator('.react-flow__node')).toHaveCount(parsed.nodes.length);

    await page.getByTestId('walk-through').click();
    await expect(page.getByTestId('walk-through-caption')).toContainText('Step 1 of');
    await page.getByTestId('walk-through-next').click();
    await expect(page.getByTestId('walk-through-caption')).toContainText(OLD_LABEL);
    await page.getByTestId('walk-through-exit').click();
    await expect(page.getByTestId('walk-through-overlay')).toHaveCount(0);
    await expect(input).toHaveValue(textSource);

    await page.getByTestId('fit-to-screen').click();
    await page.waitForTimeout(450);

    const node = page.getByTestId(`rf__node-${labelNode.id}`);
    await node.scrollIntoViewIfNeeded();
    // A zero drag threshold treats a pointer-down as a drag. The first press can
    // snap the node and replace it, which drops the selection. Enter selects
    // the focused shape without moving it, then F2 renames on the canvas.
    await node.focus();
    await page.keyboard.press('Enter');
    await expect(node).toHaveClass(/selected/);
    await page.keyboard.press('F2');
    const rename = page.getByTestId('canvas-rename-input');
    await expect(rename).toBeVisible();
    await rename.fill(CANVAS_LABEL);
    await rename.press('Enter');

    await expect(node).toContainText(CANVAS_LABEL);
    await expect.poll(async () => input.inputValue()).toContain(CANVAS_LABEL);
    const afterCanvas = await input.inputValue();
    expect(afterCanvas).not.toContain(OLD_LABEL);
    const sourceAfterCanvas = await editorSource(page);
    expect(stepsMatchingBoard(sourceAfterCanvas)).toBe(afterCanvas);
    const beforeLines = textSource.split('\n');
    const afterLines = afterCanvas.split('\n');
    expect(afterLines).toHaveLength(beforeLines.length);
    expect(beforeLines.filter((line, index) => line !== afterLines[index])).toEqual([OLD_LABEL]);

    mkdirSync(SHOTS, { recursive: true });
    await input.evaluate(el => { el.scrollTop = 0; });
    await input.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(SHOTS, 'skill-text-after-canvas-tweak.png') });

    const typed = afterCanvas.replace(CANVAS_LABEL, TYPED_LABEL);
    await input.fill(typed);
    await expect(input).toHaveValue(typed);
    const updated = page.locator('.react-flow__node', { hasText: TYPED_LABEL });
    await expect(updated).toBeVisible();
    await expect(page.locator('.react-flow__node', { hasText: CANVAS_LABEL })).toHaveCount(0);
    await expect(page.locator('.react-flow__node', { hasText: OLD_LABEL })).toHaveCount(0);
    await expect(page.locator('.react-flow__node', { hasText: 'Receive plain-text workflow from user' })).toBeVisible();
    await expect(page.locator('.react-flow__node', { hasText: 'If a line is a decision?' })).toBeVisible();
    await expect(input).toHaveValue(typed);
    expect(stepsMatchingBoard(await editorSource(page))).toBe(typed);
    await input.evaluate(el => { el.scrollTop = 0; });
    await updated.scrollIntoViewIfNeeded();

    await page.screenshot({ path: join(SHOTS, 'skill-text-after-text-edit.png') });

    const settled = await editorSource(page);
    const withExtra = `${typed}\nExtra step`;
    await input.fill(withExtra);
    await page.waitForTimeout(300);
    expect(await editorSource(page)).toBe(settled);
    await expect(input).toHaveValue(withExtra);
    await expect(page.locator('.react-flow__node')).toHaveCount(parsed.nodes.length);
    await expect(page.locator('.react-flow__node', { hasText: 'Extra step' })).toHaveCount(0);

    await expect(page.getByRole('button', { name: /^Pin\b/i })).toHaveCount(0);
    await expect(page.getByText('Pin chrome')).toHaveCount(0);
    expect(cloud).toEqual([]);
  });
});
