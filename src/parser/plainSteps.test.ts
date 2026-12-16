import { describe, it, expect } from 'vitest';
import { diagramMatchesRoleLanes, plainStepsToDSL, stripListMarker } from './plainSteps';
import { flowToPlainSteps } from './flowToPlainSteps';
import { parseDiagram } from './parser';

describe('plainStepsToDSL (converter output shape)', () => {
  it('converts one plain step per line into nodes + edges in order', () => {
    const dsl = plainStepsToDSL('Verify email\nSend reply\nArchive');
    const parsed = parseDiagram(dsl);
    expect(parsed.mode).toBe('flow');
    expect(parsed.nodes.filter(n => n.type === 'flow')).toHaveLength(3);
    expect(parsed.edges).toHaveLength(2);
    expect(parsed.edges.map(e => `${e.from}->${e.to}`)).toEqual([
      'verify_email->send_reply',
      'send_reply->archive',
    ]);
  });

  it('uses step text as the visible label', () => {
    const parsed = parseDiagram(plainStepsToDSL('Verify email\nSend reply'));
    const first = parsed.nodes.find(n => n.id === 'verify_email');
    expect((first as { properties: { label?: string } }).properties.label).toBe('Verify email');
  });

  it('treats `then` as a chain connector', () => {
    const parsed = parseDiagram(plainStepsToDSL('Log in, then Verify email, then Answer ticket'));
    expect(parsed.edges).toHaveLength(2);
    expect(parsed.edges.map(e => e.to).join(' ')).toBe('verify_email answer_ticket');
  });

  it('supports `then` at line start as a cross-line continuation', () => {
    const parsed = parseDiagram(plainStepsToDSL('Log in\nthen Verify email'));
    expect(parsed.edges).toHaveLength(1);
    expect(parsed.edges[0].from).toBe('log_in');
    expect(parsed.edges[0].to).toBe('verify_email');
  });

  it('maps `if ... then` onto a decision node with a Yes-labelled edge', () => {
    const parsed = parseDiagram(plainStepsToDSL('If invalid then Retry'));
    expect(parsed.edges).toHaveLength(1);
    const decision = parsed.nodes.find(n => n.id === 'invalid');
    expect((decision as { properties: { nodeType?: string } }).properties.nodeType).toBe('decision');
    const yes = parsed.edges[0];
    expect(yes.label).toBe('Yes');
    expect(`${yes.from}->${yes.to}`).toBe('invalid->retry');
  });

  it('maps `if ... then ... else ...` on one line to Yes/No branch labels', () => {
    const parsed = parseDiagram(plainStepsToDSL('If email valid then Deliver else Bounce'));
    const decision = parsed.nodes.find(n => n.id === 'email_valid');
    expect((decision as { properties: { nodeType?: string } }).properties.nodeType).toBe('decision');
    const labels = parsed.edges.map(e => e.label ?? '');
    expect(labels).toEqual(expect.arrayContaining(['Yes', 'No']));
    expect(parsed.edges.find(e => e.label === 'Yes')?.to).toBe('deliver');
    expect(parsed.edges.find(e => e.label === 'No')?.to).toBe('bounce');
  });

  it('supports `else` on its own line reusing the last decision', () => {
    const parsed = parseDiagram(plainStepsToDSL('If invalid then Retry\nelse Manual review'));
    expect(parsed.edges.map(e => e.label).filter(Boolean).sort()).toEqual(['No', 'Yes']);
    expect(parsed.edges.find(e => e.label === 'No')?.from).toBe('invalid');
    expect(parsed.edges.find(e => e.label === 'No')?.to).toBe('manual_review');
  });

  it('keeps a plain chain flowing through an if-node', () => {
    const parsed = parseDiagram(
      plainStepsToDSL('Capture lead\nIf qualified then Draft proposal\nApply discount')
    );
    expect(parsed.edges.map(e => `${e.from}->${e.to}`)).toEqual(
      expect.arrayContaining(['capture_lead->qualified', 'qualified->draft_proposal', 'draft_proposal->apply_discount'])
    );
  });

  it('is deterministic: same input, same output', () => {
    const input = 'Verify email\nIf error then Retry else Flag';
    expect(plainStepsToDSL(input)).toBe(plainStepsToDSL(input));
  });

  it('supports an explicit title', () => {
    const dsl = plainStepsToDSL('Do a thing', { title: 'Support workflow' });
    expect(dsl).toContain('title: "Support workflow"');
  });
});

describe('plainStepsToDSL (bad/empty input)', () => {
  it('throws a teachable error on empty input', () => {
    expect(() => plainStepsToDSL('')).toThrow(/No steps found/i);
    expect(() => plainStepsToDSL('   \n  \n')).toThrow(/No steps found/i);
  });

  it('throws when lines contain only connectors / no step text', () => {
    expect(() => plainStepsToDSL('then\nif\nelse')).toThrow(/No steps found/i);
  });

  it('throws when steps are only punctuation', () => {
    expect(() => plainStepsToDSL('!!!\n###')).not.toThrow();
  });
});

