import { describe, expect, it } from 'vitest';
import { parseDiagram } from './parser';
import { plainStepsToDSL } from './plainSteps';
import { analyzeWorkflowLogic } from './workflowLogicCheck';
import { TEMPLATES } from '../components/TemplatePicker/templates';

describe('analyzeWorkflowLogic (DT-LOGIC-01)', () => {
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
    });

    const typedSteps = [
      'Human: ask a question',
      'Model: draft a reply',
      'If confident then Human: send reply else Human: review draft',
    ].join('\n');
    const typedDsl = plainStepsToDSL(typedSteps);
    expect(analyzeWorkflowLogic({ diagram: parseDiagram(typedDsl), stepsText: typedSteps, dslText: typedDsl })).toEqual({
      findings: [],
      unreachableNodeIds: [],
    });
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

  it('returns zero findings for connected retry loops, parallel fork/join, and all shipped Flow templates', () => {
    const loopBackToFirst = `diagram: flow
Ask -> Draft
Draft -> Ask
node Ask { label: "Ask" }
node Draft { label: "Draft" }
`;
    expect(analyzeWorkflowLogic({ diagram: parseDiagram(loopBackToFirst), dslText: loopBackToFirst }).findings).toEqual([]);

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
      expect(report.findings, `Template "${template.id}" should have no unreachable steps`).toEqual([]);
    }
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
    expect(analyzeWorkflowLogic({ diagram: null })).toEqual({ findings: [], unreachableNodeIds: [] });

    const singleStep = 'diagram: flow\nnode Only { label: "Only step" }\n';
    expect(analyzeWorkflowLogic({ diagram: parseDiagram(singleStep), dslText: singleStep })).toEqual({
      findings: [],
      unreachableNodeIds: [],
    });

    const archDsl = `diagram: architecture
service A { connects: B }
service B {}
service Isolated {}
`;
    expect(analyzeWorkflowLogic({ diagram: parseDiagram(archDsl), dslText: archDsl })).toEqual({
      findings: [],
      unreachableNodeIds: [],
    });
  });
});
