import { describe, expect, it } from 'vitest';
import { adaptTypeToFlow, retargetAmbiguousNoEdge, type TypeToFlowResult } from './typeToFlow';
import fixture from '../../fixtures/type-to-flow/spike-output.json';
import spikeInput from '../../fixtures/type-to-flow/input.json';
import ambiguous from '../../fixtures/type-to-flow/ambiguous-decision.json';
import ambiguousInput from '../../fixtures/type-to-flow/ambiguous-decision-input.json';
import { parseDiagram } from '../parser/parser';
import { plainStepsToDSL } from '../parser/plainSteps';
import typeToFlowSkill from '../../skills/type-to-flow/scripts/type-to-flow.js';

const kind = (node: ReturnType<typeof parseDiagram>['nodes'][number]) => {
  if (node.type !== 'flow') return 'other';
  if (node.isStart) return 'start';
  if (node.isEnd) return 'end';
  if (node.properties.nodeType === 'decision') return 'decision';
  if (!node.properties.nodeType || node.properties.nodeType === 'process') return 'step';
  return node.properties.nodeType;
};

function normalizedGraph(diagram: ReturnType<typeof parseDiagram>) {
  const flowNodes = diagram.nodes.filter(node => node.type === 'flow');
  const labelById = new Map(
    flowNodes.map(node => [node.id, (node.properties.label || node.name || node.id).trim()]),
  );
  const nodes = flowNodes
    .map(node => `${labelById.get(node.id)}|${kind(node)}|${node.properties.role ?? ''}`)
    .sort();
  const edges = diagram.edges
    .map(edge => `${labelById.get(edge.from) ?? edge.from}->${edge.label ?? ''}->${labelById.get(edge.to) ?? edge.to}`)
    .sort();
  return { nodes, edges };
}

describe('type-to-flow adapter', () => {
  it('preserves the spike graph and its kinds and labels after parsing saved source', () => {
    const adapted = adaptTypeToFlow(fixture);
    const graph = parseDiagram(adapted.source);
    expect(graph.title).toBe(fixture.flow.title);
    expect(graph.nodes.map(node => [node.id, kind(node), node.type === 'flow' && node.properties.label])).toEqual(
      fixture.flow.nodes.map(node => [node.id, node.kind, node.label]),
    );
    expect(graph.edges.map(({ from, to, label }) => ({ from, to, ...(label ? { label } : {}) }))).toEqual(fixture.flow.edges);
  });

  it('preserves quoted labels and rejects invalid decisions and dangling edges', () => {
    const sample = structuredClone(fixture);
    sample.flow.nodes[0].label = `Say "yes" and 'no' \\ safely`;
    const graph = adaptTypeToFlow(sample).graph;
    const first = graph.nodes.find(node => node.id === 'n1');
    expect(first?.type === 'flow' && first.properties.label).toBe(sample.flow.nodes[0].label);
    sample.flow.edges = sample.flow.edges.filter(edge => !(edge.from === 'n3' && edge.label === 'no'));
    expect(() => adaptTypeToFlow(sample)).toThrow(/two labeled/);
    sample.flow.edges[0].to = 'missing';
    expect(() => adaptTypeToFlow(sample)).toThrow(/invalid flow edge/);
  });

  it('keeps a cleared spike envelope committable when it has no ambiguity list', () => {
    expect(fixture).not.toHaveProperty('ambiguities');
    expect(adaptTypeToFlow(fixture).graph.nodes.some(node => node.type === 'flow' && node.properties.nodeType === 'decision')).toBe(true);
  });

  it('accepts the intentional-ambiguity fixture and blocks an unnamed list', () => {
    const adapted = adaptTypeToFlow(ambiguous);
    expect(adapted.graph.edges).toEqual(expect.arrayContaining([
      expect.objectContaining({ from: 'n2', to: 'n4', label: 'no' }),
    ]));
    expect(ambiguous.ambiguities).toHaveLength(1);
    expect(ambiguous.ambiguities[0].sentence.endsWith('.')).toBe(true);
    expect(ambiguous.ambiguities[0].sentence.split('.').length).toBe(2);

    const unnamed = structuredClone(ambiguous);
    unnamed.ambiguities[0].id = 'not-a-decision';
    expect(() => adaptTypeToFlow(unnamed)).toThrow(/invalid ambiguity list/);
    const stepNamed = structuredClone(ambiguous);
    stepNamed.ambiguities[0].id = 'n3';
    expect(() => adaptTypeToFlow(stepNamed)).toThrow(/invalid ambiguity list/);
  });

  it('retargets only the pending no edge', () => {
    const edited = retargetAmbiguousNoEdge(ambiguous as TypeToFlowResult, 'n2', 'n3');
    expect(edited.flow.edges.find(edge => edge.from === 'n2' && edge.label === 'no')?.to).toBe('n3');
    expect(edited.mermaid).toContain('n2 -->|"no"| n3');
    expect(edited.mermaid).not.toContain('n2 -->|"no"| n4');
    expect(edited.ambiguities?.[0].sentence).toBe(ambiguous.ambiguities[0].sentence);
    const graph = adaptTypeToFlow(edited).graph;
    expect(graph.edges).toEqual(expect.arrayContaining([
      expect.objectContaining({ from: 'n2', to: 'n3', label: 'no' }),
    ]));
    expect(graph.edges.some(edge => edge.from === 'n2' && edge.label === 'no' && edge.to === 'n4')).toBe(false);
  });

  it('produces the same nodes, kinds, and edges as Build board for all four DT-AI-FIDELITY-04 probe fixtures', async () => {
    const probes = [
      {
        name: 'decision+else',
        text: [
          'Model: read the support ticket',
          'Draft a reply — reuse the last 3 tickets',
          'then Send the reply',
          'If it bounces then Retry once else Flag for review',
          'Tool: log the outcome',
        ].join('\n'),
      },
      {
        name: 'parallel',
        text: 'Check stock and at the same time Check payment',
      },
      {
        name: 'loop',
        text: ['Start intake', 'If missing then go back to Start intake', 'Approve', 'Done'].join('\n'),
      },
      {
        name: 'bare role word',
        text: 'Check document',
      },
    ];

    for (const probe of probes) {
      const built = parseDiagram(plainStepsToDSL(probe.text, { title: probe.name }));
      const skillRaw = await typeToFlowSkill({ text: probe.text, title: probe.name });
      const adapted = adaptTypeToFlow(skillRaw, { stepsText: probe.text });

      expect(normalizedGraph(adapted.graph), probe.name).toEqual(normalizedGraph(built));
      expect(adapted.result.ambiguities, probe.name).toBeUndefined();
      expect(adapted.result.mermaid, probe.name).toMatch(/^flowchart TD\b/);
    }
  });

  it('keeps the spike fixture and DT-SKILL-05 ambiguity confirm unchanged for unbranched spike decisions', () => {
    const spikeAdapted = adaptTypeToFlow(fixture, { stepsText: spikeInput.text });
    expect(spikeAdapted.graph.nodes).toHaveLength(7);
    expect(spikeAdapted.graph.nodes.some(node => node.type === 'flow' && node.properties.label === 'If a line is a decision?')).toBe(true);

    const ambAdapted = adaptTypeToFlow(ambiguous, { stepsText: ambiguousInput.text });
    expect(ambAdapted.result.ambiguities).toHaveLength(1);
    expect(ambAdapted.result.ambiguities?.[0].id).toBe('n2');
  });
});