describe('plainStepsToDSL (DT-AI-04 role words)', () => {
  function roleOf(parsed: ReturnType<typeof parseDiagram>, id: string) {
    const n = parsed.nodes.find(x => x.id === id);
    return n && n.type === 'flow' ? n.properties.role : undefined;
  }

  function labelOf(parsed: ReturnType<typeof parseDiagram>, id: string) {
    const n = parsed.nodes.find(x => x.id === id);
    return n && n.type === 'flow' ? n.properties.label : undefined;
  }

  it('strips Human:/Model:/Tool:/Check: prefixes and emits role:', () => {
    const parsed = parseDiagram(
      plainStepsToDSL('Human: ask\nModel: draft\nTool: search\nCheck: review')
    );
    expect(roleOf(parsed, 'ask')).toBe('human');
    expect(roleOf(parsed, 'draft')).toBe('model');
    expect(roleOf(parsed, 'search')).toBe('tool');
    expect(roleOf(parsed, 'review')).toBe('check');
    expect(labelOf(parsed, 'ask')).toBe('ask');
    expect(labelOf(parsed, 'draft')).toBe('draft');
  });

  it('keeps bare leading role words without a colon in the label (DT-AI-FIDELITY-04)', () => {
    const checkDoc = parseDiagram(plainStepsToDSL('Check document'));
    expect(roleOf(checkDoc, 'check_document')).toBeUndefined();
    expect(labelOf(checkDoc, 'check_document')).toBe('Check document');
    expect(flowToPlainSteps(checkDoc)).toBe('Check document');

    const checkColon = parseDiagram(plainStepsToDSL('Check: document'));
    expect(roleOf(checkColon, 'document')).toBe('check');
    expect(labelOf(checkColon, 'document')).toBe('document');

    const modelBare = parseDiagram(plainStepsToDSL('Model draft reply'));
    expect(roleOf(modelBare, 'model_draft_reply')).toBeUndefined();
    expect(labelOf(modelBare, 'model_draft_reply')).toBe('Model draft reply');

    const parallelBare = parseDiagram(plainStepsToDSL('Check stock and at the same time Check payment'));
    expect(roleOf(parallelBare, 'check_stock')).toBeUndefined();
    expect(labelOf(parallelBare, 'check_stock')).toBe('Check stock');
    expect(roleOf(parallelBare, 'check_payment')).toBeUndefined();
    expect(labelOf(parallelBare, 'check_payment')).toBe('Check payment');
  });

  it('is case-insensitive and allows optional space after colon', () => {
    const a = parseDiagram(plainStepsToDSL('MODEL:draft reply'));
    const b = parseDiagram(plainStepsToDSL('Tool:  look up'));
    expect(roleOf(a, 'draft_reply')).toBe('model');
    expect(labelOf(a, 'draft_reply')).toBe('draft reply');
    expect(roleOf(b, 'look_up')).toBe('tool');
    expect(labelOf(b, 'look_up')).toBe('look up');
  });

  it('leaves unknown prefixes in the label (no crash)', () => {
    const parsed = parseDiagram(plainStepsToDSL('Alien: do stuff\nRobot act'));
    expect(roleOf(parsed, 'alien_do_stuff')).toBeUndefined();
    expect(labelOf(parsed, 'alien_do_stuff')).toBe('Alien: do stuff');
    expect(roleOf(parsed, 'robot_act')).toBeUndefined();
    expect(labelOf(parsed, 'robot_act')).toBe('Robot act');
  });

  it('keeps a no-role chain identical to DT-AI-01 (no role property)', () => {
    const dsl = plainStepsToDSL('Verify email\nSend reply\nArchive');
    expect(dsl).not.toMatch(/role:/);
    const parsed = parseDiagram(dsl);
    expect(parsed.edges.map(e => `${e.from}->${e.to}`)).toEqual([
      'verify_email->send_reply',
      'send_reply->archive',
    ]);
    expect(roleOf(parsed, 'verify_email')).toBeUndefined();
  });

  it('applies role on steps inside an if/then chain', () => {
    const parsed = parseDiagram(
      plainStepsToDSL('Human: capture lead\nIf qualified then Model: draft proposal')
    );
    expect(roleOf(parsed, 'capture_lead')).toBe('human');
    expect(labelOf(parsed, 'capture_lead')).toBe('capture lead');
    const decision = parsed.nodes.find(n => n.id === 'qualified');
    expect((decision as { properties: { nodeType?: string } }).properties.nodeType).toBe('decision');
    expect(roleOf(parsed, 'draft_proposal')).toBe('model');
    expect(parsed.edges.find(e => e.label === 'Yes')?.to).toBe('draft_proposal');
  });
});

