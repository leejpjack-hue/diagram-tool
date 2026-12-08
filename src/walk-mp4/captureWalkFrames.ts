import { flowStepList } from '../parser/flowToPlainSteps';
import { useDiagramStore } from '../store/diagramStore';
import { SATURDAY_JP_CAPTION_SCRIPT, planWalkFrames, type WalkFramePlan } from './saturdayJpCaptions';

/**
 * Steps the shipped walk from the start and captures one shot per step.
 * The store walker supplies the order and the current-step highlight.
 */
export async function captureWalkFrames(
  capture: () => Promise<string | null>,
): Promise<string[]> {
  const state = useDiagramStore.getState();
  if (state.diagramMode !== 'flow' || !state.parsedDiagram) {
    throw new Error('Export walk as MP4 works on Flow boards. Switch to Flow, then try again.');
  }

  let steps;
  try {
    steps = flowStepList(state.parsedDiagram);
  } catch (error) {
    throw error instanceof Error ? error : new Error('No steps on this board yet.');
  }
  const frames = planWalkFrames(steps);
  if (frames.length === 0) {
    throw new Error('No steps on this board yet. Add a few nodes, or use Type steps to build one.');
  }

  const previousStep = state.walkThroughStep;
  const previousStack = state.walkThroughStack.slice();
  const { fontFamily, fontWeight } = SATURDAY_JP_CAPTION_SCRIPT;
  await document.fonts.load(`${fontWeight} 12px "${fontFamily}"`).catch(() => undefined);
  await document.fonts.ready;

  const shots: string[] = [];
  try {
    for (const frame of frames) {
      showWalkFrame(frame);
      await waitForCaption(frame.caption);
      const shot = await capture();
      if (!shot) throw new Error('Could not capture the walk.');
      shots.push(shot);
    }
  } finally {
    useDiagramStore.setState({
      walkCaptionOverride: null,
      walkThroughStep: previousStep,
      walkThroughStack: previousStack,
    });
  }
  return shots;
}

function showWalkFrame(frame: WalkFramePlan): void {
  useDiagramStore.setState(state => {
    if (frame.index === 0 || state.walkThroughStep === null) {
      return {
        walkCaptionOverride: frame.caption,
        walkThroughStep: 0,
        walkThroughStack: [],
      };
    }
    // Same stack update Next uses, so the highlight follows the shipped walk.
    return {
      walkCaptionOverride: frame.caption,
      walkThroughStep: frame.index,
      walkThroughStack: [...state.walkThroughStack, state.walkThroughStep],
    };
  });
}

async function waitForCaption(caption: string): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < 8_000) {
    const text = document.querySelector('[data-testid="walk-through-caption"]')?.textContent ?? '';
    if (text.includes(caption)) {
      await nextFrame();
      await nextFrame();
      return;
    }
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw new Error('Walk caption did not update.');
}

function nextFrame(): Promise<void> {
  return new Promise(resolve => requestAnimationFrame(() => resolve()));
}
