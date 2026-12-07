import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { flowStepList } from '../parser/flowToPlainSteps';
import { parseDiagram } from '../parser/parser';
import {
  SATURDAY_JP_CAPTION_SCRIPT,
  captionsForWalk,
  planWalkFrames,
  saturdayCaptionFontFamily,
} from './saturdayJpCaptions';

const KANJI = /[\u4e00-\u9fff]/;
const KANA = /[\u3040-\u30ff]/;

describe('Saturday JP caption script', () => {
  const spike = JSON.parse(readFileSync(join(process.cwd(), SATURDAY_JP_CAPTION_SCRIPT.source), 'utf8')) as {
    mermaid: string;
    flow: { title: string };
  };
  const steps = flowStepList(parseDiagram(spike.mermaid));

  it('locks one Japanese line to each shipped walk step before encoding', () => {
    expect(spike.flow.title).toBe(SATURDAY_JP_CAPTION_SCRIPT.boardTitle);
    expect(SATURDAY_JP_CAPTION_SCRIPT.fontStack[0]).toBe('Noto Sans JP');
    expect(SATURDAY_JP_CAPTION_SCRIPT.fontWeight).toBe(600);
    expect(captionsForWalk(steps)).toEqual(SATURDAY_JP_CAPTION_SCRIPT.captions.map(caption => caption.ja));

    const frames = planWalkFrames(steps);
    expect(frames).toHaveLength(steps.length);
    frames.forEach((frame, index) => {
      const caption = SATURDAY_JP_CAPTION_SCRIPT.captions[index];
      expect(frame.nodeId).toBe(steps[index].id);
      expect(frame.step).toBe(index + 1);
      expect(frame.caption).toBe(`Step ${index + 1} of ${steps.length} — ${caption.ja}`);
      expect(caption.ja).toMatch(KANJI);
      expect(caption.ja).toMatch(KANA);
    });
  });

  it('keeps another walk on its own step lines', () => {
    const other = [{ id: 'a', line: 'Ask a question' }];
    expect(captionsForWalk(other)).toEqual(['Ask a question']);
    expect(planWalkFrames(other)[0]?.caption).toBe('Step 1 of 1 — Ask a question');
  });

  it('ships a Noto Sans JP subset as the first face in the caption stack', () => {
    expect(saturdayCaptionFontFamily().startsWith('"Noto Sans JP"')).toBe(true);
    const font = readFileSync(join(process.cwd(), SATURDAY_JP_CAPTION_SCRIPT.fontFile));
    expect(font.subarray(0, 4).toString('ascii')).toBe('wOF2');
    expect(font.length).toBeGreaterThan(8_000);
  });
});