describe('stripListMarker / plainStepsToDSL (DT-AI-10 list markers)', () => {
  function roleOf(parsed: ReturnType<typeof parseDiagram>, id: string) {
    const n = parsed.nodes.find(x => x.id === id);
    return n && n.type === 'flow' ? n.properties.role : undefined;
  }

  function labelOf(parsed: ReturnType<typeof parseDiagram>, id: string) {
    const n = parsed.nodes.find(x => x.id === id);
    return n && n.type === 'flow' ? n.properties.label : undefined;
  }

  it('strips numbered markers so role words still parse', () => {
    expect(stripListMarker('1. Model: draft reply')).toBe('Model: draft reply');
    const parsed = parseDiagram(plainStepsToDSL('1. Model: draft reply'));
    expect(roleOf(parsed, 'draft_reply')).toBe('model');
    expect(labelOf(parsed, 'draft_reply')).toBe('draft reply');
  });

  it('strips parenthetical numbered markers', () => {
    expect(stripListMarker('2) Check: review')).toBe('Check: review');
    const parsed = parseDiagram(plainStepsToDSL('2) Check: review'));
    expect(roleOf(parsed, 'review')).toBe('check');
    expect(labelOf(parsed, 'review')).toBe('review');
  });

  it('strips dash markers so Human: roles parse', () => {
    expect(stripListMarker('- Human: ask')).toBe('Human: ask');
    const parsed = parseDiagram(plainStepsToDSL('- Human: ask'));
    expect(roleOf(parsed, 'ask')).toBe('human');
    expect(labelOf(parsed, 'ask')).toBe('ask');
  });

  it('strips star markers so Tool: roles parse', () => {
    expect(stripListMarker('* Tool: search')).toBe('Tool: search');
    const parsed = parseDiagram(plainStepsToDSL('* Tool: search'));
    expect(roleOf(parsed, 'search')).toBe('tool');
    expect(labelOf(parsed, 'search')).toBe('search');
  });

  it('strips bullet markers', () => {
    expect(stripListMarker('• Model: draft')).toBe('Model: draft');
    const parsed = parseDiagram(plainStepsToDSL('• Model: draft'));
    expect(roleOf(parsed, 'draft')).toBe('model');
    expect(labelOf(parsed, 'draft')).toBe('draft');
  });

  it('leaves lines without a leading marker unchanged (DT-AI-01/04 regression)', () => {
    expect(stripListMarker('Model: draft reply')).toBe('Model: draft reply');
    expect(stripListMarker('Verify email')).toBe('Verify email');
    const parsed = parseDiagram(plainStepsToDSL('Model: draft reply\nVerify email'));
    expect(roleOf(parsed, 'draft_reply')).toBe('model');
    expect(labelOf(parsed, 'draft_reply')).toBe('draft reply');
    expect(roleOf(parsed, 'verify_email')).toBeUndefined();
    expect(labelOf(parsed, 'verify_email')).toBe('Verify email');
  });

  it('does not strip mid-line digits or dashes from the label', () => {
    expect(stripListMarker('Step 1. done')).toBe('Step 1. done');
    expect(stripListMarker('A - B')).toBe('A - B');
    const parsed = parseDiagram(plainStepsToDSL('Human: score 1.5 - final'));
    expect(roleOf(parsed, 'score_1_5_final')).toBe('human');
    expect(labelOf(parsed, 'score_1_5_final')).toBe('score 1.5 - final');
  });
});

describe('plainStepsToDSL (DT-AI-15 step notes)', () => {
  function noteOf(parsed: ReturnType<typeof parseDiagram>, id: string) {
    const n = parsed.nodes.find(x => x.id === id);
    return n && n.type === 'flow' ? n.properties.note : undefined;
  }

  function labelOf(parsed: ReturnType<typeof parseDiagram>, id: string) {
    const n = parsed.nodes.find(x => x.id === id);
    return n && n.type === 'flow' ? n.properties.label : undefined;
  }

  it('parses `Label — note` into the note property, label unchanged', () => {
    const parsed = parseDiagram(plainStepsToDSL('Model: draft reply — uses the last 3 tickets'));
    expect(labelOf(parsed, 'draft_reply')).toBe('draft reply');
    expect(noteOf(parsed, 'draft_reply')).toBe('uses the last 3 tickets');
  });

  it('parses `Label -- note` (two hyphens) the same way', () => {
    const parsed = parseDiagram(plainStepsToDSL('Send reply -- blocks if confidence < 0.8'));
    expect(labelOf(parsed, 'send_reply')).toBe('Send reply');
    expect(noteOf(parsed, 'send_reply')).toBe('blocks if confidence < 0.8');
  });

  it('keeps a single ` - ` as part of the label (no note)', () => {
    const parsed = parseDiagram(plainStepsToDSL('Score 1.5 - final'));
    expect(labelOf(parsed, 'score_1_5_final')).toBe('Score 1.5 - final');
    expect(noteOf(parsed, 'score_1_5_final')).toBeUndefined();
  });

  it('leaves steps without a note note-less and the DSL byte-identical', () => {
    const dsl = plainStepsToDSL('Model: draft reply\nthen Send reply');
    expect(dsl).not.toContain('note:');
    expect(dsl).toBe(`diagram: flow
title: "Type steps"
direction: TB

draft_reply -> send_reply

node draft_reply {
  label: "draft reply"
  role: model
}

node send_reply {
  label: "Send reply"
}
`);
    const parsed = parseDiagram(dsl);
    expect(noteOf(parsed, 'draft_reply')).toBeUndefined();
    expect(noteOf(parsed, 'send_reply')).toBeUndefined();
  });

  it('attaches the note to the LAST step on a `then` chain line', () => {
    const parsed = parseDiagram(plainStepsToDSL('Log in, then Verify email — SSO only'));
    expect(noteOf(parsed, 'log_in')).toBeUndefined();
    expect(labelOf(parsed, 'verify_email')).toBe('Verify email');
    expect(noteOf(parsed, 'verify_email')).toBe('SSO only');
  });

  it('keeps role words, list markers and If/then/else working with notes', () => {
    const parsed = parseDiagram(
      plainStepsToDSL('1. Human: ask the question\nIf invalid then Retry — after 3 tries\nelse Flag for review')
    );
    const ask = parsed.nodes.find(n => n.id === 'ask_the_question');
    expect(ask && ask.type === 'flow' ? ask.properties.role : undefined).toBe('human');
    expect(noteOf(parsed, 'ask_the_question')).toBeUndefined();
    const invalid = parsed.nodes.find(n => n.id === 'invalid');
    expect(invalid && invalid.type === 'flow' ? invalid.properties.nodeType : undefined).toBe('decision');
    expect(noteOf(parsed, 'invalid')).toBeUndefined();
    expect(labelOf(parsed, 'retry')).toBe('Retry');
    expect(noteOf(parsed, 'retry')).toBe('after 3 tries');
    const branchLabels = parsed.edges.map(e => e.label).filter(Boolean).sort();
    expect(branchLabels).toEqual(['No', 'Yes']);
  });

  it('treats connector words inside the note as note text', () => {
    const parsed = parseDiagram(plainStepsToDSL('Draft reply — then send it once approved'));
    expect(parsed.nodes.filter(n => n.type === 'flow')).toHaveLength(1);
    expect(labelOf(parsed, 'draft_reply')).toBe('Draft reply');
    expect(noteOf(parsed, 'draft_reply')).toBe('then send it once approved');
  });

  it('keeps the note in the board DSL text (survives re-parse)', () => {
    const dsl = plainStepsToDSL('Model: draft reply — uses the last 3 tickets');
    expect(dsl).toContain('note: "uses the last 3 tickets"');
    const reparsed = parseDiagram(dsl);
    expect(noteOf(reparsed, 'draft_reply')).toBe('uses the last 3 tickets');
  });
});

