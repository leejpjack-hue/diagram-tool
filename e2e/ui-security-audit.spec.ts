import { expect, test, type Page } from '@playwright/test';

async function openAiAgentExample(page: Page) {
  await page.goto('/app/');
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
  const exampleCard = page.getByTestId('example-workflow-card').or(page.locator('button:has-text("AI Agent Loop")')).first();
  await exampleCard.click();
  await page.waitForSelector('.react-flow__node', { state: 'attached', timeout: 15_000 });
}

test.describe('UI & Security Audit regressions (c99875f8)', () => {
  test('desktop Flow editor exposes accessible names on all icon-only controls with zero overlap', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openAiAgentExample(page);
    await expect(page.locator('.react-flow__node').first()).toBeVisible();

    // Every visible icon-only button has an accessible name.
    const unlabeled = await page.evaluate(() =>
      [...document.querySelectorAll('button')]
        .filter(btn => {
          const s = getComputedStyle(btn);
          const r = btn.getBoundingClientRect();
          if (s.display === 'none' || s.visibility === 'hidden' || r.width === 0 || r.height === 0) return false;
          const text = (btn.innerText || btn.textContent || '').trim();
          const aria = (btn.getAttribute('aria-label') || btn.getAttribute('aria-labelledby') || '').trim();
          return !text && !aria;
        })
        .map(btn => btn.getAttribute('title') || btn.className),
    );
    expect(unlabeled).toEqual([]);

    const zoomPanel = page.locator('.react-flow__panel').filter({ has: page.getByTestId('fit-to-screen') });
    await expect(zoomPanel.getByRole('button', { name: 'Zoom In' })).toBeVisible();
    await expect(zoomPanel.getByRole('button', { name: 'Zoom Out' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Undo (Ctrl+Z)' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Redo (Ctrl+Shift+Z)' })).toBeVisible();

    // MiniMap is visible on desktop and clear of ZoomControls.
    const minimapBox = await page.locator('.react-flow__minimap').boundingBox();
    const zoomBox = await page.getByTestId('fit-to-screen').boundingBox();
    expect(minimapBox).not.toBeNull();
    expect(zoomBox).not.toBeNull();
    expect(zoomBox!.x + zoomBox!.width).toBeLessThan(minimapBox!.x);

    if (process.env.CAPTURE_AUDIT_SHOTS === '1') {
      // Wait for toast to clear or dismiss it so the proof shot is clean.
      const dismiss = page.locator('[title="Dismiss notification"]');
      if (await dismiss.count()) await dismiss.first().click();
      await page.waitForTimeout(250);
      await page.screenshot({ path: 'docs/walkthrough/audit-c99875f8-desktop.png' });
    }
  });

  test('phone 390x844 Canvas tab auto-fits workflow cleanly with unobstructed ZoomControls and legend', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openAiAgentExample(page);

    // Dismiss creation toast if present so bottom controls are clear for verification.
    const dismiss = page.locator('[title="Dismiss notification"]');
    if (await dismiss.count()) await dismiss.first().click();

    await page.getByRole('tab', { name: 'Canvas' }).click();
    await expect(page.locator('.react-flow__node').first()).toBeVisible();

    // Wait for hidden -> visible ResizeObserver re-fit to run.
    await expect.poll(async () => {
      const text = await page.getByTestId('zoom-reset').innerText();
      return parseInt(text.replace(/[^0-9]/g, ''), 10);
    }, { timeout: 5_000 }).toBeGreaterThanOrEqual(35);

    // Zero horizontal overflow.
    const hOverflow = await page.evaluate(() =>
      Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth,
    );
    expect(hOverflow).toBeLessThanOrEqual(0);

    // MiniMap is hidden below sm (640px) so ZoomControls & Fit to Screen stay unobstructed.
    await expect(page.locator('.react-flow__minimap')).toBeHidden();
    const fitBtn = page.getByTestId('fit-to-screen');
    await expect(fitBtn).toBeVisible();
    await fitBtn.click();

    // Shapes button does not collide with FlowStyleLegend on 390px phone screens.
    const shapesBox = await page.getByTestId('shape-library').boundingBox();
    const legendBox = await page.getByTestId('flow-style-legend').boundingBox();
    expect(shapesBox).not.toBeNull();
    expect(legendBox).not.toBeNull();
    const overlaps = !(
      shapesBox!.x + shapesBox!.width <= legendBox!.x
      || legendBox!.x + legendBox!.width <= shapesBox!.x
      || shapesBox!.y + shapesBox!.height <= legendBox!.y
      || legendBox!.y + legendBox!.height <= shapesBox!.y
    );
    expect(overlaps).toBe(false);

    if (process.env.CAPTURE_AUDIT_SHOTS === '1') {
      await page.waitForTimeout(300);
      await page.screenshot({ path: 'docs/walkthrough/audit-c99875f8-phone.png' });
    }
  });
});
