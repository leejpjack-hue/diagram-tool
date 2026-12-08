const MAX_WIDTH = 1280;
const MAX_HEIGHT = 720;

/** Even pixel size, capped so a local H.264 encode stays a short slideshow. */
export function evenFrameSize(width: number, height: number): { width: number; height: number } {
  const safeWidth = Math.max(2, width);
  const safeHeight = Math.max(2, height);
  const scale = Math.min(1, MAX_WIDTH / safeWidth, MAX_HEIGHT / safeHeight);
  return {
    width: Math.max(2, Math.floor((safeWidth * scale) / 2) * 2),
    height: Math.max(2, Math.floor((safeHeight * scale) / 2) * 2),
  };
}

export async function canvasesFromShots(shots: string[]): Promise<HTMLCanvasElement[]> {
  const images = await Promise.all(shots.map(loadImage));
  const first = images[0];
  if (!first) return [];
  const size = evenFrameSize(first.naturalWidth, first.naturalHeight);
  return images.map(image => {
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Could not capture the walk.');
    context.fillStyle = '#FDFDFD';
    context.fillRect(0, 0, size.width, size.height);
    context.drawImage(image, 0, 0, size.width, size.height);
    return canvas;
  });
}

/**
 * Browser-local MP4. Mediabunny muxes WebCodecs frames in this tab.
 * Nothing is uploaded.
 */
export async function encodeCanvasesToMp4(frames: HTMLCanvasElement[]): Promise<ArrayBuffer> {
  const first = frames[0];
  if (!first) throw new Error('Could not capture the walk.');
  const {
    BufferTarget,
    CanvasSource,
    Mp4OutputFormat,
    Output,
    Quality,
    getFirstEncodableVideoCodec,
  } = await import('mediabunny');

  const format = new Mp4OutputFormat({ fastStart: 'in-memory' });
  const codec = await getFirstEncodableVideoCodec(format.getSupportedVideoCodecs(), {
    width: first.width,
    height: first.height,
  });
  if (!codec || typeof VideoEncoder === 'undefined') {
    throw new Error('This browser cannot encode an MP4 on this device.');
  }

  const stage = document.createElement('canvas');
  stage.width = first.width;
  stage.height = first.height;
  const context = stage.getContext('2d');
  if (!context) throw new Error('Could not capture the walk.');

  const target = new BufferTarget();
  const output = new Output({ format, target });
  const source = new CanvasSource(stage, {
    codec,
    quality: new Quality('high'),
    keyFrameInterval: 1,
    latencyMode: 'quality',
    hardwareAcceleration: 'prefer-software',
  });
  output.addVideoTrack(source);
  await output.start();
  for (let index = 0; index < frames.length; index += 1) {
    context.drawImage(frames[index], 0, 0, stage.width, stage.height);
    await source.add(index, 1, { keyFrame: true });
  }
  await output.finalize();
  const buffer = target.buffer;
  if (!buffer || buffer.byteLength < 8) throw new Error('Could not encode the walk.');
  return buffer;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Could not capture the walk.'));
    image.src = src;
  });
}
