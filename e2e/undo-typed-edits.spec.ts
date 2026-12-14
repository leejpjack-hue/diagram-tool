import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { testTimeout } from './testTimeout';

// DT-157: typed edits can be undone as text. Undo and redo must keep the
// typed-steps textarea, the DSL source, and the canvas on the same state.
// Proof screenshots go to DT157_PROOF_DIR when that variable is set; otherwise
// they land in this test's own Playwright output directory.
const PROOF_DIR = process.env.DT157_PROOF_DIR;
const THREE_STEPS = 'Collect request\nReview request\nSend reply';
const FOUR_STEPS = `${THREE_STEPS}\nFlag for review`;

const ARCH_DSL = `diagram: architecture
title: Undo Canvas
service Gateway {
  at: 40, 100
  connects: API
}
service API {
  at: 320, 100
}`;

test.describe('Typed edits can be undone as text', () => {
  test.describe.configure({ timeout: testTimeout(90_000) });

  test('undo and redo a typed steps edit across textarea, source, and canvas', async ({ page }) => {
    await openBlankFlow(page);
    const input = page.getByTestId('type-steps-input');

    await input.fill(THREE_STEPS);
    await expectNodes(page, 3);
    // Past the typed-commit coalesce window, so the next typed edit is its
    // own undo step rather than merging with the first.
    await page.waitForTimeout(1200);

    await input.fill(FOUR_STEPS);
    await expect(page.locator('.react-flow__node', { hasText: 'Flag for review' })).toBeVisible();
    await expect(page.getByTestId('type-steps-input')).toHaveValue(FOUR_STEPS);
    expect(await editorSource(page)).toContain('Flag for review');
    await proofScreenshot(page, 'dt-157-typed-before-undo.png');

    await page.keyboard.press('Control+z');
    await expectNodes(page, 3);
    await expect(page.locator('.react-flow__node', { hasText: 'Flag for review' })).toHaveCount(0);
    await expect(page.getByTestId('type-steps-input')).toHaveValue(THREE_STEPS);
    expect(await editorSource(page)).not.toContain('Flag for review');
    expect(await editorSource(page)).toContain('Review request');
    await proofScreenshot(page, 'dt-157-typed-after-undo.png');

    await page.keyboard.press('Control+Shift+z');
    await expectNodes(page, 4);
    await expect(page.locator('.react-flow__node', { hasText: 'Flag for review' })).toBeVisible();
    await expect(page.getByTestId('type-steps-input')).toHaveValue(FOUR_STEPS);
    expect(await editorSource(page)).toContain('Flag for review');
    await proofScreenshot(page, 'dt-157-typed-after-redo.png');
  });

  test('a burst of typed edits inside the coalesce window is one undo step', async ({ page }) => {
    await openBlankFlow(page);
    const input = page.getByTestId('type-steps-input');

    await input.fill('Collect request');
    await expectNodes(page, 1);
    await input.fill('Collect request\nReview request');
    await expectNodes(page, 2);

    await page.keyboard.press('Control+z');
    await expectNodes(page, 0);
    await expect(page.getByTestId('type-steps-input')).toHaveValue('');
  });

  test('undo and redo a canvas tweak that updated the text', async ({ page }) => {
    await page.goto('/app/');
    await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
    await page.getByRole('button', { name: 'Create new' }).click();
    await page.getByRole('button', { name: 'Blank Architecture Open a clean DSL canvas.' }).click();
    await setEditorDsl(page, ARCH_DSL);
    await page.getByTestId('fit-to-screen').click();
    await page.waitForTimeout(450);

    const node = page.getByTestId('rf__node-gateway');
    await expect(node).toBeVisible();
    const before = await editorSource(page);
    const beforeBox = await node.boundingBox();
    expect(beforeBox).toBeTruthy();

    // Grab the card body, inset from the side connection handles.
    const x = beforeBox!.x + beforeBox!.width * 0.55;
    const y = beforeBox!.y + beforeBox!.height * 0.45;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 200, y + 150, { steps: 20 });
    await page.mouse.up();
    await expect.poll(async () => editorSource(page), { timeout: 10_000 }).not.toBe(before);
    const dragged = await editorSource(page);
    await proofScreenshot(page, 'dt-157-canvas-after-drag.png');

    await page.keyboard.press('Control+z');
    await expect.poll(async () => editorSource(page), { timeout: 10_000 }).toBe(before);
    await expect.poll(async() => {
      const box = await node.boundingBox();
      return box && Math.abs(box.x - beforeBox!.x) < 6 && Math.abs(box.y - beforeBox!.y) < 6;
    }, { timeout: 10_000 }).toBe(true);
    await proofScreenshot(page, 'dt-157-canvas-after-undo.png');

    await page.keyboard.press('Control+Shift+z');
    await expect.poll(async () => editorSource(page), { timeout: 10_000 }).toBe(dragged);
    await proofScreenshot(page, 'dt-157-canvas-after-redo.png');
  });

  test('undoing a flow canvas tweak keeps the typed steps box in step', async ({ page }) => {
    await openBlankFlow(page);
    const input = page.getByTestId('type-steps-input');
    await input.fill(THREE_STEPS);
    await expectNodes(page, 3);
    await page.waitForTimeout(1200);

    const node = page.locator('.react-flow__node', { hasText: 'Review request' }).first();
    const box = await node.boundingBox();
    expect(box).toBeTruthy();
    await page.mouse.move(box!.x + box!.width * 0.6, box!.y + box!.height * 0.5);
    await page.mouse.down();
    await page.mouse.move(box!.x + box!.width * 0.6 + 180, box!.y + box!.height * 0.5 + 120, { steps: 20 });
    await page.mouse.up();
    await expect
      .poll(async () => editorSource(page), { timeout: 10_000 })
      .toMatch(/at:|position/);
    const dragged = await editorSource(page);

    await page.keyboard.press('Control+z');
    await expectNodes(page, 3);
    await expect(page.locator('.react-flow__node', { hasText: 'Review request' })).toBeVisible();
    await expect(page.getByTestId('type-steps-input')).toHaveValue(THREE_STEPS);
    await expect
      .poll(async () => editorSource(page), { timeout: 10_000 })
      .not.toBe(dragged);
  });
});

