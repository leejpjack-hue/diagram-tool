// DT-DIFF-EXPORT-12 (#204) + DT-HAND-02 (#221): build a compact, local-only
// markdown handback block starting with one fixed instruction line naming the
// number of changes, followed immediately by the bulleted human edits, the
// current typed workflow, and any remaining Design-check flags.

export type HandbackMode = 'flow' | 'sequence';

export interface HandbackFlag {
  tag: string;
  message: string;
}

export interface BuildAiHandbackInput {
  mode: HandbackMode;
  /** Current typed workflow text (Type steps for Flow, Type messages for Sequence). */
  currentText: string;
  /** Typed workflow snapshot at last load/build/check, if any. */
  baselineText?: string | null;
  /** Human-readable fix descriptions applied via Fix as text (Changes panel). */
  recordedChanges?: readonly string[];
  /** Remaining Design-check flags, if any. */
  remainingFlags?: readonly HandbackFlag[];
}

export interface AiHandbackResult {
  markdown: string;
  /** DT-HAND-02 (#221): fixed single-line opening instruction naming changeCount. */
  instructionLine: string;
  hasLocalEdits: boolean;
  changeCount: number;
  flagCount: number;
}

/**
 * DT-HAND-02 (#221): fixed first line telling the chat AI how many changes to
 * apply from the list below. Pure local formatting — never calls any AI.
 */
export function formatAiHandbackInstruction(changeCount: number): string {
  const count = Math.max(0, Math.floor(changeCount));
  if (count === 0) {
    return 'Update the workflow using the version below (0 changes).';
  }
  return `Update the workflow with the ${count} ${count === 1 ? 'change' : 'changes'} listed below.`;
}

const MAX_LCS_LINES = 400;

function normalizeBlock(text: string): string {
  return text.replace(/\r\n?/g, '\n').replace(/^\n+|\n+$/g, '');
}

function splitLines(text: string): string[] {
  const normalized = normalizeBlock(text);
  if (!normalized.trim()) return [];
  return normalized.split('\n').map(line => line.trimEnd());
}

type DiffOp =
  | { type: 'equal'; beforeIndex: number; afterIndex: number; text: string }
  | { type: 'delete'; beforeIndex: number; text: string }
  | { type: 'insert'; afterIndex: number; text: string };

function computeLineOps(before: string[], after: string[]): DiffOp[] {
  const m = before.length;
  const n = after.length;

  // Fallback for very large inputs to keep memory/time bounded.
  if (m > MAX_LCS_LINES || n > MAX_LCS_LINES) {
    const ops: DiffOp[] = [];
    const maxLen = Math.max(m, n);
    for (let i = 0; i < maxLen; i += 1) {
      const b = before[i];
      const a = after[i];
      if (b === a && b !== undefined) {
        ops.push({ type: 'equal', beforeIndex: i, afterIndex: i, text: a });
      } else {
        if (b !== undefined) ops.push({ type: 'delete', beforeIndex: i, text: b });
        if (a !== undefined) ops.push({ type: 'insert', afterIndex: i, text: a });
      }
    }
    return ops;
  }

  const dp: Uint16Array[] = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      dp[i][j] = before[i] === after[j]
        ? dp[i + 1][j + 1] + 1
        : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const ops: DiffOp[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (before[i] === after[j]) {
      ops.push({ type: 'equal', beforeIndex: i, afterIndex: j, text: after[j] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ type: 'delete', beforeIndex: i, text: before[i] });
      i += 1;
    } else {
      ops.push({ type: 'insert', afterIndex: j, text: after[j] });
      j += 1;
    }
  }
  while (i < m) {
    ops.push({ type: 'delete', beforeIndex: i, text: before[i] });
    i += 1;
  }
  while (j < n) {
    ops.push({ type: 'insert', afterIndex: j, text: after[j] });
    j += 1;
  }
  return ops;
}

/**
 * Compute concise, deterministic human-readable change bullets between a
 * baseline typed workflow and the current typed workflow.
 */