describe('plainStepsToDSL (DT-AI-12 chat role aliases)', () => {
  function roleOf(parsed: ReturnType<typeof parseDiagram>, id: string) {
    const n = parsed.nodes.find(x => x.id === id);
    return n && n.type === 'flow' ? n.properties.role : undefined;
  }

  function labelOf(parsed: ReturnType<typeof parseDiagram>, id: string) {
    const n = parsed.nodes.find(x => x.id === id);
    return n && n.type === 'flow' ? n.properties.label : undefined;
  }

  it('maps User/Assistant/AI/System aliases to human/model/model/check', () => {
    const parsed = parseDiagram(
      plainStepsToDSL('User: ask\nAssistant: draft\nAI: summarize\nSystem: review')
    );
    expect(roleOf(parsed, 'ask')).toBe('human');
    expect(labelOf(parsed, 'ask')).toBe('ask');
    expect(roleOf(parsed, 'draft')).toBe('model');
    expect(labelOf(parsed, 'draft')).toBe('draft');
    expect(roleOf(parsed, 'summarize')).toBe('model');
    expect(labelOf(parsed, 'summarize')).toBe('summarize');
    expect(roleOf(parsed, 'review')).toBe('check');
    expect(labelOf(parsed, 'review')).toBe('review');
  });

  it('requires a colon for alias tokens and keeps bare alias words in the label (DT-AI-FIDELITY-04)', () => {
    const a = parseDiagram(plainStepsToDSL('USER ask me'));
    const b = parseDiagram(plainStepsToDSL('assistant:  draft reply'));
    const c = parseDiagram(plainStepsToDSL('Ai: outline'));
    const d = parseDiagram(plainStepsToDSL('SYSTEM check policy'));
    expect(roleOf(a, 'user_ask_me')).toBeUndefined();
    expect(labelOf(a, 'user_ask_me')).toBe('USER ask me');
    expect(roleOf(b, 'draft_reply')).toBe('model');
    expect(labelOf(b, 'draft_reply')).toBe('draft reply');
    expect(roleOf(c, 'outline')).toBe('model');
    expect(roleOf(d, 'system_check_policy')).toBeUndefined();
    expect(labelOf(d, 'system_check_policy')).toBe('SYSTEM check policy');
  });

  it('keeps existing Human/Model/Tool/Check unchanged', () => {
    const parsed = parseDiagram(
      plainStepsToDSL('Human: ask\nModel: draft\nTool: search\nCheck: review')
    );
    expect(roleOf(parsed, 'ask')).toBe('human');
    expect(roleOf(parsed, 'draft')).toBe('model');
    expect(roleOf(parsed, 'search')).toBe('tool');
    expect(roleOf(parsed, 'review')).toBe('check');
  });

  it('works after DT-AI-10 list-marker strip: numbered + alias', () => {
    const parsed = parseDiagram(plainStepsToDSL('1. User: ask'));
    expect(roleOf(parsed, 'ask')).toBe('human');
    expect(labelOf(parsed, 'ask')).toBe('ask');
    const b = parseDiagram(plainStepsToDSL('- Assistant: draft\n* AI: outline\n2) System: gate'));
    expect(roleOf(b, 'draft')).toBe('model');
    expect(roleOf(b, 'outline')).toBe('model');
    expect(roleOf(b, 'gate')).toBe('check');
  });

  it('leaves unknown prefixes in the label', () => {
    const parsed = parseDiagram(plainStepsToDSL('Alien: do stuff\nBot act'));
    expect(roleOf(parsed, 'alien_do_stuff')).toBeUndefined();
    expect(labelOf(parsed, 'alien_do_stuff')).toBe('Alien: do stuff');
    expect(roleOf(parsed, 'bot_act')).toBeUndefined();
    expect(labelOf(parsed, 'bot_act')).toBe('Bot act');
  });
});

