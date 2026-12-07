// Shared board → Type-steps text for Copy as steps (DT-AI-05) and Load steps (DT-AI-07).
// Local only — no network / no LLM.

import { renameNodeInSource, toDslSource } from '../utils/sourceText';
import { parseDiagram } from './parser';
import { flowStepList, flowToPlainSteps } from './flowToPlainSteps';
import { diagramMatchesRoleLanes, plainStepsToDSL } from './plainSteps';

/**
 * DT-AI-27: Load steps ticks Lanes by role only when the board's lanes are
 * the role lanes. Anything else (no lanes, a custom swimlane) leaves it off.
 */
export function sourceMatchesRoleLanes(dslText: string): boolean {
  try {
    return diagramMatchesRoleLanes(parseDiagram(toDslSource(dslText, 'flow')));
  } catch {
    return false;
  }
}

/** Serialize current editor source (DSL or Mermaid flow) to plain Type steps text. */
export function plainStepsFromBoardSource(dslText: string): string {
  const source = toDslSource(dslText, 'flow');
  const parsed = parseDiagram(source);
  return flowToPlainSteps(parsed);
}

/**
 * DT-AI-09: seeding Type steps when a template is picked. Only the AI workflow
 * template pre-fills Type steps (with the same serializer Load/Copy use);
 * every other template id returns null (no mass auto-seed).
 * Throws for an empty/unsuitable board — the caller shows the teachable toast
 * and leaves the existing Type steps text untouched.
 */
export function seedTypeStepsForTemplate(templateId: string, templateDsl: string): string | null {
  if (templateId !== 'flow-ai-workflow') return null;
  return plainStepsFromBoardSource(templateDsl);
}

/**
 * Opening a skill- or MCP-authored flow board fills Type steps from the source.
 * Other modes and unmarked boards return null so their editors stay as they are.
 * Unreadable source returns null; the caller still opens the text editor.
 */
export function seedTypeStepsForSkillBoard(
  mode: string,
  dslText: string,
  skillAuthored?: boolean,
): string | null {
  if (skillAuthored !== true || mode !== 'flow') return null;
  return seedTypeStepsForOpenAsText(mode, dslText);
}

/**
 * Home "Open as text" fills Type steps for any flow board, skill-written or
 * human-typed. Other modes return null; the caller still opens the text editor.
 * Unreadable or empty source returns null.
 */
export function seedTypeStepsForOpenAsText(mode: string, dslText: string): string | null {
  if (mode !== 'flow') return null;
  try {
    const text = plainStepsFromBoardSource(dslText);
    return text.trim() ? text : null;
  } catch {
    return null;
  }
}

/** Apply serializer output into Type steps panel state (opens panel). */
export function applyLoadedPlainSteps(
  _prevStepsText: string,
  payload: string,
): { stepsText: string; showSteps: true } {
  return { stepsText: payload, showSteps: true };
}

/** Empty flow source for a new blank board started by typing. No starter nodes. */
export function blankTypableFlowSource(title = 'Untitled Workflow'): string {
  const name = title.trim() || 'Untitled Workflow';
  return `diagram: flow\ntitle: ${name}\ndirection: LR\n`;
}

