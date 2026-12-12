import { describe, expect, it } from 'vitest';
import { gutterSideForReturn, isUpstreamEdge, loopReturnPath } from './loopEdge';

const source = { x: 400, y: 340, width: 160, height: 64 };
const target = { x: 400, y: 100, width: 160, height: 64 };

describe('loop return routing (DT-AI-25)', () => {
  it('TB return channel sits left of both nodes, off the forward column', () => {
    const geometry = loopReturnPath(source, target, 'TB');
    const spine = source.x + source.width / 2;
    expect(geometry.channel).toBeLessThan(source.x);
    expect(geometry.channel).toBeLessThan(target.x);
    expect(geometry.channel).toBeLessThan(spine);
    expect(geometry.path.startsWith('M 400 ')).toBe(true);
  });

  it('LR return channel sits above both nodes, off the forward row', () => {
    const left = { x: 100, y: 220, width: 160, height: 64 };
    const right = { x: 540, y: 220, width: 160, height: 64 };
    const geometry = loopReturnPath(right, left, 'LR');
    const spine = left.y + left.height / 2;
    expect(geometry.channel).toBeLessThan(left.y);
    expect(geometry.channel).toBeLessThan(right.y);
    expect(geometry.channel).toBeLessThan(spine);
  });

  it('keeps the return channel opposite the forward axis', () => {
    const tb = loopReturnPath(source, target, 'TB');
    const spineX = source.x + source.width / 2;
    expect(tb.channel).toBeLessThan(Math.min(source.x, target.x));
    expect(tb.channel).toBeLessThan(spineX);
    expect(tb.path.startsWith(`M ${source.x} `)).toBe(true);

    const left = { x: 100, y: 220, width: 160, height: 64 };
    const right = { x: 540, y: 220, width: 160, height: 64 };
    const lr = loopReturnPath(right, left, 'LR');
    const spineY = left.y + left.height / 2;
    expect(lr.channel).toBeLessThan(Math.min(left.y, right.y));
    expect(lr.channel).toBeLessThan(spineY);
    expect(lr.path).toContain(`V ${lr.channel}`);
  });

  it('can pull both ends onto the node without moving the return channel', () => {
    const plain = loopReturnPath(source, target, 'TB');
    const inset = loopReturnPath(source, target, 'TB', 2);
    expect(inset.channel).toBe(plain.channel);
    expect(inset.path.startsWith('M 402 ')).toBe(true);
    expect(inset.path.endsWith('H 402')).toBe(true);
  });

  it('keeps a top-to-bottom return on the left and a left-to-right return above', () => {
    expect(gutterSideForReturn({ x: 96, y: 520 }, { x: 206, y: 40 }, 'TB')).toBe('left');
    expect(gutterSideForReturn({ x: 206, y: 40 }, { x: 206, y: 280 }, 'TB')).toBeUndefined();
    expect(gutterSideForReturn({ x: 540, y: 220 }, { x: 100, y: 220 }, 'LR')).toBe('top');
  });

  it('treats an upward or leftward target as upstream and ignores forward edges', () => {
    expect(isUpstreamEdge(source, target, 'TB')).toBe(true);
    expect(isUpstreamEdge(target, source, 'TB')).toBe(false);
    expect(isUpstreamEdge({ x: 540, y: 220 }, { x: 100, y: 220 }, 'LR')).toBe(true);
    expect(isUpstreamEdge({ x: 100, y: 220 }, { x: 540, y: 220 }, 'LR')).toBe(false);
    expect(isUpstreamEdge(undefined, target, 'TB')).toBe(false);
  });
});
