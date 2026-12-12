import { beforeEach, describe, expect, it } from 'vitest';
import { join } from 'node:path';
import sharp from 'sharp';
import { compareCardPicture, GRID_COLS, GRID_ROWS } from './cardPictureGate';

const SAMPLE = join(__dirname, '..', '..', 'e2e', 'fixtures', 'sample-card-content.png');

async function makeVariants(): Promise<{ chrome: Buffer; landscape: Buffer; footerMoved: Buffer }> {
  const base = await sharp(SAMPLE).toBuffer();
  const meta = await sharp(base).metadata();
  const width = meta.width ?? 880;
  const height = meta.height ?? 1160;
  // Editor chrome: a solid button block top-left, a mini-map block bottom-right.
  const button = await sharp({ create: { width: 120, height: 46, channels: 3, background: { r: 255, g: 255, b: 255 } } }).png().toBuffer();
  const minimap = await sharp({ create: { width: 220, height: 160, channels: 3, background: { r: 15, g: 23, b: 42 } } }).png().toBuffer();
  const chrome = await sharp(base)
    .composite([
      { input: button, left: 20, top: 20 },
      { input: minimap, left: width - 240, top: height - 180 },
    ])
    .png()
    .toBuffer();
  const landscape = await sharp(base).rotate(90).png().toBuffer();
  // Footer moved off bottom-left: blank the citation row and stamp the text
  // block at the bottom-right instead. The sample's citation ink sits in the
  // last ~24px band of the frame.
  const patch = await sharp({ create: { width: 340, height: 30, channels: 3, background: { r: 250, g: 248, b: 243 } } }).png().toBuffer();
  const textRight = Buffer.from(
    `<svg width="340" height="30" xmlns="http://www.w3.org/2000/svg">
      <rect width="340" height="30" fill="#faf8f3"/>
      <text x="170" y="21" text-anchor="middle" font-family="monospace" font-size="16" fill="#57534e">arXiv 2610.32813 · Tsinghua</text>
    </svg>`,
  );
  const footerMoved = await sharp(base)
    .composite([
      { input: patch, left: 6, top: height - 30 },
      { input: textRight, left: width - 350, top: height - 30 },
    ])
    .png()
    .toBuffer();
  return { chrome, landscape, footerMoved };
}

describe('cardPictureGate', () => {
  let variants: { chrome: Buffer; landscape: Buffer; footerMoved: Buffer };
  beforeEach(async () => {
    variants = await makeVariants();
  });

  it('passes when the render is the sample itself (zero drift)', async () => {
    const verdict = await compareCardPicture(SAMPLE, SAMPLE);
    expect(verdict.ok).toBe(true);
    expect(verdict.mismatchedCells).toBe(0);
    expect(verdict.totalCells).toBe(GRID_COLS * GRID_ROWS);
  });

  it('fails when editor chrome patches the card', async () => {
    const verdict = await compareCardPicture(variants.chrome, SAMPLE);
    expect(verdict.ok).toBe(false);
    expect(verdict.mismatchedCells).toBeGreaterThan(0);
  });

  it('fails a landscape composition', async () => {
    const verdict = await compareCardPicture(variants.landscape, SAMPLE);
    expect(verdict.ok).toBe(false);
    expect(verdict.aspectDelta).toBeGreaterThan(0.5);
  });

  it('fails when the footer citation is not bottom-left', async () => {
    const verdict = await compareCardPicture(variants.footerMoved, SAMPLE);
    expect(verdict.ok).toBe(false);
    const footerStrip = verdict.strips.find(strip => strip.name === 'footer-bottom-left');
    const rightStrip = verdict.strips.find(strip => strip.name === 'bottom-strip-right');
    expect(footerStrip && footerStrip.ok).toBe(false);
    expect(rightStrip && rightStrip.ok).toBe(false);
  });
});
