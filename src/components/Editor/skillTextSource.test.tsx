import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DSLEditor } from './DSLEditor';
import { useDiagramStore } from '../../store/diagramStore';
import { seedTypeStepsForSkillBoard, stepsMatchingBoard } from '../../parser/boardToPlainSteps';
import { parseDiagram } from '../../parser/parser';
import { renameNodeInSource } from '../../utils/sourceText';
import type { FlowNode } from '../../store/types';
import spikeOutput from '../../../fixtures/type-to-flow/spike-output.json';

vi.mock('@monaco-editor/react', () => ({
  default: () => <div data-testid="monaco-stub" />,
}));

const SOURCE = spikeOutput.mermaid;

function labelNode() {
  return parseDiagram(SOURCE).nodes.find(candidate => {
    if (candidate.type !== 'flow') return false;
    return (candidate as FlowNode).properties.label === 'Parse steps into ordered lines';
  });
}

afterEach(() => {
  useDiagramStore.setState({
    dslText: 'diagram: architecture\ntitle: Reset\n',
    parsedDiagram: null,
    diagramMode: 'architecture',
    error: null,
    sourceWarning: null,
    skillAuthored: false,
    typeStepsFollowsCanvas: false,
    typeStepsSeed: null,
    isReadOnlyShared: false,
  });
});

describe('skill-authored type steps follow a canvas tweak (#155)', () => {
  it('refreshes the textarea from a renamed node, then a text edit updates the board', async () => {
    const steps = seedTypeStepsForSkillBoard('flow', SOURCE, true);
    expect(steps).toBeTruthy();
    useDiagramStore.setState({
      dslText: SOURCE,
      parsedDiagram: parseDiagram(SOURCE),
      diagramMode: 'flow',
      error: null,
      sourceWarning: null,
      skillAuthored: true,
      typeStepsFollowsCanvas: false,
      isReadOnlyShared: false,
      typeStepsSeed: { payload: steps!, nonce: 1 },
    });

    render(<DSLEditor />);
    const input = await screen.findByTestId('type-steps-input');
    await waitFor(() => expect((input as HTMLTextAreaElement).value).toBe(steps));

    await new Promise(resolve => window.setTimeout(resolve, 180));
    expect(useDiagramStore.getState().dslText).toBe(SOURCE);

    const node = labelNode();
    expect(node).toBeDefined();
    const renamed = renameNodeInSource(SOURCE, node!, 'Read the ordered lines');
    const renamedSteps = stepsMatchingBoard(renamed);
    expect(renamedSteps).toContain('Read the ordered lines');
    useDiagramStore.getState().setDslText(renamed);
    useDiagramStore.getState().setParsedDiagram(parseDiagram(renamed));

    await waitFor(() => expect((input as HTMLTextAreaElement).value).toBe(renamedSteps));
    await new Promise(resolve => window.setTimeout(resolve, 180));
    expect(useDiagramStore.getState().dslText).toBe(renamed);

    const typed = renamedSteps!.replace('Read the ordered lines', 'Read each ordered line');
    fireEvent.change(input, { target: { value: typed } });
    await waitFor(() => {
      expect(useDiagramStore.getState().dslText).toContain('Read each ordered line');
    });
    const written = useDiagramStore.getState().dslText;
    expect(written.startsWith('flowchart')).toBe(true);
    expect(written).toContain('If a line is a decision?');
    expect((input as HTMLTextAreaElement).value).toBe(typed);
    expect(stepsMatchingBoard(written)).toBe(typed);
    const labels = useDiagramStore.getState().parsedDiagram?.nodes
      .filter((candidate): candidate is FlowNode => candidate.type === 'flow')
      .map(candidate => candidate.properties.label);
    expect(labels).toContain('Read each ordered line');
    expect(labels).toContain('If a line is a decision?');
    expect(labels).not.toContain('Parse steps into ordered lines');
  });

  it('does not replace a skill result with the steps that were already typed', async () => {
    const draft = 'diagram: flow\ntitle: Draft\ndirection: LR\n';
    useDiagramStore.setState({
      dslText: draft,
      parsedDiagram: parseDiagram(draft),
      diagramMode: 'flow',
      error: null,
      sourceWarning: null,
      skillAuthored: false,
      typeStepsFollowsCanvas: false,
      isReadOnlyShared: false,
      typeStepsSeed: null,
    });
    render(<DSLEditor />);
    fireEvent.click(screen.getByTestId('toggle-type-steps'));
    fireEvent.change(screen.getByTestId('type-steps-input'), { target: { value: 'Receive request' } });
    useDiagramStore.getState().setDslText(SOURCE);
    useDiagramStore.getState().setParsedDiagram(parseDiagram(SOURCE));
    useDiagramStore.getState().setSkillAuthored(true);
    await new Promise(resolve => window.setTimeout(resolve, 200));
    expect(useDiagramStore.getState().dslText).toBe(SOURCE);
  });

  it('leaves the skill source byte-identical when a line is added', async () => {
    const steps = seedTypeStepsForSkillBoard('flow', SOURCE, true);
    expect(steps).toBeTruthy();
    useDiagramStore.setState({
      dslText: SOURCE,
      parsedDiagram: parseDiagram(SOURCE),
      diagramMode: 'flow',
      error: null,
      sourceWarning: null,
      skillAuthored: true,
      typeStepsFollowsCanvas: false,
      isReadOnlyShared: false,
      typeStepsSeed: { payload: steps!, nonce: 2 },
    });
    render(<DSLEditor />);
    const input = await screen.findByTestId('type-steps-input');
    await waitFor(() => expect((input as HTMLTextAreaElement).value).toBe(steps));
    await new Promise(resolve => window.setTimeout(resolve, 180));
    expect(useDiagramStore.getState().dslText).toBe(SOURCE);

    fireEvent.change(input, { target: { value: `${steps}\nExtra step` } });
    await new Promise(resolve => window.setTimeout(resolve, 250));
    expect(useDiagramStore.getState().dslText).toBe(SOURCE);
    expect((input as HTMLTextAreaElement).value).toBe(`${steps}\nExtra step`);
  });
});
