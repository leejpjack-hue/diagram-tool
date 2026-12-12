import { describe, expect, it } from 'vitest';
import { Position } from '@xyflow/react';
import { cardLabelShift } from '../components/Canvas/cardEdgeAttach';
import { gutterSideForReturn } from '../components/Canvas/loopEdge';
import { parseDiagram } from '../parser/parser';
import { cardNodeBox, forwardEdges, layoutCardFlow, measureCardInner } from './cardFlowLayout';

const MOA = `%% Sat 12 MOA
flowchart TB
  S["S Driver"] -->|"tool"| J["Jev"]
  S -->|"final"| P["Panel"]
  J -->|"ok"| T["Run tool"]
  J -->|"hard"| R["Reviewer 2"]
  R -->|"ok"| T
  T -->|"loop"| S
  P --> F["One answer"]
`;

function moaModel() {
  const parsed = parseDiagram(MOA);
  const nodes = parsed.nodes
    .filter(node => node.type === 'flow')
    .map(node => ({
      id: node.id,
      type: node.type === 'flow' && node.properties.nodeType === 'decision' ? 'decision' : 'flow',
    }));
  const edges = parsed.edges.map(edge => ({ from: edge.from, to: edge.to }));
  return { parsed, nodes, edges, positions: layoutCardFlow(nodes, edges, 'TB') };
}

describe('layoutCardFlow — pasted MOA path', () => {
  it('drops the loop back to S Driver and keeps the reviewer edge', () => {
    const { nodes, edges } = moaModel();
    const order = nodes.map(node => node.id);
    const forward = forwardEdges(order, edges);
    const back = edges.filter(edge => !forward.some(item => item.from === edge.from && item.to === edge.to));
    expect(back).toEqual([{ from: 't', to: 's' }]);
    expect(forward.some(edge => edge.from === 'r' && edge.to === 't')).toBe(true);
  });

  it('keeps S on top, Jev left, Panel right, and the lower nodes clear of Panel', () => {
    const { nodes, positions } = moaModel();
    const at = (id: string) => {
      const pos = positions.get(id);
      expect(pos, id).toBeDefined();
      return pos!;
    };
    const box = (id: string) => cardNodeBox(nodes.find(node => node.id === id)!.type);
    const s = at('s');
    const j = at('j');
    const p = at('p');
    const t = at('t');
    const r = at('r');
    const f = at('f');
    const panel = box('p');
    const run = box('t');
    const reviewer = box('r');
    const jev = box('j');

    expect(s.y).toBeLessThan(j.y);
    expect(s.y).toBeLessThan(p.y);
    expect(j.x).toBeLessThan(p.x);
    expect(t.y).toBeGreaterThan(j.y + jev.h - 1);
    expect(r.y).toBeGreaterThan(j.y + jev.h - 1);
    expect(f.y).toBeGreaterThan(p.y);
    expect(t.x).toBeLessThan(r.x);

    const clusterRight = Math.max(j.x + jev.w, t.x + run.w, r.x + reviewer.w);
    expect(p.x).toBeGreaterThanOrEqual(clusterRight);
    expect(p.x + panel.w).toBeGreaterThan(r.x);

    // The return channel sits left of every node.
    const leftmost = Math.min(s.x, j.x, p.x, t.x, r.x, f.x);
    expect(leftmost).toBeGreaterThanOrEqual(64);
    expect(t.x).toBe(leftmost);
  });

  it('lifts the stepped ok and hard labels clear of the crossbar and keeps tool beside the drop', () => {
    const { nodes, positions, parsed } = moaModel();
    const center = (id: string) => {
      const pos = positions.get(id)!;
      const box = cardNodeBox(nodes.find(node => node.id === id)!.type);
      return { x: pos.x + box.w / 2, y: pos.y + box.h / 2 };
    };
    const labelOf = (from: string, to: string) => parsed.edges.find(edge => edge.from === from && edge.to === to)!.label!;
    const s = center('s');
    const j = center('j');
    const t = center('t');
    const r = center('r');

    expect(Math.abs(s.x - j.x)).toBeLessThan(6);
    const tool = cardLabelShift({
      sourceX: s.x,
      sourceY: s.y,
      targetX: j.x,
      targetY: j.y,
      sourcePosition: Position.Bottom,
      targetPosition: Position.Top,
      label: labelOf('s', 'j'),
    });
    expect(tool.y).toBe(0);
    expect(tool.x).not.toBe(0);

    for (const [from, to, source, target] of [
      ['j', 't', j, t],
      ['j', 'r', j, r],
    ] as const) {
      expect(Math.abs(source.x - target.x)).toBeGreaterThanOrEqual(6);
      const shift = cardLabelShift({
        sourceX: source.x,
        sourceY: source.y,
        targetX: target.x,
        targetY: target.y,
        sourcePosition: Position.Bottom,
        targetPosition: Position.Top,
        label: labelOf(from, to),
      });
      expect(shift).toEqual({ x: 0, y: -22 });
      const crossbarY = (source.y + target.y) / 2;
      expect(crossbarY + shift.y + 8).toBeLessThan(crossbarY);
    }

    const flatOk = cardLabelShift({
      sourceX: r.x,
      sourceY: r.y,
      targetX: t.x,
      targetY: t.y,
      sourcePosition: Position.Left,
      targetPosition: Position.Right,
      label: labelOf('r', 't'),
    });
    expect(flatOk).toEqual({ x: 0, y: -22 });
    expect(gutterSideForReturn(t, s, 'TB')).toBe('left');
    expect(gutterSideForReturn(s, j, 'TB')).toBeUndefined();
  });

  it('strips Mermaid quotes from edge labels', () => {
    const { parsed } = moaModel();
    expect(parsed.edges.map(edge => edge.label)).toEqual(['tool', 'final', 'ok', 'hard', 'ok', 'loop', undefined]);
  });

  it('sizes the inner panel to the diagram instead of the tall poster', () => {
    const { nodes, positions } = moaModel();
    const inner = measureCardInner(nodes.map(node => ({ type: node.type, position: positions.get(node.id)! })));
    expect(inner.width).toBeGreaterThan(inner.height * 0.9);
    expect(inner.height).toBeLessThan(1000);
    expect(inner.width).toBeLessThan(1400);
  });
});

describe('layoutCardFlow — other graphs', () => {
  it('stacks a straight chain on the main axis', () => {
    const nodes = [
      { id: 'a', type: 'flow' },
      { id: 'b', type: 'flow' },
      { id: 'c', type: 'flow' },
    ];
    const edges = [
      { from: 'a', to: 'b' },
      { from: 'b', to: 'c' },
    ];
    const positions = layoutCardFlow(nodes, edges, 'TB');
    expect(positions.get('a')!.y).toBeLessThan(positions.get('b')!.y);
    expect(positions.get('b')!.y).toBeLessThan(positions.get('c')!.y);
    expect(positions.get('a')!.x).toBe(positions.get('b')!.x);
  });

  it('places an LR chain along x', () => {
    const nodes = [
      { id: 'a', type: 'decision' },
      { id: 'b', type: 'decision' },
    ];
    const positions = layoutCardFlow(nodes, [{ from: 'a', to: 'b' }], 'LR');
    expect(positions.get('a')!.x).toBeLessThan(positions.get('b')!.x);
  });
});