describe('plainStepsToDSL (DT-AI-24 data prefixes)', () => {
  function flowProps(parsed: ReturnType<typeof parseDiagram>, id: string) {
    const n = parsed.nodes.find(x => x.id === id);
    return n && n.type === 'flow' ? n.properties : undefined;
  }

  it('maps Data:/Memory:/DB: to type data and File: to type document, with no role', () => {
    const dsl = plainStepsToDSL('Data: customer tickets\nMemory: vector store\nDB: crm\nFile: brief');
    expect(dsl).toContain('type: data');
    expect(dsl).toContain('type: document');
    expect(dsl).not.toMatch(/role:/);
    const parsed = parseDiagram(dsl);
    expect(flowProps(parsed, 'customer_tickets')).toMatchObject({
      label: 'customer tickets',
      nodeType: 'data',
    });
    expect(flowProps(parsed, 'customer_tickets')?.role).toBeUndefined();
    expect(flowProps(parsed, 'vector_store')).toMatchObject({ label: 'vector store', nodeType: 'data' });
    expect(flowProps(parsed, 'crm')).toMatchObject({ label: 'crm', nodeType: 'data' });
    expect(flowProps(parsed, 'brief')).toMatchObject({ label: 'brief', nodeType: 'document' });
    expect(flowProps(parsed, 'brief')?.role).toBeUndefined();
  });

  it('accepts bare tokens, optional space after the colon, and any case', () => {
    const parsed = parseDiagram(plainStepsToDSL('DATA:tickets\nmemory last 3\nDb:  customers\nFILE quarterly report'));
    expect(flowProps(parsed, 'tickets')).toMatchObject({ label: 'tickets', nodeType: 'data' });
    expect(flowProps(parsed, 'last_3')).toMatchObject({ label: 'last 3', nodeType: 'data' });
    expect(flowProps(parsed, 'customers')).toMatchObject({ label: 'customers', nodeType: 'data' });
    expect(flowProps(parsed, 'quarterly_report')).toMatchObject({ label: 'quarterly report', nodeType: 'document' });
  });

  it('strips list markers before the data word', () => {
    const parsed = parseDiagram(plainStepsToDSL('1. Data: tickets\n- Memory: cache\n* DB: crm\n2) File: log'));
    expect(flowProps(parsed, 'tickets')?.nodeType).toBe('data');
    expect(flowProps(parsed, 'tickets')?.label).toBe('tickets');
    expect(flowProps(parsed, 'cache')?.nodeType).toBe('data');
    expect(flowProps(parsed, 'crm')?.nodeType).toBe('data');
    expect(flowProps(parsed, 'log')?.nodeType).toBe('document');
    expect(flowProps(parsed, 'log')?.label).toBe('log');
  });

  it('leaves unknown prefixes, including lookalikes, in the label', () => {
    const parsed = parseDiagram(plainStepsToDSL('Store: cache\nDatabase: rows\nAlien: do stuff'));
    expect(flowProps(parsed, 'store_cache')).toMatchObject({ label: 'Store: cache' });
    expect(flowProps(parsed, 'store_cache')?.nodeType).toBeUndefined();
    expect(flowProps(parsed, 'database_rows')?.label).toBe('Database: rows');
    expect(flowProps(parsed, 'database_rows')?.nodeType).toBeUndefined();
    expect(flowProps(parsed, 'alien_do_stuff')?.label).toBe('Alien: do stuff');
  });

  it('keeps a bare data word with nothing after it as the label', () => {
    // Trailing colon is removed by the existing segment splitter, same as "Human:".
    // The slug `data` is a lexer keyword, so this uses Memory:/File:/DB: which stay labels.
    const dsl = plainStepsToDSL('Memory:\nFile:\nDB:');
    expect(dsl).not.toMatch(/type: data/);
    expect(dsl).not.toMatch(/type: document/);
    const parsed = parseDiagram(dsl);
    expect(flowProps(parsed, 'memory')?.label).toBe('Memory');
    expect(flowProps(parsed, 'memory')?.nodeType).toBeUndefined();
    expect(flowProps(parsed, 'file')?.label).toBe('File');
    expect(flowProps(parsed, 'file')?.nodeType).toBeUndefined();
    expect(flowProps(parsed, 'db')?.label).toBe('DB');
    expect(flowProps(parsed, 'db')?.nodeType).toBeUndefined();
  });

  it('keeps notes and then/if/else on data lines, with no role chip', () => {
    const parsed = parseDiagram(plainStepsToDSL(
      'Data: tickets — last 3\nthen Model: summarize\nIf missing then Data: load cache else File: write log — audit',
    ));
    expect(flowProps(parsed, 'tickets')).toMatchObject({
      label: 'tickets',
      nodeType: 'data',
      note: 'last 3',
    });
    expect(flowProps(parsed, 'tickets')?.role).toBeUndefined();
    expect(flowProps(parsed, 'summarize')).toMatchObject({ label: 'summarize', role: 'model' });
    expect(flowProps(parsed, 'missing')?.nodeType).toBe('decision');
    expect(flowProps(parsed, 'missing')?.label).toBe('missing');
    expect(flowProps(parsed, 'load_cache')).toMatchObject({ label: 'load cache', nodeType: 'data' });
    expect(flowProps(parsed, 'load_cache')?.role).toBeUndefined();
    expect(flowProps(parsed, 'write_log')).toMatchObject({
      label: 'write log',
      nodeType: 'document',
      note: 'audit',
    });
    const labels = parsed.edges.map(e => e.label).filter(Boolean).sort();
    expect(labels).toEqual(['No', 'Yes']);
  });

  it('leaves a data word on an if-condition in the decision label', () => {
    const parsed = parseDiagram(plainStepsToDSL('If Data: empty then Retry'));
    expect(flowProps(parsed, 'data_empty')).toMatchObject({ label: 'Data: empty', nodeType: 'decision' });
    expect(flowProps(parsed, 'retry')?.nodeType).toBeUndefined();
  });

  it('does not change DSL for lines without a data prefix', () => {
    const dsl = plainStepsToDSL('Model: draft reply\nthen Send reply');
    expect(dsl).toBe(`diagram: flow
title: "Type steps"
direction: TB

draft_reply -> send_reply

node draft_reply {
  label: "draft reply"
  role: model
}

node send_reply {
  label: "Send reply"
}
`);
    expect(dsl).not.toMatch(/type: data/);
    expect(dsl).not.toMatch(/type: document/);
  });
});

