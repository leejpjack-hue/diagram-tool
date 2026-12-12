// DT-STYLE-02 — picture gate. The sample card must match as a PICTURE, not
// just as DOM attributes: this comparator downsizes the rendered card and the
// sample crop (e2e/fixtures/sample-card-content.png, cropped from
// /workspace/dt-style-ref-2026-12-12/card-crop.png) onto a shared coarse grid
// and compares per-cell colour. Layout drift, editor chrome, a grid, a
// landscape composition, or a missing/rotated element all shift cell colours
// and fail the gate.
import sharp from 'sharp';

export const GRID_COLS = 22;
export const GRID_ROWS = 29;
/** Per-channel mean-colour tolerance for one grid cell. */
export const CELL_TOLERANCE = 20;
/** Fraction of cells allowed to miss. Kept low — a chrome patch or layout drift exceeds it. */
export const MAX_MISMATCH_RATIO = 0.045;
/** Portrait aspect guard: |render aspect − sample aspect| / sample aspect. */
export const MAX_ASPECT_DELTA = 0.08;

/**
 * Fine strip probes for small required elements the coarse grid cannot see.
 * Each strip compares ink presence per column (or per row for the rotated
 * caption), which is insensitive to a few pixels of alignment drift but fails
 * when the element is missing, moved, or un-rotated. Coordinates are
 * fractions of the 880×1160 content frame.
 */
export const STRIP_PROBES: Array<{
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  cols: number;
  rows: number;
  /** 'colInk' compares min-luminance per column; 'rowInk' per row. */
  mode: 'colInk' | 'rowInk';
  tolerance: number;
  maxMismatch: number;
}> = [
  // Footer citation: bottom-left text row, plus the strip right of centre that
  // must stay empty. Catches missing, moved, or re-centred footers.
  { name: 'footer-bottom-left', x: 0.005, y: 0.945, w: 0.42, h: 0.05, cols: 34, rows: 8, mode: 'colInk', tolerance: 26, maxMismatch: 4 },
  { name: 'bottom-strip-right', x: 0.45, y: 0.945, w: 0.54, h: 0.05, cols: 30, rows: 8, mode: 'colInk', tolerance: 26, maxMismatch: 3 },
  // Rotated olive return caption runs up the channel beside the divider.
  { name: 'rotated-return-label', x: 0.485, y: 0.16, w: 0.08, h: 0.48, cols: 6, rows: 30, mode: 'rowInk', tolerance: 32, maxMismatch: 4 },
];

export interface StripResult {
  name: string;
  mismatched: number;
  cells: number;
  ok: boolean;
}

export interface CardPictureVerdict {
  ok: boolean;
  aspect: number;
  sampleAspect: number;
  aspectDelta: number;
  mismatchedCells: number;
  totalCells: number;
  mismatchedRatio: number;
  strips: StripResult[];
  worst: Array<{ col: number; row: number; delta: number }>;
  /** The render normalised onto the 880×1160 content frame (for proof composites). */
  normalizedRender?: Buffer;
}

async function cellColours(input: string | Buffer): Promise<{ cells: number[][][]; aspect: number }> {
  const img = sharp(input);
  const meta = await img.metadata();
  if (!meta.width || !meta.height) throw new Error('cardPictureGate: unreadable image');
  const raw = await img
    .resize(GRID_COLS, GRID_ROWS, { fit: 'fill' })
    .removeAlpha()
    .raw()
    .toBuffer();
  const cells: number[][][] = [];
  for (let row = 0; row < GRID_ROWS; row++) {
    const line: number[][] = [];
    for (let col = 0; col < GRID_COLS; col++) {
      const i = (row * GRID_COLS + col) * 3;
      line.push([raw[i], raw[i + 1], raw[i + 2]]);
    }
    cells.push(line);
  }
  return { cells, aspect: meta.width / meta.height };
}

