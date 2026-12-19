import { describe, expect, it } from 'vitest';
import { AI_PROMPT_TEXT } from '../components/Editor/aiPrompt';
import {
  compareStepsToBoard,
  FIX_REQUEST_FORMAT_LOCK,
  formatDesignCheckFixRequest,
} from './designCheck';
import { parseDiagram } from './parser';
import { plainStepsToDSL } from './plainSteps';

function workedExampleSteps(): string {
  const idx = AI_PROMPT_TEXT.indexOf('Example');
  const lineEnd = AI_PROMPT_TEXT.indexOf('\n', idx);
  return AI_PROMPT_TEXT.slice(lineEnd + 1).trim();
}

describe('compareStepsToBoard (DT-AI-FIDELITY-04 Design check)', () => {
  it('reports "Matches your steps" with zero rows for the DT-AI-17 worked example', () => {
    const steps = workedExampleSteps();
    const dsl = plainStepsToDSL(steps);
    const board = parseDiagram(dsl);

    const result = compareStepsToBoard(steps, board);
    expect(result).toEqual({
      matches: true,
      summary: 'Matches your steps',
      rows: [],
    });
  });

  it('reports "Matches your steps" for parallel, loop, and bare-role probe fixtures', () => {
    const fixtures = [
      'Check stock and at the same time Check payment',
      'Receive order\nCheck stock and at the same time Check payment\nShip order',
      'Start intake\nIf missing then go back to Start intake\nApprove\nDone',
      'Check document',
      'Check: document\nSend receipt',
    ];
    for (const steps of fixtures) {
      const board = parseDiagram(plainStepsToDSL(steps));
      expect(compareStepsToBoard(steps, board), steps).toEqual({
        matches: true,
        summary: 'Matches your steps',
        rows: [],
      });
    }
  });

  it('flags a typed line whose label text is missing on the board and points to that line', () => {
    const steps = 'Receive request\nCheck document\nSend receipt';
    const dsl = plainStepsToDSL(steps).replace('label: "Check document"', 'label: "document"');
    const board = parseDiagram(dsl);

    const result = compareStepsToBoard(steps, board);
    expect(result).not.toBeNull();
    expect(result!.matches).toBe(false);
    expect(result!.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({
        kind: 'missing-step',
        lineIndex: 1,
        lineNumber: 2,
        message: '"Check document" is not on the board',
      }),
      expect.objectContaining({
        kind: 'extra-node',
        message: '"document" — on the board, not in your steps',
      }),
    ]));
  });

  it('flags missing decision branches, missing loops, and missing parallel splits', () => {
    // Missing No branch
    const branchSteps = workedExampleSteps();
    const withoutNoBranch = plainStepsToDSL(branchSteps)
      .replace('it_bounces ->|"No"| flag_for_review\n', '');
    const branchResult = compareStepsToBoard(branchSteps, parseDiagram(withoutNoBranch));
    expect(branchResult!.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({
        kind: 'missing-relation',
        lineIndex: 3,
        message: expect.stringContaining('Missing No branch'),
      }),
    ]));

    // Decision downgraded to explicit plain process
    const downgradedDecision = plainStepsToDSL(branchSteps).replace('  type: decision\n', '  type: process\n');
    const decisionKindResult = compareStepsToBoard(branchSteps, parseDiagram(downgradedDecision));
    expect(decisionKindResult!.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({
        kind: 'missing-relation',
        lineIndex: 3,
        message: '"it bounces" is not a decision on the board',
      }),
    ]));

    // Missing loop back-edge
    const loopSteps = 'Start intake\nIf missing then go back to Start intake\nApprove\nDone';
    const withoutLoop = plainStepsToDSL(loopSteps).replace('missing ->|"Yes"| start_intake\n', '');
    const loopResult = compareStepsToBoard(loopSteps, parseDiagram(withoutLoop));
    expect(loopResult!.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({
        kind: 'missing-relation',
        lineIndex: 1,
        message: expect.stringContaining('Missing loop (Yes): "missing" → "Start intake"'),
      }),
    ]));

    // Missing parallel split (collapsed into a plain sequential chain)
    const parallelSteps = 'Check stock and at the same time Check payment';
    const sequentialBoard = parseDiagram(`diagram: flow
title: "Sequential"
direction: TB

check_stock -> check_payment

node check_stock {
  label: "Check stock"
}

node check_payment {
  label: "Check payment"
}
`);
    const parallelResult = compareStepsToBoard(parallelSteps, sequentialBoard);
    expect(parallelResult!.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({
        kind: 'missing-relation',
        lineIndex: 0,
        message: 'Missing parallel split: "Check stock" & "Check payment"',
      }),
      expect.objectContaining({
        kind: 'extra-edge',
        message: '"Check stock" → "Check payment" — on the board, not in your steps',
      }),
    ]));
  });

  it('produces exactly one "on the board, not in your steps" row for a board with one extra node', () => {
    const steps = workedExampleSteps();
    const baseDsl = plainStepsToDSL(steps);

    // Case 1: isolated extra node
    const withIsolatedExtra = `${baseDsl}\nnode notify_billing {\n  label: "Notify billing"\n}\n`;
    const isolatedResult = compareStepsToBoard(steps, parseDiagram(withIsolatedExtra));
    expect(isolatedResult).toEqual({
      matches: false,
      summary: '1 difference',
      rows: [
        expect.objectContaining({
          kind: 'extra-node',
          tag: 'On board',
          message: '"Notify billing" — on the board, not in your steps',
        }),
      ],
    });

    // Case 2: extra node connected to the last step still produces exactly one row
    const withWiredExtra = `${baseDsl}\nlog_the_outcome -> notify_billing\nnode notify_billing {\n  label: "Notify billing"\n}\n`;
    const wiredResult = compareStepsToBoard(steps, parseDiagram(withWiredExtra));
    expect(wiredResult!.rows).toHaveLength(1);
    expect(wiredResult!.rows[0]).toMatchObject({
      kind: 'extra-node',
      message: '"Notify billing" — on the board, not in your steps',
    });
  });

  it('flags an extra arrow between known nodes that no typed line produced', () => {
    const steps = 'Receive request\nDraft reply\nSend reply';
    const withShortcut = `${plainStepsToDSL(steps)}\nreceive_request -> send_reply\n`;
    const result = compareStepsToBoard(steps, parseDiagram(withShortcut));
    expect(result!.rows).toEqual([
      expect.objectContaining({
        kind: 'extra-edge',
        message: '"Receive request" → "Send reply" — on the board, not in your steps',
      }),
    ]);
  });

  it('returns null for empty steps or non-flow boards and does not mutate the board', () => {
    const steps = 'Check document';
    const board = parseDiagram(plainStepsToDSL(steps));
    const snapshot = structuredClone(board);

    expect(compareStepsToBoard('', board)).toBeNull();
    expect(compareStepsToBoard('   \n', board)).toBeNull();
    expect(compareStepsToBoard(steps, null)).toBeNull();
    expect(compareStepsToBoard(steps, parseDiagram('diagram: architecture\ntitle: "Arch"\nservice web { }\n'))).toBeNull();

    compareStepsToBoard(steps, board);
    expect(board).toEqual(snapshot);
  });
});

