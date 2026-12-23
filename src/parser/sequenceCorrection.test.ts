import { describe, expect, it, vi } from 'vitest';
import { editMessageText, renameParticipant, toggleMessageDashed } from '../components/Sequence/sequenceEdit';
import { plainMessagesFromBoardSource, plainSequenceToMermaid } from './plainSequence';
import { compareMessagesToBoard, type SequenceDesignCheckRowKind } from './sequenceDesignCheck';
import {
  applySequenceLineCorrection, formatSequenceCorrectionChange, formatSequenceFixRequest,
  SEQUENCE_FIX_REQUEST_FORMAT_LOCK, suggestSequenceCorrectionLine,
} from './sequenceCorrection';

const SAMPLE = 'User asks Agent: plan my trip\nAgent calls Search tool: flights\nSearch tool replies Agent: 3 options\nif no flights:\nAgent tells User: try other dates\nelse has flights:\nAgent tells User: book it\nend';
const fix = (dsl: string, lineIndex: number, nextLine: string, rowKind?: SequenceDesignCheckRowKind) =>
  applySequenceLineCorrection({ dsl, messagesText: SAMPLE, lineIndex, nextLine, rowKind });

describe('sequenceCorrection & formatSequenceFixRequest (DT-SEQ-FIX-10)', () => {
  it('suggests the exact typed line without mutating and fixes one message while keeping other drifts & On board rows', () => {
    expect(suggestSequenceCorrectionLine(SAMPLE, 0)).toBe('User asks Agent: plan my trip');
    expect(suggestSequenceCorrectionLine(SAMPLE, 99)).toBeNull();

    const built = plainSequenceToMermaid(SAMPLE);
    const drifted = editMessageText(built, 0, 'book my hotel').replace('\nalt no flights\n', '\nalt sold out\n') + '\nAgent->>User: upsell offer\n';
    const fixed = fix(drifted, 0, 'User asks Agent: book a flight', 'changed-message')!;
    expect(fixed.messagesText.split('\n')[0]).toBe('User asks Agent: book a flight');
    expect(fixed.messagesText.split('\n').slice(1)).toEqual(SAMPLE.split('\n').slice(1));
    expect(fixed.dsl).toContain('User->>Agent: book a flight');
    expect(fixed.dsl).toContain('alt sold out');
    expect(fixed.dsl).toContain('Agent->>User: upsell offer');
    expect(plainMessagesFromBoardSource(fixed.dsl)).toBe(fixed.messagesText);
    expect(formatSequenceCorrectionChange(fixed.changes[0])).toContain('"book my hotel" → "book a flight"');

    const adopted = fix(drifted, 0, 'User asks Agent: book my hotel', 'changed-message')!;
    expect(adopted.dsl).not.toBe(drifted);
    expect(formatSequenceCorrectionChange(adopted.changes[0])).toContain('"plan my trip" → "book my hotel"');
  });

  it('fixes toggled arrows, missing messages inside branches, renamed participants, and alt/else branches', () => {
    const built = plainSequenceToMermaid(SAMPLE);
    const arrow = fix(toggleMessageDashed(built, 2), 2, 'Search tool replies Agent: 3 options', 'changed-message')!;
    expect(arrow.dsl).toContain('Search_tool-->>Agent: 3 options');
    expect(formatSequenceCorrectionChange(arrow.changes[0])).toContain('call → reply');

    const missing = fix(`${built.replace('  Agent->>User: book it\n', '')}\nAgent->>User: extra tip\n`, 6, 'Agent tells User: book it', 'missing-message')!;
    expect(missing.changes).toEqual([expect.objectContaining({ op: 'added', target: 'message', text: 'book it' })]);
    expect(compareMessagesToBoard(missing.messagesText, missing.dsl)!.rows.map(r => r.kind)).toEqual(['extra-message']);

    const part = fix(renameParticipant(built, 'Agent', 'Assistant'), 0, 'User asks Planner: plan my trip', 'changed-participant')!;
    expect(part.dsl).toContain('participant Agent as Planner');
    expect(part.changes).toHaveLength(1);
    expect(formatSequenceCorrectionChange(part.changes[0])).toBe('changed participant "Assistant" → "Planner"');

    const alt = fix(built.replace('\nalt no flights\n', '\nalt sold out\n'), 3, 'if no flights:', 'changed-branch')!;
    expect(formatSequenceCorrectionChange(alt.changes[0])).toBe('changed alt branch "sold out" → "no flights"');
    expect(compareMessagesToBoard(alt.messagesText, alt.dsl)?.matches).toBe(true);

    const els = fix(built.replace('else has flights\n  Agent->>User: book it\n', ''), 5, 'else has flights:', 'missing-branch')!;
    expect(els.dsl).toContain('else has flights');
    expect(formatSequenceCorrectionChange(els.changes[0])).toBe('added else branch "has flights"');
  });

  it('rejects bad/multiline lines and formats Copy fix request locally with zero fetch calls', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const built = plainSequenceToMermaid(SAMPLE);
    expect(fix(built, 0, 'not a message')).toBeNull();
    expect(fix(built, 0, 'a\nb')).toBeNull();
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
});
