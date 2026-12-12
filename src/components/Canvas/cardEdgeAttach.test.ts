import { describe, expect, it } from 'vitest';
import { Position } from '@xyflow/react';
import { attachToNodeOutline, straightenAlignedCardEdge } from './cardEdgeAttach';

const box = { x: 200, y: 40, width: 120, height: 120 };

describe('attachToNodeOutline', () => {
  it('pulls a handle that sits outside a card onto the card edge', () => {
    const point = attachToNodeOutline(
      { x: 400, y: 129 },
      Position.Bottom,
      { x: 340, y: 40, width: 340, height: 84 },
      false,
    );
    expect(point).toEqual({ x: 400, y: 124 });
  });

  it('keeps a centred diamond exit on the bottom point', () => {
    const point = attachToNodeOutline({ x: 260, y: 165 }, Position.Bottom, box, true);
    expect(point.x).toBeCloseTo(260, 5);
    expect(point.y).toBeLessThan(160);
    expect(point.y).toBeGreaterThan(157);
  });

  it('moves an off-centre bottom handle up onto the diamond edge', () => {
    const point = attachToNodeOutline({ x: 240, y: 165 }, Position.Bottom, box, true);
    expect(point.y).toBeLessThan(160);
    expect(point.x).toBeLessThan(260);
    const hx = 60;
    const hy = 60;
    const norm = Math.abs(point.x - 260) / hx + Math.abs(point.y - 100) / hy;
    expect(norm).toBeLessThan(1);
    expect(norm).toBeGreaterThan(0.9);
  });
});

describe('straightenAlignedCardEdge', () => {
  it('removes a sub-pixel sideways step on a vertical arrow', () => {
    const aligned = straightenAlignedCardEdge(
      { x: 260, y: 160 },
      { x: 260.4, y: 280 },
      Position.Bottom,
      Position.Top,
    );
    expect(aligned.source.x).toBeCloseTo(aligned.target.x, 5);
  });

  it('leaves a real sideways offset alone', () => {
    const offset = straightenAlignedCardEdge(
      { x: 240, y: 160 },
      { x: 266, y: 280 },
      Position.Bottom,
      Position.Top,
    );
    expect(offset.source.x).toBe(240);
    expect(offset.target.x).toBe(266);
  });
});
