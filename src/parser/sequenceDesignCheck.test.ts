import { describe, expect, it, vi } from 'vitest';
import { editMessageText, renameParticipant, toggleMessageDashed } from '../components/Sequence/sequenceEdit';
import { plainSequenceToMermaid } from './plainSequence';
import { compareMessagesToBoard } from './sequenceDesignCheck';

const SAMPLE = [
  'User asks Agent: plan my trip',
  'Agent calls Search tool: flights',
  'Search tool replies Agent: 3 options',
  'if no flights:',
  'Agent tells User: try other dates',
  'else has flights:',
  'Agent tells User: book it',
  'end',
].join('\n');

const check = (board: string, text = SAMPLE) => compareMessagesToBoard(text, board)!;

describe('compareMessagesToBoard (DT-SEQ-CHECK-09)', () => {
  it('returns null for empty/unparseable input and matches exact, aliased, or non-alt frames', () => {
    const built = plainSequenceToMermaid(SAMPLE);
    expect(compareMessagesToBoard('', built)).toBeNull();
    expect(compareMessagesToBoard('not a message', built)).toBeNull();
    expect(check(built)).toEqual({ matches: true, summary: 'Matches your messages', rows: [] });

    const typed = '\nHuman: User asks AI: Agent: plan my trip\nignored\nTool: Search tool notifies Agent: ready\nnote on User: bring ID';
    const aliased = 'sequenceDiagram\nparticipant U as User\nparticipant A as Agent\nparticipant S as Search tool\nU->>A: plan my trip\nS-)A: ready\nNote over U: bring ID';
    expect(check(aliased, typed).matches).toBe(true);

    const otherFrames = 'repeat retry:\nUser asks Agent: ping\nend\nat the same time:\nAgent calls ToolA: a\nand:\nAgent calls ToolB: b\nend';
    const otherBuilt = plainSequenceToMermaid(otherFrames);
    expect(check(otherBuilt, otherFrames).matches).toBe(true);
    expect(check(otherBuilt.replace('\nloop retry\n', '\nloop poll\n'), otherFrames).rows[0]).toMatchObject({ kind: 'changed-branch', lineIndex: 0, tag: 'Line 1' });
  });

  it('keeps exact line numbers across arrow notes, empty notes, list markers, and unclosed frames', () => {
    const typed = [
      '',
      'note on User:',
      'note on User: A → B',
      '1. if no flights:',
      '- Agent tells User: try other dates',
      'else:',
      '- Agent tells User: book it',
    ].join('\n');
    const built = plainSequenceToMermaid(typed);
    expect(check(built, typed).matches).toBe(true);

    const drifted = built
      .replace('\nalt no flights\n', '\nalt sold out\n')
      .replace('\nelse\n', '\nelse fallback\n')
      .replace('Agent->>User: book it', 'Agent->>User: reserve it');
    const result = check(drifted, typed);
    expect(result.rows.map(r => [r.kind, r.lineIndex, r.tag])).toEqual([
      ['changed-branch', 3, 'Line 4'],
      ['changed-branch', 5, 'Line 6'],
      ['changed-message', 6, 'Line 7'],
    ]);
  });

  it('flags missing, changed text, toggled arrow, reversed direction, duplicate, and extra messages', () => {
    const built = plainSequenceToMermaid(SAMPLE);
    expect(check(built.replace('Agent->>Search_tool: flights\n', '')).rows[0]).toMatchObject({ kind: 'missing-message', lineIndex: 1, tag: 'Line 2' });
    expect(check(editMessageText(built, 0, 'book my hotel')).rows).toEqual([expect.objectContaining({ kind: 'changed-message', lineIndex: 0, tag: 'Line 1' })]);
    expect(check(toggleMessageDashed(built, 2)).rows[0]).toMatchObject({ kind: 'changed-message', lineIndex: 2, tag: 'Line 3' });
    expect(check(built.replace('Agent->>User: try other dates', 'User->>Agent: try other dates')).rows[0]).toMatchObject({ kind: 'changed-message', lineIndex: 4, tag: 'Line 5' });
    const extra = check(`${built}\nAgent->>User: upsell offer\n`);
    expect(extra.rows).toHaveLength(1);
    expect(extra.rows[0]).toMatchObject({ kind: 'extra-message', tag: 'On board' });
    expect(extra.rows[0].lineIndex).toBeUndefined();

    const dup = 'User asks Agent: ping\nUser asks Agent: ping';
    const dupBuilt = plainSequenceToMermaid(dup);
    expect(check(dupBuilt, dup).matches).toBe(true);
    expect(check(dupBuilt.replace('User->>Agent: ping\n', ''), dup).rows[0]).toMatchObject({ kind: 'missing-message', lineIndex: 1 });
    expect(check(`${dupBuilt}\nUser->>Agent: ping\n`, dup).rows[0]).toMatchObject({ kind: 'extra-message', tag: 'On board' });

    // Empty board never throws and flags typed content as missing.
    expect(check('').matches).toBe(false);
  });

  it('flags renamed, dropped, and extra participants', () => {
    const built = plainSequenceToMermaid(SAMPLE);
    expect(check(renameParticipant(built, 'Search_tool', 'Flight API')).rows).toEqual([expect.objectContaining({ kind: 'changed-participant', lineIndex: 1, tag: 'Line 2' })]);
    const idRenamed = built.replace('participant Search_tool as Search tool', 'participant FlightAPI as Flight API').replace(/Search_tool/g, 'FlightAPI');
    expect(check(idRenamed).rows).toEqual([expect.objectContaining({ kind: 'changed-participant', lineIndex: 1, tag: 'Line 2' })]);

    const dropped = check('sequenceDiagram\nparticipant User\nparticipant Agent\nparticipant Audit\nUser->>Agent: plan my trip\nAgent->>Audit: log\nalt no flights\n  Agent->>User: try other dates\nelse has flights\n  Agent->>User: book it\nend');
    expect(dropped.rows.some(r => r.kind === 'missing-participant' && r.lineIndex === 1)).toBe(true);
    expect(dropped.rows.some(r => r.kind === 'extra-participant' && r.lineIndex === undefined && r.message.includes('Audit'))).toBe(true);
    expect(dropped.rows.some(r => r.kind === 'extra-message' && r.lineIndex === undefined)).toBe(true);
  });

  it('flags renamed, dropped, extra, and swapped alt/else branches locally without fetch', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const built = plainSequenceToMermaid(SAMPLE);
    const renamed = check(built.replace('\nalt no flights\n', '\nalt sold out\n').replace('\nelse has flights\n', '\nelse ready\n'));
    expect(renamed.rows.map(r => [r.kind, r.lineIndex])).toEqual([['changed-branch', 3], ['changed-branch', 5]]);

    const droppedElse = check(built.replace('else has flights\n  Agent->>User: book it\n', ''));
    expect(droppedElse.rows.some(r => r.kind === 'missing-branch' && r.lineIndex === 5)).toBe(true);
    expect(droppedElse.rows.some(r => r.kind === 'missing-message' && r.lineIndex === 6)).toBe(true);

    const droppedAlt = check(built.replace('alt no flights\n', '').replace('else has flights\n', '').replace(/\nend\s*$/, '\n'));
    expect(droppedAlt.rows.filter(r => r.kind === 'missing-branch').map(r => r.lineIndex)).toEqual([3, 5]);
    expect(check(built.replace('\nend', '\nelse timeout\n  Agent->>User: retry\nend')).rows.some(r => r.kind === 'extra-branch' && r.message.includes('timeout'))).toBe(true);

    const swapped = check(built.replace('Agent->>User: try other dates', '__T__').replace('Agent->>User: book it', 'Agent->>User: try other dates').replace('__T__', 'Agent->>User: book it'));
    expect(swapped.rows.map(r => [r.kind, r.lineIndex])).toEqual([['changed-message', 4], ['changed-message', 6]]);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('checks typed alt/else and nested loop blocks with exact line numbers and no false errors (DT-SEQ-GROUP-16)', () => {
    const typed = [
      'loop retry',
      '  User asks Agent: plan trip',
      '  alt ok',
      '    Agent calls Tool: book',
      '  else fail',
      '    Agent replies User: try again',
      '  end',
      'end',
    ].join('\n');
    const built = plainSequenceToMermaid(typed);
    expect(check(built, typed)).toEqual({ matches: true, summary: 'Matches your messages', rows: [] });

    const drifted = built
      .replace('\nloop retry\n', '\nloop backoff\n')
      .replace('\n  alt ok\n', '\n  alt ready\n')
      .replace('\n  else fail\n', '\n  else error\n')
      .replace('\n    Agent->>Tool: book\n', '\n    Agent->>Tool: reserve\n');
    const result = check(drifted, typed);
    expect(result.rows.map(r => [r.kind, r.lineIndex, r.tag])).toEqual([
      ['changed-branch', 0, 'Line 1'],
      ['changed-branch', 2, 'Line 3'],
      ['changed-message', 3, 'Line 4'],
      ['changed-branch', 4, 'Line 5'],
    ]);

    // Simultaneous label + message edit in a single loop still pairs as changed-branch + changed-message.
    const singleLoop = 'loop retry\n  Agent calls Tool: fetch\nend';
    const singleBuilt = plainSequenceToMermaid(singleLoop)
      .replace('\nloop retry\n', '\nloop 3 times\n')
      .replace('  Agent->>Tool: fetch', '  Agent->>Tool: fetch v2');
    expect(check(singleBuilt, singleLoop).rows.map(r => [r.kind, r.lineIndex])).toEqual([
      ['changed-branch', 0],
      ['changed-message', 1],
    ]);
  });
});
