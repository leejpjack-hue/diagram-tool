import { testTimeout } from './testTimeout';
import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { HARNESSMM_CARD_DSL } from './fixtures/cardSampleDsl';

const LEGACY_SKILL_FLOW = `diagram: flow
title: Skill Authored Flow
Draft -> Send
node Draft { label: Draft reply }
node Send { label: Send reply }`;

const SKILL_BOARD_FILE = {
  version: '3.0',
  kind: 'board',
  exportedAt: '2026-08-01T00:00:00.000Z',
  board: {
    title: 'Skill Authored Flow',
    mode: 'flow',
    dslText: LEGACY_SKILL_FLOW,
    source: { kind: 'dsl', text: LEGACY_SKILL_FLOW },
    skillAuthored: true,
    nodes: [],
    edges: [],
    frames: [],
    comments: [],
  },
};

async function openBlankWorkflow(page: Page) {
  await page.goto('/app/');
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
  await page.getByRole('button', { name: 'Create new' }).click();
  await page.getByRole('button', { name: 'Blank Workflow Open a clean DSL canvas.' }).click();
  await expect(page.getByText('title: Untitled Workflow')).toBeVisible();
}

async function waitForEditor(page: Page) {
  await page.waitForFunction(() => {
    const monaco = (window as unknown as { monaco?: { editor?: { getEditors?: () => unknown[] } } }).monaco;
    return Boolean(monaco?.editor?.getEditors?.()?.length);
  });
}

/** Real clipboard paste into the Monaco source editor — the path a pasted AI reply takes. */
async function pasteIntoSourceEditor(page: Page, text: string) {
  await waitForEditor(page);
  await page.evaluate(async value => {
    await navigator.clipboard.writeText(value);
  }, text);
  const lines = page.locator('.monaco-editor .view-lines').first();
  await lines.click();
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Control+V');
}

/** Human path: typing (insertText is a typed edit, not a paste). */
async function typeIntoSourceEditor(page: Page, text: string) {
  await waitForEditor(page);
  const lines = page.locator('.monaco-editor .view-lines').first();
  await lines.click();
  await page.keyboard.press('Control+A');
  await page.keyboard.insertText(text);
}