/** Title line from flow source, without surrounding quotes. */
export function typedFlowTitle(dslText: string): string {
  const raw = dslText.match(/^\s*title\s*:\s*(.+)\s*$/im)?.[1]?.trim() ?? '';
  return raw.replace(/^["']|["']$/g, '').trim() || 'Untitled Workflow';
}

/**
 * Typed steps are the source for a new blank Home flow.
 * Empty text restores the blank flow. Unreadable text returns null so the
 * canvas stays on the last readable source. Uses the same local converter as
 * Build board — no skill run.
 */
export function flowSourceFromTypedSteps(
  text: string,
  opts: { title?: string; lanesByRole?: boolean } = {},
): string | null {
  const title = opts.title?.trim() || 'Untitled Workflow';
  if (!text.trim()) return blankTypableFlowSource(title);
  try {
    return plainStepsToDSL(text, { title, lanesByRole: opts.lanesByRole });
  } catch {
    return null;
  }
}

/** Plain steps for the live board, or null when there is nothing to type. */
export function stepsMatchingBoard(dslText: string): string | null {
  try {
    const text = plainStepsFromBoardSource(dslText);
    return text.trim() ? text : null;
  } catch {
    return null;
  }
}

const STEP_PREFIX = /^(if|then|else)\s+/i;
const ROLE_PREFIX = /^(human|model|tool|check|data|file|user|assistant|ai|system|memory|db)(?::\s*|\s+)/i;

/**
 * New words for one plain step, or null when the line is a loop, a parallel
 * fork, a note, or a change of If/then/else or role. Those stay on the
 * existing whole-board converter.
 */
function plainLabelEdit(before: string, after: string): string | null {
  if (/\bgo back to\b/i.test(before) || /\bgo back to\b/i.test(after)) return null;
  if (/\band at the same time\b/i.test(before) || /\band at the same time\b/i.test(after)) return null;
  if (before.includes(' — ') || after.includes(' — ') || before.includes(' -- ') || after.includes(' -- ')) return null;
  const beforePrefix = before.match(STEP_PREFIX)?.[0] ?? '';
  const afterPrefix = after.match(STEP_PREFIX)?.[0] ?? '';
  if (beforePrefix.toLowerCase() !== afterPrefix.toLowerCase()) return null;
  const beforeRest = before.slice(beforePrefix.length).trim();
  const afterRest = after.slice(afterPrefix.length).trim();
  const beforeRole = beforeRest.match(ROLE_PREFIX)?.[0] ?? '';
  const afterRole = afterRest.match(ROLE_PREFIX)?.[0] ?? '';
  if (beforeRole.toLowerCase() !== afterRole.toLowerCase()) return null;
  const label = afterRest.slice(afterRole.length).trim();
  return label || null;
}

/**
 * #155: a text edit that only renames plain steps. Uses the same node rename
 * as a canvas F2, so the rest of a skill-authored source stays in place.
 * Returns null when the edit is not a plain rename; the caller then uses the
 * whole-board converter.
 */
export function flowSourceForPlainLabelEdits(
  currentDsl: string,
  previousSteps: string,
  nextSteps: string,
): string | null {
  if (previousSteps === nextSteps) return null;
  const before = previousSteps.split('\n');
  const after = nextSteps.split('\n');
  if (before.length !== after.length || before.length === 0) return null;
  const edits: { index: number; label: string }[] = [];
  for (let index = 0; index < before.length; index += 1) {
    if (before[index] === after[index]) continue;
    const label = plainLabelEdit(before[index], after[index]);
    if (!label) return null;
    edits.push({ index, label });
  }
  if (edits.length === 0) return null;

  let parsed;
  try {
    parsed = parseDiagram(currentDsl);
  } catch {
    return null;
  }
  let steps;
  try {
    steps = flowStepList(parsed);
  } catch {
    return null;
  }
  if (steps.length !== before.length) return null;

  const seen = new Set<string>();
  let dsl = currentDsl;
  for (const edit of edits) {
    const step = steps[edit.index];
    if (!step || seen.has(step.id)) return null;
    seen.add(step.id);
    const node = parsed.nodes.find(candidate => candidate.id === step.id);
    if (!node) return null;
    const renamed = renameNodeInSource(dsl, node, edit.label);
    if (renamed === dsl) return null;
    dsl = renamed;
  }
  return stepsMatchingBoard(dsl) === nextSteps ? dsl : null;
}

/**
 * #155: typed steps stay the source. Write them into the board only when they
 * no longer match the steps the board already shows, or when Lanes by role
 * disagrees with the board. Matching text leaves a skill-authored source as it is.
 */
export function flowSourceWhenStepsDiverge(
  currentDsl: string,
  stepsText: string,
  opts: { title?: string; lanesByRole?: boolean } = {},
): string | null {
  const next = flowSourceFromTypedSteps(stepsText, opts);
  if (!next || next === currentDsl) return null;
  const already = stepsMatchingBoard(currentDsl);
  if (already !== null && already === stepsText) {
    const wantsLanes = opts.lanesByRole === true;
    if (wantsLanes === sourceMatchesRoleLanes(currentDsl)) return null;
  }
  return next;
}
