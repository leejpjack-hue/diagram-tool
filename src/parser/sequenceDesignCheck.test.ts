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

describe('compareMessagesToBoard (DT-SEQ-CHECK-09)', () => {
  it('returns null when typed messages are empty or have no understood lines', () => {
    const board = plainSequenceToMermaid(SAMPLE);
    expect(compareMessagesToBoard('', board)).toBeNull();
    expect(compareMessagesToBoard('   \n  ', board)).toBeNull();
    expect(compareMessagesToBoard('this is not a message', board)).toBeNull();
  });

  it('reports "Matches your messages" with zero rows for an exact Type messages build', () => {
    const board = plainSequenceToMermaid(SAMPLE);
    const result = compareMessagesToBoard(SAMPLE, board);
    expect(result).toEqual({
      matches: true,
      summary: 'Matches your messages',
      rows: [],
    });
  });

  it('matches cleanly across roles, async arrows, notes, warning lines, and short Mermaid aliases', () => {
    const typed = [
      '',
      'Human: User asks AI: Agent: plan my trip',
      'this line is ignored',
      'Tool: Search tool notifies Agent: results ready',
      'note on User: bring a passport',
    ].join('\n');
    const aliasedBoard = [
      'sequenceDiagram',
      'participant U as User',
      'participant A as Agent',
      'participant S as Search tool',
      'U->>A: plan my trip',
      'S-)A: results ready',
      'Note over U: bring a passport',
    ].join('\n');

    expect(compareMessagesToBoard(typed, aliasedBoard)).toEqual({
      matches: true,
      summary: 'Matches your messages',
      rows: [],
    });
  });

  it('flags a missing typed message at its exact typed line', () => {
    const board = plainSequenceToMermaid(SAMPLE).replace('Agent->>Search_tool: flights\n', '');
    const result = compareMessagesToBoard(SAMPLE, board)!;
    expect(result.matches).toBe(false);
    expect(result.summary).toBe('1 difference');
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      kind: 'missing-message',
      lineIndex: 1,
      lineNumber: 2,
      tag: 'Line 2',
    });
    expect(result.rows[0].message).toContain('Agent → Search tool "flights"');
    expect(result.rows[0].message).toContain('not on the board');
  });

  it('flags a changed message text as one line-linked row', () => {
    const board = editMessageText(plainSequenceToMermaid(SAMPLE), 0, 'book my hotel');
    const result = compareMessagesToBoard(SAMPLE, board)!;
    expect(result.matches).toBe(false);
    expect(result.summary).toBe('1 difference');
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      kind: 'changed-message',
      lineIndex: 0,
      lineNumber: 1,
      tag: 'Line 1',
    });
    expect(result.rows[0].message).toContain('"plan my trip"');
    expect(result.rows[0].message).toContain('"book my hotel"');
  });

  it('flags a toggled solid/dashed arrow style on the exact message line', () => {
    const board = toggleMessageDashed(plainSequenceToMermaid(SAMPLE), 2);
    const result = compareMessagesToBoard(SAMPLE, board)!;
    expect(result.matches).toBe(false);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      kind: 'changed-message',
      lineIndex: 2,
      lineNumber: 3,
      tag: 'Line 3',
    });
    expect(result.rows[0].message).toContain('reply');
    expect(result.rows[0].message).toContain('call');
  });

  it('flags a reversed message direction on the exact line', () => {
    const board = plainSequenceToMermaid(SAMPLE).replace(
      'Agent->>User: try other dates',
      'User->>Agent: try other dates',
    );
    const result = compareMessagesToBoard(SAMPLE, board)!;
    expect(result.matches).toBe(false);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      kind: 'changed-message',
      lineIndex: 4,
      lineNumber: 5,
      tag: 'Line 5',
    });
    expect(result.rows[0].message).toContain('Agent → User');
    expect(result.rows[0].message).toContain('User → Agent');
  });

  it('flags an invented board message with On board and no lineIndex', () => {
    const board = `${plainSequenceToMermaid(SAMPLE)}\nAgent->>User: upsell offer\n`;
    const result = compareMessagesToBoard(SAMPLE, board)!;
    expect(result.matches).toBe(false);
    expect(result.summary).toBe('1 difference');
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      kind: 'extra-message',
      tag: 'On board',
    });
    expect(result.rows[0].lineIndex).toBeUndefined();
    expect(result.rows[0].message).toContain('Agent → User "upsell offer"');
    expect(result.rows[0].message).toContain('on the board, not in your messages');
  });

  it('handles duplicate identical messages accurately', () => {
    const typed = 'User asks Agent: ping\nUser asks Agent: ping';
    const built = plainSequenceToMermaid(typed);
    expect(compareMessagesToBoard(typed, built)?.matches).toBe(true);

    const missingOne = built.replace('User->>Agent: ping\n', '');
    const resMissing = compareMessagesToBoard(typed, missingOne)!;
    expect(resMissing.rows).toHaveLength(1);
    expect(resMissing.rows[0]).toMatchObject({ kind: 'missing-message', lineIndex: 1, tag: 'Line 2' });

    const extraOne = `${built}\nUser->>Agent: ping\n`;
    const resExtra = compareMessagesToBoard(typed, extraOne)!;
    expect(resExtra.rows).toHaveLength(1);
    expect(resExtra.rows[0]).toMatchObject({ kind: 'extra-message', tag: 'On board' });
  });

  it('flags a renamed participant (canvas rename or full Mermaid ID rename) without spamming unchanged messages', () => {
    const canvasRenamed = renameParticipant(plainSequenceToMermaid(SAMPLE), 'Search_tool', 'Flight API');
    const resCanvas = compareMessagesToBoard(SAMPLE, canvasRenamed)!;
    expect(resCanvas.matches).toBe(false);
    expect(resCanvas.rows).toHaveLength(1);
    expect(resCanvas.rows[0]).toMatchObject({
      kind: 'changed-participant',
      lineIndex: 1,
      lineNumber: 2,
      tag: 'Line 2',
    });
    expect(resCanvas.rows[0].message).toContain('"Search tool"');
    expect(resCanvas.rows[0].message).toContain('"Flight API"');

    const fullIdRenamed = plainSequenceToMermaid(SAMPLE)
      .replace('participant Search_tool as Search tool', 'participant FlightAPI as Flight API')
      .replace(/Search_tool/g, 'FlightAPI');
    const resFull = compareMessagesToBoard(SAMPLE, fullIdRenamed)!;
    expect(resFull.rows).toHaveLength(1);
    expect(resFull.rows[0]).toMatchObject({
      kind: 'changed-participant',
      lineIndex: 1,
      tag: 'Line 2',
    });
  });

  it('flags a dropped participant and an unrelated extra participant separately', () => {
    const droppedAndExtra = [
      'sequenceDiagram',
      'participant User',
      'participant Agent',
      'participant Audit',
      'User->>Agent: plan my trip',
      'Agent->>Audit: log request',
      'alt no flights',
      '  Agent->>User: try other dates',
      'else has flights',
      '  Agent->>User: book it',
      'end',
    ].join('\n');

    const result = compareMessagesToBoard(SAMPLE, droppedAndExtra)!;
    expect(result.matches).toBe(false);
    expect(result.rows.some(r => r.kind === 'missing-participant' && r.lineIndex === 1 && r.message.includes('Search tool'))).toBe(true);
    expect(result.rows.some(r => r.kind === 'missing-message' && r.lineIndex === 1 && r.message.includes('flights'))).toBe(true);
    expect(result.rows.some(r => r.kind === 'missing-message' && r.lineIndex === 2 && r.message.includes('3 options'))).toBe(true);
    expect(result.rows.some(r => r.kind === 'extra-participant' && r.lineIndex === undefined && r.message.includes('Audit'))).toBe(true);
    expect(result.rows.some(r => r.kind === 'extra-message' && r.lineIndex === undefined && r.message.includes('log request'))).toBe(true);
  });

  it('flags renamed alt and else branches at their typed lines without false message errors', () => {
    const renamedBranches = plainSequenceToMermaid(SAMPLE)
      .replace('\nalt no flights\n', '\nalt sold out\n')
      .replace('\nelse has flights\n', '\nelse flights available\n');

    const result = compareMessagesToBoard(SAMPLE, renamedBranches)!;
    expect(result.matches).toBe(false);
    expect(result.summary).toBe('2 differences');
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]).toMatchObject({
      kind: 'changed-branch',
      lineIndex: 3,
      lineNumber: 4,
      tag: 'Line 4',
    });
    expect(result.rows[0].message).toContain('alt branch "no flights"');
    expect(result.rows[0].message).toContain('"sold out"');
    expect(result.rows[1]).toMatchObject({
      kind: 'changed-branch',
      lineIndex: 5,
      lineNumber: 6,
      tag: 'Line 6',
    });
    expect(result.rows[1].message).toContain('else branch "has flights"');
    expect(result.rows[1].message).toContain('"flights available"');
  });

  it('flags a dropped else branch, a dropped alt frame, and an extra board branch', () => {
    const droppedElse = plainSequenceToMermaid(SAMPLE)
      .replace('else has flights\n  Agent->>User: book it\n', '');
    const resDroppedElse = compareMessagesToBoard(SAMPLE, droppedElse)!;
    expect(resDroppedElse.rows.some(r => r.kind === 'missing-branch' && r.lineIndex === 5 && r.message.includes('else branch "has flights"'))).toBe(true);
    expect(resDroppedElse.rows.some(r => r.kind === 'missing-message' && r.lineIndex === 6 && r.message.includes('book it'))).toBe(true);

    const droppedAltFrame = plainSequenceToMermaid(SAMPLE)
      .replace('alt no flights\n', '')
      .replace('else has flights\n', '')
      .replace(/\nend\s*$/, '\n');
    const resDroppedAlt = compareMessagesToBoard(SAMPLE, droppedAltFrame)!;
    expect(resDroppedAlt.rows.some(r => r.kind === 'missing-branch' && r.lineIndex === 3 && r.message.includes('alt branch "no flights"'))).toBe(true);
    expect(resDroppedAlt.rows.some(r => r.kind === 'missing-branch' && r.lineIndex === 5 && r.message.includes('else branch "has flights"'))).toBe(true);

    const extraBranch = plainSequenceToMermaid(SAMPLE).replace(
      '\nend',
      '\nelse timeout\n  Agent->>User: retry later\nend',
    );
    const resExtra = compareMessagesToBoard(SAMPLE, extraBranch)!;
    expect(resExtra.rows.some(r => r.kind === 'extra-branch' && r.lineIndex === undefined && r.message.includes('timeout'))).toBe(true);
    expect(resExtra.rows.some(r => r.kind === 'extra-message' && r.lineIndex === undefined && r.message.includes('retry later'))).toBe(true);
  });

  it('flags messages swapped between alt and else branches', () => {
    const swapped = plainSequenceToMermaid(SAMPLE)
      .replace('Agent->>User: try other dates', '__TMP__')
      .replace('Agent->>User: book it', 'Agent->>User: try other dates')
      .replace('__TMP__', 'Agent->>User: book it');
    const result = compareMessagesToBoard(SAMPLE, swapped)!;
    expect(result.matches).toBe(false);
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]).toMatchObject({ kind: 'changed-message', lineIndex: 4, tag: 'Line 5' });
    expect(result.rows[0].message).toContain('moved from');
    expect(result.rows[1]).toMatchObject({ kind: 'changed-message', lineIndex: 6, tag: 'Line 7' });
    expect(result.rows[1].message).toContain('moved from');
  });

  it('is strictly local and makes no network requests', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const board = plainSequenceToMermaid(SAMPLE);
    const result = compareMessagesToBoard(SAMPLE, board);
    expect(result?.matches).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