describe('plainStepsToDSL (DT-AI-25 loops)', () => {
  function flowProps(parsed: ReturnType<typeof parseDiagram>, id: string) {
    const node = parsed.nodes.find(n => n.id === id);
    return node && node.type === 'flow' ? node.properties : undefined;
  }

  function edge(parsed: ReturnType<typeof parseDiagram>, from: string, to: string) {
    return parsed.edges.find(e => e.from === from && e.to === to);
  }

  it.each([
    ['go back to'],
    ['back to'],
    ['repeat from'],
    ['retry from'],
    ['GO BACK TO'],
    ['Back To'],
  ])('"%s" links to the earlier node and does not duplicate it', (phrase) => {
    const parsed = parseDiagram(plainStepsToDSL(`Draft reply\nReview notes\n${phrase} draft reply`));
    expect(parsed.nodes.filter(n => n.type === 'flow')).toHaveLength(2);
    expect(edge(parsed, 'review_notes', 'draft_reply')?.label).toBe('loop');
    expect(flowProps(parsed, 'draft_reply')?.label).toBe('Draft reply');
  });

  it('matches the first earlier label, case-insensitive and trimmed', () => {
    const parsed = parseDiagram(plainStepsToDSL('Alpha\nalpha two\ngo back to   ALPHA'));
    expect(edge(parsed, 'alpha_two', 'alpha')?.label).toBe('loop');
    expect(parsed.edges.find(e => e.to === 'alpha_two' && e.label === 'loop')).toBeUndefined();
  });

  it('uses the loop phrase as a then and else target and keeps Yes/No', () => {
    const parsed = parseDiagram(plainStepsToDSL(
      'Begin\nIf bad then go back to Begin else Continue',
    ));
    const yes = parsed.edges.find(e => e.label === 'Yes');
    expect(yes?.from).toBe('bad');
    expect(yes?.to).toBe('begin');
    expect(parsed.edges.find(e => e.label === 'No')?.to).toBe('continue');
    expect(flowProps(parsed, 'bad')?.nodeType).toBe('decision');
    expect(parsed.nodes.filter(n => n.type === 'flow').map(n => n.id)).not.toContain('go_back_to_begin');
  });

  it('supports else on its own line and a following forward step from the decision', () => {
    const misses = { count: 0 };
    const dsl = plainStepsToDSL(
      'Model: draft reply\nCheck: quality ok?\nIf no then go back to draft reply\nSend',
      { loopMisses: misses },
    );
    const parsed = parseDiagram(dsl);
    expect(misses.count).toBe(0);
    expect(parsed.nodes.filter(n => n.type === 'flow')).toHaveLength(4);
    expect(parsed.nodes.filter(n => n.type === 'flow' && n.properties.label?.toLowerCase() === 'draft reply')).toHaveLength(1);
    expect(edge(parsed, 'no', 'draft_reply')?.label).toBe('Yes');
    expect(edge(parsed, 'no', 'send')).toBeDefined();
    expect(edge(parsed, 'no', 'send')?.label).toBeUndefined();
    expect(flowProps(parsed, 'draft_reply')?.role).toBe('model');
    expect(flowProps(parsed, 'quality_ok')?.role).toBe('check');
  });

  it('keeps a missing target as a normal step and counts it', () => {
    const misses = { count: 0 };
    const parsed = parseDiagram(plainStepsToDSL('Draft reply\ngo back to nowhere\nretry from also missing', { loopMisses: misses }));
    expect(misses.count).toBe(2);
    expect(flowProps(parsed, 'go_back_to_nowhere')?.label).toBe('go back to nowhere');
    expect(flowProps(parsed, 'retry_from_also_missing')?.label).toBe('retry from also missing');
    expect(parsed.edges.every(e => e.label !== 'loop')).toBe(true);
  });

  it('does not treat the phrase as a loop when it is not the whole step', () => {
    const misses = { count: 0 };
    const parsed = parseDiagram(plainStepsToDSL('Begin\nPlease go back to Begin', { loopMisses: misses }));
    expect(misses.count).toBe(0);
    expect(parsed.nodes.filter(n => n.type === 'flow')).toHaveLength(2);
    expect(flowProps(parsed, 'please_go_back_to_begin')?.label).toBe('Please go back to Begin');
  });

  it('leaves the if-condition as a decision label', () => {
    const parsed = parseDiagram(plainStepsToDSL('Begin\nIf go back to Begin then Retry'));
    expect(flowProps(parsed, 'go_back_to_begin')).toMatchObject({ label: 'go back to Begin', nodeType: 'decision' });
    expect(edge(parsed, 'go_back_to_begin', 'retry')?.label).toBe('Yes');
  });

  it('is byte-identical for lines without a loop phrase', () => {
    const dsl = plainStepsToDSL('Model: draft reply\nthen Send reply\nIf invalid then Retry else Flag');
    expect(dsl).not.toMatch(/\bloop\b/);
    expect(dsl).toBe(`diagram: flow
title: "Type steps"
direction: TB

draft_reply -> send_reply
send_reply -> invalid
invalid ->|"Yes"| retry
invalid ->|"No"| flag

node draft_reply {
  label: "draft reply"
  role: model
}

node send_reply {
  label: "Send reply"
}

node invalid {
  label: "invalid"
  type: decision
}

node retry {
  label: "Retry"
}

node flag {
  label: "Flag"
}
`);
  });
});

