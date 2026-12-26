import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SequenceCanvas } from './SequenceCanvas';
import { useDiagramStore } from '../../store/diagramStore';
import { plainSequenceToMermaid } from '../../parser/plainSequence';
import type { IconStyleId } from '../Canvas/iconStyles';

const NESTED = 'loop retry\n  User asks Agent: send request\n  alt ok\n    Agent calls Tool: run task\n  else fail\n    Agent replies User: show error\n  end\nend\nUser tells Agent: done';
const num = (el: Element | null, attr: string) => Number(el?.getAttribute(attr));

function renderSeq(dslText: string, iconStyle: IconStyleId = 'clean') {
  useDiagramStore.setState({ dslText, parsedDiagram: null, diagramMode: 'sequence', iconStyle, error: null, walkThroughStep: null, walkThroughStack: [] });
  return render(<SequenceCanvas />);
}

describe('Sequence alt/else and loop frames (DT-SEQ-GROUP-16)', () => {
  it('renders nested loop and alt/else frames without overlapping lifelines or message labels', () => {
    const { container } = renderSeq(plainSequenceToMermaid(NESTED, { title: 'Retry and Branch' }));
    const lifelines = Array.from(container.querySelectorAll('[data-seq-lifeline]'));
    expect(lifelines.map(el => el.getAttribute('data-seq-lifeline'))).toEqual(['User', 'Agent', 'Tool']);
    const [x0, x1] = lifelines.map(el => num(el, 'x1'));

    const frames = Array.from(container.querySelectorAll('[data-testid="seq-frame"]'));
    expect(frames.map(f => [f.getAttribute('data-frame-type'), f.getAttribute('data-frame-depth')])).toEqual([['loop', '0'], ['alt', '1']]);
    const [outer, inner] = frames.map(f => f.querySelector('rect')!);
    expect(num(inner, 'x')).toBeGreaterThan(num(outer, 'x'));
    expect(num(inner, 'x') + num(inner, 'width')).toBeLessThan(num(outer, 'x') + num(outer, 'width'));
    expect(num(inner, 'y')).toBeGreaterThan(num(outer, 'y') + 22);
    expect(num(inner, 'y') + num(inner, 'height')).toBeLessThan(num(outer, 'y') + num(outer, 'height'));

    for (const pill of Array.from(container.querySelectorAll('[data-testid="seq-frame-pill"]'))) {
      expect(num(pill, 'x') + num(pill, 'width')).toBeLessThan(x0);
    }
    const chips = [
      ...Array.from(container.querySelectorAll('[data-testid="seq-frame-label-chip"] > rect')),
      ...Array.from(container.querySelectorAll('[data-testid="seq-frame-else"] > rect')),
    ];
    expect(chips).toHaveLength(3);
    for (const chip of chips) {
      expect(num(chip, 'x')).toBeGreaterThan(x0);
      expect(num(chip, 'x') + num(chip, 'width')).toBeLessThan(x1);
      expect(chip.getAttribute('fill')).toBe('#ffffff');
    }

    const bands = [...Array.from(container.querySelectorAll('[data-testid="seq-frame-pill"]')), ...Array.from(container.querySelectorAll('[data-testid="seq-frame-else"] > rect'))]
      .map(r => ({ top: num(r, 'y'), bottom: num(r, 'y') + num(r, 'height') }));
    const labels = Array.from(container.querySelectorAll('[data-testid="seq-message-label"]'));
    expect(labels).toHaveLength(4);
    for (const label of labels) {
      const y = num(label, 'y');
      for (const b of bands) expect(y - 12 < b.bottom && y + 2 > b.top).toBe(false);
    }
    expect(container.querySelector('[data-testid="seq-frame-else-label"]')?.textContent).toBe('[fail]');
  });

  it('renders single-participant loop frames and Blueprint chips without clipping or lifeline overlap', () => {
    const { container } = renderSeq(plainSequenceToMermaid('loop retry up to 3 times\n  Agent calls Agent: poll status\nend'), 'blueprint');
    const x0 = num(container.querySelector('[data-seq-lifeline="Agent"]'), 'x1');
    const pill = container.querySelector('[data-testid="seq-frame-pill"]');
    const chip = container.querySelector('[data-testid="seq-frame-label-chip"] > rect');
    const box = container.querySelector('[data-testid="seq-frame"] > rect');
    expect(num(pill, 'x') + num(pill, 'width')).toBeLessThan(x0);
    expect(num(chip, 'x')).toBeGreaterThan(x0);
    expect(chip?.getAttribute('fill')).toBe('#0b1f3a');
    expect(num(box, 'x') + num(box, 'width')).toBeGreaterThan(num(chip, 'x') + num(chip, 'width'));
    expect(num(container.querySelector('svg'), 'width')).toBeGreaterThan(num(box, 'x') + num(box, 'width'));
  });
});
