// DT-AI-COST-01 — a pasted AI reply becomes Type steps locally. Build board
// then matches the board that pasting the same source into the DSL editor
// would build. Unsupported Mermaid and prose leave the box and the board.
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DSLEditor } from './DSLEditor';
import { AI_REPLY_NOT_STEPS_ERROR, aiReplyToTypeSteps, approximateTokensFromChars } from './aiReply';
import { AI_PROMPT_TEXT } from './aiPrompt';
import { useDiagramStore } from '../../store/diagramStore';
import { plainStepsToDSL } from '../../parser/plainSteps';
import { parseDiagram } from '../../parser/parser';
import { unsupportedMermaidOpenError } from '../../parser/mermaidFlow';
import type { ParsedDiagram } from '../../store/types';

vi.mock('@monaco-editor/react', () => ({
  default: () => <div data-testid="monaco-stub" />,
}));

function exampleFromPrompt(): string {
  const idx = AI_PROMPT_TEXT.indexOf('Example');
  const lineEnd = AI_PROMPT_TEXT.indexOf('\n', idx);
  return AI_PROMPT_TEXT.slice(lineEnd + 1).trim();
}

const DECISION_MERMAID = `flowchart TD
  A[Check the form] --> B{valid}
  B -->|Yes| C[Save]
  B -->|No| D[Ask again]
`;

const LOOP_GRAPH = `graph TD
  A[Draft reply] --> B{quality ok}
  B -->|No| A
  B -->|Yes| C[Send]
`;

function flowFacts(diagram: ParsedDiagram) {
  const flows = diagram.nodes.filter(n => n.type === 'flow');
  const byId = new Map(flows.map(n => [n.id, n]));
  const nodes = flows.map(n => {
    const props = n.properties;
    return [
      props.nodeType ?? '',
      props.role ?? '',
      (props.label || n.name || '').trim(),
      props.note ?? '',
    ].join('|');
  }).sort();
  const edges = diagram.edges.map(edge => {
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);
    const fromLabel = from ? (from.properties.label || from.name || '').trim() : edge.from;
    const toLabel = to ? (to.properties.label || to.name || '').trim() : edge.to;
    return `${fromLabel}|${edge.label ?? ''}|${toLabel}`;
  }).sort();
  return { nodes, edges };
}

function expectSameBoard(source: string) {
  const direct = parseDiagram(source);
  const converted = aiReplyToTypeSteps(source);
  expect(converted.ok).toBe(true);
  if (!converted.ok) return;
  const viaSteps = parseDiagram(plainStepsToDSL(converted.steps));
  expect(flowFacts(viaSteps)).toEqual(flowFacts(direct));
  return converted.steps;
}

function setup(steps = '') {
  const source = 'diagram: flow\ntitle: "Empty"\nKeep -> Me\nnode Keep { label: "Keep" }\nnode Me { label: "Me" }\n';
  const parsed = parseDiagram(source);
  useDiagramStore.setState({
    dslText: source,
    parsedDiagram: parsed,
    diagramMode: 'flow',
    error: null,
    sourceWarning: null,
    iconStyle: 'clean',
    styleChosen: false,
    isReadOnlyShared: false,
    skillAuthored: false,
    typeStepsFollowsCanvas: false,
    history: [],
    historyIndex: -1,
  } as unknown as Parameters<typeof useDiagramStore.setState>[0]);
  const view = render(<DSLEditor />);
  fireEvent.click(screen.getByTestId('toggle-type-steps'));
  if (steps) {
    fireEvent.change(screen.getByTestId('type-steps-input'), { target: { value: steps } });
  }
  return view;
}

function pasteIntoSteps(text: string) {
  fireEvent.paste(screen.getByTestId('type-steps-input'), {
    clipboardData: { getData: () => text },
  });
}