async function proofScreenshot(page: Page, name: string) {
  if (PROOF_DIR) {
    mkdirSync(PROOF_DIR, { recursive: true });
    await page.screenshot({ path: join(PROOF_DIR, name) });
    return;
  }
  await page.screenshot({ path: test.info().outputPath(name) });
}

async function openBlankFlow(page: Page) {
  await page.goto('/app/');
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
  const blank = page.getByTestId('home-blank-flow');
  await blank.click();
  const input = page.getByTestId('type-steps-input');
  await expect(input).toBeFocused();
  await expect(page.locator('.react-flow')).toBeVisible();
  return input;
}

async function expectNodes(page: Page, count: number) {
  await expect(page.locator('.react-flow__node')).toHaveCount(count);
}

async function editorSource(page: Page): Promise<string> {
  return page.evaluate(() => {
    const monaco = (window as unknown as {
      monaco?: { editor?: { getEditors?: () => { getValue: () => string }[] } };
    }).monaco;
    return monaco?.editor?.getEditors?.()?.[0]?.getValue() ?? '';
  });
}

async function setEditorDsl(page: Page, dsl: string) {
  await page.waitForFunction(() => {
    const monaco = (window as unknown as { monaco?: { editor?: { getEditors?: () => unknown[] }[] } }).monaco;
    return Boolean(monaco?.editor?.getEditors?.()?.length);
  });
  await page.waitForFunction(() => typeof (window as unknown as { __setDiagramDsl?: unknown }).__setDiagramDsl === 'function');
  await page.evaluate(value => {
    (window as unknown as { __setDiagramDsl: (text: string) => void }).__setDiagramDsl(value);
  }, dsl);
}
