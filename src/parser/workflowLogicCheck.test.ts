import { describe, expect, it } from 'vitest';
import { parseDiagram } from './parser';
import { plainStepsToDSL } from './plainSteps';
import { analyzeWorkflowLogic } from './workflowLogicCheck';
import { TEMPLATES } from '../components/TemplatePicker/templates';

describe('analyzeWorkflowLogic (DT-LOGIC-01 & DT-LOGIC-02)', () => {
  it('returns no findings on clean connected Flow boards (explicit start or implicit start)', () => {
    const explicitStartDsl = `diagram: flow
title: Support
start Begin
Begin -> Draft
Draft -> Send
end Send
node Draft { label: "Draft reply" }
node Send { label: "Send reply" }
`;
    expect(analyzeWorkflowLogic({ diagram: parseDiagram(explicitStartDsl), dslText: explicitStartDsl })).toEqual({
      findings: [],
      unreachableNodeIds: [],
      missingBranchNodeIds: [],
      noExitLoopNodeIds: [],
      nodeGapKind: {},
    });

    const typedSteps = [
      'Human: ask a question',
      'Model: draft a reply',
      'If confident then Human: send reply else Human: review draft',
    ].join('\n');
    const typedDsl = plainStepsToDSL(typedSteps);
    expect(analyzeWorkflowLogic({ diagram: parseDiagram(typedDsl), stepsText: typedSteps, dslText: typedDsl }).findings).toEqual([]);
  });

  it('detects unreachable steps with explicit start or eventstart (trailing, leading, and disconnected chains)', () => {
    const dsl = `diagram: flow
title: Support with orphans
node LegacyHook { label: "Legacy hook" }
start Begin
Begin -> Draft
Draft -> Send
node Draft { label: "Draft reply" }
node Send { label: "Send reply" }
node AuditLog { label: "Audit log" }
node DeadA { label: "Dead step A" }
node DeadB { label: "Dead step B" }
DeadA -> DeadB
`;
    const report = analyzeWorkflowLogic({ diagram: parseDiagram(dsl), dslText: dsl });
    expect(report.unreachableNodeIds).toEqual(['legacyhook', 'auditlog', 'deada', 'deadb']);
    expect(report.findings.map(f => [f.id, f.tag, f.nodeLabel, f.dslLineNumber])).toEqual([
      ['unreachable:legacyhook', 'Unreachable', 'Legacy hook', 3],
      ['unreachable:auditlog', 'Unreachable', 'Audit log', 9],
      ['unreachable:deada', 'Unreachable', 'Dead step A', 10],
      ['unreachable:deadb', 'Unreachable', 'Dead step B', 11],
    ]);

    const eventStartDsl = `diagram: flow
node OrphanBefore { label: "Before start" }
node Intake { type: eventstart label: "Order received" }
node Ship { label: "Ship order" }
Intake -> Ship
`;
    expect(analyzeWorkflowLogic({ diagram: parseDiagram(eventStartDsl), dslText: eventStartDsl }).unreachableNodeIds)
      .toEqual(['orphanbefore']);
  });

  it('detects leading orphans, trailing orphans, and unreachable cycles without explicit start', () => {
    const dsl = `diagram: flow
node EarlyOrphan { label: "Early orphan" }
Ask -> Draft
Draft -> Send
node Ask { label: "Ask question" }
node Draft { label: "Draft reply" }
node Send { label: "Send reply" }
node LateOrphan { label: "Late orphan" }
LoopA -> LoopB
LoopB -> LoopA
node LoopA { label: "Isolated loop A" }
node LoopB { label: "Isolated loop B" }
`;
    const report = analyzeWorkflowLogic({ diagram: parseDiagram(dsl), dslText: dsl });
    expect(report.unreachableNodeIds).toEqual(['earlyorphan', 'lateorphan', 'loopa', 'loopb']);
  });

  it('returns zero findings for retry loops with an exit, parallel fork/join, and all shipped Flow templates', () => {
    const loopWithExit = `diagram: flow
Ask -> Draft
Draft ->|"retry"| Ask
Draft ->|"ok"| Send
node Ask { label: "Ask" }
node Draft { type: decision label: "Draft ready?" }
node Send { label: "Send" }
`;
    expect(analyzeWorkflowLogic({ diagram: parseDiagram(loopWithExit), dslText: loopWithExit }).findings).toEqual([]);

    // Pure cycle has 0 unreachable steps, but IS flagged as a loop with no exit (DT-LOGIC-02).
    const pureCycle = `diagram: flow
Ask -> Draft
Draft -> Ask
node Ask { label: "Ask" }
node Draft { label: "Draft" }
`;
    const pureCycleReport = analyzeWorkflowLogic({ diagram: parseDiagram(pureCycle), dslText: pureCycle });
    expect(pureCycleReport.unreachableNodeIds).toEqual([]);
    expect(pureCycleReport.findings).toHaveLength(1);
    expect(pureCycleReport.findings[0]).toMatchObject({
      kind: 'loop-no-exit',
      tag: 'No loop exit',
      nodeIds: ['ask', 'draft'],
    });

    const parallelSteps = [
      'Human: ask question',
      'Tool: search docs and at the same time Tool: search tickets',
      'Model: draft reply',
    ].join('\n');
    const parallelDsl = plainStepsToDSL(parallelSteps);
    expect(analyzeWorkflowLogic({ diagram: parseDiagram(parallelDsl), stepsText: parallelSteps, dslText: parallelDsl }).findings).toEqual([]);

    const flowTemplates = TEMPLATES.filter(t => t.mode === 'flow');
    expect(flowTemplates.length).toBeGreaterThan(0);
    for (const template of flowTemplates) {
      const parsed = parseDiagram(template.dsl);
      const report = analyzeWorkflowLogic({ diagram: parsed, dslText: template.dsl });
      expect(report.findings, `Template "${template.id}" should have no logic gaps`).toEqual([]);
    }
  });

  it('flags decisions with fewer than two outgoing branches and ignores BPMN merge gateways and standalone loop steps (DT-LOGIC-02)', () => {
    const missingElseSteps = [
      'Human: ask a question',
      'If confident then Human: send reply',
    ].join('\n');
    const missingElseDsl = plainStepsToDSL(missingElseSteps);
    const report = analyzeWorkflowLogic({
      diagram: parseDiagram(missingElseDsl),
      stepsText: missingElseSteps,
      dslText: missingElseDsl,
    });
    expect(report.missingBranchNodeIds).toEqual(['confident']);
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]).toMatchObject({
      id: 'missing-branch:confident',
      kind: 'missing-branch',
      tag: 'Missing branch',
      nodeId: 'confident',
      nodeIds: ['confident'],
      typedLineIndex: 1,
    });
    expect(report.nodeGapKind.confident).toBe('missing-branch');

    // Zero-branch explicit decision (even on a 1-node board) is also flagged.
    const zeroBranch = 'diagram: flow\nnode Gate { type: decision label: "Approved?" }\n';
    const zeroReport = analyzeWorkflowLogic({ diagram: parseDiagram(zeroBranch), dslText: zeroBranch });
    expect(zeroReport.missingBranchNodeIds).toEqual(['gate']);
    expect(zeroReport.findings[0].message).toContain('no outgoing branches');

    // BPMN merge gateway (2 incoming, 1 outgoing) is valid and not flagged.
    const bpmnMerge = `diagram: flow
start S
S -> Split
Split ->|A| Left
Split ->|B| Right
Left -> Merge
Right -> Merge
Merge -> Done
node Split { type: gatewayexclusive label: "Route?" }
node Merge { type: gatewayexclusive label: "Merge" }
`;
    expect(analyzeWorkflowLogic({ diagram: parseDiagram(bpmnMerge), dslText: bpmnMerge }).findings).toEqual([]);
  });

  it('flags cycles with no exit edge (2-step, self-loop, nested trap) and links to the typed loop line (DT-LOGIC-02)', () => {
    const endlessTyped = [
      'Human: ask a question',
      'Model: draft a reply',
      'go back to ask a question',
    ].join('\n');
    const endlessDsl = plainStepsToDSL(endlessTyped);
    const report = analyzeWorkflowLogic({
      diagram: parseDiagram(endlessDsl),
      stepsText: endlessTyped,
      dslText: endlessDsl,
    });
    // Standalone `go back to` step must NOT be falsely flagged as missing-branch.
    expect(report.missingBranchNodeIds).toEqual([]);
    expect(report.noExitLoopNodeIds).toEqual(['ask_a_question', 'draft_a_reply']);
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]).toMatchObject({
      kind: 'loop-no-exit',
      tag: 'No loop exit',
      nodeIds: ['ask_a_question', 'draft_a_reply'],
      typedLineIndex: 2,
    });

    // Self-loop without exit is flagged; self-loop with exit is clean.
    const selfTrap = 'diagram: flow\nStart -> Poll\nPoll -> Poll\nnode Start { label: "Start" }\nnode Poll { label: "Poll API" }\n';
    const selfTrapReport = analyzeWorkflowLogic({ diagram: parseDiagram(selfTrap), dslText: selfTrap });
    expect(selfTrapReport.noExitLoopNodeIds).toEqual(['poll']);
    expect(selfTrapReport.findings[0].message).toBe('Loop on "Poll API" has no exit path.');

    const selfWithExit = `diagram: flow
Start -> Poll
Poll ->|"wait"| Poll
Poll ->|"ready"| Done
node Start { label: "Start" }
node Poll { type: decision label: "Ready?" }
node Done { label: "Done" }
`;
    expect(analyzeWorkflowLogic({ diagram: parseDiagram(selfWithExit), dslText: selfWithExit }).findings).toEqual([]);

    // Nested figure-8 trap with no exit reports one sink-SCC finding covering all 3 nodes.
    const nestedTrap = `diagram: flow
start Begin
Begin -> A
A -> B
B -> A
B -> C
C -> B
node A { label: "Step A" }
node B { label: "Step B" }
node C { label: "Step C" }
`;
    const nestedReport = analyzeWorkflowLogic({ diagram: parseDiagram(nestedTrap), dslText: nestedTrap });
    expect(nestedReport.findings).toHaveLength(1);
    expect(nestedReport.findings[0]).toMatchObject({
      kind: 'loop-no-exit',
      nodeIds: ['a', 'b', 'c'],
    });
  });

  it('ignores decorative Card-style chrome widgets when checking reachability', () => {
    const cardChromeDsl = `diagram: flow
A -> B
node A { label: "Start" }
node B { label: "Finish" }
node Header { type: columnhead label: "Column" }
node Cite { type: citation label: "Footer note" }
`;
    expect(analyzeWorkflowLogic({ diagram: parseDiagram(cardChromeDsl), dslText: cardChromeDsl }).findings).toEqual([]);
  });

  it('resolves typedLineIndex (by ID or label) and Mermaid flowchart DSL lines accurately', () => {
    const stepsText = [
      'Human: ask question',
      'Model: draft reply',
      'Human: send reply',
      'Tool: audit log',
    ].join('\n');
    const dslWithUnreachable = `diagram: flow
title: Audit gap
ask_question -> draft_reply
draft_reply -> send_reply
node ask_question { label: "ask question" }
node draft_reply { label: "draft reply" }
node send_reply { label: "send reply" }
node audit_node { label: "audit log" }
`;
    const report = analyzeWorkflowLogic({
      diagram: parseDiagram(dslWithUnreachable),
      stepsText,
      dslText: dslWithUnreachable,
    });
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]).toMatchObject({
      nodeId: 'audit_node',
      nodeLabel: 'audit log',
      typedLineIndex: 3,
      dslLineNumber: 8,
    });

    const mermaid = `flowchart TD
  %% A comment mentioning C
  A[Ask question] --> B[Draft reply]
  C[Audit log]
`;
    const mermaidReport = analyzeWorkflowLogic({
      diagram: parseDiagram(mermaid),
      dslText: mermaid,
    });
    expect(mermaidReport.findings).toHaveLength(1);
    expect(mermaidReport.findings[0]).toMatchObject({
      nodeId: 'c',
      nodeLabel: 'Audit log',
      typedLineIndex: null,
      dslLineNumber: 4,
    });
  });

  it('returns no findings for non-flow diagrams, null diagrams, or single-step flows', () => {
    expect(analyzeWorkflowLogic({ diagram: null }).findings).toEqual([]);

    const singleStep = 'diagram: flow\nnode Only { label: "Only step" }\n';
    expect(analyzeWorkflowLogic({ diagram: parseDiagram(singleStep), dslText: singleStep }).findings).toEqual([]);

    const archDsl = `diagram: architecture
service A { connects: B }
service B {}
service Isolated {}
`;
    expect(analyzeWorkflowLogic({ diagram: parseDiagram(archDsl), dslText: archDsl }).findings).toEqual([]);
  });
});
