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

  test('ExportPanel uses valid indigo/emerald borders and linked Image resolution select on desktop', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openAiAgentExample(page);
    const dismiss = page.locator('[title="Dismiss notification"]');
    if (await dismiss.count()) await dismiss.first().click();

    await page.getByRole('button', { name: 'Export', exact: true }).click();
    const pngBtn = page.getByRole('button', { name: /Crisp image for docs/ });
    await expect(pngBtn).toHaveAttribute('aria-pressed', 'true');

    // Verify Tailwind v4 border-indigo-600 actually compiled (not fallback black rgb(17, 24, 39)).
    const pngBorder = await pngBtn.evaluate(el => getComputedStyle(el).borderColor);
    expect(pngBorder).not.toBe('rgb(17, 24, 39)');

    await expect(page.getByLabel('Image resolution')).toBeVisible();

    if (process.env.CAPTURE_AUDIT_0DDF === '1') {
      await page.screenshot({ path: 'docs/walkthrough/audit-0ddf280e-export-desktop.png' });
    }

    const jsonBtn = page.getByRole('button', { name: /Structured data for tools/ });
    await jsonBtn.click();
    await expect(jsonBtn).toHaveAttribute('aria-pressed', 'true');
    const jsonBorder = await jsonBtn.evaluate(el => getComputedStyle(el).borderColor);
    expect(jsonBorder).not.toBe('rgb(17, 24, 39)');
  });

  test('PresentationCanvas stacks Frames below canvas on 390x844 phone with zero unlabeled controls', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openAiAgentExample(page);
    const dismiss = page.locator('[title="Dismiss notification"]');
    if (await dismiss.count()) await dismiss.first().click();

    const viewDeckBtn = page.getByRole('button', { name: /View deck/i });
    await expect(viewDeckBtn).toBeVisible();
    await viewDeckBtn.click();
    await expect(page.getByRole('heading', { name: 'Frames' })).toBeVisible({ timeout: 15_000 });
    const deckDismiss = page.locator('[title="Dismiss notification"]');
    if (await deckDismiss.count()) await deckDismiss.first().click();

    // Main presentation canvas gets full phone width (>= 360px), not crushed to 134px.
    const mainBox = await page.getByRole('main').boundingBox();
    const asideBox = await page.getByLabel('Frames').boundingBox();
    expect(mainBox).not.toBeNull();
    expect(asideBox).not.toBeNull();
    expect(mainBox!.width).toBeGreaterThanOrEqual(360);
    expect(asideBox!.y).toBeGreaterThanOrEqual(mainBox!.y + mainBox!.height - 2);

    // Zero horizontal overflow and zero unlabeled visible icon-only buttons.
    const audit = await page.evaluate(() => {
      const hOverflow = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth;
      const unlabeled = [...document.querySelectorAll('button')]
        .filter(btn => {
          const s = getComputedStyle(btn);
          const r = btn.getBoundingClientRect();
          if (s.display === 'none' || s.visibility === 'hidden' || r.width === 0 || r.height === 0) return false;
          const text = (btn.innerText || '').trim();
          const aria = (btn.getAttribute('aria-label') || btn.getAttribute('aria-labelledby') || '').trim();
          return !text && !aria;
        })
        .map(btn => btn.getAttribute('title') || btn.className);
      return { hOverflow, unlabeled };
    });
    expect(audit.hOverflow).toBeLessThanOrEqual(0);
    expect(audit.unlabeled).toEqual([]);

    if (process.env.CAPTURE_AUDIT_0DDF === '1') {
      await page.waitForTimeout(250);
      await page.screenshot({ path: 'docs/walkthrough/audit-0ddf280e-presentation-phone.png' });
    }
  });

  test('Template Gallery wraps categories and keeps search input inside 390x844 phone dialog', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openAiAgentExample(page);
    const dismiss = page.locator('[title="Dismiss notification"]');
    if (await dismiss.count()) await dismiss.first().click();

    await page.getByRole('button', { name: 'Templates', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Template Gallery' });
    await expect(dialog).toBeVisible();

    const search = dialog.getByRole('searchbox', { name: 'Search templates' });
    const ganttBtn = dialog.getByRole('button', { name: 'Gantt', exact: true });
    await expect(search).toBeVisible();
    await expect(ganttBtn).toBeVisible();

    const dialogBox = await dialog.boundingBox();
    const searchBox = await search.boundingBox();
    const ganttBox = await ganttBtn.boundingBox();
    expect(dialogBox).not.toBeNull();
    expect(searchBox).not.toBeNull();
    expect(ganttBox).not.toBeNull();
    expect(searchBox!.x).toBeGreaterThanOrEqual(dialogBox!.x);
    expect(searchBox!.x + searchBox!.width).toBeLessThanOrEqual(dialogBox!.x + dialogBox!.width + 1);
    expect(ganttBox!.x + ganttBox!.width).toBeLessThanOrEqual(dialogBox!.x + dialogBox!.width + 1);

    const dialogOverflowX = await dialog.evaluate(el => el.scrollWidth - el.clientWidth);
    expect(dialogOverflowX).toBeLessThanOrEqual(0);

    if (process.env.CAPTURE_AUDIT_2081 === '1') {
      await page.waitForTimeout(250);
      await page.screenshot({ path: 'docs/walkthrough/audit-20811b43-templates-phone.png' });
    }
  });

  test('Gantt and Sequence views fit inside 390x844 phone with accessible controls and valid aria-controls', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openAiAgentExample(page);
    const dismiss = page.locator('[title="Dismiss notification"]');
    if (await dismiss.count()) await dismiss.first().click();

    // Sequence zoom controls expose explicit accessible names.
    await page.getByRole('button', { name: 'Sequence', exact: true }).click();
    await page.getByRole('tab', { name: 'Canvas' }).click();
    await expect(page.getByRole('button', { name: 'Zoom out' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Zoom in' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Fit diagram in view' })).toBeVisible();

    // Gantt toolbars wrap cleanly inside 390px phone viewport with zero unlabeled buttons or dangling aria-controls.
    await page.getByRole('button', { name: 'Gantt', exact: true }).click();
    const delayBtn = page.getByRole('button', { name: 'Delay Impact', exact: true });
    const autoBtn = page.getByRole('button', { name: /Auto-Schedule/i });
    const narrowBtn = page.getByRole('button', { name: 'Narrower columns' });
    const wideBtn = page.getByRole('button', { name: 'Wider columns' });
    await expect(delayBtn).toBeVisible();
    await expect(autoBtn).toBeVisible();
    await expect(narrowBtn).toBeVisible();
    await expect(wideBtn).toBeVisible();

    for (const btn of [delayBtn, autoBtn, narrowBtn, wideBtn]) {
      const box = await btn.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(390);
    }

    const audit = await page.evaluate(() => {
      const hOverflow = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth;
      const brokenControls = [...document.querySelectorAll('[aria-controls]')].filter(el => {
        const id = el.getAttribute('aria-controls');
        return Boolean(id && !document.getElementById(id));
      }).length;
      const unlabeled = [...document.querySelectorAll('button')]
        .filter(btn => {
          const s = getComputedStyle(btn);
          const r = btn.getBoundingClientRect();
          if (s.display === 'none' || s.visibility === 'hidden' || r.width === 0 || r.height === 0) return false;
          const text = (btn.innerText || '').trim();
          const aria = (btn.getAttribute('aria-label') || btn.getAttribute('aria-labelledby') || '').trim();
          return !aria && (!text || /^[−+\-×✕?◀▶▼]$/.test(text));
        })
        .map(btn => btn.getAttribute('title') || btn.className);
      return { hOverflow, brokenControls, unlabeled };
    });
    expect(audit.hOverflow).toBeLessThanOrEqual(0);
    expect(audit.brokenControls).toBe(0);
    expect(audit.unlabeled).toEqual([]);

    // Delay Impact toggle and panel close expose explicit accessible names & pressed state.
    await delayBtn.click();
    await expect(delayBtn).toHaveAttribute('aria-pressed', 'true');
    const closeDelay = page.getByRole('button', { name: 'Close delay impact panel' });
    await expect(closeDelay).toBeVisible();
    await closeDelay.click();
    await expect(delayBtn).toHaveAttribute('aria-pressed', 'false');

    if (process.env.CAPTURE_AUDIT_2081 === '1') {
      await page.waitForTimeout(250);
      await page.screenshot({ path: 'docs/walkthrough/audit-20811b43-gantt-phone.png' });
    }
  });
});