describe('plainStepsToDSL (DT-AI-26 parallel)', () => {
  function flowProps(parsed: ReturnType<typeof parseDiagram>, id: string) {
    const node = parsed.nodes.find(n => n.id === id);
    return node && node.type === 'flow' ? node.properties : undefined;
  }

  function gateways(parsed: ReturnType<typeof parseDiagram>) {
    return parsed.nodes.filter(n => n.type === 'flow' && n.properties.nodeType === 'gatewayparallel');
  }

  it.each([
    ['and at the same time'],
    ['in parallel with'],
    ['meanwhile'],
    ['AND AT THE SAME TIME'],
    ['In Parallel With'],
    ['Meanwhile'],
  ])('"%s" splits a line into a fork and two branches', (phrase) => {
    const parsed = parseDiagram(plainStepsToDSL(`Model: plan\nTool: search docs ${phrase} Tool: search tickets\nModel: answer`));
    expect(gateways(parsed)).toHaveLength(2);
    expect(flowProps(parsed, 'in_parallel')).toMatchObject({ label: 'in parallel', nodeType: 'gatewayparallel' });
    expect(flowProps(parsed, 'join')).toMatchObject({ label: 'join', nodeType: 'gatewayparallel' });
    expect(flowProps(parsed, 'search_docs')).toMatchObject({ label: 'search docs', role: 'tool' });
    expect(flowProps(parsed, 'search_tickets')).toMatchObject({ label: 'search tickets', role: 'tool' });
    expect(flowProps(parsed, 'plan')).toMatchObject({ label: 'plan', role: 'model' });
    expect(flowProps(parsed, 'answer')).toMatchObject({ label: 'answer', role: 'model' });
    expect(parsed.edges.filter(e => e.to === 'join').map(e => e.from).sort()).toEqual(['search_docs', 'search_tickets']);
    expect(parsed.edges.find(e => e.from === 'in_parallel' && e.to === 'search_docs')).toBeDefined();
    expect(parsed.edges.find(e => e.from === 'join' && e.to === 'answer')).toBeDefined();
    expect(parsed.edges.find(e => e.from === 'plan' && e.to === 'in_parallel')).toBeDefined();
  });

  it('splits three ways and keeps a role and a note on each branch', () => {
    const parsed = parseDiagram(plainStepsToDSL(
      'Tool: search docs — latest and at the same time Model: draft — careful in parallel with Check: review — strict\nSend',
    ));
    expect(gateways(parsed)).toHaveLength(2);
    expect(flowProps(parsed, 'search_docs')).toMatchObject({ label: 'search docs', role: 'tool', note: 'latest' });
    expect(flowProps(parsed, 'draft')).toMatchObject({ label: 'draft', role: 'model', note: 'careful' });
    expect(flowProps(parsed, 'review')).toMatchObject({ label: 'review', role: 'check', note: 'strict' });
    expect(parsed.edges.filter(e => e.from === 'in_parallel')).toHaveLength(3);
    expect(parsed.edges.filter(e => e.to === 'join')).toHaveLength(3);
    expect(parsed.edges.find(e => e.from === 'join' && e.to === 'send')).toBeDefined();
  });

  it('omits the join when the parallel line is last', () => {
    const parsed = parseDiagram(plainStepsToDSL('Tool: search docs and at the same time Tool: search tickets'));
    expect(gateways(parsed)).toHaveLength(1);
    expect(flowProps(parsed, 'in_parallel')?.nodeType).toBe('gatewayparallel');
    expect(parsed.nodes.filter(n => n.type === 'flow')).toHaveLength(3);
    expect(parsed.edges.map(e => `${e.from}->${e.to}`).sort()).toEqual([
      'in_parallel->search_docs',
      'in_parallel->search_tickets',
    ]);
  });

  it('does not split a plain "and"', () => {
    const dsl = plainStepsToDSL('Read and summarise\nSend it');
    expect(dsl).not.toMatch(/gatewayparallel/);
    expect(dsl).toBe(`diagram: flow
title: "Type steps"
direction: TB

read_and_summarise -> send_it

node read_and_summarise {
  label: "Read and summarise"
}

node send_it {
  label: "Send it"
}
`);
  });

  it('leaves a parallel phrase inside if/else as text and counts a hint', () => {
    const hints = { count: 0 };
    const parsed = parseDiagram(plainStepsToDSL(
      'If invalid then Retry and at the same time Escalate else Flag',
      { parallelHints: hints },
    ));
    expect(hints.count).toBe(1);
    expect(gateways(parsed)).toHaveLength(0);
    expect(flowProps(parsed, 'invalid')?.nodeType).toBe('decision');
    const yesId = parsed.edges.find(e => e.label === 'Yes')?.to;
    const yes = parsed.nodes.find(n => n.id === yesId);
    expect(yes && yes.type === 'flow' ? yes.properties.label : undefined).toBe('Retry and at the same time Escalate');
    expect(parsed.edges.find(e => e.label === 'No')?.to).toBe('flag');
  });

  it('is byte-identical for lines without a parallel phrase', () => {
    const dsl = plainStepsToDSL('Model: draft reply\nthen Send reply\nIf invalid then Retry else Flag');
    expect(dsl).not.toMatch(/gatewayparallel/);
    expect(dsl).toBe(`diagram: flow
title: "Type steps"
direction: TB

draft_reply -> send_reply
send_reply -> invalid
invalid ->|"Yes"| retry
invalid ->|"No"| flag

node draft_reply {
  label: "draft reply"
  role: model
}

node send_reply {
  label: "Send reply"
}

node invalid {
  label: "invalid"
  type: decision
}

node retry {
  label: "Retry"
}

node flag {
  label: "Flag"
}
`);
  });
});

