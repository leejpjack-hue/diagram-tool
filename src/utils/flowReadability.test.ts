import { describe, expect, it } from 'vitest';
import { parseDiagram } from '../parser/parser';
import { plainStepsToDSL } from '../parser/plainSteps';
import {
  analyzeFlowReadability,
  analyzeFlowReadabilityFromDiagram,
  READABLE_SUMMARY,
  rectIntersectsDiamond,
  rectsOverlap,
  segmentIntersectsDiamond,
  type FlowReadabilitySnapshot,
} from './flowReadability';

const DECISION_ELSE_STEPS = [
  'Model: read the support ticket',
  'Draft a reply — reuse the last 3 tickets',
  'then Send the reply',
  'If it bounces then Retry once else Flag for review',
  'Tool: log the outcome',
].join('\n');

const LOOP_STEPS = [
  'Model: draft reply',
  'Check: quality ok?',
  'If no then go back to draft reply',
  'Send',
].join('\n');

const PARALLEL_STEPS = [
  'Receive order',
  'Check stock and at the same time Check payment',
  'Ship order',
].join('\n');

describe('analyzeFlowReadability (DT-AI-READABLE-08)', () => {
  it('returns "Readable: no overlaps" on a clean non-overlapping snapshot', () => {
    const snapshot: FlowReadabilitySnapshot = {
      nodes: [
        { id: 'a', label: 'Start', box: { x: 0, y: 0, width: 140, height: 50 }, shape: 'rect' },
        { id: 'b', label: 'Review', box: { x: 0, y: 120, width: 140, height: 50 }, shape: 'rect' },
      ],
      edges: [
        {
          id: 'e1',
          from: 'a',
          to: 'b',
          fromLabel: 'Start',
          toLabel: 'Review',
          label: 'Next',
          points: [
            { x: 70, y: 50 },
            { x: 70, y: 120 },
          ],
          labelBox: { x: 50, y: 76, width: 40, height: 18 },
          labelOpaqueBg: true,
        },
      ],
    };

    const report = analyzeFlowReadability(snapshot);
    expect(report).toEqual({
      readable: true,
      summary: READABLE_SUMMARY,
      problems: [],
    });
  });

  it('reports node-vs-node overlaps naming both nodes', () => {
    const report = analyzeFlowReadability({
      nodes: [
        { id: 'a', label: 'Draft reply', box: { x: 100, y: 100, width: 160, height: 60 } },
        { id: 'b', label: 'Send reply', box: { x: 200, y: 120, width: 160, height: 60 } },
      ],
      edges: [],
    });

    expect(report.readable).toBe(false);
    expect(report.summary).toBe('1 problem');
    expect(report.problems).toHaveLength(1);
    expect(report.problems[0]).toMatchObject({
      kind: 'node-overlap',
      tag: 'Nodes',
      nodeIds: ['a', 'b'],
      edgeIds: [],
    });
    expect(report.problems[0].message).toContain('"Draft reply"');
    expect(report.problems[0].message).toContain('"Send reply"');
  });

  it('uses exact diamond geometry so empty diamond corners do not false-positive', () => {
    const diamond = { x: 100, y: 100, width: 120, height: 120 };
    // Sits inside the top-left corner of the diamond's square bounding box, outside the diamond edges.
    const cornerBox = { x: 102, y: 102, width: 22, height: 22 };
    expect(rectsOverlap(cornerBox, diamond)).toBe(true);
    expect(rectIntersectsDiamond(cornerBox, diamond)).toBe(false);

    // Crosses across the diamond interior.
    const innerBox = { x: 145, y: 145, width: 30, height: 30 };
    expect(rectIntersectsDiamond(innerBox, diamond)).toBe(true);

    // Line grazing only the outer square corner misses the diamond.
    expect(segmentIntersectsDiamond({ x: 90, y: 108 }, { x: 112, y: 108 }, diamond)).toBe(false);
    // Line running through the centre hits the diamond.
    expect(segmentIntersectsDiamond({ x: 90, y: 160 }, { x: 230, y: 160 }, diamond)).toBe(true);
  });

  it('reports arrow-through-node crossings naming both the arrow and blocked node', () => {
    const report = analyzeFlowReadability({
      nodes: [
        { id: 'a', label: 'Receive', box: { x: 0, y: 0, width: 120, height: 50 } },
        { id: 'mid', label: 'Manual audit', box: { x: 0, y: 120, width: 120, height: 50 } },
        { id: 'b', label: 'Dispatch', box: { x: 0, y: 240, width: 120, height: 50 } },
      ],
      edges: [
        {
          id: 'e-skip',
          from: 'a',
          to: 'b',
          fromLabel: 'Receive',
          toLabel: 'Dispatch',
          label: 'Fast track',
          points: [
            { x: 60, y: 50 },
            { x: 60, y: 240 },
          ],
          labelOpaqueBg: true,
        },
      ],
    });

    expect(report.readable).toBe(false);
    expect(report.summary).toBe('1 problem');
    expect(report.problems[0]).toMatchObject({
      kind: 'arrow-through-node',
      tag: 'Arrow',
      nodeIds: ['mid'],
      edgeIds: ['e-skip'],
    });
    expect(report.problems[0].message).toContain('"Receive" → "Dispatch" (Fast track)');
    expect(report.problems[0].message).toContain('"Manual audit"');
  });

  it('reports label-on-node collisions naming the label, arrow, and node', () => {
    const report = analyzeFlowReadability({
      nodes: [
        { id: 'check', label: 'It bounces?', box: { x: 100, y: 100, width: 120, height: 120 }, shape: 'diamond' },
        { id: 'retry', label: 'Retry once', box: { x: 100, y: 300, width: 140, height: 50 } },
      ],
      edges: [
        {
          id: 'e-yes',
          from: 'check',
          to: 'retry',
          fromLabel: 'It bounces?',
          toLabel: 'Retry once',
          label: 'Yes',
          points: [
            { x: 160, y: 220 },
            { x: 160, y: 300 },
          ],
          // Placed right on top of the "Retry once" node box.
          labelBox: { x: 140, y: 310, width: 40, height: 18 },
          labelOpaqueBg: true,
        },
      ],
    });

    expect(report.readable).toBe(false);
    expect(report.problems.some(p => p.kind === 'label-on-node')).toBe(true);
    const problem = report.problems.find(p => p.kind === 'label-on-node')!;
    expect(problem.nodeIds).toEqual(['retry']);
    expect(problem.edgeIds).toEqual(['e-yes']);
    expect(problem.message).toContain('"Yes"');
    expect(problem.message).toContain('"It bounces?" → "Retry once"');
    expect(problem.message).toContain('"Retry once"');
  });

  it('reports label-on-arrow collisions for cross-edge hits and transparent Card self-hits, while allowing opaque pills on their own arrow', () => {
    // 1. Opaque pill label sitting on its own arrow is clean.
    const cleanOwn = analyzeFlowReadability({
      nodes: [
        { id: 'a', label: 'Draft', box: { x: 0, y: 0, width: 120, height: 50 } },
        { id: 'b', label: 'Send', box: { x: 0, y: 150, width: 120, height: 50 } },
      ],
      edges: [
        {
          id: 'e1',
          from: 'a',
          to: 'b',
          fromLabel: 'Draft',
          toLabel: 'Send',
          label: 'Yes',
          points: [{ x: 60, y: 50 }, { x: 60, y: 150 }],
          labelBox: { x: 44, y: 92, width: 32, height: 18 },
          labelOpaqueBg: true,
        },
      ],
    });
    expect(cleanOwn.readable).toBe(true);

    // 2. Transparent label (Card style) crossed by its own stroke IS flagged.
    const transparentOwn = analyzeFlowReadability({
      nodes: [
        { id: 'a', label: 'Draft', box: { x: 0, y: 0, width: 120, height: 50 } },
        { id: 'b', label: 'Send', box: { x: 0, y: 150, width: 120, height: 50 } },
      ],
      edges: [
        {
          id: 'e1',
          from: 'a',
          to: 'b',
          fromLabel: 'Draft',
          toLabel: 'Send',
          label: 'Yes',
          points: [{ x: 60, y: 50 }, { x: 60, y: 150 }],
          labelBox: { x: 44, y: 92, width: 32, height: 18 },
          labelOpaqueBg: false,
        },
      ],
    });
    expect(transparentOwn.readable).toBe(false);
    expect(transparentOwn.problems[0]).toMatchObject({
      kind: 'label-on-arrow',
      edgeIds: ['e1'],
    });

    // 3. Opaque label overlapping ANOTHER arrow IS flagged.
    const crossEdge = analyzeFlowReadability({
      nodes: [
        { id: 'a', label: 'A', box: { x: 0, y: 0, width: 100, height: 40 } },
        { id: 'b', label: 'B', box: { x: 0, y: 160, width: 100, height: 40 } },
        { id: 'c', label: 'C', box: { x: 200, y: 80, width: 100, height: 40 } },
      ],
      edges: [
        {
          id: 'e1',
          from: 'a',
          to: 'b',
          fromLabel: 'A',
          toLabel: 'B',
          label: 'Retry',
          points: [{ x: 50, y: 40 }, { x: 50, y: 160 }],
          labelBox: { x: 30, y: 90, width: 48, height: 20 },
          labelOpaqueBg: true,
        },
        {
          id: 'e2',
          from: 'a',
          to: 'c',
          fromLabel: 'A',
          toLabel: 'C',
          points: [{ x: 10, y: 100 }, { x: 200, y: 100 }],
          labelOpaqueBg: true,
        },
      ],
    });
    expect(crossEdge.readable).toBe(false);
    expect(crossEdge.problems).toHaveLength(1);
    expect(crossEdge.problems[0]).toMatchObject({
      kind: 'label-on-arrow',
      edgeIds: ['e1', 'e2'],
    });
    expect(crossEdge.problems[0].message).toContain('"Retry"');
    expect(crossEdge.problems[0].message).toContain('"A" → "C"');
  });

  it('reports label-on-label collisions naming both labels and arrows', () => {
    const report = analyzeFlowReadability({
      nodes: [
        { id: 'd', label: 'Approved?', box: { x: 100, y: 0, width: 120, height: 120 }, shape: 'diamond' },
        { id: 'y', label: 'Ship', box: { x: 0, y: 240, width: 120, height: 50 } },
        { id: 'n', label: 'Reject', box: { x: 220, y: 240, width: 120, height: 50 } },
      ],
      edges: [
        {
          id: 'e-yes',
          from: 'd',
          to: 'y',
          fromLabel: 'Approved?',
          toLabel: 'Ship',
          label: 'Yes',
          points: [{ x: 100, y: 60 }, { x: 60, y: 240 }],
          labelBox: { x: 130, y: 150, width: 44, height: 20 },
          labelOpaqueBg: true,
        },
        {
          id: 'e-no',
          from: 'd',
          to: 'n',
          fromLabel: 'Approved?',
          toLabel: 'Reject',
          label: 'No',
          points: [{ x: 220, y: 60 }, { x: 280, y: 240 }],
          labelBox: { x: 145, y: 154, width: 44, height: 20 },
          labelOpaqueBg: true,
        },
      ],
    });

    expect(report.readable).toBe(false);
    expect(report.problems.some(p => p.kind === 'label-on-label')).toBe(true);
    const problem = report.problems.find(p => p.kind === 'label-on-label')!;
    expect(problem.edgeIds).toEqual(['e-yes', 'e-no']);
    expect(problem.message).toContain('"Yes"');
    expect(problem.message).toContain('"No"');
  });

  it('returns "Readable: no overlaps" on the Clean decision+else, loop, and parallel fixtures and null for non-Flow modes', () => {
    for (const steps of [DECISION_ELSE_STEPS, LOOP_STEPS, PARALLEL_STEPS]) {
      const dsl = plainStepsToDSL(steps);
      const parsed = parseDiagram(dsl);
      const report = analyzeFlowReadabilityFromDiagram(parsed, 'clean');
      expect(report).not.toBeNull();
      expect(report!.readable, `Expected clean report for:\n${steps}\nGot: ${JSON.stringify(report)}`).toBe(true);
      expect(report!.summary).toBe(READABLE_SUMMARY);
    }

    const arch = parseDiagram('diagram: architecture\ntitle: Arch\nservice API { connects: DB }\ndatabase DB {}\n');
    expect(analyzeFlowReadabilityFromDiagram(arch, 'clean')).toBeNull();
  });

  it('detects pinned node overlap on a Flow diagram without mutating the parsed diagram', () => {
    const dsl = `diagram: flow
title: Overlapping Pins
A -> B
node A {
  label: "First step"
  at: 100, 100
}
node B {
  label: "Second step"
  at: 120, 110
}
`;
    const parsed = parseDiagram(dsl);
    const before = JSON.stringify(parsed);
    const report = analyzeFlowReadabilityFromDiagram(parsed, 'clean');

    expect(report).not.toBeNull();
    expect(report!.readable).toBe(false);
    expect(report!.problems.some(p => p.kind === 'node-overlap')).toBe(true);
    expect(JSON.stringify(parsed)).toBe(before);
  });
});
