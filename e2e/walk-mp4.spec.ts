import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { createBoard } from '../src/utils/localMcpBoards';
import { testTimeout } from './testTimeout';

const SATURDAY_JP_CAPTION_SCRIPT = JSON.parse(readFileSync(new URL('../src/walk-mp4/saturday-jp.captions.json', import.meta.url), 'utf8')) as {
  captions: { step: number; ja: string }[];
};

// #167 — local MP4 of the shipped walk, with the Saturday Japanese captions.
const spike = JSON.parse(readFileSync(new URL('../fixtures/type-to-flow/spike-output.json', import.meta.url), 'utf8')) as {
  flow: { title: string };
  mermaid: string;
};
const CLOUD_HOST = /teqcon|supabase\.co|diagram-tool\.com/i;
const ARTIFACTS = '/opt/cursor/artifacts';

function authorBoardFile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'diagram-tool-walk-mp4-'));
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

test.describe('walk MP4 export', () => {
  test.describe.configure({ timeout: testTimeout(180_000) });

  test('exports the skill-authored walk as a local MP4 with Japanese captions in order', async ({ page }) => {
    const cloud: string[] = [];
    page.on('request', request => {
      if (CLOUD_HOST.test(request.url())) cloud.push(request.url());
    });

    const path = authorBoardFile();
    await openHome(page);
    await page.getByTestId('dashboard-import-file').setInputFiles(path);
    const card = page.locator('article').filter({
      has: page.getByRole('heading', { name: spike.flow.title, exact: true }),
    });
    await card.getByRole('heading', { name: spike.flow.title, exact: true }).click();
    await expect(page.locator('.react-flow__node')).toHaveCount(7);

    await page.getByRole('button', { name: 'Export', exact: true }).click();
    await expect(page.getByTestId('export-walk-mp4')).toBeEnabled();
    await page.getByRole('button', { name: 'Export', exact: true }).click();

    await page.getByTestId('walk-through').click();
    const caption = page.getByTestId('walk-through-caption');
    await expect(caption).toContainText('Step 1 of 8');
    await expect(caption).toContainText('Receive plain-text workflow from user');
    await expect(page.getByTestId('walk-through-export-mp4')).toBeEnabled();

    await page.evaluate(() => {
      const seen: string[] = [];
      (window as unknown as { __walkCaps?: string[] }).__walkCaps = seen;
      const root = document.querySelector('[data-testid="walk-through-overlay"]');
      const push = () => {
        const text = document.querySelector('[data-testid="walk-through-caption"]')?.textContent ?? '';
        if (text && seen[seen.length - 1] !== text) seen.push(text);
      };
      push();
      if (!root) return;
      const observer = new MutationObserver(push);
      observer.observe(root, { childList: true, subtree: true, characterData: true });
    });

    const downloadPromise = page.waitForEvent('download');
    await page.getByTestId('walk-through-export-mp4').click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^flowchart-flow-walk-\d{4}-\d{2}-\d{2}\.mp4$/);

    mkdirSync(ARTIFACTS, { recursive: true });
    const saved = join(ARTIFACTS, 'saturday-jp-walk.mp4');
    await download.saveAs(saved);
    const bytes = readFileSync(saved);
    expect(bytes.length).toBeGreaterThan(1500);
    expect(bytes.subarray(4, 8).toString('ascii')).toBe('ftyp');

    const seen = await page.evaluate(() => (window as unknown as { __walkCaps?: string[] }).__walkCaps ?? []);
    let from = 0;
    for (const line of SATURDAY_JP_CAPTION_SCRIPT.captions) {
      const index = seen.findIndex((text, position) => position >= from && text.includes(line.ja) && text.includes(`Step ${line.step} of 8`));
      expect(index, `missing caption ${line.step}: ${line.ja}`).toBeGreaterThanOrEqual(0);
      from = index + 1;
    }

    await expect(caption).toContainText('Step 1 of 8');
    await expect(caption).toContainText('Receive plain-text workflow from user');
    expect(cloud).toEqual([]);
  });
});
