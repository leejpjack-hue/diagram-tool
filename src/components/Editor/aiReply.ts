// DT-AI-COST-01 — turn a pasted AI reply into Type steps on this device.
// Mermaid flowchart/graph and native `diagram: flow` go through the existing
// parsers (mermaidFlow via parseDiagram, then flowToPlainSteps). Text that is
// already Type steps is returned unchanged. Nothing is uploaded.

import { flowToPlainSteps } from '../../parser/flowToPlainSteps';
import {
  firstSignificantLine,
  isMermaidFlow,
  isMermaidSequence,
  unsupportedMermaidOpenError,
} from '../../parser/mermaidFlow';
import { isMermaidGantt } from '../../parser/mermaidGantt';
import { parseDiagram } from '../../parser/parser';

/**
 * Local approximate token count. One token per four characters, rounded up.
 * This is not a model tokenizer. The count never leaves the browser.
 */
export function approximateTokensFromChars(chars: number): number {
  if (!Number.isFinite(chars) || chars <= 0) return 0;
  return Math.ceil(chars / 4);
}

/** Same sentence plainStepsToDSL throws when a paste has no steps. */
export const AI_REPLY_NOT_STEPS_ERROR =
  'No steps found. Type one step per line, e.g. "Check email", "then Send reply", "If error then Retry".';

export type AiReplyToStepsResult =
  | { ok: true; steps: string }
  | { ok: false; error: string };

const STEP_MARKER =
  /\b(?:then|else|if)\b|go back to|back to|repeat from|retry from|and at the same time|in parallel with|\bmeanwhile\b|^(?:human|user|model|assistant|ai|tool|check|system|data|memory|db|file)\s*:/i;

function errorMessage(err: unknown): string {
  return err instanceof Error && err.message ? err.message : AI_REPLY_NOT_STEPS_ERROR;
}

function isNativeFlowSource(text: string): boolean {
  return /^diagram:\s*flow\b/i.test(firstSignificantLine(text));
}

function isOtherDiagram(text: string): boolean {
  if (isMermaidSequence(text) || isMermaidGantt(text)) return true;
  return /^diagram:\s*(architecture|gantt|sequence)\b/i.test(firstSignificantLine(text));
}

/** A real flowchart/graph header or a link, not a step that merely starts with "graph". */
function isMermaidFlowAttempt(text: string): boolean {
  if (!isMermaidFlow(text)) return false;
  const first = firstSignificantLine(text);
  if (/^(?:flowchart|graph)(?:\s+(?:TB|TD|BT|RL|LR))?\s*;?\s*$/i.test(first)) return true;
  return /-->|==>|-\.->|\bsubgraph\b/i.test(text);
}

function lineIsProse(line: string): boolean {
  const sentences = line.match(/[.!?](?=\s|$)/g);
  if (sentences && sentences.length >= 2) return true;
  const words = line.split(/\s+/).filter(Boolean);
  if (words.length >= 12 && !STEP_MARKER.test(line)) return true;
  if (words.length >= 8 && /[.!?]$/.test(line) && !STEP_MARKER.test(line)) return true;
  return false;
}

function looksLikeProse(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) return true;
  const lines = text.split('\n').map(line => line.trim()).filter(Boolean);
  if (lines.length === 0) return true;
  return lines.some(lineIsProse);
}

function stepsFromFlowSource(text: string): AiReplyToStepsResult {
  try {
    const parsed = parseDiagram(text);
    if (parsed.mode !== 'flow') return { ok: false, error: AI_REPLY_NOT_STEPS_ERROR };
    return { ok: true, steps: flowToPlainSteps(parsed) };
  } catch (err) {
    return { ok: false, error: errorMessage(err) };
  }
}

/**
 * Normalize a pasted AI reply into Type steps.
 * Already-Type-steps text is returned byte-for-byte. Unsupported Mermaid and
 * prose return the existing paste / steps error and must not be written.
 */
export function aiReplyToTypeSteps(text: string): AiReplyToStepsResult {
  const unsupported = unsupportedMermaidOpenError(text);
  if (unsupported) return { ok: false, error: unsupported };

  if (isMermaidFlowAttempt(text) || isNativeFlowSource(text)) {
    return stepsFromFlowSource(text);
  }

  if (isOtherDiagram(text) || looksLikeProse(text)) {
    return { ok: false, error: AI_REPLY_NOT_STEPS_ERROR };
  }

  return { ok: true, steps: text };
}
