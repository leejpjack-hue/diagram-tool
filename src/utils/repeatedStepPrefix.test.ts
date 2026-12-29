import { describe, expect, it } from 'vitest';
import { parseDiagram } from '../parser/parser';
import { plainStepsToDSL } from '../parser/plainSteps';
import { SHIPPED_EXAMPLES } from '../examples/shippedExampleWorkflow';
import {
  analyzeBoardRepeatedPrefixes,
  detectRepeatedStepPrefix,
} from './repeatedStepPrefix';

describe('detectRepeatedStepPrefix (DT-LABEL-03)', () => {
  it('hides Step N: numbering repeated on every node without mutating inputs', () => {
    const input = [
      'Step 1: Receive the ticket',
      'Step 2: Draft a reply',
      'Step 3: Send the reply',
    ];
    const snapshot = [...input];
    const res = detectRepeatedStepPrefix(input);

    expect(res.detected).toBe(true);
    expect(res.kind).toBe('numbered');
    expect(res.displayLabels).toEqual([
      'Receive the ticket',
      'Draft a reply',
      'Send the reply',
    ]);
    expect(input).toEqual(snapshot);
  });

  it('supports whitespace-only Step N, Phase N -, coded S1:, Step A:, bare 1:, and [1] prefixes', () => {
    expect(
      detectRepeatedStepPrefix(['Step 1 Intake', 'Step 2 Review', 'Step 3 Close']).displayLabels,
    ).toEqual(['Intake', 'Review', 'Close']);

    expect(
      detectRepeatedStepPrefix(['Phase 1 - Plan', 'Phase 2 – Build', 'Phase 3 — Ship']).displayLabels,
    ).toEqual(['Plan', 'Build', 'Ship']);

    expect(
      detectRepeatedStepPrefix(['S1: Auth', 'S2: Validate', 'S3: Store']).displayLabels,
    ).toEqual(['Auth', 'Validate', 'Store']);

    expect(
      detectRepeatedStepPrefix(['Step A: Collect', 'Step B: Verify']).displayLabels,
    ).toEqual(['Collect', 'Verify']);

    expect(
      detectRepeatedStepPrefix(['1: Receive', '2: Verify', '3: Send']).displayLabels,
    ).toEqual(['Receive', 'Verify', 'Send']);

    expect(
      detectRepeatedStepPrefix(['[1] Receive', '[2] Verify']).displayLabels,
    ).toEqual(['Receive', 'Verify']);
  });

  it('detects identical literal delimiter prefixes across all nodes', () => {
    const colon = detectRepeatedStepPrefix(['Order: Receive', 'Order: Pack', 'Order: Ship']);
    expect(colon.detected).toBe(true);
    expect(colon.kind).toBe('literal');
    expect(colon.displayLabels).toEqual(['Receive', 'Pack', 'Ship']);

    const bracket = detectRepeatedStepPrefix(['[Support] Triage', '[Support] Draft', '[Support] Send']);
    expect(bracket.detected).toBe(true);
    expect(bracket.displayLabels).toEqual(['Triage', 'Draft', 'Send']);

    const spacedDash = detectRepeatedStepPrefix(['Agent - Read', 'Agent - Plan', 'Agent - Act']);
    expect(spacedDash.detected).toBe(true);
    expect(spacedDash.displayLabels).toEqual(['Read', 'Plan', 'Act']);
  });

  it('does not trigger when a prefix is missing on any node, on a single node, on bare verbs, or on hyphenated words', () => {
    // Missing on the last node
    expect(detectRepeatedStepPrefix(['Step 1: Intake', 'Step 2: Review', 'Done']).detected).toBe(false);
    // Single node
    expect(detectRepeatedStepPrefix(['Step 1: Only step']).detected).toBe(false);
    // Different stems
    expect(detectRepeatedStepPrefix(['Step 1: Intake', 'Phase 2: Review']).detected).toBe(false);
    // Empty remainder guard
    expect(detectRepeatedStepPrefix(['Step 1:', 'Step 2: Review']).detected).toBe(false);
    // Bare English verbs must never be stripped
    expect(detectRepeatedStepPrefix(['Check stock', 'Check payment']).detected).toBe(false);
    // Hyphenated compound words must never be split at '-'
    expect(detectRepeatedStepPrefix(['Pre-check order', 'Pre-validate card']).detected).toBe(false);
  });
});

describe('analyzeBoardRepeatedPrefixes (DT-LABEL-03)', () => {
  it('never hides labels on shipped examples', () => {
    for (const example of SHIPPED_EXAMPLES) {
      const parsed = parseDiagram(example.dsl);
      const analysis = analyzeBoardRepeatedPrefixes(parsed);
      expect(analysis.detected, `Unexpected prefix match on ${example.id}`).toBe(false);
    }
  });

  it('strips repeated prefixes on Flow graph nodes while ignoring sticky-note annotations', () => {
    const dsl = `${plainStepsToDSL([
      'Human: Step 1: Receive request',
      'Model: Step 2: Draft reply',
      'Tool: Step 3: Send reply',
    ].join('\n'))}
note Note1 {
  text: "Reviewer reminder"
}
`;
    const parsed = parseDiagram(dsl);
    const analysis = analyzeBoardRepeatedPrefixes(parsed);
    expect(analysis.detected).toBe(true);
    expect(Array.from(analysis.hiddenLabelByNodeId.values())).toEqual([
      'Receive request',
      'Draft reply',
      'Send reply',
    ]);
  });

  it('works on Architecture diagrams when all graph nodes share a repeated prefix', () => {
    const arch = parseDiagram(`diagram: architecture
service S1 {
  connects: S2
}
service S2 {}
`);
    expect(analyzeBoardRepeatedPrefixes(arch).detected).toBe(false);

    const prefixedArch = parseDiagram(`diagram: architecture
service "Tier 1: Gateway" {}
service "Tier 2: Worker" {}
`);
    const res = analyzeBoardRepeatedPrefixes(prefixedArch);
    expect(res.detected).toBe(true);
    expect(Array.from(res.hiddenLabelByNodeId.values())).toEqual(['Gateway', 'Worker']);
  });
});
