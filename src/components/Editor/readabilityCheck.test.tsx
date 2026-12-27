import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DSLEditor } from './DSLEditor';
import { groupReadabilityProblems } from './readabilityGroups';
import { useDiagramStore } from '../../store/diagramStore';
import { parseDiagram } from '../../parser/parser';
import { READABLE_SUMMARY, type FlowReadabilityProblem } from '../../utils/flowReadability';

vi.mock('@monaco-editor/react', () => ({
  default: () => <div data-testid="monaco-stub" />,
}));

const DECISION_ELSE_STEPS = [
  'Model: read the support ticket',
  'Draft a reply — reuse the last 3 tickets',
  'then Send the reply',
  'If it bounces then Retry once else Flag for review',
  'Tool: log the outcome',
].join('\n');

function setupCleanFlowBoard() {
  const dsl = 'diagram: flow\ntitle: "Empty"\n';
  useDiagramStore.setState({
    dslText: dsl,
    parsedDiagram: parseDiagram(dsl),
    diagramMode: 'flow',
    iconStyle: 'clean',
    error: null,
    sourceWarning: null,
    skillAuthored: false,
    typeStepsFollowsCanvas: false,
    typeStepsHoldUntilEdit: false,
    typeStepsSeed: null,
    isReadOnlyShared: false,
    readabilityReport: null,
    readabilityHighlight: null,
    walkThroughStep: null,
    walkThroughStack: [],
  });
  return render(<DSLEditor />);
}

afterEach(() => {
  act(() => {
    useDiagramStore.setState({
      readabilityReport: null,
      readabilityHighlight: null,
      walkThroughStep: null,
      walkThroughStack: [],
    });
  });
});

