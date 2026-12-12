import { mkdirSync, readFileSync } from 'node:fs';
import sharp from 'sharp';

const PROOF = process.env.CARD_PROOF_DIR ?? '/tmp/diagram-tool-175-run/proof';
const RENDER = `${PROOF}/card-render.png`;
const SAMPLE = new URL('../e2e/fixtures/card-crop.png', import.meta.url).pathname;
const OUT = `${PROOF}/card-side-by-side.png`;

const gate = readFileSync(new URL('../src/utils/cardPictureGate.ts', import.meta.url), 'utf8');
const box = gate.match(/SAMPLE_CARD_BOX = \{ left: (\d+), top: (\d+), width: (\d+), height: (\d+) \}/);
if (!box) throw new Error('SAMPLE_CARD_BOX missing');
const CARD = { left: Number(box[1]), top: Number(box[2]), width: Number(box[3]), height: Number(box[4]) };
const WIDTH = 420;
const LABEL_H = 36;

async function label(text) {
  const svg = `<svg width="${WIDTH}" height="${LABEL_H}" xmlns="http://www.w3.org/2000/svg">
    <rect width="100%" height="100%" fill="#1e293b"/>
    <text x="12" y="24" font-family="sans-serif" font-size="16" fill="#ffffff">${text}</text>
  </svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

const render = await sharp(RENDER).extract({ left: 0, top: 0, width: CARD.width, height: CARD.height }).png().toBuffer();
const sample = await sharp(SAMPLE).extract(CARD).png().toBuffer();
const height = Math.round((CARD.height / CARD.width) * WIDTH);
const renderResized = await sharp(render).resize(WIDTH, height).png().toBuffer();
const sampleResized = await sharp(sample).resize(WIDTH, height).png().toBuffer();

mkdirSync(PROOF, { recursive: true });
await sharp({
  create: { width: WIDTH * 2 + 16, height: LABEL_H + height, channels: 3, background: '#ffffff' },
})
  .composite([
    { input: await label('Rendered Card'), left: 0, top: 0 },
    { input: await label('Sample card'), left: WIDTH + 16, top: 0 },
    { input: renderResized, left: 0, top: LABEL_H },
    { input: sampleResized, left: WIDTH + 16, top: LABEL_H },
  ])
  .png()
  .toFile(OUT);
console.log(`wrote ${OUT}`);
