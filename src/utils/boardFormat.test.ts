import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  BOARD_FORMAT_VERSION,
  EXPORT_REQUIRES_ACCOUNT,
  EXPORT_WATERMARK,
  buildBoardDocument,
  buildWorkspaceDocument,
  computeTypedLayout,
  containsWatermark,
  layoutDelta,
  isAllowedPresentationContent,
  parsePortableImport,
  projectBoardGraph,
  showStepNumbersForStorage,
  skillAuthoredForStorage,
  validatePortableDocument,
} from './boardFormat';
import type { Board, BoardVersion, PersonalTemplate, Space } from './boardManager';

const here = dirname(fileURLToPath(import.meta.url));
const schema = JSON.parse(readFileSync(join(here, '../../docs/board-format.schema.json'), 'utf8')) as {
  $defs: { portableBoard: { required: string[] } };
};

const ARCH_DSL = `diagram: architecture
title: Portable Roundtrip
service Gateway {
  at: 40, 100
  connects: API
}
service API {
  at: 320, 100
}`;

const FLOW_DSL = `diagram: flow
title: Portable Flow
start Intake
Intake -> Review
end Review
node Intake { at: 80, 40 }
node Review { at: 80, 200 }`;

const SEQUENCE_DSL = `sequenceDiagram
title Portable Sequence
participant A as Alice
participant B as Bob
A->>B: ping`;

const GANTT_DSL = `diagram: gantt
title: Portable Plan
task Design {
  start: 2026-08-01
  end: 2026-08-05
}
task Build {
  start: 2026-08-06
  end: 2026-08-12
  depends: Design
}`;

function board(overrides: Partial<Board> = {}): Board {
  return {
    id: 'board-arch',
    title: 'Portable Roundtrip',
    description: '',
    mode: 'architecture',
    dslText: ARCH_DSL,
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
    tags: [],
    starred: false,
    schemaVersion: 2,
    ...overrides,
  };
}

