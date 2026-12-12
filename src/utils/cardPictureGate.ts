import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { CARD_POSTER } from '../components/Canvas/cardFlowTheme';

export const SAMPLE_WIDTH = 1010;
export const SAMPLE_HEIGHT = 1350;
export const SAMPLE_CARD_BOX = { left: 93, top: 94, width: CARD_POSTER.width, height: CARD_POSTER.height } as const;
export const PHONE_CHROME_MASK = { left: 820, top: 1100, width: 97, height: 134 } as const;
export const SIGNED_SAMPLE_SHA256 = '7ad024e59fe9514505559d13a834ecff0adfdfc74a4ef4d712545f17828c33b6';
export const PIXEL_TOLERANCE = 12;
export const MAX_MISMATCH_RATIO = 0;

export interface CardPictureVerdict {
  ok: boolean;
  mismatchedPixels: number;
  comparedPixels: number;
  mismatchedRatio: number;
  maxDelta: number;
  meanDelta: number;
}

export function signedSampleHash(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function covers(x: number, y: number, box: { left: number; top: number; width: number; height: number }): boolean {
  return x >= box.left && y >= box.top && x < box.left + box.width && y < box.top + box.height;
}

export async function compareCardPicture(
  renderInput: string | Buffer,
  sampleInput: string | Buffer,
): Promise<CardPictureVerdict> {
  const sampleMeta = await sharp(sampleInput).metadata();
  if (sampleMeta.width !== SAMPLE_WIDTH || sampleMeta.height !== SAMPLE_HEIGHT) {
    throw new Error(`cardPictureGate: sample is ${sampleMeta.width}×${sampleMeta.height}, expected ${SAMPLE_WIDTH}×${SAMPLE_HEIGHT}`);
  }
  const { left, top, width, height } = SAMPLE_CARD_BOX;
  const sample = await sharp(sampleInput)
    .extract({ left, top, width, height })
    .removeAlpha()
    .raw()
    .toBuffer();

  const renderMeta = await sharp(renderInput).metadata();
  const renderWidth = renderMeta.width ?? 0;
  const renderHeight = renderMeta.height ?? 0;
  if (renderWidth < width || renderHeight < height) {
    return {
      ok: false,
      mismatchedPixels: width * height,
      comparedPixels: width * height,
      mismatchedRatio: 1,
      maxDelta: 255,
      meanDelta: 255,
    };
  }
  const render = await sharp(renderInput)
    .extract({ left: 0, top: 0, width, height })
    .removeAlpha()
    .raw()
    .toBuffer();

  let mismatchedPixels = 0;
  let comparedPixels = 0;
  let maxDelta = 0;
  let deltaSum = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (covers(x, y, PHONE_CHROME_MASK)) continue;
      const i = (y * width + x) * 3;
      const delta = Math.max(
        Math.abs(render[i] - sample[i]),
        Math.abs(render[i + 1] - sample[i + 1]),
        Math.abs(render[i + 2] - sample[i + 2]),
      );
      comparedPixels += 1;
      deltaSum += delta;
      if (delta > maxDelta) maxDelta = delta;
      if (delta > PIXEL_TOLERANCE) mismatchedPixels += 1;
    }
  }
  const mismatchedRatio = comparedPixels === 0 ? 1 : mismatchedPixels / comparedPixels;
  return {
    ok: mismatchedRatio <= MAX_MISMATCH_RATIO,
    mismatchedPixels,
    comparedPixels,
    mismatchedRatio,
    maxDelta,
    meanDelta: comparedPixels === 0 ? 255 : deltaSum / comparedPixels,
  };
}
