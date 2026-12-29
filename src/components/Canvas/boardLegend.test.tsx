import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { parseDiagram } from '../../parser/parser';
import { plainStepsToDSL } from '../../parser/plainSteps';
import {
  SHIPPED_AI_AGENT_LOOP_EXAMPLE,
  SHIPPED_DECISION_EXAMPLE,
  SHIPPED_EXAMPLE,
} from '../../examples/shippedExampleWorkflow';
import { useDiagramStore } from '../../store/diagramStore';
import { ColorLegend, FlowStyleLegend } from './ColorLegend';
import { collectUsedArchitectureLegend, collectUsedFlowLegend } from './boardLegend';

describe('boardLegend helpers (DT-LABEL-04)', () => {
  it('returns only used node and edge kinds across all shipped Flow examples', () => {
    expect(collectUsedFlowLegend(parseDiagram(SHIPPED_EXAMPLE.dsl))).toEqual({
      nodeKinds: ['step'],
      edgeKinds: [],
    });

    expect(collectUsedFlowLegend(parseDiagram(SHIPPED_DECISION_EXAMPLE.dsl))).toEqual({
      nodeKinds: ['agent', 'human', 'decision', 'step'],
      edgeKinds: ['yes', 'no'],
    });

    expect(collectUsedFlowLegend(parseDiagram(SHIPPED_AI_AGENT_LOOP_EXAMPLE.dsl))).toEqual({
      nodeKinds: ['agent', 'tool', 'check', 'human', 'decision', 'step'],
      edgeKinds: ['yes', 'no', 'loop'],
    });
  });

  it('ignores sticky-note annotations and empty boards', () => {
    expect(collectUsedFlowLegend(parseDiagram('diagram: flow\ntitle: Blank\n'))).toEqual({
      nodeKinds: [],
      edgeKinds: [],
    });

    const withNote = parseDiagram(`diagram: flow
title: With Note
start Begin
end Done
Begin -> Done
note Reminder { text: "Sticky" }
`);
    expect(collectUsedFlowLegend(withNote)).toEqual({
      nodeKinds: ['start', 'end'],
      edgeKinds: [],
    });
  });

  it('returns only Architecture node and group kinds present on the board', () => {
    const simpleArch = parseDiagram(`diagram: architecture
service Api { connects: Db }
database Db {}
`);
    expect(collectUsedArchitectureLegend(simpleArch)).toEqual(['service', 'database']);

    const withQueueAndGroup = parseDiagram(`diagram: architecture
service Api { connects: Events }
queue Events {}
group Backend { contains: Api, Events }
`);
    expect(collectUsedArchitectureLegend(withQueueAndGroup)).toEqual(['service', 'queue', 'group']);
  });
});

describe('FlowStyleLegend & ColorLegend components (DT-LABEL-04)', () => {
  afterEach(() => {
    cleanup();
    useDiagramStore.setState({ parsedDiagram: null, diagramMode: 'flow', iconStyle: 'clean' });
  });

  it('renders only used Flow legend entries and updates live after edits', () => {
    const initialDsl = plainStepsToDSL('Receive order\nSend receipt');
    useDiagramStore.setState({
      diagramMode: 'flow',
      iconStyle: 'clean',
      parsedDiagram: parseDiagram(initialDsl),
    });

    render(<FlowStyleLegend />);
    const legend = screen.getByTestId('flow-style-legend');
    expect(legend.querySelectorAll('[data-legend-kind]')).toHaveLength(1);
    expect(legend.querySelector('[data-legend-kind="step"]')).toBeInTheDocument();
    expect(legend.querySelector('[data-legend-kind="agent"]')).toBeNull();
    expect(legend.querySelector('[data-legend-kind="decision"]')).toBeNull();
    expect(legend.querySelectorAll('[data-legend-edge-kind]')).toHaveLength(0);

    // Edit diagram to introduce Model, Tool, Data, Decision, Yes/No branches, and a Loop.
    const editedDsl = plainStepsToDSL([
      'Model: draft reply',
      'Data: ticket archive',
      'If quality ok? then Tool: send reply else go back to draft reply',
    ].join('\n'));
    act(() => {
      useDiagramStore.setState({ parsedDiagram: parseDiagram(editedDsl) });
    });

    const kinds = Array.from(legend.querySelectorAll('[data-legend-kind]')).map(el =>
      el.getAttribute('data-legend-kind'),
    );
    const edgeKinds = Array.from(legend.querySelectorAll('[data-legend-edge-kind]')).map(el =>
      el.getAttribute('data-legend-edge-kind'),
    );
    expect(kinds).toEqual(['agent', 'tool', 'decision', 'data']);
    expect(edgeKinds).toEqual(['yes', 'no', 'loop']);
    expect(legend.querySelector('[data-legend-kind="human"]')).toBeNull();
    expect(legend.querySelector('[data-legend-kind="start"]')).toBeNull();
    expect(legend.querySelector('[data-legend-kind="end"]')).toBeNull();
  });

  it('keeps flow-style-legend mounted with 0 chips on an empty Flow board', () => {
    useDiagramStore.setState({
      diagramMode: 'flow',
      iconStyle: 'clean',
      parsedDiagram: parseDiagram('diagram: flow\ntitle: Untitled Workflow\n'),
    });
    render(<FlowStyleLegend />);
    const legend = screen.getByTestId('flow-style-legend');
    expect(legend).toBeInTheDocument();
    expect(legend.querySelectorAll('[data-legend-kind]')).toHaveLength(0);
    expect(legend.querySelectorAll('[data-legend-edge-kind]')).toHaveLength(0);
  });

  it('renders only used Architecture kinds in ColorLegend and updates after edits', () => {
    useDiagramStore.setState({
      diagramMode: 'architecture',
      parsedDiagram: parseDiagram('diagram: architecture\nservice Gateway {}\ndatabase Users {}\n'),
    });
    render(<ColorLegend />);
    const legend = screen.getByTestId('architecture-legend');
    expect(Array.from(legend.querySelectorAll('[data-legend-kind]')).map(el => el.getAttribute('data-legend-kind'))).toEqual([
      'service',
      'database',
    ]);

    act(() => {
      useDiagramStore.setState({
        parsedDiagram: parseDiagram('diagram: architecture\nservice Gateway {}\nqueue Events {}\n'),
      });
    });
    expect(Array.from(legend.querySelectorAll('[data-legend-kind]')).map(el => el.getAttribute('data-legend-kind'))).toEqual([
      'service',
      'queue',
    ]);
  });
});