describe('public portable board format', () => {
  it('emits version 3.0 documents that satisfy the documented required fields', () => {
    const document = buildBoardDocument(board());
    expect(document.version).toBe(BOARD_FORMAT_VERSION);
    expect(document.kind).toBe('board');
    expect(validatePortableDocument(document)).toEqual({ ok: true, errors: [] });
    for (const field of schema.$defs.portableBoard.required) {
      expect(document.board).toHaveProperty(field);
    }
    expect(document.board.frames).toEqual([]);
    expect(document.board.comments).toEqual([]);
    expect(document.board.source).toEqual({ kind: 'dsl', text: ARCH_DSL });
    expect(document.board.nodes.map(node => node.id)).toEqual(['gateway', 'api']);
    expect(containsWatermark(JSON.stringify(document))).toBe(false);
  });

  it('round-trips architecture, flow, sequence, and gantt layout within ±2px', () => {
    const samples: Array<{ mode: Board['mode']; dsl: string }> = [
      { mode: 'architecture', dsl: ARCH_DSL },
      { mode: 'flow', dsl: FLOW_DSL },
      { mode: 'sequence', dsl: SEQUENCE_DSL },
      { mode: 'gantt', dsl: GANTT_DSL },
    ];
    for (const sample of samples) {
      const exported = buildBoardDocument(board({ mode: sample.mode, dslText: sample.dsl, title: sample.mode }));
      const plan = parsePortableImport(exported);
      expect(plan.boards).toHaveLength(1);
      expect(plan.boards[0].dslText).toBe(sample.dsl);
      const before = computeTypedLayout(sample.mode, sample.dsl);
      const after = computeTypedLayout(plan.boards[0].mode, plan.boards[0].dslText);
      expect(layoutDelta(before, after)).toBeLessThanOrEqual(2);
      expect(plan.boards[0].nodes.length).toBe(projectBoardGraph(sample.mode, sample.dsl).nodes.length);
    }
  });

  it('complete backup includes spaces, personal templates, and version checkpoint metadata', () => {
    const space: Space = { id: 'space-1', name: 'Platform', color: '#6366f1', order: 0, createdAt: 't', updatedAt: 't' };
    const template: PersonalTemplate = {
      id: 'template-1', name: 'API starter', description: '', mode: 'architecture', dslText: ARCH_DSL,
      createdAt: 't', updatedAt: 't', useCount: 1,
    };
    const version: BoardVersion = {
      id: 'version-1', boardId: 'board-arch', name: 'Before redesign', dslText: ARCH_DSL,
      mode: 'architecture', createdAt: 't', automatic: false,
    };
    const backup = buildWorkspaceDocument({
      boards: [board({ spaceId: 'space-1' })],
      spaces: [space],
      templates: [template],
      versions: [version],
    });
    expect(backup.kind).toBe('workspace');
    expect(backup.spaces.map(item => item.name)).toEqual(['Platform']);
    expect(backup.templates.map(item => item.name)).toEqual(['API starter']);
    expect(backup.versions).toEqual([version]);
    expect(validatePortableDocument(backup).ok).toBe(true);

    const plan = parsePortableImport(backup);
    expect(plan.spaces[0].name).toBe('Platform');
    expect(plan.templates[0].name).toBe('API starter');
    expect(plan.versions[0].name).toBe('Before redesign');
  });

  it('lists unknown deck types and reserved payloads as skipped', () => {
    const plan = parsePortableImport({
      version: '3.0',
      board: {
        title: 'Deck',
        mode: 'architecture',
        source: { kind: 'dsl', text: ARCH_DSL },
        comments: [{ id: 'c1', body: 'later' }],
        frames: [{ id: 'f1' }],
        presentation: {
          items: [
            { id: 'note', type: 'note', content: 'keep', x: 10, y: 20, width: 80, height: 40 },
            { id: 'sticker', type: 'sticky', content: 'nope', x: 0, y: 0, width: 10, height: 10 },
          ],
        },
      },
    });
    expect(plan.boards[0].presentation?.items).toHaveLength(1);
    expect(plan.skipped.map(item => item.kind)).toEqual(expect.arrayContaining(['comments', 'frames', 'sticky']));
  });

  it('round-trips presentation frames with title, color, lockChildren, and hidden', () => {
    const plan = parsePortableImport({
      version: '3.0',
      board: {
        title: 'Deck frames',
        mode: 'architecture',
        source: { kind: 'dsl', text: ARCH_DSL },
        frames: [],
        comments: [],
        presentation: {
          items: [
            {
              id: 'intro', type: 'frame', title: 'Intro', content: '', x: 10, y: 20, width: 200, height: 140,
              lockChildren: true, hidden: false, style: { strokeColor: '#7c3aed' },
            },
            {
              id: 'secret', type: 'frame', title: 'Secret', content: '', x: 400, y: 20, width: 200, height: 140,
              hidden: true, style: { strokeColor: '#e11d48' },
            },
            { id: 'note', type: 'note', content: 'inside intro', x: 30, y: 40, width: 80, height: 40 },
          ],
        },
      },
    });
    expect(plan.boards[0].frames).toEqual([]);
    const items = plan.boards[0].presentation?.items ?? [];
    expect(items).toHaveLength(3);
    expect(items[0]).toMatchObject({ type: 'frame', title: 'Intro', lockChildren: true, style: { strokeColor: '#7c3aed' } });
    expect(items[1]).toMatchObject({ type: 'frame', title: 'Secret', hidden: true });
  });

  it('round-trips deck arrow bindings and still imports unattached legacy arrows', () => {
    const plan = parsePortableImport({
      version: '3.0',
      board: {
        title: 'Deck arrows',
        mode: 'architecture',
        source: { kind: 'dsl', text: ARCH_DSL },
        presentation: {
          items: [
            { id: 'box', type: 'shape', content: 'A', x: 10, y: 20, width: 80, height: 40 },
            {
              id: 'bound', type: 'arrow', content: '{"start":{"x":20,"y":20},"end":{"x":80,"y":20},"label":"owns"}',
              x: 0, y: 0, width: 100, height: 40, startId: 'box', endId: 'missing', startSide: 'right', endSide: 'left',
            },
            { id: 'legacy', type: 'arrow', content: '#334155', x: 40, y: 80, width: 80, height: 20 },
          ],
        },
      },
    });
    const items = plan.boards[0].presentation?.items ?? [];
    expect(items).toHaveLength(3);
    expect(items[1]).toMatchObject({ id: 'bound', startId: 'box', startSide: 'right', endId: 'missing', endSide: 'left' });
    expect(items[2]).toMatchObject({ id: 'legacy' });
    expect(items[2].startId).toBeUndefined();
  });

  it('rejects remote and SVG presentation content and accepts raster data URLs', () => {
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJ0hREFU';
    const jpeg = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
    const webp = 'data:image/webp;base64,UklGRg==';
    const gif = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
    expect(isAllowedPresentationContent('image', png)).toBe(true);
    expect(isAllowedPresentationContent('image', jpeg)).toBe(true);
    expect(isAllowedPresentationContent('image', webp)).toBe(true);
    expect(isAllowedPresentationContent('image', gif)).toBe(true);
    expect(isAllowedPresentationContent('image', 'https://evil.example/x.png')).toBe(false);
    expect(isAllowedPresentationContent('image', 'http://evil.example/x.png')).toBe(false);
    expect(isAllowedPresentationContent('image', 'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+')).toBe(false);
    expect(isAllowedPresentationContent('image', 'data:image/svg+xml,<svg onload="alert(1)"></svg>')).toBe(false);
    expect(isAllowedPresentationContent('note', 'https://evil.example')).toBe(false);

    const plan = parsePortableImport({
      version: '3.0',
      board: {
        title: 'Deck',
        mode: 'architecture',
        source: { kind: 'dsl', text: ARCH_DSL },
        presentation: {
          items: [
            { id: 'ok', type: 'image', content: png, x: 0, y: 0, width: 10, height: 10 },
            { id: 'remote', type: 'image', content: 'https://evil.example/x.png', x: 0, y: 0, width: 10, height: 10 },
            { id: 'svg', type: 'image', content: 'data:image/svg+xml;base64,PHN2Zc+', x: 0, y: 0, width: 10, height: 10 },
            { id: 'note', type: 'note', content: 'keep', x: 10, y: 20, width: 80, height: 40 },
          ],
        },
      },
    });
    expect(plan.boards[0].presentation?.items.map(item => item.id)).toEqual(['ok', 'note']);
    expect(plan.skipped.map(item => item.id)).toEqual(expect.arrayContaining(['remote', 'svg']));
  });

  it('drops remote and svg-xml thumbnails and keeps board.frames empty', () => {
    const plan = parsePortableImport({
      version: '3.0',
      board: {
        title: '<script>alert(1)</script>Deck',
        mode: 'architecture',
        source: { kind: 'dsl', text: ARCH_DSL },
        frames: [{ id: 'f1' }],
        thumbnail: 'https://evil.example/thumb.png',
      },
    });
    expect(plan.boards[0].title).toBe('Deck');
    expect(plan.boards[0].thumbnail).toBeUndefined();
    expect(plan.boards[0].frames).toEqual([]);
    expect(plan.skipped.map(item => item.kind)).toEqual(expect.arrayContaining(['frames', 'thumbnail']));
  });

  it('round-trips iconStyle and treats missing or unknown values as clean', () => {
    expect(BOARD_FORMAT_VERSION).toBe('3.0');
    const schemaBoard = schema.$defs.portableBoard as {
      required: string[];
      properties: {
        iconStyle: { enum: string[]; default: string };
        showStepNumbers: { type: string; default: boolean };
      };
    };
    expect(schemaBoard.required).not.toContain('iconStyle');
    expect(schemaBoard.required).not.toContain('showStepNumbers');
    expect(schemaBoard.properties.iconStyle.enum).toEqual(['clean', 'line', 'bold', 'blueprint', 'card']);
    expect(schemaBoard.properties.iconStyle.default).toBe('clean');
    expect((schemaBoard.properties.iconStyle as { description?: string }).description).toMatch(/Architecture/);
    expect((schemaBoard.properties.iconStyle as { description?: string }).description).toMatch(/Sequence/);
    expect((schemaBoard.properties.iconStyle as { description?: string }).description).toMatch(/color:/);
    expect(schemaBoard.properties.showStepNumbers.type).toBe('boolean');
    expect(schemaBoard.properties.showStepNumbers.default).toBe(false);

    const omitted = buildBoardDocument(board({ mode: 'flow', dslText: FLOW_DSL, iconStyle: 'clean' }));
    expect(omitted.version).toBe('3.0');
    expect(omitted.board).not.toHaveProperty('iconStyle');
    expect(buildBoardDocument(board({ mode: 'flow', dslText: FLOW_DSL })).board).not.toHaveProperty('iconStyle');

    for (const iconStyle of ['line', 'bold', 'blueprint'] as const) {
      const exported = buildBoardDocument(board({ mode: 'flow', dslText: FLOW_DSL, iconStyle }));
      expect(exported.version).toBe('3.0');
      expect(exported.board.iconStyle).toBe(iconStyle);
      const plan = parsePortableImport(exported);
      expect(plan.boards[0].iconStyle).toBe(iconStyle);
      expect(plan.boards[0].dslText).toBe(FLOW_DSL);
    }

    const legacy = parsePortableImport({
      version: '3.0',
      board: {
        title: 'Old flow',
        mode: 'flow',
        source: { kind: 'dsl', text: FLOW_DSL },
        nodes: [],
        edges: [],
        frames: [],
        comments: [],
      },
    });
    expect(legacy.boards[0].iconStyle).toBeUndefined();

    const unknown = parsePortableImport({
      version: '3.0',
      board: {
        title: 'Odd flow',
        mode: 'flow',
        iconStyle: 'neon',
        source: { kind: 'dsl', text: FLOW_DSL },
      },
    });
    expect(unknown.boards[0].iconStyle).toBeUndefined();
    expect(validatePortableDocument(buildBoardDocument(board({ mode: 'flow', dslText: FLOW_DSL, iconStyle: 'bold' }))).ok).toBe(true);

    const archStyled = buildBoardDocument(board({ mode: 'architecture', dslText: ARCH_DSL, iconStyle: 'blueprint' }));
    expect(archStyled.version).toBe('3.0');
    expect(archStyled.board.iconStyle).toBe('blueprint');
    expect(parsePortableImport(archStyled).boards[0].iconStyle).toBe('blueprint');
    expect(buildBoardDocument(board({ mode: 'architecture', dslText: ARCH_DSL, iconStyle: 'clean' })).board).not.toHaveProperty('iconStyle');
    expect(validatePortableDocument(archStyled).ok).toBe(true);

    const seqStyled = buildBoardDocument(board({ mode: 'sequence', dslText: SEQUENCE_DSL, title: 'Portable Sequence', iconStyle: 'blueprint' }));
    expect(seqStyled.version).toBe('3.0');
    expect(seqStyled.board.iconStyle).toBe('blueprint');
    expect(parsePortableImport(seqStyled).boards[0].iconStyle).toBe('blueprint');
    expect(buildBoardDocument(board({ mode: 'sequence', dslText: SEQUENCE_DSL, iconStyle: 'clean' })).board).not.toHaveProperty('iconStyle');
    expect(validatePortableDocument(seqStyled).ok).toBe(true);

    const dataDsl = `diagram: flow
title: Data steps
direction: TB
tickets -> brief
node tickets {
  label: "tickets"
  type: data
}
node brief {
  label: "brief"
  type: document
}
`;
    const dataDoc = buildBoardDocument(board({ mode: 'flow', dslText: dataDsl }));
    expect(dataDoc.version).toBe('3.0');
    expect(dataDoc.board).not.toHaveProperty('iconStyle');
    expect(dataDoc.board).not.toHaveProperty('showStepNumbers');
    expect(dataDoc.board.dslText).toContain('type: data');
    expect(dataDoc.board.dslText).toContain('type: document');
    const dataPlan = parsePortableImport(dataDoc);
    expect(dataPlan.boards[0].iconStyle).toBeUndefined();
    expect(dataPlan.boards[0].dslText).toContain('type: data');
  });

  it('keeps parallel gateways on format 3.0 and still defaults a missing icon style', () => {
    expect(BOARD_FORMAT_VERSION).toBe('3.0');
    const version = schema.$defs as { version?: { enum?: string[] } };
    expect(version.version?.enum).toEqual(['1.0', '2.0', '3.0']);
    const source = (schema.$defs as { source?: { properties?: { text?: { description?: string } } } }).source;
    expect(source?.properties?.text?.description).toContain('gatewayparallel');
    expect(source?.properties?.text?.description).toContain('from/to');
    expect(source?.properties?.text?.description).toContain('3.0');

    const parallelDsl = `diagram: flow
title: Parallel
direction: TB
fork -> search
node fork {
  label: "in parallel"
  type: gatewayparallel
}
node search {
  label: "search docs"
  role: tool
}
`;
    const doc = buildBoardDocument(board({ mode: 'flow', dslText: parallelDsl }));
    expect(doc.version).toBe('3.0');
    expect(doc.board).not.toHaveProperty('iconStyle');
    expect(doc.board).not.toHaveProperty('showStepNumbers');
    expect(doc.board.dslText).toContain('type: gatewayparallel');
    const plan = parsePortableImport(doc);
    expect(plan.boards[0].iconStyle).toBeUndefined();
    expect(plan.boards[0].dslText).toContain('type: gatewayparallel');
  });

  it('keeps role lanes inside the DSL on format 3.0 and still defaults a missing icon style', () => {
    expect(BOARD_FORMAT_VERSION).toBe('3.0');
    const source = (schema.$defs as { source?: { properties?: { text?: { description?: string } } } }).source;
    expect(source?.properties?.text?.description).toContain('lane');
    expect(source?.properties?.text?.description).toContain('AI agent');
    expect(source?.properties?.text?.description).toContain('3.0');

    const laneDsl = `diagram: flow
title: Role lanes
direction: TB
ask -> draft
node ask {
  label: "ask"
  role: human
}
node draft {
  label: "draft"
  role: model
}
lane Human {
  contains: ask
}
lane "AI agent" {
  contains: draft
}
`;
    const doc = buildBoardDocument(board({ mode: 'flow', dslText: laneDsl }));
    expect(doc.version).toBe('3.0');
    expect(doc.board).not.toHaveProperty('iconStyle');
    expect(doc.board).not.toHaveProperty('showStepNumbers');
    expect(doc.board.dslText).toContain('lane Human');
    expect(doc.board.dslText).toContain('lane "AI agent"');
    const plan = parsePortableImport(doc);
    expect(plan.boards[0].iconStyle).toBeUndefined();
    expect(plan.boards[0].dslText).toContain('lane Human');

    const legacy = parsePortableImport({
      version: '3.0',
      board: {
        title: 'Old flow',
        mode: 'flow',
        source: { kind: 'dsl', text: FLOW_DSL },
      },
    });
    expect(legacy.boards[0].iconStyle).toBeUndefined();
    expect(legacy.boards[0]).not.toHaveProperty('showStepNumbers');
  });

  it('round-trips showStepNumbers and leaves a pre-change board unchanged', () => {
    expect(BOARD_FORMAT_VERSION).toBe('3.0');
    expect(showStepNumbersForStorage(undefined)).toBeUndefined();
    expect(showStepNumbersForStorage(false)).toBeUndefined();
    expect(showStepNumbersForStorage('true')).toBeUndefined();
    expect(showStepNumbersForStorage(1)).toBeUndefined();
    expect(showStepNumbersForStorage(true)).toBe(true);

    const legacy = {
      version: '3.0',
      kind: 'board',
      exportedAt: '2026-08-01T00:00:00.000Z',
      board: {
        title: 'Before step numbers',
        mode: 'flow',
        dslText: FLOW_DSL,
        source: { kind: 'dsl', text: FLOW_DSL },
        nodes: [],
        edges: [],
        frames: [],
        comments: [],
      },
    };
    const loaded = parsePortableImport(legacy);
    expect(loaded.boards[0].iconStyle).toBeUndefined();
    expect(loaded.boards[0].showStepNumbers).toBeUndefined();
    const resaved = buildBoardDocument({
      ...board({ mode: 'flow', dslText: loaded.boards[0].dslText, title: loaded.boards[0].title }),
      iconStyle: loaded.boards[0].iconStyle,
      showStepNumbers: loaded.boards[0].showStepNumbers,
    });
    expect(resaved.version).toBe('3.0');
    expect(resaved.board).not.toHaveProperty('iconStyle');
    expect(resaved.board).not.toHaveProperty('showStepNumbers');
    const json = JSON.stringify(resaved);
    expect(json).not.toContain('iconStyle');
    expect(json).not.toContain('showStepNumbers');

    const off = buildBoardDocument(board({ mode: 'flow', dslText: FLOW_DSL, iconStyle: 'clean', showStepNumbers: false }));
    expect(off.board).not.toHaveProperty('iconStyle');
    expect(off.board).not.toHaveProperty('showStepNumbers');

    const on = buildBoardDocument(board({ mode: 'flow', dslText: FLOW_DSL, showStepNumbers: true }));
    expect(on.version).toBe('3.0');
    expect(on.board.showStepNumbers).toBe(true);
    expect(on.board).not.toHaveProperty('iconStyle');
    expect(parsePortableImport(on).boards[0].showStepNumbers).toBe(true);
    expect(parsePortableImport(on).boards[0].iconStyle).toBeUndefined();
    expect(validatePortableDocument(on).ok).toBe(true);

    const both = buildBoardDocument(board({ mode: 'flow', dslText: FLOW_DSL, iconStyle: 'bold', showStepNumbers: true }));
    expect(both.board.iconStyle).toBe('bold');
    expect(both.board.showStepNumbers).toBe(true);
    expect(parsePortableImport(both).boards[0]).toMatchObject({ iconStyle: 'bold', showStepNumbers: true });

    for (const value of [false, 'yes', 1, null]) {
      const odd = parsePortableImport({
        version: '3.0',
        board: {
          title: 'Odd',
          mode: 'flow',
          showStepNumbers: value,
          source: { kind: 'dsl', text: FLOW_DSL },
        },
      });
      expect(odd.boards[0]).not.toHaveProperty('showStepNumbers');
    }
  });

  it('writes architecture edge step only when it is set and stays on 3.0', () => {
    expect(BOARD_FORMAT_VERSION).toBe('3.0');
    const source = (schema.$defs as { source?: { properties?: { text?: { description?: string } } }; edge?: { properties?: { step?: { type?: string } } } });
    expect(source.edge?.properties?.step?.type).toBe('integer');

    const numbered = `diagram: architecture
title: Request path
service User {}
service App {}
edge User -> App { label: "asks" step: 1 }
edge App -> User { label: "back" }
`;
    const doc = buildBoardDocument(board({ title: 'Request path', dslText: numbered }));
    expect(doc.version).toBe('3.0');
    expect(doc.board.edges.map(edge => edge.step)).toEqual([1, undefined]);
    const json = JSON.parse(JSON.stringify(doc)) as { board: { edges: Array<Record<string, unknown>> } };
    expect(json.board.edges[0].step).toBe(1);
    expect(json.board.edges[1]).not.toHaveProperty('step');

    const plain = buildBoardDocument(board());
    expect(plain.board.edges.every(edge => edge.step === undefined)).toBe(true);
    expect(JSON.stringify(plain.board.edges)).not.toContain('"step"');
    expect(validatePortableDocument(doc).ok).toBe(true);
  });

  it('round-trips skillAuthored and omits it unless a local skill or MCP set it', () => {
    const schemaBoard = schema.$defs.portableBoard as {
      required: string[];
      properties: { skillAuthored: { type: string; default: boolean; description?: string } };
    };
    expect(schemaBoard.required).not.toContain('skillAuthored');
    expect(schemaBoard.properties.skillAuthored.type).toBe('boolean');
    expect(schemaBoard.properties.skillAuthored.default).toBe(false);
    expect(schemaBoard.properties.skillAuthored.description).toMatch(/create_board/);
    expect(skillAuthoredForStorage(true)).toBe(true);
    expect(skillAuthoredForStorage(false)).toBeUndefined();
    expect(skillAuthoredForStorage('yes')).toBeUndefined();

    const plain = buildBoardDocument(board({ mode: 'flow', dslText: FLOW_DSL }));
    expect(plain.board).not.toHaveProperty('skillAuthored');
    expect(plain.version).toBe('3.0');

    const marked = buildBoardDocument(board({ mode: 'flow', dslText: FLOW_DSL, skillAuthored: true }));
    expect(marked.board.skillAuthored).toBe(true);
    expect(parsePortableImport(marked).boards[0].skillAuthored).toBe(true);

    for (const value of [false, 'yes', 1, null]) {
      const odd = parsePortableImport({
        version: '3.0',
        board: {
          title: 'Odd',
          mode: 'flow',
          skillAuthored: value,
          source: { kind: 'dsl', text: FLOW_DSL },
        },
      });
      expect(odd.boards[0]).not.toHaveProperty('skillAuthored');
    }
  });

  it('rejects the documented failing skill fixture instead of an empty board', () => {
    const fixture = JSON.parse(readFileSync(join(here, '../../fixtures/authoring/failed-local-source.board.json'), 'utf8'));
    expect(() => parsePortableImport(fixture)).toThrow(/Local skill or MCP authoring failed/);
    expect(() => parsePortableImport(fixture)).toThrow(/Expected/i);
  });

  it('PNG/SVG/PDF export stays free and unwatermarked', () => {
    expect(EXPORT_WATERMARK).toBeNull();
    expect(EXPORT_REQUIRES_ACCOUNT).toBe(false);
    expect(containsWatermark('<svg xmlns="http://www.w3.org/2000/svg"></svg>')).toBe(false);
    expect(containsWatermark('DiagramTool watermark preview')).toBe(true);
  });

  it('blocks remote or svg-xml template thumbnails and sanitizes spaces on workspace import', () => {
    const plan = parsePortableImport({
      version: '3.0',
      kind: 'workspace',
      boards: [
        {
          title: 'Board',
          mode: 'flow',
          source: { kind: 'dsl', text: FLOW_DSL },
        },
      ],
      spaces: [
        { id: 'sp-1', name: '<script>alert(1)</script>Core', color: 'url(https://evil.example/bg.png)' },
        { id: 'sp-2', name: 'Valid', color: '#0ea5e9' },
      ],
      templates: [
        {
          id: 'tpl-remote',
          name: '<b>Remote</b>',
          description: '<script>x()</script>Desc',
          mode: 'flow',
          dslText: FLOW_DSL,
          thumbnail: 'https://evil.example/pixel.png',
        },
        {
          id: 'tpl-svg',
          name: 'SvgThumb',
          mode: 'flow',
          dslText: FLOW_DSL,
          thumbnail: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
        },
        {
          id: 'tpl-ok',
          name: 'PngThumb',
          mode: 'flow',
          dslText: FLOW_DSL,
          thumbnail: 'data:image/png;base64,iVBORw0KGgo=',
        },
      ],
    });

    expect(plan.spaces).toEqual([
      expect.objectContaining({ id: 'sp-1', name: 'Core', color: '#6366f1' }),
      expect.objectContaining({ id: 'sp-2', name: 'Valid', color: '#0ea5e9' }),
    ]);
    expect(plan.templates).toHaveLength(3);
    expect(plan.templates[0]).toMatchObject({ name: 'Remote', description: 'Desc', thumbnail: undefined });
    expect(plan.templates[1]).toMatchObject({ name: 'SvgThumb', thumbnail: undefined });
    expect(plan.templates[2]).toMatchObject({ name: 'PngThumb', thumbnail: 'data:image/png;base64,iVBORw0KGgo=' });
    expect(plan.skipped.filter(s => s.kind === 'template-thumbnail')).toHaveLength(2);
  });
});
