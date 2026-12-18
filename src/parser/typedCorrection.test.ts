import { describe, expect, it } from 'vitest';
import { plainStepsFromBoardSource } from './boardToPlainSteps';
import { compareStepsToBoard } from './designCheck';
import { parseDiagram } from './parser';
import { plainStepsToDSL } from './plainSteps';
import {
  applyTypedLineCorrection,
  flowEdgeSourceSlice,
  flowNodeSourceSlice,
  suggestCorrectionLine,
  type CorrectionChange,
} from './typedCorrection';

function untouchedSlicesMatch(before: string, after: string, changes: CorrectionChange[]) {
  const diagram = parseDiagram(before);
  const touchedNodes = new Set(
    changes.filter(change => change.target === 'node').map(change => change.id),
  );
  for (const node of diagram.nodes) {
    if (node.type !== 'flow' || touchedNodes.has(node.id)) continue;
    expect(flowNodeSourceSlice(after, node.name), node.name).toBe(flowNodeSourceSlice(before, node.name));
  }
  for (const edge of diagram.edges) {
    const touched = changes.some(change => {
      if (change.target !== 'edge' || change.op === 'added') return false;
      const fromId = change.beforeFromId ?? change.fromId;
      const toId = change.beforeToId ?? change.toId;
      const label = change.beforeLabel ?? change.label;
      return edge.from === fromId && edge.to === toId && (edge.label ?? '') === label;
    });
    if (touched) continue;
    const from = diagram.nodes.find(node => node.id === edge.from);
    const to = diagram.nodes.find(node => node.id === edge.to);
    if (!from || !to) continue;
    expect(flowEdgeSourceSlice(after, from.name, to.name, edge.label), `${from.name}->${to.name}`).toBe(
      flowEdgeSourceSlice(before, from.name, to.name, edge.label),
    );
  }
}