export function diffTypedWorkflowLines(baselineText: string, currentText: string): string[] {
  const before = splitLines(baselineText);
  const after = splitLines(currentText);
  if (before.length === after.length && before.every((line, idx) => line === after[idx])) {
    return [];
  }

  const ops = computeLineOps(before, after);
  const bullets: string[] = [];
  let idx = 0;

  while (idx < ops.length) {
    if (ops[idx].type === 'equal') {
      idx += 1;
      continue;
    }
    const deletes: Array<Extract<DiffOp, { type: 'delete' }>> = [];
    const inserts: Array<Extract<DiffOp, { type: 'insert' }>> = [];
    while (idx < ops.length && ops[idx].type !== 'equal') {
      const op = ops[idx];
      if (op.type === 'delete') deletes.push(op);
      else if (op.type === 'insert') inserts.push(op);
      idx += 1;
    }

    const paired = Math.min(deletes.length, inserts.length);
    for (let k = 0; k < paired; k += 1) {
      const del = deletes[k];
      const ins = inserts[k];
      if (!del.text.trim() && !ins.text.trim()) continue;
      if (!del.text.trim()) {
        bullets.push(`Line ${ins.afterIndex + 1}: added "${ins.text.trim()}"`);
      } else if (!ins.text.trim()) {
        bullets.push(`Line ${del.beforeIndex + 1}: removed "${del.text.trim()}"`);
      } else {
        bullets.push(`Line ${ins.afterIndex + 1}: "${del.text.trim()}" → "${ins.text.trim()}"`);
      }
    }
    for (let k = paired; k < deletes.length; k += 1) {
      const del = deletes[k];
      if (!del.text.trim()) continue;
      bullets.push(`Line ${del.beforeIndex + 1}: removed "${del.text.trim()}"`);
    }
    for (let k = paired; k < inserts.length; k += 1) {
      const ins = inserts[k];
      if (!ins.text.trim()) continue;
      bullets.push(`Line ${ins.afterIndex + 1}: added "${ins.text.trim()}"`);
    }
  }

  return bullets;
}

function safeCodeFence(content: string): string {
  const matches = content.match(/`{3,}/g);
  const longest = matches ? Math.max(...matches.map(m => m.length)) : 0;
  return '`'.repeat(Math.max(3, longest + 1));
}

/**
 * Build a compact structured markdown block for chat AI handback.
 * Returns null when there is no workflow text to copy.
 */
export function buildAiHandbackMarkdown(input: BuildAiHandbackInput): AiHandbackResult | null {
  const workflow = normalizeBlock(input.currentText);
  if (!workflow.trim()) return null;

  const modeLabel = input.mode === 'sequence' ? 'Sequence' : 'Flow';
  const fence = safeCodeFence(workflow);

  const edits: string[] = [];
  const seen = new Set<string>();
  const pushUnique = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    edits.push(trimmed);
  };

  if (input.baselineText != null && input.baselineText.trim()) {
    for (const bullet of diffTypedWorkflowLines(input.baselineText, workflow)) {
      pushUnique(bullet);
    }
  }

  for (const change of input.recordedChanges ?? []) {
    pushUnique(change);
  }

  const flags = (input.remainingFlags ?? [])
    .map(flag => ({ tag: flag.tag.trim(), message: flag.message.trim() }))
    .filter(flag => flag.message.length > 0);

  const instructionLine = formatAiHandbackInstruction(edits.length);
  const sections: string[] = [
    instructionLine,
    '## Human edits',
    edits.length > 0 ? edits.map(item => `- ${item}`).join('\n') : 'No local edits',
    `## Current workflow (${modeLabel})`,
    `${fence}text\n${workflow}\n${fence}`,
  ];

  if (flags.length > 0) {
    sections.push(
      '## Remaining Design-check flags',
      flags.map(flag => `- ${flag.tag ? `${flag.tag}: ` : ''}${flag.message}`).join('\n'),
    );
  }

  return {
    markdown: sections.join('\n\n'),
    instructionLine,
    hasLocalEdits: edits.length > 0,
    changeCount: edits.length,
    flagCount: flags.length,
  };
}
