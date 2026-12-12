import { testTimeout } from './testTimeout';
import { expect, test, type Page } from '@playwright/test';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';
import { compareCardPicture, SIGNED_SAMPLE_SHA256, signedSampleHash } from '../src/utils/cardPictureGate';
import { HARNESSMM_CARD_DSL } from './fixtures/cardSampleDsl';

const PROOF_DIR = '/tmp/diagram-tool-175-run/proof';
const SAMPLE_CARD = new URL('./fixtures/card-crop.png', import.meta.url).pathname;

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

async function canvasEdges(page: Page) {
  return page.evaluate(() => {
    const labels = Array.from(document.querySelectorAll('.react-flow__edge-text, [data-testid="loop-edge-vertical-label"]'))
      .map(el => el.textContent?.trim() ?? '');
    const edges = Array.from(document.querySelectorAll('.react-flow__edge')).map(edge => ({
      id: edge.getAttribute('data-id') ?? '',
      stroke: getComputedStyle(edge.querySelector('.react-flow__edge-path') ?? edge).stroke,
    }));
    return { labels, edges };
  });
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

  test('a pasted AI reply renders the HarnessMM sample card element for element', async ({ page }) => {
    await openBlankWorkflow(page);
    await pasteIntoSourceEditor(page, HARNESSMM_CARD_DSL);

    // The pasted flow takes Card, not Clean.
    await expect(page.locator('[data-icon-style]')).toHaveAttribute('data-icon-style', 'card');
    await expect(page.locator('[data-role-chip]')).toHaveCount(0);
    await expect(page.getByTestId('flow-style-legend')).toHaveCount(0);

    // ---- Frame, no grid lines ----
    const frame = page.locator('[data-card-frame]');
    await expect(frame).toHaveCount(1);
    await expect(frame).toHaveCSS('background-color', 'rgb(239, 238, 232)');
    await expect(frame).toHaveCSS('border-radius', '32px');
    await expect(page.locator('.react-flow').first()).toHaveCSS('background-color', 'rgb(251, 252, 249)');
    await expect(page.locator('.react-flow__background')).toHaveCount(0);

    // ---- Columns, titles and subtitles ----
    const heads = page.locator('[data-card-node="columnhead"]');
    await expect(heads).toHaveCount(2);
    await expect(heads.nth(0)).toContainText('Standard harness');
    await expect(heads.nth(0)).toContainText('the LLM thinks after every step');
    await expect(heads.nth(1)).toContainText('HarnessMM');
    await expect(heads.nth(1)).toContainText('reuses decisions, LLM only for new ones');
    // Right title is lavender.
    await expect(heads.nth(1).locator('[data-card-part="column-title"]')).toHaveCSS('color', 'rgb(149, 137, 188)');

    // ---- Divider: tan line with dots at both ends ----
    const divider = page.locator('[data-card-node="divider"]');
    await expect(divider).toHaveCount(1);
    await expect(divider.locator('[data-card-part="divider-line"]')).toHaveCSS('background-color', 'rgb(191, 161, 144)');
    await expect(divider.locator('[data-card-part="divider-dot-top"]')).toHaveCount(1);
    await expect(divider.locator('[data-card-part="divider-dot-bottom"]')).toHaveCount(1);

    // ---- Tool nodes ----
    const toolNodes = page.locator('[data-card-node="process"][data-style-kind="tool"]');
    await expect(toolNodes).toHaveCount(2);
    for (let i = 0; i < 2; i++) {
      await expect(toolNodes.nth(i)).toContainText('Tool');
      await expect(toolNodes.nth(i)).toContainText('build, test, run');
      await expect(toolNodes.nth(i).locator('[data-card-part="icon-chip"] svg[data-node-icon="wrench"]')).toHaveCount(1);
      await expect(toolNodes.nth(i)).toHaveCSS('background-color', 'rgb(245, 239, 228)');
    }

    // ---- LLM nodes: lavender card, cpu chip, subtitle, ellipsis ----
    const agentNodes = page.locator('[data-card-node="process"][data-style-kind="agent"]');
    await expect(agentNodes).toHaveCount(2);
    for (let i = 0; i < 2; i++) {
      await expect(agentNodes.nth(i)).toHaveCSS('background-color', 'rgb(236, 230, 245)');
      await expect(agentNodes.nth(i).locator('[data-card-part="icon-chip"] svg[data-node-icon="cpu"]')).toHaveCount(1);
      await expect(agentNodes.nth(i).locator('[data-card-part="ellipsis"]')).toHaveCount(1);
    }
    await expect(agentNodes.nth(0)).toContainText('thinks from scratch');
    await expect(agentNodes.nth(1)).toContainText('new decision only');

    // ---- Check diamond: pale yellow, lock glyph, question beside it ----
    const diamond = page.locator('[data-card-node="decision"]');
    await expect(diamond).toHaveCount(1);
    await expect(diamond.locator('svg[data-node-icon="lock"]')).toHaveCount(1);
    await expect(diamond.locator('.rotate-45')).toHaveCSS('background-color', 'rgb(249, 242, 221)');
    await expect(diamond.locator('[data-card-part="decision-question"]')).toHaveText('check passes?');

    // ---- Arrows, labels, and branch colours ----
    await expect(page.locator('.react-flow__edge')).toHaveCount(7);
    const { labels, edges } = await canvasEdges(page);
    const byLabel = (label: string) => labels.includes(label);
    expect(byLabel('result')).toBe(true);
    expect(byLabel('next step')).toBe(true);
    expect(byLabel('adds a step')).toBe(true);
    expect(byLabel('yes')).toBe(true);
    expect(byLabel('no')).toBe(true);
    expect(byLabel('runs next step, no LLM')).toBe(true);
    const strokeOf = (pattern: RegExp) => edges.find(edge => pattern.test(edge.id))?.stroke;
    // yes → sage, no → coral, olive return path, lavender adds-a-step.
    expect(strokeOf(/check_to_savedplan/)).toBe('rgb(139, 165, 124)');
    expect(strokeOf(/check_to_llmr/)).toBe('rgb(196, 107, 92)');
    expect(strokeOf(/savedplan_to_toolr/)).toBe('rgb(138, 154, 75)');
    expect(strokeOf(/llmr_to_savedplan/)).toBe('rgb(149, 137, 188)');

    // ---- Saved plan: pale green with filled, filled, dashed, open, open ----
    const plan = page.locator('[data-card-node="plan"]');
    await expect(plan).toHaveCount(1);
    await expect(plan).toContainText('Saved plan');
    await expect(plan).toHaveCSS('background-color', 'rgb(234, 241, 230)');
    const circles = plan.locator('[data-card-circle]');
    await expect(circles).toHaveCount(5);
    await expect(circles.nth(0)).toHaveAttribute('data-card-circle', 'filled');
    await expect(circles.nth(1)).toHaveAttribute('data-card-circle', 'filled');
    await expect(circles.nth(2)).toHaveAttribute('data-card-circle', 'dashed');
    await expect(circles.nth(3)).toHaveAttribute('data-card-circle', 'open');
    await expect(circles.nth(4)).toHaveAttribute('data-card-circle', 'open');

    // ---- Left extras ----
    const caption = page.locator('[data-card-node="caption"]');
    await expect(caption).toHaveText('LLM woken up 2×');
    await expect(caption).toHaveCSS('color', 'rgb(192, 132, 125)');

    const calls = page.locator('[data-card-node="calls"]');
    await expect(calls).toHaveCount(2);
    await expect(calls.nth(0)).toContainText('LLM calls');
    const leftSquares = calls.nth(0).locator('[data-card-square]');
    await expect(leftSquares).toHaveCount(6);
    await expect(leftSquares.nth(0)).toHaveAttribute('data-card-square', 'filled');
    await expect(leftSquares.nth(1)).toHaveAttribute('data-card-square', 'filled');
    await expect(leftSquares.nth(2)).toHaveAttribute('data-card-square', 'open');
    await expect(leftSquares.nth(5)).toHaveAttribute('data-card-square', 'open');
    await expect(leftSquares.nth(0)).toHaveCSS('background-color', 'rgb(175, 158, 212)');

    const meters = page.locator('[data-card-node="meter"]');
    await expect(meters).toHaveCount(2);
    await expect(meters.nth(0)).toContainText('tokens per task');
    await expect(meters.nth(0).locator('[data-card-part="meter-value"]')).toHaveText('38.51k');
    const leftFill = meters.nth(0).locator('[data-card-part="meter-fill"]');
    await expect(leftFill).toHaveCSS('background-color', 'rgb(203, 124, 112)');
    // 45% of the track.
    const trackWidth = await meters.nth(0).locator('[data-card-part="meter-track"]').evaluate(el => el.getBoundingClientRect().width);
    const fillWidth = await leftFill.evaluate(el => el.getBoundingClientRect().width);
    expect(Math.abs(fillWidth - trackWidth * 0.45)).toBeLessThan(trackWidth * 0.05);

    const takeaways = page.locator('[data-card-node="takeaway"]');
    await expect(takeaways).toHaveCount(2);
    await expect(takeaways.nth(0)).toContainText('wakes the LLM even when the next step is already known');
    await expect(takeaways.nth(0).locator('[data-card-part="takeaway-icon"]')).toHaveCSS('border-color', 'rgb(219, 39, 119)');
    await expect(takeaways.nth(0).locator('[data-card-part="takeaway-icon"]')).toHaveText('✕');

    // ---- Right extras: one filled square with a dot, sage meter, green check ----
    const rightSquares = calls.nth(1).locator('[data-card-square]');
    await expect(rightSquares).toHaveCount(6);
    await expect(rightSquares.nth(0)).toHaveAttribute('data-card-square', 'filled');
    await expect(rightSquares.nth(1)).toHaveAttribute('data-card-square', 'open');
    await expect(rightSquares.nth(2)).toHaveAttribute('data-card-square', 'dot');
    await expect(rightSquares.nth(3)).toHaveAttribute('data-card-square', 'open');
    await expect(meters.nth(1).locator('[data-card-part="meter-value"]')).toHaveText('11.61k');
    await expect(meters.nth(1).locator('[data-card-part="meter-fill"]')).toHaveCSS('background-color', 'rgb(148, 179, 123)');
    await expect(takeaways.nth(1)).toContainText('the LLM only handles decisions that are actually new');
    await expect(takeaways.nth(1).locator('[data-card-part="takeaway-icon"]')).toHaveCSS('border-color', 'rgb(21, 128, 61)');
    await expect(takeaways.nth(1).locator('[data-card-part="takeaway-icon"]')).toHaveText('✓');

    // ---- Footer citation ----
    await expect(page.locator('[data-card-node="citation"]')).toHaveText(
      'arXiv 2610.32813 · Tsinghua + Microsoft Research Asia',
    );

    // ---- Picture ----
    mkdirSync(PROOF_DIR, { recursive: true });
    await expect(page.locator('.react-flow__node')).toHaveCount(17);
    await page.evaluate(async () => {
      await document.fonts.load('600 38px "Card Inter"');
      await document.fonts.load('700 24px "Card Inter"');
      await document.fonts.ready;
    });
    await page.addStyleTag({
      content: `
        .react-flow__viewport { transform: translate(0px, 0px) scale(1) !important; }
        .react-flow__controls,
        .react-flow__minimap,
        .react-flow__attribution,
        .walk-export-hide,
        [data-testid="shape-library"],
        [data-testid="toast-item"] { display: none !important; }
      `,
    });
    await page.waitForTimeout(200);
    const cleanShot = await frame.screenshot();
    writeFileSync(`${PROOF_DIR}/card-render.png`, cleanShot);
    const sampleBytes = readFileSync(SAMPLE_CARD);
    expect(signedSampleHash(sampleBytes)).toBe(SIGNED_SAMPLE_SHA256);
    const verdict = await compareCardPicture(cleanShot, sampleBytes);
    const mark = await sharp({
      create: { width: 180, height: 120, channels: 3, background: { r: 15, g: 23, b: 42 } },
    }).png().toBuffer();
    const marked = await sharp(cleanShot).composite([{ input: mark, left: 680, top: 860 }]).png().toBuffer();
    const markedVerdict = await compareCardPicture(marked, sampleBytes);
    expect(markedVerdict.ok).toBe(false);
    expect(markedVerdict.mismatchedRatio).toBeGreaterThan(verdict.mismatchedRatio);
    expect(
      verdict.ok,
      `picture mismatch ${verdict.mismatchedPixels}/${verdict.comparedPixels} (${(verdict.mismatchedRatio * 100).toFixed(2)}%), mean delta ${verdict.meanDelta.toFixed(2)}`,
    ).toBe(true);

    copyFileSync(SAMPLE_CARD, `${PROOF_DIR}/card-crop-sample.png`);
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
