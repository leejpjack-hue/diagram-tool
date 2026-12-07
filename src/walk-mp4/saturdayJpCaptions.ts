import scriptJson from './saturday-jp.captions.json' with { type: 'json' };

export interface SaturdayJpCaption {
  step: number;
  nodeId: string;
  walkLine: string;
  ja: string;
}

export interface SaturdayJpCaptionScript {
  boardTitle: string;
  source: string;
  fontFamily: string;
  fontWeight: number;
  fontFile: string;
  fontStack: string[];
  captions: SaturdayJpCaption[];
}

/** Saturday JP demo captions, locked to the shipped walk order of the skill-authored Home board. */
export const SATURDAY_JP_CAPTION_SCRIPT = scriptJson as SaturdayJpCaptionScript;

export interface WalkStepRef {
  id: string;
  line: string;
}

export interface WalkFramePlan {
  index: number;
  step: number;
  total: number;
  nodeId: string;
  caption: string;
}

export function saturdayCaptionFontFamily(
  script: SaturdayJpCaptionScript = SATURDAY_JP_CAPTION_SCRIPT,
): string {
  return script.fontStack
    .map(name => (name === 'sans-serif' ? name : `"${name}"`))
    .join(', ');
}

/**
 * Japanese lines when the walk is the demo board's shipped order.
 * Any other walk keeps its own step lines, in that same order.
 */
export function captionsForWalk(
  steps: readonly WalkStepRef[],
  script: SaturdayJpCaptionScript = SATURDAY_JP_CAPTION_SCRIPT,
): string[] {
  const aligned = steps.length === script.captions.length && steps.every((step, index) => {
    const caption = script.captions[index];
    return caption?.step === index + 1 && caption.nodeId === step.id && caption.walkLine === step.line;
  });
  if (!aligned) return steps.map(step => step.line);
  return script.captions.map(caption => caption.ja);
}

/** Same "Step N of M — label" line the walk overlay already shows. */
export function walkCaptionLine(step: number, total: number, text: string): string {
  return `Step ${step} of ${total} — ${text}`;
}

/** One frame per shipped walk step. The caption is the overlay line for that step. */
export function planWalkFrames(
  steps: readonly WalkStepRef[],
  script: SaturdayJpCaptionScript = SATURDAY_JP_CAPTION_SCRIPT,
): WalkFramePlan[] {
  const lines = captionsForWalk(steps, script);
  return steps.map((step, index) => ({
    index,
    step: index + 1,
    total: steps.length,
    nodeId: step.id,
    caption: walkCaptionLine(index + 1, steps.length, lines[index] ?? ''),
  }));
}