describe('Readability check panel (DT-AI-READABLE-08)', () => {
  it('stays hidden before Build board and shows "Readable: no overlaps" on a clean decision+else board', () => {
    setupCleanFlowBoard();
    fireEvent.click(screen.getByTestId('toggle-type-steps'));
    fireEvent.change(screen.getByTestId('type-steps-input'), { target: { value: DECISION_ELSE_STEPS } });

    expect(screen.queryByTestId('readability-check')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('build-steps'));
    expect(screen.getByTestId('readability-check')).toBeInTheDocument();
    expect(screen.getByTestId('readability-check-status')).toHaveTextContent(READABLE_SUMMARY);
    expect(screen.queryAllByTestId('readability-check-row')).toHaveLength(0);
  });

  it('lists problems naming involved nodes/arrows and toggles highlight without changing source or positions', () => {
    setupCleanFlowBoard();
    fireEvent.click(screen.getByTestId('toggle-type-steps'));
    fireEvent.change(screen.getByTestId('type-steps-input'), { target: { value: DECISION_ELSE_STEPS } });
    fireEvent.click(screen.getByTestId('build-steps'));

    // Pin two nodes on top of each other to simulate an overlap report.
    const builtDsl = useDiagramStore.getState().dslText;
    const overlapDsl = `${builtDsl}\nnode retry_once { at: 100, 100 }\nnode flag_for_review { at: 120, 110 }\n`;
    act(() => {
      useDiagramStore.setState({
        dslText: overlapDsl,
        parsedDiagram: parseDiagram(overlapDsl),
        readabilityReport: null,
      });
    });

    expect(screen.getByTestId('readability-check-status')).toHaveTextContent(/problem/);
    const rows = screen.getAllByTestId('readability-check-row');
    expect(rows.length).toBeGreaterThanOrEqual(1);
    const nodeOverlapRow = rows.find(row => row.getAttribute('data-problem-kind') === 'node-overlap');
    expect(nodeOverlapRow).toBeDefined();
    expect(nodeOverlapRow).toHaveTextContent('Retry once');
    expect(nodeOverlapRow).toHaveTextContent('Flag for review');

    const dslBefore = useDiagramStore.getState().dslText;
    const pinsBefore = JSON.stringify(useDiagramStore.getState().parsedDiagram?.pins ?? {});
    const stepsBefore = (screen.getByTestId('type-steps-input') as HTMLTextAreaElement).value;

    // Selecting highlights the named items without touching source text or node positions.
    fireEvent.click(nodeOverlapRow!);
    expect(nodeOverlapRow).toHaveAttribute('aria-pressed', 'true');
    expect(useDiagramStore.getState().readabilityHighlight).toEqual({
      problemId: expect.stringContaining('node-overlap:'),
      nodeIds: expect.arrayContaining(['retry_once', 'flag_for_review']),
      edgeIds: [],
    });
    expect(useDiagramStore.getState().dslText).toBe(dslBefore);
    expect(JSON.stringify(useDiagramStore.getState().parsedDiagram?.pins ?? {})).toBe(pinsBefore);
    expect((screen.getByTestId('type-steps-input') as HTMLTextAreaElement).value).toBe(stepsBefore);

    // Clicking the same row again clears the highlight.
    fireEvent.click(nodeOverlapRow!);
    expect(nodeOverlapRow).toHaveAttribute('aria-pressed', 'false');
    expect(useDiagramStore.getState().readabilityHighlight).toBeNull();
  });

  it('jumps to and selects the matching typed line on click and clears highlight + warning after fixing and rebuilding (#205)', () => {
    setupCleanFlowBoard();
    fireEvent.click(screen.getByTestId('toggle-type-steps'));
    const stepsInput = screen.getByTestId('type-steps-input') as HTMLTextAreaElement;
    fireEvent.change(stepsInput, { target: { value: DECISION_ELSE_STEPS } });
    fireEvent.click(screen.getByTestId('build-steps'));

    // Introduce overlapping pinned nodes on the branch line (line 4, index 3).
    const builtDsl = useDiagramStore.getState().dslText;
    const overlapDsl = `${builtDsl}\nnode retry_once { at: 100, 100 }\nnode flag_for_review { at: 120, 110 }\n`;
    act(() => {
      useDiagramStore.setState({
        dslText: overlapDsl,
        parsedDiagram: parseDiagram(overlapDsl),
        readabilityReport: null,
      });
    });

    const overlapRow = screen
      .getAllByTestId('readability-check-row')
      .find(row => row.getAttribute('data-problem-kind') === 'node-overlap')!;
    expect(overlapRow).toHaveAttribute('data-line-index', '3');
    expect(overlapRow).toHaveTextContent('Line 4');

    fireEvent.click(overlapRow);
    expect(document.activeElement).toBe(stepsInput);
    expect(stepsInput.value.slice(stepsInput.selectionStart, stepsInput.selectionEnd)).toBe(
      'If it bounces then Retry once else Flag for review',
    );
    expect(useDiagramStore.getState().readabilityHighlight?.nodeIds).toEqual(
      expect.arrayContaining(['retry_once', 'flag_for_review']),
    );

    // Fix the selected typed line and rebuild -> highlight and warning clear cleanly.
    const fixedSteps = DECISION_ELSE_STEPS.replace(
      'If it bounces then Retry once else Flag for review',
      'If it bounces then Retry delivery else Escalate to human',
    );
    fireEvent.change(stepsInput, { target: { value: fixedSteps } });
    fireEvent.click(screen.getByTestId('build-steps'));

    expect(useDiagramStore.getState().readabilityHighlight).toBeNull();
    expect(screen.getByTestId('readability-check-status')).toHaveTextContent(READABLE_SUMMARY);
    expect(screen.queryAllByTestId('readability-check-row')).toHaveLength(0);
  });

  it('clears readability highlight when entering Walk through', () => {
    setupCleanFlowBoard();
    fireEvent.click(screen.getByTestId('toggle-type-steps'));
    fireEvent.change(screen.getByTestId('type-steps-input'), { target: { value: DECISION_ELSE_STEPS } });
    fireEvent.click(screen.getByTestId('build-steps'));

    act(() => {
      useDiagramStore.setState({
        readabilityReport: {
          readable: false,
          summary: '1 problem',
          problems: [
            {
              id: 'arrow-through-node:e1:n2',
              kind: 'arrow-through-node',
              tag: 'Arrow',
              message: 'Arrow through node: "A" → "C" runs through "B"',
              nodeIds: ['n2'],
              edgeIds: ['e1'],
            },
          ],
        },
      });
    });

    const row = screen.getByTestId('readability-check-row');
    fireEvent.click(row);
    expect(useDiagramStore.getState().readabilityHighlight?.problemId).toBe('arrow-through-node:e1:n2');

    act(() => {
      useDiagramStore.getState().enterWalkThrough();
    });
    expect(useDiagramStore.getState().walkThroughStep).toBe(0);
    expect(useDiagramStore.getState().readabilityHighlight).toBeNull();
  });

  it('groups findings into Overlaps, Arrows through nodes, and Colliding labels with counts, keeps rows clickable, and hides empty groups (DT-FIX-02)', () => {
    const sampleProblems: FlowReadabilityProblem[] = [
      {
        id: 'label-on-node:e1:n2',
        kind: 'label-on-node',
        tag: 'Label',
        message: 'Label on node: "Yes" covers "Retry once"',
        nodeIds: ['retry_once'],
        edgeIds: ['e1'],
      },
      {
        id: 'node-overlap:n1:n2',
        kind: 'node-overlap',
        tag: 'Nodes',
        message: 'Nodes overlap: "Retry once" and "Flag for review"',
        nodeIds: ['retry_once', 'flag_for_review'],
        edgeIds: [],
      },
      {
        id: 'arrow-through-node:e2:n3',
        kind: 'arrow-through-node',
        tag: 'Arrow',
        message: 'Arrow through node: "Send the reply" → "log the outcome" runs through "Retry once"',
        nodeIds: ['retry_once'],
        edgeIds: ['e2'],
      },
      {
        id: 'label-on-label:e1:e2',
        kind: 'label-on-label',
        tag: 'Label',
        message: 'Labels collide: "Yes" and "No"',
        nodeIds: [],
        edgeIds: ['e1', 'e2'],
      },
      {
        id: 'label-on-arrow:e3:e4',
        kind: 'label-on-arrow',
        tag: 'Label',
        message: 'Label on arrow: "No" touches arrow',
        nodeIds: [],
        edgeIds: ['e3', 'e4'],
      },
    ];

    // Unit check: deterministic group order + exact counts + empty omission.
    expect(groupReadabilityProblems([])).toEqual([]);
    expect(groupReadabilityProblems([sampleProblems[1]]).map(g => [g.key, g.label, g.count])).toEqual([
      ['overlaps', 'Overlaps', 1],
    ]);
    expect(groupReadabilityProblems(sampleProblems).map(g => [g.key, g.label, g.count])).toEqual([
      ['overlaps', 'Overlaps', 1],
      ['arrows-through-nodes', 'Arrows through nodes', 1],
      ['colliding-labels', 'Colliding labels', 3],
    ]);

    setupCleanFlowBoard();
    fireEvent.click(screen.getByTestId('toggle-type-steps'));
    fireEvent.change(screen.getByTestId('type-steps-input'), { target: { value: DECISION_ELSE_STEPS } });
    fireEvent.click(screen.getByTestId('build-steps'));

    // Clean board hides all groups.
    expect(screen.queryAllByTestId('readability-check-group')).toHaveLength(0);

    // Report with all 3 types renders all 3 groups in fixed order with counts, and every row stays clickable.
    act(() => {
      useDiagramStore.setState({
        readabilityReport: {
          readable: false,
          summary: '5 problems',
          problems: sampleProblems,
        },
      });
    });

    const renderedGroups = screen.getAllByTestId('readability-check-group');
    expect(renderedGroups.map(el => el.getAttribute('data-group-kind'))).toEqual([
      'overlaps',
      'arrows-through-nodes',
      'colliding-labels',
    ]);
    expect(screen.getAllByTestId('readability-check-group-count').map(el => el.textContent)).toEqual([
      '1',
      '1',
      '3',
    ]);
    expect(renderedGroups[0]).toHaveTextContent('Overlaps');
    expect(renderedGroups[1]).toHaveTextContent('Arrows through nodes');
    expect(renderedGroups[2]).toHaveTextContent('Colliding labels');

    const rows = screen.getAllByTestId('readability-check-row');
    expect(rows).toHaveLength(5);
    fireEvent.click(rows[1]);
    expect(rows[1]).toHaveAttribute('aria-pressed', 'true');
    expect(useDiagramStore.getState().readabilityHighlight?.problemId).toBe('arrow-through-node:e2:n3');
    fireEvent.click(rows[2]);
    expect(rows[2]).toHaveAttribute('aria-pressed', 'true');
    expect(useDiagramStore.getState().readabilityHighlight?.problemId).toBe('label-on-node:e1:n2');

    // Report with only 1 type hides the other two empty groups completely.
    act(() => {
      useDiagramStore.setState({
        readabilityReport: {
          readable: false,
          summary: '1 problem',
          problems: [sampleProblems[1]],
        },
      });
    });
    const singleGroup = screen.getAllByTestId('readability-check-group');
    expect(singleGroup).toHaveLength(1);
    expect(singleGroup[0]).toHaveAttribute('data-group-kind', 'overlaps');
    expect(screen.queryByText('Arrows through nodes')).not.toBeInTheDocument();
    expect(screen.queryByText('Colliding labels')).not.toBeInTheDocument();
  });
});
