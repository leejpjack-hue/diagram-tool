import { describe, expect, it } from 'vitest';
import { evenFrameSize } from './encodeWalkMp4';

describe('evenFrameSize', () => {
  it('keeps a small even frame and caps a large one on even pixels', () => {
    expect(evenFrameSize(800, 500)).toEqual({ width: 800, height: 500 });
    expect(evenFrameSize(2000, 1000)).toEqual({ width: 1280, height: 640 });
    expect(evenFrameSize(101, 51)).toEqual({ width: 100, height: 50 });
  });
});
