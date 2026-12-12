import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import {
  MAX_MISMATCH_RATIO,
  SAMPLE_CARD_BOX,
  SIGNED_SAMPLE_SHA256,
  compareCardPicture,
  signedSampleHash,
} from './cardPictureGate';

const SAMPLE = join(__dirname, '..', '..', 'e2e', 'fixtures', 'card-crop.png');

async function cardOfSample(): Promise<Buffer> {
  return sharp(SAMPLE).extract(SAMPLE_CARD_BOX).png().toBuffer();
}

describe('cardPictureGate', () => {
  it('checks the signed sample bytes', () => {
    expect(signedSampleHash(readFileSync(SAMPLE))).toBe(SIGNED_SAMPLE_SHA256);
  });

  it('passes when the render is the sample card itself', async () => {
    const card = await cardOfSample();
    const verdict = await compareCardPicture(card, readFileSync(SAMPLE));
    expect(verdict.mismatchedPixels).toBe(0);
    expect(verdict.ok).toBe(true);
  });

  it('fails when editor chrome is painted onto the card', async () => {
    const minimap = await sharp({
      create: { width: 180, height: 120, channels: 3, background: { r: 15, g: 23, b: 42 } },
    }).png().toBuffer();
    const chrome = await sharp(await cardOfSample())
      .composite([{ input: minimap, left: 680, top: 860 }])
      .png()
      .toBuffer();
    const clean = await compareCardPicture(await cardOfSample(), readFileSync(SAMPLE));
    const verdict = await compareCardPicture(chrome, readFileSync(SAMPLE));
    expect(verdict.ok).toBe(false);
    expect(verdict.mismatchedRatio).toBeGreaterThan(clean.mismatchedRatio);
    expect(verdict.mismatchedRatio).toBeGreaterThan(MAX_MISMATCH_RATIO);
  });

  it('fails a solid block that is not the sample', async () => {
    const block = await sharp({
      create: { width: 64, height: 64, channels: 3, background: { r: 220, g: 40, b: 40 } },
    }).png().toBuffer();
    const marked = await sharp(await cardOfSample())
      .composite([{ input: block, left: 400, top: 500 }])
      .png()
      .toBuffer();
    const verdict = await compareCardPicture(marked, readFileSync(SAMPLE));
    expect(verdict.ok).toBe(false);
  });
});
