import { describe, expect, it } from 'vitest';
import {
  buildAiHandbackMarkdown,
  diffTypedWorkflowLines,
  formatAiHandbackInstruction,
} from './aiHandback';

describe('diffTypedWorkflowLines', () => {
  it('returns an empty list when baseline and current match (ignoring CRLF and trailing spaces)', () => {
    const baseline = 'Human: Ask\nModel: Draft\nHuman: Reply\n';
    const current = 'Human: Ask  \r\nModel: Draft\r\nHuman: Reply';
    expect(diffTypedWorkflowLines(baseline, current)).toEqual([]);
  });

  it('reports line edits, additions, and removals concisely using LCS alignment', () => {
    const baseline = [
      'Human: Ask',
      'Model: Draft',
      'Tool: Search',
      'Human: Reply',
    ].join('\n');
    const current = [
      'Human: Ask',
      'Model: Draft plan',
      'Check: Verified?',
      'Human: Reply',
    ].join('\n');

    expect(diffTypedWorkflowLines(baseline, current)).toEqual([
      'Line 2: "Model: Draft" → "Model: Draft plan"',
      'Line 3: "Tool: Search" → "Check: Verified?"',
    ]);

    const added = [
      'Human: Ask',
      'Tool: Lookup',
      'Model: Draft',
      'Tool: Search',
      'Human: Reply',
    ].join('\n');
    expect(diffTypedWorkflowLines(baseline, added)).toEqual([
      'Line 2: added "Tool: Lookup"',
    ]);

    const removed = ['Human: Ask', 'Model: Draft', 'Human: Reply'].join('\n');
    expect(diffTypedWorkflowLines(baseline, removed)).toEqual([
      'Line 3: removed "Tool: Search"',
    ]);
  });
});

describe('formatAiHandbackInstruction (DT-HAND-02)', () => {
  it('formats a single fixed instruction line naming the exact number of changes', () => {
    expect(formatAiHandbackInstruction(0)).toBe('Update the workflow using the version below (0 changes).');
    expect(formatAiHandbackInstruction(1)).toBe('Update the workflow with the 1 change listed below.');
    expect(formatAiHandbackInstruction(2)).toBe('Update the workflow with the 2 changes listed below.');
    expect(formatAiHandbackInstruction(5)).toBe('Update the workflow with the 5 changes listed below.');
    expect(formatAiHandbackInstruction(-3)).toBe('Update the workflow using the version below (0 changes).');
    for (const n of [0, 1, 2, 5]) {
      expect(formatAiHandbackInstruction(n)).not.toContain('\n');
    }
  });
});

describe('buildAiHandbackMarkdown', () => {
  it('returns null when workflow text is blank', () => {
    expect(buildAiHandbackMarkdown({ mode: 'flow', currentText: '   \n  ' })).toBeNull();
  });

  it('starts with the fixed 0-changes instruction line followed by "No local edits" when unchanged', () => {
    const workflow = 'Human: Ask\nModel: Draft\nHuman: Reply';
    const noBaseline = buildAiHandbackMarkdown({ mode: 'flow', currentText: workflow });
    expect(noBaseline).not.toBeNull();
    expect(noBaseline?.hasLocalEdits).toBe(false);
    expect(noBaseline?.changeCount).toBe(0);
    expect(noBaseline?.instructionLine).toBe('Update the workflow using the version below (0 changes).');
    expect(noBaseline?.markdown.split('\n')[0]).toBe('Update the workflow using the version below (0 changes).');
    expect(noBaseline?.markdown).toContain('## Current workflow (Flow)');
    expect(noBaseline?.markdown).toContain('```text\nHuman: Ask\nModel: Draft\nHuman: Reply\n```');
    expect(noBaseline?.markdown).toContain('## Human edits\n\nNo local edits');
    expect(noBaseline?.markdown.indexOf('## Human edits')).toBeLessThan(
      noBaseline!.markdown.indexOf('## Current workflow (Flow)'),
    );
    expect(noBaseline?.markdown).not.toContain('## Remaining Design-check flags');

    const unchanged = buildAiHandbackMarkdown({
      mode: 'sequence',
      currentText: 'User asks Agent: hello\nAgent replies User: hi',
      baselineText: 'User asks Agent: hello\nAgent replies User: hi',
    });
    expect(unchanged?.hasLocalEdits).toBe(false);
    expect(unchanged?.markdown.split('\n')[0]).toBe('Update the workflow using the version below (0 changes).');
    expect(unchanged?.markdown).toContain('## Current workflow (Sequence)');
    expect(unchanged?.markdown).toContain('No local edits');
  });

  it('uses singular "1 change" when exactly one edit is present', () => {
    const single = buildAiHandbackMarkdown({
      mode: 'flow',
      baselineText: 'Human: Ask\nModel: Draft',
      currentText: 'Human: Ask\nModel: Draft plan',
    });
    expect(single?.changeCount).toBe(1);
    expect(single?.instructionLine).toBe('Update the workflow with the 1 change listed below.');
    expect(single?.markdown.split('\n')[0]).toBe('Update the workflow with the 1 change listed below.');
    expect(single?.markdown).toContain('## Human edits\n\n- Line 2: "Model: Draft" → "Model: Draft plan"');
  });

  it('starts with the fixed instruction line then unchanged edits, workflow, and remaining flags', () => {
    const result = buildAiHandbackMarkdown({
      mode: 'flow',
      baselineText: 'Human: Ask\nModel: Draft\nTool: Search',
      currentText: 'Human: Ask\nModel: Draft plan\nTool: Search',
      recordedChanges: ['changed node "Draft" → "Draft plan"'],
      remainingFlags: [
        { tag: 'Line 3', message: '"Search" is not on the board' },
        { tag: 'On board', message: '"Old tool" — on the board, not in your steps' },
      ],
    });

    expect(result).not.toBeNull();
    expect(result?.hasLocalEdits).toBe(true);
    expect(result?.changeCount).toBe(2);
    expect(result?.flagCount).toBe(2);
    expect(result?.instructionLine).toBe('Update the workflow with the 2 changes listed below.');
    expect(result?.markdown).toBe([
      'Update the workflow with the 2 changes listed below.',
      '## Human edits',
      '- Line 2: "Model: Draft" → "Model: Draft plan"\n- changed node "Draft" → "Draft plan"',
      '## Current workflow (Flow)',
      '```text\nHuman: Ask\nModel: Draft plan\nTool: Search\n```',
      '## Remaining Design-check flags',
      '- Line 3: "Search" is not on the board\n- On board: "Old tool" — on the board, not in your steps',
    ].join('\n\n'));
  });

  it('uses a longer markdown code fence if the workflow itself contains triple backticks', () => {
    const result = buildAiHandbackMarkdown({
      mode: 'sequence',
      currentText: 'User asks Agent: wrap in ```json',
    });
    expect(result?.markdown).toContain('````text\nUser asks Agent: wrap in ```json\n````');
  });
});
