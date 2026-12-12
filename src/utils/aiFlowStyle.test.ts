import { beforeEach, describe, expect, it } from 'vitest';
import { useDiagramStore } from '../store/diagramStore';
import { aiFlowDefaultStyle, applyAiFlowDefaultStyle, styleForBoardOpen } from './aiFlowStyle';

function reset(style: Partial<Parameters<typeof useDiagramStore.setState>[0]> = {}) {
  useDiagramStore.setState({
    diagramMode: 'flow',
    iconStyle: 'clean',
    styleChosen: false,
    isReadOnlyShared: false,
    ...style,
  } as Parameters<typeof useDiagramStore.setState>[0]);
}

describe('DT-STYLE-02 Card default for AI-drawn flows', () => {
  beforeEach(() => reset());

  it('takes Card on a fresh flow board with no saved or chosen style', () => {
    expect(aiFlowDefaultStyle()).toBe('card');
    applyAiFlowDefaultStyle();
    expect(useDiagramStore.getState().iconStyle).toBe('card');
  });

  it('keeps Clean on a non-flow board', () => {
    reset({ diagramMode: 'architecture' });
    expect(aiFlowDefaultStyle()).toBeNull();
  });

  it('never overrides a style a person picked', () => {
    reset({ styleChosen: true });
    expect(aiFlowDefaultStyle()).toBeNull();
    applyAiFlowDefaultStyle();
    expect(useDiagramStore.getState().iconStyle).toBe('clean');
  });

  it('never overrides a saved style, including a saved Clean choice', () => {
    reset({ iconStyle: 'line' });
    expect(aiFlowDefaultStyle()).toBeNull();
    reset({ iconStyle: 'blueprint' });
    applyAiFlowDefaultStyle();
    expect(useDiagramStore.getState().iconStyle).toBe('blueprint');
  });

  it('pins a style as chosen when the picker commits it', () => {
    reset();
    useDiagramStore.getState().setIconStyle('line');
    expect(useDiagramStore.getState().styleChosen).toBe(true);
  });

  it('does not pin a choice for restore calls (trackHistory false)', () => {
    reset({ styleChosen: false });
    useDiagramStore.getState().setIconStyle('line', false);
    expect(useDiagramStore.getState().styleChosen).toBe(false);
  });

  describe('styleForBoardOpen', () => {
    it('keeps a saved style on any board', () => {
      expect(styleForBoardOpen({ iconStyle: 'line' })).toBe('line');
      expect(styleForBoardOpen({ iconStyle: 'blueprint', skillAuthored: true, mode: 'flow' })).toBe('blueprint');
    });

    it('opens a skill-authored flow with no saved style in Card', () => {
      expect(styleForBoardOpen({ skillAuthored: true, mode: 'flow' })).toBe('card');
      expect(styleForBoardOpen({ iconStyle: undefined, skillAuthored: true, mode: 'flow' })).toBe('card');
    });

    it('keeps skill-authored non-flow boards and human boards without a style on Clean', () => {
      expect(styleForBoardOpen({ skillAuthored: true, mode: 'architecture' })).toBeUndefined();
      expect(styleForBoardOpen({ mode: 'flow' })).toBeUndefined();
      expect(styleForBoardOpen({})).toBeUndefined();
    });
  });
});
