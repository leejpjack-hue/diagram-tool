import { describe, it, expect } from 'vitest';
import { parseDiagram } from './parser';
import { TEMPLATES } from '../components/TemplatePicker/templates';

describe('Architecture Parser', () => {
  it('should parse diagram mode declaration', () => {
    const dsl = `diagram: architecture`;
    const result = parseDiagram(dsl);
    expect(result.mode).toBe('architecture');
  });

  it('should parse diagram title', () => {
    const dsl = `
diagram: architecture
title: Test Diagram
    `;
    const result = parseDiagram(dsl);
    expect(result.title).toBe('Test Diagram');
  });

  it('should parse a simple service', () => {
    const dsl = `
service TestService {
  type: api
  tech: Node.js
}
    `;
    const result = parseDiagram(dsl);
    expect(result.nodes).toHaveLength(1);
    expect(result.nodes[0].type).toBe('service');
    expect(result.nodes[0].name).toBe('TestService');
    expect(result.nodes[0].id).toBe('testservice');
  });

  it('should parse service with all properties', () => {
    const dsl = `
service FullService {
  type: microservice
  tech: Java
  port: 8080
  replicas: 3
}
    `;
    const result = parseDiagram(dsl);
    const node = result.nodes[0];
    expect(node.type).toBe('service');
    if (node.type === 'service') {
      expect(node.properties.type).toBe('microservice');
      expect(node.properties.tech).toBe('Java');
      expect(node.properties.port).toBe(8080);
      expect(node.properties.replicas).toBe(3);
    }
  });

  it('should parse connections and create edges', () => {
    const dsl = `
service ServiceA {
  connects: ServiceB
}
service ServiceB {}
    `;
    const result = parseDiagram(dsl);
    expect(result.edges).toHaveLength(1);
    expect(result.edges[0].from).toBe('servicea');
    expect(result.edges[0].to).toBe('serviceb');
  });

  it('should parse multiple connections', () => {
    const dsl = `
service Hub {
  connects: Service1, Service2, Service3
}
service Service1 {}
service Service2 {}
service Service3 {}
    `;
    const result = parseDiagram(dsl);
    expect(result.edges).toHaveLength(3);
  });

  it('should parse database node', () => {
    const dsl = `
database TestDB {
  type: postgresql
  data: users, orders, products
}
    `;
    const result = parseDiagram(dsl);
    expect(result.nodes).toHaveLength(1);
    expect(result.nodes[0].type).toBe('database');
    expect(result.nodes[0].name).toBe('TestDB');
  });

  it('should parse queue node', () => {
    const dsl = `
queue EventQueue {
  type: kafka
  topic: order-events
}
    `;
    const result = parseDiagram(dsl);
    expect(result.nodes).toHaveLength(1);
    expect(result.nodes[0].type).toBe('queue');
    expect(result.nodes[0].name).toBe('EventQueue');
  });

  it('should parse group with contains', () => {
    const dsl = `
group ClaimsDomain {
  contains: ClaimsService, ClaimsDB
}
    `;
    const result = parseDiagram(dsl);
    expect(result.groups).toHaveLength(1);
    expect(result.groups[0].name).toBe('ClaimsDomain');
    expect(result.groups[0].contains).toContain('claimsservice');
    expect(result.groups[0].contains).toContain('claimsdb');
  });

  it('should parse complete architecture diagram', () => {
    const dsl = `
diagram: architecture
title: Insurance Claims Platform

service ClaimsAPI {
  type: api
  tech: Node.js
  port: 3000
  connects: ClaimsService
}

service ClaimsService {
  type: microservice
  tech: Java
  replicas: 3
  connects: ClaimsDB
}

database ClaimsDB {
  type: postgresql
  data: claims, claim_events
}
    `;
    const result = parseDiagram(dsl);
    expect(result.mode).toBe('architecture');
    expect(result.title).toBe('Insurance Claims Platform');
    expect(result.nodes).toHaveLength(3);
    expect(result.edges).toHaveLength(2);
  });

  it('should handle empty input', () => {
    const result = parseDiagram('');
    expect(result.nodes).toHaveLength(0);
    expect(result.edges).toHaveLength(0);
    expect(result.groups).toHaveLength(0);
  });

  it('should generate unique node IDs', () => {
    const dsl = `
service MyAPI-Gateway {
  type: api
}
database Main_DB {
  type: postgresql
}
    `;
    const result = parseDiagram(dsl);
    expect(result.nodes[0].id).toBe('myapi_gateway');
    expect(result.nodes[1].id).toBe('main_db');
  });

  describe('Annotation sticky notes', () => {
    it('parses a quoted annotation with default accent', () => {
      const dsl = `note "All ingress terminates TLS at the gateway."`;
      const result = parseDiagram(dsl);
      expect(result.nodes).toHaveLength(1);
      const n = result.nodes[0];
      expect(n.type).toBe('annotation');
      if (n.type === 'annotation') {
        expect(n.properties.text).toBe('All ingress terminates TLS at the gateway.');
        expect(n.properties.color).toBeUndefined();
        expect(n.properties.x).toBeUndefined();
        expect(n.properties.y).toBeUndefined();
      }
    });

    it('parses an annotation with color and position overrides', () => {
      const dsl = `note "Watch the retry budget here." {
  color: "#fbbf24"
  at: 240, 560
}`;
      const result = parseDiagram(dsl);
      const n = result.nodes[0];
      if (n.type === 'annotation') {
        expect(n.properties.text).toBe('Watch the retry budget here.');
        expect(n.properties.color).toBe('#fbbf24');
        expect(n.properties.x).toBe(240);
        expect(n.properties.y).toBe(560);
      } else {
        throw new Error('expected annotation node');
      }
    });

    it('annotations do not generate any edges', () => {
      const dsl = `
service Frontend {
  connects: Backend
}
service Backend {}
note "Reads only" {}
`;
      const result = parseDiagram(dsl);
      expect(result.nodes).toHaveLength(3);
      // Only the one connects: edge should exist
      expect(result.edges).toHaveLength(1);
      expect(result.edges[0].from).toBe('frontend');
      expect(result.edges[0].to).toBe('backend');
    });

    it('generates unique ids when two notes share the same body', () => {
      const dsl = `
note "Same body"
note "Same body"
`;
      const result = parseDiagram(dsl);
      expect(result.nodes).toHaveLength(2);
      const ids = new Set(result.nodes.map(n => n.id));
      expect(ids.size).toBe(2);
    });
  });

  describe('Architecture edge labels', () => {
    it('parses a bare edge without a block', () => {
      const dsl = `
service Client {}
service CDN {}
edge Client -> CDN
`;
      const result = parseDiagram(dsl);
      expect(result.edges).toHaveLength(1);
      expect(result.edges[0].from).toBe('client');
      expect(result.edges[0].to).toBe('cdn');
      expect(result.edges[0].label).toBeUndefined();
    });

    it('attaches a label to an existing connects: edge', () => {
      const dsl = `
service Client {
  connects: CDN
}
service CDN {}
edge Client -> CDN { label: "REST" }
`;
      const result = parseDiagram(dsl);
      // One edge total — labelled, not duplicated.
      expect(result.edges).toHaveLength(1);
      expect(result.edges[0].label).toBe('REST');
    });

    it('creates a new labelled edge between nodes that were not connected', () => {
      const dsl = `
service Events {}
service Worker {}
edge Events -> Worker { label: "consume" }
`;
      const result = parseDiagram(dsl);
      expect(result.edges).toHaveLength(1);
      expect(result.edges[0].from).toBe('events');
      expect(result.edges[0].to).toBe('worker');
      expect(result.edges[0].label).toBe('consume');
    });

    it('parses color and connection side settings on edge blocks', () => {
      const dsl = `
service API {
  connects: SQLStore
}
database SQLStore {}
edge API -> SQLStore {
  label: "SQL"
  color: "#ef4444"
  from: right
  to: left
}
`;
      const result = parseDiagram(dsl);
      expect(result.edges).toHaveLength(1);
      expect(result.edges[0].label).toBe('SQL');
      expect(result.edges[0].color).toBe('#ef4444');
      expect(result.edges[0].sourceSide).toBe('right');
      expect(result.edges[0].targetSide).toBe('left');
    });

    it('accepts unquoted hex connector colours', () => {
      const dsl = `
service API {}
database SQLStore {}
edge API -> SQLStore {
  label: SQL
  colour: #22c55e
}
`;
      const result = parseDiagram(dsl);
      expect(result.edges[0].color).toBe('#22c55e');
    });

    it('parses a bare architecture A -> B instead of dropping the edge', () => {
      const dsl = `
diagram: architecture
service Client {}
service CDN {}
Client -> CDN
`;
      const result = parseDiagram(dsl);
      expect(result.edges).toHaveLength(1);
      expect(result.edges[0].from).toBe('client');
      expect(result.edges[0].to).toBe('cdn');
    });

    it('throws when an architecture arrow is missing its target', () => {
      const dsl = `
diagram: architecture
service Client {}
Client ->
`;
      expect(() => parseDiagram(dsl)).toThrow(/missing a target after ->/i);
    });

    it('throws a parse error for an unclosed service block instead of a TypeError', () => {
      const dsl = `diagram: architecture
service FirstService {
  color: "#6366f1"
  tech: "edit this in the DSL"
`;
      expect(() => parseDiagram(dsl)).toThrow(/Unexpected end of input \(expected RBRACE\)/);
    });

    it('parses optional step and omits it when unset', () => {
      const dsl = `
diagram: architecture
service ChatApp {}
service Agent {}
service Model {}
edge "Chat app" -> Agent { label: "question" step: 2 }
edge Agent -> Model { label: "prompt" }
ChatApp -> Agent { step: 0 }
`;
      const result = parseDiagram(dsl);
      const question = result.edges.find(edge => edge.label === 'question');
      const prompt = result.edges.find(edge => edge.label === 'prompt');
      expect(question?.step).toBe(2);
      expect(question?.from).toBe('chat_app');
      expect(prompt?.step).toBeUndefined();
      expect(result.edges.find(edge => edge.from === 'chatapp')?.step).toBeUndefined();
    });

    it('keeps repeated steps in declaration order', () => {
      const dsl = `
diagram: architecture
service A {}
service B {}
service C {}
service D {}
edge B -> C { step: 3 label: "right" }
edge A -> B { step: 1 label: "first" }
edge A -> D { step: 3 label: "left" }
edge D -> C { label: "plain" }
`;
      const result = parseDiagram(dsl);
      const numbered = result.edges.filter(edge => edge.step !== undefined);
      expect(numbered.map(edge => edge.step)).toEqual([3, 1, 3]);
      expect(numbered.map(edge => edge.label)).toEqual(['right', 'first', 'left']);
      expect(result.edges.find(edge => edge.label === 'plain')?.step).toBeUndefined();
    });

    it('ignores step on a flow connection', () => {
      const dsl = `
diagram: flow
A -> B { step: 2 label: "go" }
`;
      const result = parseDiagram(dsl);
      expect(result.mode).toBe('flow');
      expect(result.edges[0].label).toBe('go');
      expect(result.edges[0].step).toBeUndefined();
    });

    it('handles multiple labelled edges in one diagram', () => {
      const dsl = `
service Client {}
service CDN {}
service Gateway {}
edge Client -> CDN { label: "REST" }
edge CDN -> Gateway { label: "dynamic" }
`;
      const result = parseDiagram(dsl);
      expect(result.edges).toHaveLength(2);
      const labels = result.edges.map(e => e.label).sort();
      expect(labels).toEqual(['REST', 'dynamic']);
    });
  });

  describe('Flow node reverse flag', () => {
    it('parses `reverse: true` inside a node block', () => {
      const dsl = `
diagram: flow
direction: LR
A -> B
node B {
  reverse: true
}
`;
      const result = parseDiagram(dsl);
      const b = result.nodes.find(n => n.id === 'b');
      expect(b).toBeDefined();
      if (b && b.type === 'flow') {
        expect(b.properties.reversed).toBe(true);
      }
    });

    it('accepts bare `reverse:` (defaults to true)', () => {
      const dsl = `
diagram: flow
direction: LR
A -> B
node B {
  label: B
  reverse:
}
`;
      const result = parseDiagram(dsl);
      const b = result.nodes.find(n => n.id === 'b');
      if (b && b.type === 'flow') {
        expect(b.properties.reversed).toBe(true);
      }
    });

    it('parses `reverse: false` to clear the flag', () => {
      const dsl = `
diagram: flow
direction: LR
A -> B
node B {
  reverse: false
}
`;
      const result = parseDiagram(dsl);
      const b = result.nodes.find(n => n.id === 'b');
      if (b && b.type === 'flow') {
        expect(b.properties.reversed).toBe(false);
      }
    });

    it('accepts `reversed` as an alias', () => {
      const dsl = `
diagram: flow
direction: LR
A -> B
node B {
  reversed: true
}
`;
      const result = parseDiagram(dsl);
      const b = result.nodes.find(n => n.id === 'b');
      if (b && b.type === 'flow') {
        expect(b.properties.reversed).toBe(true);
      }
    });

    it('surfaces a flow-mode `note` block as an annotation node', () => {
      const dsl = `
diagram: flow
direction: LR
A -> B
note "Watch the retry budget here." {
  color: "#fbbf24"
  at: 200, 300
}
`;
      const result = parseDiagram(dsl);
      const annotations = result.nodes.filter(n => n.type === 'annotation');
      expect(annotations).toHaveLength(1);
      if (annotations[0]?.type === 'annotation') {
        expect(annotations[0].properties.text).toBe('Watch the retry budget here.');
        expect(annotations[0].properties.color).toBe('#fbbf24');
        expect(annotations[0].properties.x).toBe(200);
        expect(annotations[0].properties.y).toBe(300);
      }
    });
  });

  describe('Flow edge sides', () => {
    it('reads optional from/to on a flow arrow and leaves a bare arrow without sides', () => {
      const result = parseDiagram(`diagram: flow
title: Sides
Alpha -> Beta { from: right, to: left }
Alpha ->|Yes| Gamma { from: bottom, to: top }
node Alpha { label: Alpha }
node Beta { label: Beta }
node Gamma { label: Gamma }
`);
      const horizontal = result.edges.find(e => e.to === 'beta');
      const vertical = result.edges.find(e => e.to === 'gamma');
      expect(horizontal?.sourceSide).toBe('right');
      expect(horizontal?.targetSide).toBe('left');
      expect(vertical?.label).toBe('Yes');
      expect(vertical?.sourceSide).toBe('bottom');
      expect(vertical?.targetSide).toBe('top');

      const legacy = parseDiagram(`diagram: flow
Alpha -> Beta
`);
      expect(legacy.edges[0].sourceSide).toBeUndefined();
      expect(legacy.edges[0].targetSide).toBeUndefined();
    });
  });

  describe('DT-AI-03 flow node role', () => {
    const parseRole = (roleLine: string) => {
      const dsl = `
diagram: flow
A -> B
node A {
  label: Start
  ${roleLine}
}
node B {
  label: End
}
`;
      const result = parseDiagram(dsl);
      const a = result.nodes.find(n => n.id === 'a');
      if (!a || a.type !== 'flow') throw new Error('flow node a missing');
      return a.properties.role;
    };

    it('parses each known role', () => {
      expect(parseRole('role: human')).toBe('human');
      expect(parseRole('role: model')).toBe('model');
      expect(parseRole('role: tool')).toBe('tool');
      expect(parseRole('role: check')).toBe('check');
    });

    it('accepts roles case-insensitively', () => {
      expect(parseRole('role: Human')).toBe('human');
    });

    it('ignores unknown roles without crashing', () => {
      expect(parseRole('role: alien')).toBeUndefined();
      expect(parseRole('role: systemrole')).toBeUndefined();
    });
  });

  describe('DT-STYLE-02 card infographic fields', () => {
    const parseProps = (block: string) => {
      const dsl = `
diagram: flow
title: Card sample

A -> B

node A {
  label: Tool
  ${block}
}
node B {
  label: Next
}
`;
      const result = parseDiagram(dsl);
      const a = result.nodes.find(n => n.id === 'a');
      if (!a || a.type !== 'flow') throw new Error('flow node a missing');
      return a.properties;
    };

    it('parses calls, filled, and dot counts', () => {
      const props = parseProps('type: calls\ncalls: 6\nfilled: 2\ndot: 3');
      expect(props.nodeType).toBe('calls');
      expect(props.calls).toBe(6);
      expect(props.filled).toBe(2);
      expect(props.dot).toBe(3);
    });

    it('parses meter value and fill percentage', () => {
      const props = parseProps('type: meter\nvalue: "38.51k"\nfill: 45');
      expect(props.nodeType).toBe('meter');
      expect(props.value).toBe('38.51k');
      expect(props.fill).toBe(45);
    });

    it('parses a takeaway tone and rejects unknown tones', () => {
      expect(parseProps('type: takeaway\ntone: bad').tone).toBe('bad');
      expect(parseProps('type: takeaway\ntone: good').tone).toBe('good');
      expect(parseProps('type: takeaway\ntone: meh').tone).toBeUndefined();
    });

    it('parses a comma list of saved-plan circle states', () => {
      expect(parseProps('type: plan\nplan: filled, filled, dashed, open, open').plan)
        .toBe('filled,filled,dashed,open,open');
    });

    it('parses every new infographic node type through type:', () => {
      for (const kind of ['columnhead', 'caption', 'divider', 'calls', 'meter', 'takeaway', 'citation', 'plan'] as const) {
        expect(parseProps(`type: ${kind}`).nodeType).toBe(kind);
      }
    });
  });
});

