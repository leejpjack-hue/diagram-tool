import { describe, expect, it, vi } from 'vitest';
import { editMessageText, renameParticipant, toggleMessageDashed } from '../components/Sequence/sequenceEdit';
import { plainMessagesFromBoardSource, plainSequenceToMermaid } from './plainSequence';
import { compareMessagesToBoard, type SequenceDesignCheckRowKind } from './sequenceDesignCheck';
import {
  applySequenceLineCorrection, formatSequenceCorrectionChange, formatSequenceFixRequest,
  SEQUENCE_FIX_REQUEST_FORMAT_LOCK, suggestSequenceCorrectionLine,
} from './sequenceCorrection';

const SAMPLE = 'User asks Agent: plan my trip\nAgent calls Search tool: flights\nSearch tool replies Agent: 3 options\nif no flights:\nAgent tells User: try other dates\nelse has flights:\nAgent tells User: book it\nend';
const fix = (dsl: string, lineIndex: number, nextLine: string, rowKind?: SequenceDesignCheckRowKind, rowId?: string) =>
  applySequenceLineCorrection({ dsl, messagesText: SAMPLE, lineIndex, nextLine, rowKind, rowId });
const bodyLines = (dsl: string) => dsl.split('\n').filter(line => !line.trim().startsWith('%%'));

