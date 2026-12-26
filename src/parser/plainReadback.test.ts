import { describe, expect, it } from 'vitest';
import { parseDiagram } from './parser';
import { buildPlainReadback } from './plainReadback';

describe('buildPlainReadback (DT-PLAIN-01)', () => {
  it('turns each typed step into one numbered sentence using the step’s own words', () => {
    const stepsText = [
      'Human: ask a question',
      'Data: last 3 tickets',
      'Model: draft a reply — keep it short',
      'File: escalation brief',
    ].join('\n');

    const result = buildPlainReadback({ stepsText, preferStepsText: true });

    expect(result.sentences.map(s => `${s.number}. ${s.text}`)).toEqual([
      '1. Human: ask a question.',
      '2. Data: last 3 tickets.',
      '3. Model: draft a reply — keep it short.',
      '4. File: escalation brief.',
    ]);
    expect(result.sentences.map(s => s.lineIndex)).toEqual([0, 1, 2, 3]);
    expect(result.plainText).toBe([
      '1. Human: ask a question.',
      '2. Data: last 3 tickets.',
      '3. Model: draft a reply — keep it short.',
      '4. File: escalation brief.',
    ].join('\n'));
  });

  it('reads typed if/then/else decisions as "If … then … otherwise …" using typed branch labels', () => {
    const stepsText = [
      'Human: submit request',
      'If budget approved? then Tool: ship order else Human: escalate review',
    ].join('\n');

    const result = buildPlainReadback({ stepsText, preferStepsText: true });

    expect(result.sentences.map(s => `${s.number}. ${s.text}`)).toEqual([
      '1. Human: submit request.',
      '2. If budget approved? (Yes), then Tool: ship order; otherwise (No), Human: escalate review.',
      '3. Tool: ship order.',
      '4. Human: escalate review.',
    ]);
    expect(result.sentences[1].kind).toBe('decision');
  });

  it('uses custom DSL branch labels and handles back-edge retry loops without duplicating earlier steps', () => {
    const diagram = parseDiagram(`diagram: flow
title: Review loop
node Ask {
  label: "Ask question"
  role: human
}
node Draft {
  label: "Draft reply"
  role: model
}
node Quality {
  type: decision
  label: "If quality check passes"
  role: check
}
node Reply {
  label: "Send reply"
  role: human
}
Ask -> Draft
Draft -> Quality
Quality ->|"ok"| Reply
Quality ->|"retry"| Draft
`);

    const result = buildPlainReadback({ diagram });

    expect(result.sentences.map(s => `${s.number}. ${s.text}`)).toEqual([
      '1. Human: Ask question.',
      '2. Model: Draft reply.',
      '3. If quality check passes (ok), then Human: Send reply; otherwise (retry), go back to Draft reply.',
      '4. Human: Send reply.',
    ]);
  });

  it('supports single-branch decisions, 3-way decisions, and parallel steps cleanly', () => {
    const parallelSteps = [
      'Human: ask question',
      'Tool: search docs and at the same time Tool: search tickets',
      'Model: summarize answer',
    ].join('\n');
    const parallelResult = buildPlainReadback({ stepsText: parallelSteps, preferStepsText: true });
    expect(parallelResult.sentences.map(s => `${s.number}. ${s.text}`)).toEqual([
      '1. Human: ask question.',
      '2. In parallel: Tool: search docs and Tool: search tickets.',
      '3. Model: summarize answer.',
    ]);
    expect(parallelResult.sentences[1].kind).toBe('parallel');

    const multiBranch = parseDiagram(`diagram: flow
title: Routing
node Tier {
  type: decision
  label: "Account tier"
}
node Fast {
  label: "Fast track"
}
node Queue {
  label: "Standard queue"
}
node Hold {
  label: "Manual hold"
}
Tier ->|"gold"| Fast
Tier ->|"standard"| Queue
Tier ->|"flagged"| Hold
`);
    const multiResult = buildPlainReadback({ diagram: multiBranch });
    expect(multiResult.sentences[0].text).toBe(
      'If Account tier (gold), then Fast track; otherwise (standard), Standard queue; otherwise (flagged), Manual hold.',
    );

    const singleBranch = buildPlainReadback({
      stepsText: 'If invalid then Retry',
      preferStepsText: true,
    });
    expect(singleBranch.sentences[0].text).toBe('If invalid (Yes), then Retry.');
  });

  it('returns an empty readback for empty or non-flow boards', () => {
    expect(buildPlainReadback({ stepsText: '', diagram: null })).toEqual({ sentences: [], plainText: '' });
    const arch = parseDiagram(`diagram: architecture
title: API
node Web {
  type: service
  label: "Web"
}
`);
    expect(buildPlainReadback({ diagram: arch })).toEqual({ sentences: [], plainText: '' });
  });
});
