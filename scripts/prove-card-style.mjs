// DT-STYLE-02 proof: compose the rendered Card canvas beside the sample crop.
// Run after e2e/card-style.spec.ts has written proof/card-render.png.
//   node scripts/prove-card-style.mjs
import { mkdirSync } from 'node:fs';
import sharp from 'sharp';

const PROOF = '/workspace/diagram-tool-175-run/proof';
const RENDER = `${PROOF}/card-render-normalized.png`;
const SAMPLE = `${PROOF}/card-crop-sample.png`;
const OUT = `${PROOF}/card-side-by-side.png`;

const WIDTH = 720;
const LABEL_H = 44;

async function label(text) {
  const svg = `<svg width="${WIDTH}" height="${LABEL_H}" xmlns="http://www.w3.org/2000/svg">
    <rect width="100%" height="100%" fill="#1e293b"/>
    <text x="12" y="29" font-family="sans-serif" font-size="18" fill="#ffffff">${text}</text>
  </svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

const renderMeta = await sharp(RENDER).metadata();
const sampleMeta = await sharp(SAMPLE).metadata();
const renderH = Math.round((renderMeta.height / renderMeta.width) * WIDTH);
const sampleH = Math.round((sampleMeta.height / sampleMeta.width) * WIDTH);

const renderResized = await sharp(RENDER).resize(WIDTH, renderH).png().toBuffer();
const sampleResized = await sharp(SAMPLE).resize(WIDTH, sampleH).png().toBuffer();

const height = LABEL_H + Math.max(renderH, sampleH) + 16;
mkdirSync(PROOF, { recursive: true });
await sharp({
  create: { width: WIDTH * 2 + 24, height, channels: 3, background: '#ffffff' },
})
  .composite([
    { input: await label('Rendered — Card style (flow drawn from AI)'), left: 0, top: 0 },
    { input: await label('Sample — card-crop.png reference'), left: WIDTH + 24, top: 0 },
    { input: renderResized, left: 0, top: LABEL_H },
    { input: sampleResized, left: WIDTH + 24, top: LABEL_H },
  ])
  .png()
  .toFile(OUT);
console.log(`wrote ${OUT} (${WIDTH * 2 + 24}x${height})`);