describe('formatDesignCheckFixRequest (DT-AI-HANDBACK-06)', () => {
  it('returns null when Design check matches or steps are empty', () => {
    const steps = workedExampleSteps();
    const matching = compareStepsToBoard(steps, parseDiagram(plainStepsToDSL(steps)))!;
    expect(matching.matches).toBe(true);
    expect(formatDesignCheckFixRequest(matching.rows, steps)).toBeNull();
    expect(formatDesignCheckFixRequest(matching.rows, '   ')).toBeNull();
  });

  it('names exactly the single flagged difference on a 1-difference fixture', () => {
    const steps = workedExampleSteps();
    const missingNoBranch = plainStepsToDSL(steps).replace('it_bounces ->|"No"| flag_for_review\n', '');
    const result = compareStepsToBoard(steps, parseDiagram(missingNoBranch))!;
    expect(result.rows).toHaveLength(1);

    const request = formatDesignCheckFixRequest(result.rows, steps);
    expect(request).not.toBeNull();

    // Exact format lock shared with DT-AI-COST-01 (#168).
    expect(AI_PROMPT_TEXT.startsWith(FIX_REQUEST_FORMAT_LOCK)).toBe(true);
    expect(request!).toContain('Reply in Type steps, not Mermaid or JSON.');
    expect(request!).toContain(
      'Return the full Type steps, change only the listed lines, and keep all other lines unchanged.',
    );
    expect(request!).toContain(steps);

    // Flagged differences section lists exactly the 1 flagged row verbatim.
    const [, diffAndRest] = request!.split('Flagged differences:\n');
    const [diffSection] = diffAndRest.split('\n\nCurrent Type steps:');
    const bullets = diffSection.split('\n').filter(Boolean);
    expect(bullets).toEqual([`- ${result.rows[0].tag}: ${result.rows[0].message}`]);
    expect(bullets).toHaveLength(1);
    expect(bullets[0]).toBe('- Line 4: Missing No branch: "it bounces" → "Flag for review"');
  });

  it('includes every flagged row verbatim in order on a multi-difference fixture', () => {
    const steps = 'Receive request\nCheck document\nSend receipt';
    const drifted = plainStepsToDSL(steps).replace('label: "Check document"', 'label: "document"');
    const result = compareStepsToBoard(steps, parseDiagram(drifted))!;
    expect(result.rows).toHaveLength(2);

    const rowsSnapshot = structuredClone(result.rows);
    const request = formatDesignCheckFixRequest(result.rows, steps)!;
    expect(result.rows).toEqual(rowsSnapshot);

    const [, diffAndRest] = request.split('Flagged differences:\n');
    const [diffSection, stepsSection] = diffAndRest.split('\n\nCurrent Type steps:\n');
    expect(diffSection.split('\n')).toEqual([
      '- Line 2: "Check document" is not on the board',
      '- On board: "document" — on the board, not in your steps',
    ]);
    expect(stepsSection).toBe(steps);
  });

  it('works when the only difference is an extra board item ("On board")', () => {
    const steps = workedExampleSteps();
    const withExtra = `${plainStepsToDSL(steps)}\nnode notify_billing {\n  label: "Notify billing"\n}\n`;
    const result = compareStepsToBoard(steps, parseDiagram(withExtra))!;
    expect(result.rows).toHaveLength(1);

    const request = formatDesignCheckFixRequest(result.rows, steps)!;
    const [, diffAndRest] = request.split('Flagged differences:\n');
    const [diffSection] = diffAndRest.split('\n\nCurrent Type steps:');
    expect(diffSection.split('\n')).toEqual([
      '- On board: "Notify billing" — on the board, not in your steps',
    ]);
  });
});