test.describe('DT-STYLE-02 Card flow style', () => {
  test.describe.configure({ timeout: testTimeout(180_000) });
  test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

  test.beforeEach(async ({ page }) => {
    // Deterministic rendering for the picture gate: no external fonts.
    await page.route(/^https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, route => route.abort());
    // Portrait canvas so the Card poster fits at ~1:1 scale.
    await page.setViewportSize({ width: 2240, height: 1680 });
  });

  test('a flow a person types stays Clean, and a chosen style is not overridden', async ({ page }) => {
    await openBlankWorkflow(page);
    await typeIntoSourceEditor(page, HARNESSMM_CARD_DSL);
    await expect(page.locator('[data-icon-style]')).toHaveAttribute('data-icon-style', 'clean');

    // A style picked in the menu is pinned: pasting the same AI reply again
    // keeps the choice instead of flipping to Card.
    await page.getByTestId('icon-style-picker').click();
    await page.getByTestId('icon-style-option-line').click();
    await expect(page.locator('[data-icon-style]')).toHaveAttribute('data-icon-style', 'line');
    await pasteIntoSourceEditor(page, HARNESSMM_CARD_DSL);
    await expect(page.locator('[data-icon-style]')).toHaveAttribute('data-icon-style', 'line');
  });

  test('a pasted AI reply on a fresh board that has saved no style takes Card; an old file with no style stays Clean', async ({ page }) => {
    // Reopen the first test's card board later? Covered here via a board file:
    // an imported old flow file with no iconStyle opens Clean.
    const dir = '/tmp/opencode/card-style-spec';
    mkdirSync(dir, { recursive: true });
    const legacyPath = `${dir}/legacy-flow.json`;
    writeFileSync(legacyPath, JSON.stringify({
      version: '3.0',
      kind: 'board',
      exportedAt: '2026-08-01T00:00:00.000Z',
      board: {
        title: 'Legacy No Style Flow',
        mode: 'flow',
        dslText: 'diagram: flow\ntitle: Legacy\nA -> B',
        source: { kind: 'dsl', text: 'diagram: flow\ntitle: Legacy\nA -> B' },
        nodes: [],
        edges: [],
        frames: [],
        comments: [],
      },
    }));

    await page.goto('/app/');
    await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByTestId('dashboard-import').click(),
    ]);
    await chooser.setFiles(legacyPath);
    await expect(page.getByText(/Imported “Legacy No Style Flow”/)).toBeVisible();
    await page.getByRole('heading', { name: 'Legacy No Style Flow' }).first().click();
    await expect(page.locator('[data-icon-style]')).toHaveAttribute('data-icon-style', 'clean');

    // Pasting an AI reply into that board takes Card (no style chosen yet).
    await pasteIntoSourceEditor(page, HARNESSMM_CARD_DSL);
    await expect(page.locator('[data-icon-style]')).toHaveAttribute('data-icon-style', 'card');
  });

  test('a skill-authored or local MCP flow with no saved style opens in Card', async ({ page }) => {
    const dir = '/tmp/opencode/card-style-spec';
    mkdirSync(dir, { recursive: true });
    const skillPath = `${dir}/skill-flow.json`;
    writeFileSync(skillPath, JSON.stringify(SKILL_BOARD_FILE));

    await page.goto('/app/');
    await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByTestId('dashboard-import').click(),
    ]);
    await chooser.setFiles(skillPath);
    await expect(page.getByText(/Imported “Skill Authored Flow”/)).toBeVisible();
    await page.getByRole('heading', { name: 'Skill Authored Flow' }).first().click();
    await expect(page.locator('[data-icon-style]')).toHaveAttribute('data-icon-style', 'card');
  });

  test('Run type-to-flow builds the flow in Card', async ({ page }) => {
    await page.route('**/api/skills/type-to-flow/run', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          flow: {
            title: 'Card Skill Run',
            nodes: [
              { id: 'n1', kind: 'start', label: 'Receive request' },
              { id: 'n2', kind: 'step', label: 'Draft reply' },
              { id: 'n3', kind: 'end', label: 'Send' },
            ],
            edges: [
              { from: 'n1', to: 'n2' },
              { from: 'n2', to: 'n3' },
            ],
          },
          mermaid: 'flowchart TD\nn1[Receive request] --> n2[Draft reply] --> n3[Send]',
          warnings: [],
        }),
      });
    });

    await page.goto('/app/');
    await page.getByRole('button', { name: 'Create new' }).click();
    await page.getByRole('button', { name: 'Blank Workflow Open a clean DSL canvas.' }).click();
    await page.getByTestId('toggle-type-steps').click();
    await page.getByTestId('type-steps-input').fill('Receive request\nDraft reply\nSend');
    await page.getByTestId('run-type-to-flow').click();
    await expect(page.locator('.react-flow__node')).toHaveCount(3, { timeout: 20_000 });
    await expect(page.locator('[data-icon-style]')).toHaveAttribute('data-icon-style', 'card');
  });

  test('the Flow style picker lists Card beside the other four styles', async ({ page }) => {
    await openBlankWorkflow(page);
    await expect(page.getByTestId('flow-style-legend')).toHaveCount(1);
    await page.getByTestId('icon-style-picker').click();
    await page.getByTestId('icon-style-option-line').click();
    await expect(page.locator('[data-icon-style]')).toHaveAttribute('data-icon-style', 'line');
    await expect(page.getByTestId('flow-style-legend')).toHaveCount(1);
    await page.getByTestId('icon-style-picker').click();
    const menu = page.getByTestId('icon-style-menu');
    await expect(menu).toBeVisible();
    for (const id of ['clean', 'line', 'bold', 'blueprint', 'card']) {
      await expect(menu.getByTestId(`icon-style-option-${id}`)).toBeVisible();
    }
    await page.keyboard.press('Escape');

    // Architecture and Sequence pickers do not offer Card.
    await page.evaluate(() => {
      const hook = (window as unknown as { __setDiagramDsl?: (text: string) => void }).__setDiagramDsl;
      hook?.('diagram: architecture\ntitle: Arch\nservice A { }\nservice B { }\nA: S -> B: S');
    });
    await page.getByTestId('icon-style-picker').click();
    const archMenu = page.getByTestId('icon-style-menu');
    await expect(archMenu.getByTestId('icon-style-option-clean')).toBeVisible();
    await expect(archMenu.getByTestId('icon-style-option-card')).toHaveCount(0);
  });
});
