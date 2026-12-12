import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';

const out = process.argv[2] ?? '/tmp/card-capture.png';
const src = readFileSync(new URL('../e2e/fixtures/cardSampleDsl.ts', import.meta.url), 'utf8');
const dsl = src.match(/export const HARNESSMM_CARD_DSL = `([\s\S]*?)`;/)?.[1];
if (!dsl) throw new Error('could not read HARNESSMM_CARD_DSL');

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 2240, height: 1680 },
  permissions: ['clipboard-read', 'clipboard-write'],
});
const page = await context.newPage();
await page.goto('http://127.0.0.1:5173/app/', { waitUntil: 'networkidle' });
await page.getByRole('heading', { name: 'Home' }).waitFor();
await page.getByRole('button', { name: 'Create new' }).click();
await page.getByRole('button', { name: 'Blank Workflow Open a clean DSL canvas.' }).click();
await page.getByText('title: Untitled Workflow').waitFor();
await page.waitForFunction(() => {
  const monaco = window.monaco;
  return Boolean(monaco?.editor?.getEditors?.()?.length);
});
await page.evaluate(async value => {
  await navigator.clipboard.writeText(value);
}, dsl);
await page.locator('.monaco-editor .view-lines').first().click();
await page.keyboard.press('Control+A');
await page.keyboard.press('Control+V');
await page.locator('[data-icon-style="card"]').waitFor({ timeout: 20_000 });
await page.locator('[data-card-node="citation"]').waitFor();
await page.evaluate(async () => {
  await document.fonts.load('600 38px "Card Inter"');
  await document.fonts.load('700 24px "Card Inter"');
  await document.fonts.ready;
});
await page.addStyleTag({
  content: `
    .react-flow__viewport { transform: translate(0px, 0px) scale(1) !important; }
    .react-flow__controls, .react-flow__minimap, .react-flow__attribution,
    .walk-export-hide, [data-testid="shape-library"], [data-testid="toast-item"] {
      display: none !important;
    }
  `,
});
await page.waitForTimeout(200);
const frame = page.locator('[data-card-frame]');
const box = await frame.boundingBox();
if (!box || box.width < 400 || box.height < 400) {
  throw new Error(`card frame is ${box?.width}×${box?.height}`);
}
await frame.screenshot({ path: out });
console.log(JSON.stringify({ out, box }));
await browser.close();