describe('applyTypedLineCorrection (DT-AI-CORRECT-05)', () => {
  const steps = 'Receive request\nCheck document\nSend receipt';

  it('restores a dropped word as one changed node and leaves every other slice', () => {
    const dsl = plainStepsToDSL(steps).replace('label: "Check document"', 'label: "document"');
    const suggestion = suggestCorrectionLine(steps, 1);
    expect(suggestion).toBe('Check document');

    const result = applyTypedLineCorrection({
      dsl,
      stepsText: steps,
      lineIndex: 1,
      nextLine: suggestion!,
    });

    expect(result).not.toBeNull();
    expect(result!.stepsText).toBe(steps);
    expect(result!.changes).toEqual([
      expect.objectContaining({
        op: 'changed',
        target: 'node',
        label: 'Check document',
        kind: 'step',
        role: '',
        beforeLabel: 'document',
      }),
    ]);
    expect(result!.dsl).toContain('label: "Check document"');
    expect(result!.dsl).not.toContain('label: "document"');
    untouchedSlicesMatch(dsl, result!.dsl, result!.changes);
    expect(plainStepsFromBoardSource(result!.dsl)).toBe(steps);
    expect(compareStepsToBoard(steps, parseDiagram(result!.dsl))!.matches).toBe(true);
  });

  it('writes an edited suggestion into only that Type steps line', () => {
    const dsl = plainStepsToDSL(steps);
    const result = applyTypedLineCorrection({
      dsl,
      stepsText: steps,
      lineIndex: 1,
      nextLine: 'Check the form',
    });

    expect(result).not.toBeNull();
    expect(result!.stepsText.split('\n')).toEqual([
      'Receive request',
      'Check the form',
      'Send receipt',
    ]);
    expect(result!.changes).toEqual([
      expect.objectContaining({
        op: 'changed',
        target: 'node',
        label: 'Check the form',
        kind: 'step',
        role: '',
      }),
    ]);
    untouchedSlicesMatch(dsl, result!.dsl, result!.changes);
    expect(plainStepsFromBoardSource(result!.dsl)).toBe(result!.stepsText);
  });

  it('adds a missing branch edge without rewriting node blocks', () => {
    const branchSteps = 'Receive request\nIf it bounces then Retry once else Flag for review\nLog the outcome';
    const dsl = plainStepsToDSL(branchSteps).replace('it_bounces ->|"No"| flag_for_review\n', '');
    const lineIndex = 1;
    const result = applyTypedLineCorrection({
      dsl,
      stepsText: branchSteps,
      lineIndex,
      nextLine: branchSteps.split('\n')[lineIndex],
    });

    expect(result).not.toBeNull();
    expect(result!.stepsText).toBe(branchSteps);
    expect(result!.changes.filter(change => change.target === 'node')).toEqual([]);
    expect(result!.changes).toEqual([
      expect.objectContaining({
        op: 'added',
        target: 'edge',
        from: 'it bounces',
        to: 'Flag for review',
        label: 'No',
      }),
    ]);
    untouchedSlicesMatch(dsl, result!.dsl, result!.changes);
    expect(compareStepsToBoard(branchSteps, parseDiagram(result!.dsl))!.matches).toBe(true);
    expect(plainStepsFromBoardSource(result!.dsl)).toContain('else Flag for review');
  });

  it('retargets a loop edge and leaves every node block', () => {
    const loopSteps = 'Start intake\nIf missing then go back to Start intake\nApprove\nDone';
    const dsl = plainStepsToDSL(loopSteps).replace('->|"Yes"| start_intake', '->|"Yes"| approve');
    const lineIndex = 1;
    const result = applyTypedLineCorrection({
      dsl,
      stepsText: loopSteps,
      lineIndex,
      nextLine: loopSteps.split('\n')[lineIndex],
    });

    expect(result).not.toBeNull();
    expect(result!.stepsText).toBe(loopSteps);
    expect(result!.changes.filter(change => change.target === 'node')).toEqual([]);
    expect(result!.changes).toEqual([
      expect.objectContaining({
        op: 'changed',
        target: 'edge',
        from: 'missing',
        to: 'Start intake',
        label: 'Yes',
      }),
    ]);
    untouchedSlicesMatch(dsl, result!.dsl, result!.changes);
    expect(compareStepsToBoard(loopSteps, parseDiagram(result!.dsl))!.matches).toBe(true);
    expect(plainStepsFromBoardSource(result!.dsl)).toContain('go back to Start intake');
  });

  it('restores a parallel split without rewriting the branch node blocks', () => {
    const parallelSteps = 'Check stock and at the same time Check payment\nShip order';
    const full = plainStepsToDSL(parallelSteps);
    const stock = flowNodeSourceSlice(full, 'check_stock');
    const payment = flowNodeSourceSlice(full, 'check_payment');
    const ship = flowNodeSourceSlice(full, 'ship_order');
    expect(stock && payment && ship).toBeTruthy();
    const sequential = `diagram: flow
title: "Type steps"
direction: TB

check_stock -> check_payment
check_payment -> ship_order

${stock}

${payment}

${ship}
`;
    const lineIndex = 0;
    const result = applyTypedLineCorrection({
      dsl: sequential,
      stepsText: parallelSteps,
      lineIndex,
      nextLine: parallelSteps.split('\n')[lineIndex],
    });

    expect(result).not.toBeNull();
    expect(result!.stepsText).toBe(parallelSteps);
    expect(result!.changes.some(change => change.target === 'node' && change.id === 'check_stock')).toBe(false);
    expect(result!.changes.some(change => change.target === 'node' && change.id === 'check_payment')).toBe(false);
    expect(result!.changes.some(change => change.target === 'node' && change.id === 'ship_order')).toBe(false);
    expect(result!.changes).toEqual(expect.arrayContaining([
      expect.objectContaining({ op: 'added', target: 'node', id: 'in_parallel', kind: 'gatewayparallel' }),
      expect.objectContaining({ op: 'added', target: 'node', id: 'join', kind: 'gatewayparallel' }),
      expect.objectContaining({ op: 'changed', target: 'edge', from: 'Check stock', to: 'join' }),
      expect.objectContaining({ op: 'changed', target: 'edge', from: 'Check payment', to: 'join' }),
      expect.objectContaining({ op: 'added', target: 'edge', from: 'join', to: 'Ship order' }),
    ]));
    expect(result!.changes.filter(change => change.target === 'node' && change.op !== 'added')).toEqual([]);
    untouchedSlicesMatch(sequential, result!.dsl, result!.changes);
    expect(flowNodeSourceSlice(result!.dsl, 'check_stock')).toBe(stock);
    expect(flowNodeSourceSlice(result!.dsl, 'check_payment')).toBe(payment);
    expect(flowNodeSourceSlice(result!.dsl, 'ship_order')).toBe(ship);
    expect(compareStepsToBoard(parallelSteps, parseDiagram(result!.dsl))!.matches).toBe(true);
    expect(plainStepsFromBoardSource(result!.dsl)).toBe(parallelSteps);
  });

  it('offers a dropped word when the board label is the longer unique match', () => {
    const designed = 'Receive request\nCheck document\nSend receipt';
    const typed = 'Receive request\ndocument\nSend receipt';
    const board = parseDiagram(plainStepsToDSL(designed));
    const suggestion = suggestCorrectionLine(typed, 1, { diagram: board });
    expect(suggestion).toBe('Check document');
    expect(suggestion).not.toBe(typed.split('\n')[1]);
  });

  it('keeps the typed line when that line already restores the dropped word', () => {
    const steps = 'Receive request\nCheck document\nSend receipt';
    const drifted = parseDiagram(plainStepsToDSL(steps).replace('label: "Check document"', 'label: "document"'));
    expect(suggestCorrectionLine(steps, 1, { diagram: drifted })).toBe('Check document');
  });

  it('offers else Flag for review when that No branch is missing from the line', () => {
    const steps = 'Receive request\nIf it bounces then Retry once\nLog the outcome';
    const suggestion = suggestCorrectionLine(steps, 1, {
      message: 'Missing No branch: "it bounces" → "Flag for review"',
    });
    expect(suggestion).toBe('If it bounces then Retry once else Flag for review');
    const already = 'If it bounces then Retry once else Flag for review';
    expect(suggestCorrectionLine(already, 0, {
      message: 'Missing No branch: "it bounces" → "Flag for review"',
    })).toBe(already);
  });

  it('falls back to the current line when no single repair is obvious', () => {
    const steps = 'Receive request\nCheck document\nSend receipt';
    expect(suggestCorrectionLine(steps, 1)).toBe('Check document');
    expect(suggestCorrectionLine(steps, 1, {
      diagram: parseDiagram(plainStepsToDSL('Alpha\nBeta')),
      message: 'Missing connection: "Alpha" → "Beta"',
    })).toBe('Check document');
  });

  it('does not apply a suggestion that spans more than one line', () => {
    const dsl = plainStepsToDSL(steps);
    expect(applyTypedLineCorrection({
      dsl,
      stepsText: steps,
      lineIndex: 1,
      nextLine: 'Check the form\nExtra',
    })).toBeNull();
    expect(dsl).toBe(plainStepsToDSL(steps));
  });
});