describe('aiReplyToTypeSteps (DT-AI-COST-01)', () => {
  it('turns the DT-AI-17 worked example, a decision with else, and a loop into the same board', () => {
    const worked = plainStepsToDSL(exampleFromPrompt());
    const workedSteps = expectSameBoard(worked);
    expect(workedSteps).toContain('Model: read the support ticket');
    expect(workedSteps).toContain('— reuse the last 3 tickets');
    expect(workedSteps).toContain('else Flag for review');
    expect(workedSteps).toContain('Tool: log the outcome');

    const decisionSteps = expectSameBoard(DECISION_MERMAID);
    expect(decisionSteps).toContain('else Ask again');

    const loopSteps = expectSameBoard(LOOP_GRAPH);
    expect(loopSteps).toContain('go back to Draft reply');
  });

  it('leaves an already-Type-steps reply byte-identical', () => {
    const steps = `${exampleFromPrompt()}\n`;
    const result = aiReplyToTypeSteps(steps);
    expect(result).toEqual({ ok: true, steps });
    expect(result.ok && result.steps).toBe(steps);
  });

  it('counts approximate tokens as characters divided by 4, rounded up', () => {
    expect(approximateTokensFromChars(0)).toBe(0);
    expect(approximateTokensFromChars(1)).toBe(1);
    expect(approximateTokensFromChars(4)).toBe(1);
    expect(approximateTokensFromChars(5)).toBe(2);
  });

  it('rejects unsupported Mermaid and prose with the existing errors', () => {
    let emptyStepsError = '';
    try {
      plainStepsToDSL('   \n');
    } catch (err) {
      emptyStepsError = err instanceof Error ? err.message : '';
    }
    expect(AI_REPLY_NOT_STEPS_ERROR).toBe(emptyStepsError);

    const samples = [
      'erDiagram\n  CUSTOMER ||--o{ ORDER : places\n',
      'classDiagram\n  class Animal\n',
      'mindmap\n  root((ideas))\n',
      'C4Context\n  Person(user, "User")\n',
      'C4Container\n  Container(api, "API")\n',
    ];
    for (const sample of samples) {
      expect(aiReplyToTypeSteps(sample)).toEqual({
        ok: false,
        error: unsupportedMermaidOpenError(sample),
      });
    }

    const prose = [
      'Please write a support ticket workflow with a decision and a loop.',
      'Here is the workflow. It has several people and a decision at the end.',
      '{ "nodes": [] }',
    ];
    for (const sample of prose) {
      expect(aiReplyToTypeSteps(sample)).toEqual({ ok: false, error: AI_REPLY_NOT_STEPS_ERROR });
    }
  });
});

describe('Paste AI reply (DT-AI-COST-01)', () => {
  it('fills Type steps from a Mermaid paste and Build board matches the DSL paste', () => {
    setup('Keep this until the paste');
    const before = useDiagramStore.getState().parsedDiagram;
    pasteIntoSteps(DECISION_MERMAID);

    const input = screen.getByTestId('type-steps-input') as HTMLTextAreaElement;
    expect(input.value).toContain('If valid');
    expect(input.value).toContain('else Ask again');
    expect(screen.getByTestId('ai-reply-size')).toHaveTextContent(
      `Pasted ${DECISION_MERMAID.length} characters · Type steps ${input.value.length} characters`,
    );
    expect(screen.getByTestId('ai-reply-size')).toHaveTextContent('characters ÷ 4');
    expect(useDiagramStore.getState().parsedDiagram).toBe(before);

    fireEvent.click(screen.getByTestId('build-steps'));
    const built = useDiagramStore.getState().parsedDiagram;
    expect(built).toBeTruthy();
    expect(flowFacts(built!)).toEqual(flowFacts(parseDiagram(DECISION_MERMAID)));
  });

  it('keeps a Type steps paste byte-identical and shows the size line', () => {
    const steps = `${exampleFromPrompt()}\n`;
    setup();
    pasteIntoSteps(steps);
    expect((screen.getByTestId('type-steps-input') as HTMLTextAreaElement).value).toBe(steps);
    expect(screen.getByTestId('ai-reply-size')).toHaveTextContent(
      `Pasted ${steps.length} characters · Type steps ${steps.length} characters`,
    );
  });

  it('Paste AI reply reads the clipboard and does not call a model', async () => {
    const readText = vi.fn().mockResolvedValue(LOOP_GRAPH);
    const writeText = vi.fn();
    Object.assign(navigator, { clipboard: { readText, writeText } });
    setup('Keep me');
    const before = useDiagramStore.getState().dslText;

    fireEvent.click(screen.getByTestId('paste-ai-reply'));

    expect(readText).toHaveBeenCalledOnce();
    expect(writeText).not.toHaveBeenCalled();
    const input = await screen.findByDisplayValue(/go back to Draft reply/);
    expect(input).toBeTruthy();
    expect(useDiagramStore.getState().dslText).toBe(before);
  });

  it('unsupported Mermaid and prose leave the Type steps box and the board unchanged', () => {
    setup('Keep me');
    const beforeDiagram = useDiagramStore.getState().parsedDiagram;
    const beforeDsl = useDiagramStore.getState().dslText;

    pasteIntoSteps('erDiagram\n  CUSTOMER ||--o{ ORDER : places\n');
    expect((screen.getByTestId('type-steps-input') as HTMLTextAreaElement).value).toBe('Keep me');
    expect(screen.getByTestId('type-steps-paste-error')).toHaveTextContent(
      'Mermaid erDiagram isn\'t supported yet.',
    );
    expect(useDiagramStore.getState().parsedDiagram).toBe(beforeDiagram);
    expect(useDiagramStore.getState().dslText).toBe(beforeDsl);
    expect(screen.queryByTestId('ai-reply-size')).not.toBeInTheDocument();

    pasteIntoSteps('Please write a support ticket workflow with a decision and a loop.');
    expect((screen.getByTestId('type-steps-input') as HTMLTextAreaElement).value).toBe('Keep me');
    expect(screen.getByTestId('type-steps-paste-error')).toHaveTextContent(AI_REPLY_NOT_STEPS_ERROR);
    expect(useDiagramStore.getState().parsedDiagram).toBe(beforeDiagram);
    expect(useDiagramStore.getState().dslText).toBe(beforeDsl);
  });
});