describe('sequenceCorrection & formatSequenceFixRequest (DT-SEQ-FIX-10)', () => {
  it('suggests without mutating and fixes one message while keeping every other board line byte-identical', () => {
    expect(suggestSequenceCorrectionLine(SAMPLE, 0)).toBe('User asks Agent: plan my trip');
    expect(suggestSequenceCorrectionLine(SAMPLE, 99)).toBeNull();

    const built = plainSequenceToMermaid(SAMPLE);
    const drifted = editMessageText(built, 0, 'book my hotel').replace('\nalt no flights\n', '\nalt sold out\n') + '\nAgent->>User: upsell offer\n';
    const fixed = fix(drifted, 0, 'User asks Agent: book a flight', 'changed-message')!;
    expect(fixed.messagesText.split('\n')[0]).toBe('User asks Agent: book a flight');
    expect(fixed.messagesText.split('\n').slice(1)).toEqual(SAMPLE.split('\n').slice(1));
    expect(plainMessagesFromBoardSource(fixed.dsl)).toBe(fixed.messagesText);
    expect(formatSequenceCorrectionChange(fixed.changes[0])).toContain('"book my hotel" → "book a flight"');

    const beforeBody = bodyLines(drifted);
    const afterBody = bodyLines(fixed.dsl);
    const diffIdx = beforeBody.map((line, i) => (afterBody[i] === line ? -1 : i)).filter(i => i >= 0);
    expect(afterBody).toHaveLength(beforeBody.length);
    expect(diffIdx).toHaveLength(1);
    expect(beforeBody[diffIdx[0]]).toBe('User->>Agent: book my hotel');
    expect(afterBody[diffIdx[0]]).toBe('User->>Agent: book a flight');
    expect(fixed.dsl).toContain('alt sold out');
    expect(fixed.dsl).toContain('Agent->>User: upsell offer');

    const adopted = fix(drifted, 0, 'User asks Agent: book my hotel', 'changed-message')!;
    expect(adopted.dsl).not.toBe(drifted);
    expect(formatSequenceCorrectionChange(adopted.changes[0])).toContain('"plan my trip" → "book my hotel"');
  });

  it('fixes toggled arrows, reversed direction, moved branches, and missing messages inside branches', () => {
    const built = plainSequenceToMermaid(SAMPLE);
    const arrow = fix(toggleMessageDashed(built, 2), 2, 'Search tool replies Agent: 3 options', 'changed-message')!;
    expect(arrow.dsl).toContain('Search_tool-->>Agent: 3 options');
    expect(formatSequenceCorrectionChange(arrow.changes[0])).toContain('call → reply');

    const dir = fix(built.replace('User->>Agent: plan my trip', 'Agent->>User: plan my trip'), 0, 'User asks Agent: plan my trip', 'changed-message')!;
    expect(dir.dsl).toContain('User->>Agent: plan my trip');
    expect(formatSequenceCorrectionChange(dir.changes[0])).toContain('Agent → User to User → Agent');

    const movedOut = `${built.replace('  Agent->>User: book it\n', '')}\nAgent->>User: book it\n`;
    expect(compareMessagesToBoard(SAMPLE, fix(movedOut, 6, 'Agent tells User: book it', 'changed-message')!.dsl)?.matches).toBe(true);

    const withAfter = `${SAMPLE}\nUser tells Agent: thanks`;
    const movedIntoFrame = plainSequenceToMermaid(withAfter)
      .replace('\nUser->>Agent: thanks', '')
      .replace('  Agent->>User: book it', '  Agent->>User: book it\n  User->>Agent: thanks');
    const fixTop = applySequenceLineCorrection({
      dsl: movedIntoFrame, messagesText: withAfter, lineIndex: 8, nextLine: 'User tells Agent: thanks', rowKind: 'changed-message',
    })!;
    expect(compareMessagesToBoard(fixTop.messagesText, fixTop.dsl)?.matches).toBe(true);

    const missing = fix(`${built.replace('  Agent->>User: book it\n', '')}\nAgent->>User: extra tip\n`, 6, 'Agent tells User: book it', 'missing-message')!;
    expect(missing.changes).toEqual([expect.objectContaining({ op: 'added', target: 'message', text: 'book it' })]);
    expect(compareMessagesToBoard(missing.messagesText, missing.dsl)!.rows.map(r => r.kind)).toEqual(['extra-message']);
  });

  it('targets only the selected participant when two on Line 1 drifted, and fixes alt/else branches', () => {
    const built = plainSequenceToMermaid(SAMPLE);
    const bothRenamed = renameParticipant(renameParticipant(built, 'User', 'Customer'), 'Agent', 'Bot');
    const agentOnly = fix(bothRenamed, 0, 'User asks Planner: plan my trip', 'changed-participant', 'changed-participant:Agent')!;
    expect(agentOnly.dsl).toContain('participant Agent as Planner');
    expect(agentOnly.dsl).toContain('participant User as Customer');
    expect(agentOnly.changes).toHaveLength(1);
    expect(formatSequenceCorrectionChange(agentOnly.changes[0])).toBe('changed participant "Bot" → "Planner"');

    const alt = fix(built.replace('\nalt no flights\n', '\nalt sold out\n'), 3, 'if no flights:', 'changed-branch')!;
    expect(formatSequenceCorrectionChange(alt.changes[0])).toBe('changed alt branch "sold out" → "no flights"');
    expect(compareMessagesToBoard(alt.messagesText, alt.dsl)?.matches).toBe(true);

    const els = fix(built.replace('else has flights\n  Agent->>User: book it\n', ''), 5, 'else has flights:', 'missing-branch')!;
    expect(els.dsl).toContain('else has flights');
    expect(formatSequenceCorrectionChange(els.changes[0])).toBe('added else branch "has flights"');
  });

  it('rejects bad/multiline/empty lines and formats Copy fix request locally with zero fetch calls', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const built = plainSequenceToMermaid(SAMPLE);
    expect(fix(built, 0, 'not a message')).toBeNull();
    expect(fix(built, 0, 'a\nb')).toBeNull();
    expect(fix(built, 0, '   ')).toBeNull();
    expect(formatSequenceFixRequest([], SAMPLE)).toBeNull();

    const check = compareMessagesToBoard(SAMPLE, `${editMessageText(built, 0, 'book my hotel')}\nAgent->>User: upsell\n`)!;
    const req = formatSequenceFixRequest(check.rows, SAMPLE)!;
    expect(req).toContain(SEQUENCE_FIX_REQUEST_FORMAT_LOCK);
    expect(req).toContain('- Line 1:');
    expect(req).toContain('- On board:');
    expect(req).toContain(SAMPLE);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('preserves block indentation, restores order inside nested alt/loop blocks, and fixes colonless headers (DT-SEQ-GROUP-16)', () => {
    const nested = 'loop retry\n  User asks Agent: send query\n  alt ok\n    Agent calls Tool: fetch\n    Tool replies Agent: data\n  else fail\n    Agent replies User: error\n  end\nend';
    const built = plainSequenceToMermaid(nested);
    const fixN = (dsl: string, lineIndex: number, nextLine: string, rowKind: SequenceDesignCheckRowKind, messagesText = nested) =>
      applySequenceLineCorrection({ dsl, messagesText, lineIndex, nextLine, rowKind })!;

    const fixedMsg = fixN(built.replace('    Agent->>Tool: fetch', 'Agent->>Tool: stale'), 3, 'Agent calls Tool: fetch latest', 'changed-message');
    expect(fixedMsg.messagesText.split('\n')[3]).toBe('    Agent calls Tool: fetch latest');
    expect(fixedMsg.dsl).toContain('\n    Agent->>Tool: fetch latest\n');
    expect(compareMessagesToBoard(fixedMsg.messagesText, fixedMsg.dsl)?.matches).toBe(true);

    const restoredFirst = fixN(built.replace('    Agent->>Tool: fetch\n', ''), 3, 'Agent calls Tool: fetch', 'missing-message');
    expect(restoredFirst.dsl).toContain('  alt ok\n    Agent->>Tool: fetch\n    Tool-->>Agent: data\n');
    expect(compareMessagesToBoard(restoredFirst.messagesText, restoredFirst.dsl)?.matches).toBe(true);

    const restoredOuter = fixN(built.replace('  User->>Agent: send query\n', ''), 1, 'User asks Agent: send query', 'missing-message');
    expect(restoredOuter.dsl).toContain('loop retry\n  User->>Agent: send query\n  alt ok\n');
    expect(compareMessagesToBoard(restoredOuter.messagesText, restoredOuter.dsl)?.matches).toBe(true);

    const driftedHeaders = built.replace('\nloop retry\n', '\nloop poll\n').replace('\n  alt ok\n', '\n  alt ready\n');
    const fixedLoop = fixN(driftedHeaders, 0, 'loop retry', 'changed-branch');
    const fixedAlt = fixN(fixedLoop.dsl, 2, 'alt ok', 'changed-branch', fixedLoop.messagesText);
    expect(fixedAlt.dsl).toContain('\nloop retry\n');
    expect(fixedAlt.dsl).toContain('\n  alt ok\n');
    expect(compareMessagesToBoard(fixedAlt.messagesText, fixedAlt.dsl)?.matches).toBe(true);

    const droppedAlt = built.replace('  alt ok\n    Agent->>Tool: fetch\n    Tool-->>Agent: data\n  else fail\n    Agent-->>User: error\n  end\n', '');
    expect(fixN(droppedAlt, 2, 'alt ok', 'missing-branch').dsl).toContain('loop retry\n  User->>Agent: send query\n  alt ok\n  end\nend');
  });
});