async function stripInkProfile(
  input: string | Buffer,
  strip: { x: number; y: number; w: number; h: number; cols: number; rows: number; mode: 'colInk' | 'rowInk' },
): Promise<number[]> {
  const meta = await sharp(input).metadata();
  const width = meta.width ?? 0;
  const height = meta.height ?? 0;
  const left = Math.min(Math.round(strip.x * width), Math.max(0, width - 1));
  const top = Math.min(Math.round(strip.y * height), Math.max(0, height - 1));
  const w = Math.max(1, Math.min(Math.round(strip.w * width), width - left));
  const h = Math.max(1, Math.min(Math.round(strip.h * height), height - top));
  const stats = await sharp(input)
    .extract({ left, top, width: w, height: h })
    .greyscale()
    .resize(strip.cols, strip.rows, { fit: 'fill' })
    .raw()
    .toBuffer();
  const bands = strip.mode === 'colInk' ? strip.cols : strip.rows;
  const across = strip.mode === 'colInk' ? strip.rows : strip.cols;
  const profile: number[] = [];
  for (let i = 0; i < bands; i++) {
    let min = 255;
    for (let j = 0; j < across; j++) {
      const v = strip.mode === 'colInk' ? stats[j * strip.cols + i] : stats[i * strip.cols + j];
      min = Math.min(min, v);
    }
    profile.push(min);
  }
  return profile;
}

export async function compareCardPicture(
  renderInput: string | Buffer,
  sampleInput: string | Buffer,
  options: {
    cellTolerance?: number;
    maxMismatchRatio?: number;
    maxAspectDelta?: number;
    /** Content bounding box of the render inside the capture (same frame as the sample). */
    renderContentBox?: { left: number; top: number; width: number; height: number };
  } = {},
): Promise<CardPictureVerdict> {
  const cellTolerance = options.cellTolerance ?? CELL_TOLERANCE;
  const maxMismatchRatio = options.maxMismatchRatio ?? MAX_MISMATCH_RATIO;
  const maxAspectDelta = options.maxAspectDelta ?? MAX_ASPECT_DELTA;

  // Normalise the render onto the sample's content frame so cells and probes
  // share coordinates.
  let renderImage: string | Buffer = renderInput;
  if (options.renderContentBox) {
    renderImage = await sharp(renderInput)
      .extract({
        left: Math.max(0, Math.round(options.renderContentBox.left)),
        top: Math.max(0, Math.round(options.renderContentBox.top)),
        width: Math.max(1, Math.round(options.renderContentBox.width)),
        height: Math.max(1, Math.round(options.renderContentBox.height)),
      })
      .resize(880, 1160, { fit: 'fill' })
      .png()
      .toBuffer();
  }

  const render = await cellColours(renderImage);
  const sample = await cellColours(sampleInput);
  const aspectDelta = Math.abs(render.aspect - sample.aspect) / sample.aspect;

  let mismatchedCells = 0;
  const worst: CardPictureVerdict['worst'] = [];
  for (let row = 0; row < GRID_ROWS; row++) {
    for (let col = 0; col < GRID_COLS; col++) {
      const a = render.cells[row][col];
      const b = sample.cells[row][col];
      const delta = Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
      if (delta > cellTolerance) mismatchedCells += 1;
      worst.push({ col, row, delta });
    }
  }
  worst.sort((x, y) => y.delta - x.delta);
  const totalCells = GRID_COLS * GRID_ROWS;
  const mismatchedRatio = mismatchedCells / totalCells;

  const strips: StripResult[] = [];
  for (const strip of STRIP_PROBES) {
    // Ink presence per column (min luminance down the strip) or per row —
    // insensitive to small alignment offsets, sensitive to presence.
    const bands = strip.mode === 'colInk' ? strip.cols : strip.rows;
    const profileA = await stripInkProfile(renderImage, strip);
    const profileB = await stripInkProfile(sampleInput, strip);
    let mismatched = 0;
    for (let i = 0; i < bands; i++) {
      if (Math.abs(profileA[i] - profileB[i]) > strip.tolerance) mismatched += 1;
    }
    strips.push({ name: strip.name, mismatched, cells: bands, ok: mismatched <= strip.maxMismatch });
  }

  return {
    ok: mismatchedRatio <= maxMismatchRatio && aspectDelta <= maxAspectDelta && strips.every(p => p.ok),
    aspect: render.aspect,
    sampleAspect: sample.aspect,
    aspectDelta,
    mismatchedCells,
    totalCells,
    mismatchedRatio,
    strips,
    worst: worst.slice(0, 8),
    normalizedRender: options.renderContentBox
      ? await sharp(renderImage).png().toBuffer()
      : undefined,
  };
}