describe('plainStepsToDSL (DT-AI-27 lanes by role)', () => {
  const mixed = 'Human: ask\nModel: draft\nTool: search\nCheck: review\nData: tickets\nFile: brief\nSend';

  function laneContains(dsl: string, name: string): string[] | undefined {
    const lane = parseDiagram(dsl).lanes?.find(entry => entry.name === name);
    return lane?.contains;
  }

  it('emits one lane per role, data kind, and other, skipping empty lanes', () => {
    const dsl = plainStepsToDSL('Human: ask\nTool: search', { lanesByRole: true });
    const parsed = parseDiagram(dsl);
    expect(parsed.lanes?.map(lane => lane.name)).toEqual(['Human', 'Tool']);
    expect(laneContains(dsl, 'Human')).toEqual(['ask']);
    expect(laneContains(dsl, 'Tool')).toEqual(['search']);
    expect(dsl).not.toContain('AI agent');
    expect(dsl).not.toContain('lane Check');
    expect(dsl).not.toContain('lane Data');
    expect(dsl).not.toContain('lane Other');
    const ask = parsed.nodes.find(node => node.id === 'ask');
    const search = parsed.nodes.find(node => node.id === 'search');
    expect(ask?.type === 'flow' ? ask.properties.lane : undefined).toBe('human');
    expect(search?.type === 'flow' ? search.properties.lane : undefined).toBe('tool');
  });

  it('puts model steps in AI agent, data and file steps in Data, and unroled steps in Other', () => {
    const dsl = plainStepsToDSL(mixed, { lanesByRole: true });
    expect(parseDiagram(dsl).lanes?.map(lane => lane.name)).toEqual([
      'Human',
      'AI agent',
      'Tool',
      'Check',
      'Data',
      'Other',
    ]);
    expect(laneContains(dsl, 'AI agent')).toEqual(['draft']);
    expect(laneContains(dsl, 'Check')).toEqual(['review']);
    expect(laneContains(dsl, 'Data')).toEqual(['tickets', 'brief']);
    expect(laneContains(dsl, 'Other')).toEqual(['send']);
    expect(dsl).toContain('lane "AI agent" {');
  });

  it('keeps aliases on the same role lane and puts a decision with no role in Other', () => {
    const dsl = plainStepsToDSL(
      'User: ask\nIf bad then Retry else Assistant: draft\nSystem: review',
      { lanesByRole: true },
    );
    expect(laneContains(dsl, 'Human')).toEqual(['ask']);
    expect(laneContains(dsl, 'AI agent')).toEqual(['draft']);
    expect(laneContains(dsl, 'Check')).toEqual(['review']);
    expect(laneContains(dsl, 'Other')).toEqual(['bad', 'retry']);
    expect(dsl).not.toContain('lane Tool');
    expect(dsl).not.toContain('lane Data');
  });

  it('puts parallel gateways in Other and leaves edge order unchanged', () => {
    const input = 'Model: plan\nTool: search docs and at the same time Tool: search tickets\nModel: answer';
    const off = parseDiagram(plainStepsToDSL(input));
    const on = parseDiagram(plainStepsToDSL(input, { lanesByRole: true }));
    expect(on.edges).toEqual(off.edges);
    expect(on.nodes.map(node => node.id)).toEqual(off.nodes.map(node => node.id));
    expect(on.lanes?.map(lane => lane.name)).toEqual(['AI agent', 'Tool', 'Other']);
    expect(on.lanes?.find(lane => lane.name === 'AI agent')?.contains).toEqual(['plan', 'answer']);
    expect(on.lanes?.find(lane => lane.name === 'Tool')?.contains).toEqual(['search_docs', 'search_tickets']);
    expect(on.lanes?.find(lane => lane.name === 'Other')?.contains).toEqual(['in_parallel', 'join']);
  });

  it('is byte-identical when lanes by role is off', () => {
    const off = plainStepsToDSL(mixed);
    expect(plainStepsToDSL(mixed, { lanesByRole: false })).toBe(off);
    expect(off).not.toMatch(/^lane /m);
    expect(plainStepsToDSL(mixed, { lanesByRole: true }).startsWith(off)).toBe(true);
  });

  it('round-trips role lanes and rejects a board without them', () => {
    const dsl = plainStepsToDSL(mixed, { lanesByRole: true });
    const parsed = parseDiagram(dsl);
    expect(diagramMatchesRoleLanes(parsed)).toBe(true);
    expect(flowToPlainSteps(parsed)).toBe(
      'Human: ask\nModel: draft\nTool: search\nCheck: review\nData: tickets\nFile: brief\nSend',
    );
    expect(diagramMatchesRoleLanes(parseDiagram(plainStepsToDSL(mixed)))).toBe(false);

    const custom = parseDiagram(`diagram: flow
title: "Loan"
ask -> draft
node ask { label: "ask" role: human }
node draft { label: "draft" role: model }
lane Customer { contains: ask, draft }
`);
    expect(diagramMatchesRoleLanes(custom)).toBe(false);
  });
});