describe('lane names', () => {
  it('keeps single-word lanes, including a keyword name, and reads a multi-word name', () => {
    const loan = TEMPLATES.find(entry => entry.id === 'flow-swimlane-loan');
    const parsed = parseDiagram(loan!.dsl);
    expect(parsed.lanes?.map(lane => lane.name)).toEqual(['Customer', 'LoanOfficer', 'Underwriter', 'System']);
    expect(parsed.lanes?.find(lane => lane.name === 'Customer')?.contains).toEqual([
      'applicationsubmitted',
      'collectdocs',
      'notifyapprove',
      'notifydecline',
    ]);

    const named = parseDiagram(`diagram: flow
title: "Roles"
ask -> draft
node ask { label: "ask" }
node draft { label: "draft" }
lane AI agent { contains: ask, draft }
`);
    expect(named.lanes?.[0].name).toBe('AI agent');
    expect(named.lanes?.[0].id).toBe('ai_agent');
    expect(named.lanes?.[0].contains).toEqual(['ask', 'draft']);
  });
});

describe('Native diagram: flow helpful errors', () => {
  it('names the line and fix when a flow arrow is missing its target', () => {
    expect(() => parseDiagram('diagram: flow\ntitle: Intake\nReview ->\n')).toThrow(
      /missing a target step after "->" at line 3.*Review -> NextStep/i,
    );
  });

  it('names the line and fix when a flow arrow is missing its source', () => {
    expect(() => parseDiagram('diagram: flow\n-> Review\n')).toThrow(
      /Unexpected -> at line 2.*Start -> NextStep/i,
    );
  });

  it('names the line and fix when a flow branch label pipe is unclosed', () => {
    expect(() => parseDiagram('diagram: flow\nCheck ->|Approved Done\n')).toThrow(
      /Unclosed branch label "\|Approved Done" at line 2\. Close the label with "\|"/,
    );
  });

  it('names the line and fix when a node block is missing the node keyword or closing brace', () => {
    expect(() => parseDiagram('diagram: flow\nIntake {\n  label: "Intake"\n}\n')).toThrow(
      /Missing "node" keyword before "Intake \{" at line 2/,
    );
    expect(() => parseDiagram('diagram: flow\nIntake -> Done\nnode Intake {\n  label: "Intake"\n')).toThrow(
      /Unexpected end of input \(expected RBRACE\) at line 5\. Add "\}" to close the open block/,
    );
  });
});

describe('Parser security guards', () => {
  it('accepts hex colors and drops unsafe CSS strings across architecture and flow elements', () => {
    const arch = parseDiagram(`diagram: architecture
service SafeApi {
  color: "#3b82f6"
  at: 10, 20
}
service BadApi {
  color: "url(https://evil.example/x.png)"
}
service __proto__ {
  at: 99, 99
}
service constructor {
  at: 50, 50
}
edge SafeApi -> BadApi {
  color: "url(https://evil.example/e.png)"
}
group Core {
  color: "expression(alert(1))"
}
note "Hello" {
  color: "javascript:alert(1)"
}
`);
    expect(arch.nodes.find(n => n.id === 'safeapi')?.properties).toMatchObject({ color: '#3b82f6' });
    expect((arch.nodes.find(n => n.id === 'badapi')?.properties as { color?: string })?.color).toBeUndefined();
    expect(arch.edges[0]?.color).toBeUndefined();
    expect(arch.groups[0]?.color).toBeUndefined();
    expect((arch.nodes.find(n => n.type === 'annotation')?.properties as { color?: string })?.color).toBeUndefined();
    expect(arch.pins).toBeDefined();
    expect(Object.getPrototypeOf(arch.pins)).toBeNull();
    expect(Object.keys(arch.pins!)).toEqual(['safeapi']);

    const flow = parseDiagram(`diagram: flow
A -> B
node A {
  color: "#22c55e"
}
node B {
  color: "url(https://evil.example/bg.png)"
}
lane Ops {
  contains: A, B
  color: "url(https://evil.example/l.png)"
}
`);
    expect((flow.nodes.find(n => n.id === 'a')?.properties as { color?: string })?.color).toBe('#22c55e');
    expect((flow.nodes.find(n => n.id === 'b')?.properties as { color?: string })?.color).toBeUndefined();
    expect(flow.lanes?.[0]?.color).toBeUndefined();
  });
});
