import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createMemoryBoardManager,
  createMemoryWorkspace,
  filterAndSortBoards,
  MAX_AUTO_VERSIONS,
  normalizeBoard,
  StaleWorkspaceEdit,
  toWorkspaceError,
  WORKSPACE_DB_NAME,
  WORKSPACE_STORES,
  type Board,
  type BoardManager,
} from './boardManager';
import { buildBoardDocument } from './boardFormat';
import { MAX_IMPORT_BYTES } from './importSanitizer';

const localStorageMock = (() => {
  let store: Record<string, string> = {};
  return {
    getItem: (key: string) => store[key] ?? null,
    setItem: (key: string, value: string) => { store[key] = value; },
    removeItem: (key: string) => { delete store[key]; },
    clear: () => { store = {}; },
  };
})();
Object.defineProperty(window, 'localStorage', { value: localStorageMock });

let manager: BoardManager;

beforeEach(() => {
  localStorageMock.clear();
  localStorageMock.setItem('diagram-tool-indexeddb-migrated-v2', '1');
  manager = createMemoryBoardManager();
});

const create = (title = 'Board A') => manager.create({ title, mode: 'architecture', dslText: `diagram: architecture\ntitle: ${title}` });

describe('board normalization and queries', () => {
  const base = (overrides: Partial<Board> = {}) => normalizeBoard({
    id: 'board-1', title: 'Payments API', description: 'Production architecture', mode: 'architecture',
    dslText: 'service Gateway', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z',
    tags: ['payments', 'prod'], ...overrides,
  });

  it('normalizes legacy boards with v2 metadata defaults', () => {
    const board = normalizeBoard({ id: 'legacy', title: 'Legacy', mode: 'flow', dslText: 'start A', createdAt: 'x', updatedAt: 'x' });
    expect(board.schemaVersion).toBe(2);
    expect(board.tags).toEqual([]);
    expect(board.starred).toBe(false);
    expect(board).not.toHaveProperty('iconStyle');
    expect(board).not.toHaveProperty('showStepNumbers');
    expect(board).not.toHaveProperty('skillAuthored');
    expect(normalizeBoard({ ...board, skillAuthored: true }).skillAuthored).toBe(true);
    expect(normalizeBoard({ ...board, skillAuthored: false as unknown as true })).not.toHaveProperty('skillAuthored');
    expect(normalizeBoard({ ...board, showStepNumbers: false, iconStyle: 'clean' })).not.toHaveProperty('showStepNumbers');
    expect(normalizeBoard({ ...board, showStepNumbers: false, iconStyle: 'clean' })).not.toHaveProperty('iconStyle');
    expect(normalizeBoard({ ...board, showStepNumbers: true }).showStepNumbers).toBe(true);
  });

  it('searches title, description, tags, and DSL', () => {
    const boards = [base(), base({ id: '2', title: 'Delivery plan', description: 'Roadmap', mode: 'gantt', tags: ['roadmap'], dslText: 'task Release' })];
    expect(filterAndSortBoards(boards, { search: 'payments' })).toHaveLength(1);
    expect(filterAndSortBoards(boards, { search: 'production' })).toHaveLength(1);
    expect(filterAndSortBoards(boards, { search: 'release' })[0].id).toBe('2');
    expect(filterAndSortBoards(boards, { mode: 'gantt' })[0].id).toBe('2');
  });

  it('filters Spaces, favorites, tags, and trash while sorting by name', () => {
    const boards = [base({ title: 'Zeta', starred: true, spaceId: 's1' }), base({ id: '2', title: 'Alpha', deletedAt: '2026-01-03T00:00:00.000Z' })];
    expect(filterAndSortBoards(boards, { starred: true, spaceId: 's1' })).toHaveLength(1);
    expect(filterAndSortBoards(boards, { tag: 'prod' })).toHaveLength(1);
    expect(filterAndSortBoards(boards, { deleted: true })[0].title).toBe('Alpha');
    expect(filterAndSortBoards(boards, { sort: 'name' })[0].title).toBe('Zeta');
  });

  it('filters 500 boards well within the dashboard interaction budget', () => {
    const boards = Array.from({ length: 500 }, (_, index) => base({ id: `board-${index}`, title: `Service ${index}`, tags: index % 2 ? ['odd'] : ['even'] }));
    const started = performance.now();
    const result = filterAndSortBoards(boards, { search: 'Service 49', tag: 'odd', sort: 'name' });
    expect(performance.now() - started).toBeLessThan(100);
    expect(result.length).toBeGreaterThan(0);
  });
});

describe('board repository workflows', () => {
  it('saves a pre-change flow with defaults omitted and keeps step numbers only when on', async () => {
    const created = await manager.create({ title: 'Old flow', mode: 'flow', dslText: 'diagram: flow\nstart A' });
    expect(created).not.toHaveProperty('iconStyle');
    expect(created).not.toHaveProperty('showStepNumbers');
    const stored = await manager.get(created.id);
    expect(stored).not.toHaveProperty('iconStyle');
    expect(stored).not.toHaveProperty('showStepNumbers');
    const quiet = JSON.stringify(buildBoardDocument(stored!));
    expect(quiet).not.toContain('iconStyle');
    expect(quiet).not.toContain('showStepNumbers');
    expect(buildBoardDocument(stored!).version).toBe('3.0');

    await manager.update(created.id, { showStepNumbers: true });
    const on = await manager.get(created.id);
    expect(on?.showStepNumbers).toBe(true);
    expect(on).not.toHaveProperty('iconStyle');
    expect(buildBoardDocument(on!).board.showStepNumbers).toBe(true);

    const copy = await manager.duplicate(created.id);
    expect(copy?.showStepNumbers).toBe(true);

    await manager.update(created.id, { showStepNumbers: undefined });
    const off = await manager.get(created.id);
    expect(off).not.toHaveProperty('showStepNumbers');
    expect(JSON.stringify(buildBoardDocument(off!))).not.toContain('showStepNumbers');
  });

  it('keeps a local skill mark on the board and omits it otherwise', async () => {
    const plain = await manager.create({ title: 'Hand typed', mode: 'flow', dslText: 'diagram: flow\nstart A' });
    expect(plain).not.toHaveProperty('skillAuthored');
    expect(JSON.stringify(buildBoardDocument(plain))).not.toContain('skillAuthored');

    const authored = await manager.create({
      title: 'Intake',
      mode: 'flow',
      dslText: 'diagram: flow\ntitle: Intake\nstart FNOL\nFNOL -> Review\nend Review\n',
      skillAuthored: true,
    });
    expect(authored.skillAuthored).toBe(true);
    const stored = await manager.get(authored.id);
    expect(stored?.skillAuthored).toBe(true);
    expect(buildBoardDocument(stored!).board.skillAuthored).toBe(true);

    const copy = await manager.duplicate(authored.id);
    expect(copy?.title).toBe('Intake (copy)');
    expect(copy?.id).not.toBe(authored.id);
    expect(copy?.dslText).toBe(authored.dslText);
    expect(copy).not.toHaveProperty('skillAuthored');
    expect(JSON.stringify(buildBoardDocument(copy!))).not.toContain('skillAuthored');

    const edited = `${authored.dslText}node Receipt { label: "Send receipt" }\n`;
    await manager.update(copy!.id, { dslText: edited });
    const original = await manager.get(authored.id);
    const savedCopy = await manager.get(copy!.id);
    expect(original?.skillAuthored).toBe(true);
    expect(original?.dslText).toBe(authored.dslText);
    expect(buildBoardDocument(original!).board.skillAuthored).toBe(true);
    expect(savedCopy?.dslText).toBe(edited);
    expect(savedCopy).not.toHaveProperty('skillAuthored');
  });

  it('creates, updates, lists, duplicates, and permanently removes boards', async () => {
    const board = await create('Original');
    await manager.update(board.id, { description: 'Updated', tags: ['core'] });
    const copy = await manager.duplicate(board.id);
    expect(copy?.title).toBe('Original (copy)');
    expect(copy?.tags).toEqual(['core']);
    expect((await manager.list())).toHaveLength(2);
    await manager.remove(board.id);
    expect((await manager.list()).map(item => item.id)).toEqual([copy?.id]);
  });

  it('soft deletes, restores, and separates Trash from active boards', async () => {
    const board = await create();
    await manager.trash(board.id);
    expect(await manager.list()).toHaveLength(0);
    expect(await manager.list({ deleted: true })).toHaveLength(1);
    await manager.restore(board.id);
    expect(await manager.list()).toHaveLength(1);
  });

  it('moves and stars multiple boards in one operation', async () => {
    const first = await create('First');
    const second = await create('Second');
    const space = await manager.createSpace('Platform', '#6366f1');
    await manager.bulkUpdate([first.id, second.id], { spaceId: space.id, starred: true });
    expect(await manager.list({ spaceId: space.id, starred: true })).toHaveLength(2);
    await manager.trash(second.id);
    await manager.removeSpace(space.id);
    expect((await manager.list()).every(board => !board.spaceId)).toBe(true);
    expect((await manager.list({ deleted: true })).every(board => !board.spaceId)).toBe(true);
  });

  it('can seed presentation items when creating a board from a starter', async () => {
    const board = await manager.create({
      title: 'Retro',
      mode: 'architecture',
      dslText: 'diagram: architecture\ntitle: Retro',
      presentation: [
        { id: 'frame', type: 'frame', title: 'Went well', content: '', x: 0, y: 0, width: 200, height: 160 },
        { id: 'note', type: 'note', content: 'Shipped', x: 20, y: 20, width: 80, height: 60 },
        { id: 'note-2', type: 'note', content: 'Pair', x: 20, y: 90, width: 80, height: 60 },
        { id: 'arrow', type: 'arrow', content: '', x: 0, y: 0, width: 40, height: 40 },
      ],
    });
    expect(board.title).toBe('Retro');
    expect(board.presentation?.items).toHaveLength(4);
    expect((await manager.get(board.id))?.presentation?.items).toHaveLength(4);
  });

  it('persists presentation items but does not copy them during duplication', async () => {
    const board = await create();
    await manager.setPresentation(board.id, [{ id: 'note', type: 'note', content: 'hello', x: 0, y: 0, width: 100, height: 100 }]);
    expect((await manager.get(board.id))?.presentation?.items).toHaveLength(1);
    const copy = await manager.duplicate(board.id);
    expect(copy?.presentation).toBeUndefined();
  });

  it('creates personal templates and tracks usage', async () => {
    const board = await create('Reusable');
    const template = await manager.saveAsTemplate(board.id);
    expect((await manager.listTemplates())[0].name).toBe('Reusable');
    const used = await manager.useTemplate(template!.id);
    expect(used?.useCount).toBe(1);
    await manager.removeTemplate(template!.id);
    expect(await manager.listTemplates()).toHaveLength(0);
  });

  it('does not drop newer fields when two local writes race', async () => {
    const board = await create();
    await Promise.all([
      manager.update(board.id, { dslText: 'diagram: architecture\n# newer dsl' }),
      manager.update(board.id, { description: 'kept description' }),
    ]);
    const saved = await manager.get(board.id);
    expect(saved?.dslText).toContain('# newer dsl');
    expect(saved?.description).toBe('kept description');
  });

  it('serializes createVersion, presentation, trash, and restore with board updates', async () => {
    const board = await create();
    await Promise.all([
      manager.update(board.id, { dslText: 'diagram: architecture\n# locked write' }),
      manager.createVersion(board.id, 'After update'),
      manager.setPresentation(board.id, [{ id: 'note', type: 'note', content: 'stay', x: 0, y: 0, width: 80, height: 80 }]),
    ]);
    const saved = await manager.get(board.id);
    expect(saved?.dslText).toContain('# locked write');
    expect(saved?.presentation?.items).toHaveLength(1);
    const versions = await manager.listVersions(board.id);
    expect(versions.some(version => version.name === 'After update')).toBe(true);

    await Promise.all([
      manager.update(board.id, { description: 'still here' }),
      manager.trash(board.id),
    ]);
    expect((await manager.list({ deleted: true }))[0]?.description).toBe('still here');
    await manager.restore(board.id);
    expect((await manager.list())[0]?.description).toBe('still here');
  });

  it('never silently overwrites a newer object when an older updatedAt arrives', async () => {
    const board = await create();
    const newer = new Date(Date.parse(board.updatedAt) + 60_000).toISOString();
    const older = new Date(Date.parse(board.updatedAt) - 60_000).toISOString();
    await manager.update(board.id, { dslText: 'diagram: architecture\n# current', updatedAt: newer });
    const kept = await manager.update(board.id, { dslText: 'diagram: architecture\n# stale remote', updatedAt: older });
    expect(kept?.dslText).toContain('# current');
    expect(kept?.updatedAt).toBe(newer);
  });

  it('keeps named versions and only the latest 20 automatic versions', async () => {
    const board = await create();
    await manager.createVersion(board.id, 'Before redesign');
    for (let index = 0; index < 24; index += 1) {
      await manager.update(board.id, { dslText: `diagram: architecture\n# change ${index}` });
      await manager.createVersion(board.id, 'Automatic save', true);
    }
    const versions = await manager.listVersions(board.id);
    expect(versions.filter(version => version.automatic)).toHaveLength(20);
    expect(versions.some(version => version.name === 'Before redesign')).toBe(true);
  });

  it('records activity and dashboard preferences', async () => {
    const board = await create('Activity board');
    const opened = await manager.markOpened(board.id);
    expect(opened?.updatedAt).toBe(board.updatedAt);
    await manager.trash(board.id);
    expect((await manager.listActivity()).map(entry => entry.type)).toEqual(expect.arrayContaining(['created', 'opened', 'trashed']));
    const prefs = await manager.updatePreferences({ layout: 'list', sort: 'name', sidebarCollapsed: true });
    expect(prefs).toMatchObject({ layout: 'list', sort: 'name', sidebarCollapsed: true });
  });
});

describe('migration and import compatibility', () => {
  const asFile = (data: unknown, name: string) => new File([JSON.stringify(data)], name, { type: 'application/json' });

  it('migrates legacy localStorage without deleting the original backup', async () => {
    localStorageMock.clear();
    localStorageMock.setItem('diagram-tool-boards', JSON.stringify([{ id: 'legacy-id', title: 'Legacy', description: '', mode: 'flow', dslText: 'start A', createdAt: '2026-01-01', updatedAt: '2026-01-01' }]));
    manager = createMemoryBoardManager();
    expect((await manager.list())[0].id).toBe('legacy-id');
    expect(localStorageMock.getItem('diagram-tool-boards')).not.toBeNull();
  });

  it('imports v1 single-board, v2 backup, and legacy diagram files with fresh ids', async () => {
    const single = await manager.importFromFile(asFile({ version: '1.0', board: { id: 'old', title: 'Solo', mode: 'sequence', dslText: 'sequenceDiagram' } }, 'solo.board'));
    const backup = await manager.importFromFile(asFile({ version: '2.0', boards: [{ id: 'old-2', title: 'Backup', mode: 'gantt', dslText: 'diagram: gantt', starred: true, deletedAt: '2026-02-01T00:00:00.000Z' }] }, 'backup.boards'));
    const legacy = await manager.importFromFile(asFile({ diagram: { title: 'Diagram', mode: 'flow', dslText: 'start A' } }, 'legacy.diagram'));
    expect(single.boards[0].id).not.toBe('old');
    expect(backup.boards[0].title).toBe('Backup');
    expect(backup.boards[0]).toMatchObject({ starred: true, deletedAt: '2026-02-01T00:00:00.000Z' });
    expect(legacy.boards[0].mode).toBe('flow');
  });

  it('complete backup restores spaces, personal templates, and version checkpoints', async () => {
    const space = await manager.createSpace('Platform');
    const board = await manager.create({ title: 'Core API', mode: 'architecture', dslText: 'diagram: architecture\nservice API', spaceId: space.id });
    await manager.saveAsTemplate(board.id, 'API starter');
    await manager.createVersion(board.id, 'Before redesign');
    const backup = await manager.buildCompleteBackup();
    expect(backup.spaces.some(item => item.name === 'Platform')).toBe(true);
    expect(backup.templates.some(item => item.name === 'API starter')).toBe(true);
    expect(backup.versions.some(item => item.name === 'Before redesign')).toBe(true);

    const other = createMemoryBoardManager();
    const report = await other.importFromFile(asFile(backup, 'complete.boards.json'));
    expect(report.boards[0].title).toBe('Core API');
    expect((await other.listSpaces())[0].name).toBe('Platform');
    expect((await other.listTemplates())[0].name).toBe('API starter');
    expect((await other.listAllVersions()).some(version => version.name === 'Before redesign')).toBe(true);
  });

  it('rejects invalid files', async () => {
    await expect(manager.importFromFile(asFile({ nope: true }, 'bad.json'))).rejects.toThrow('valid board file');

    const failedAuthoring = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../fixtures/authoring/failed-local-source.board.json'), 'utf8'));
    await expect(manager.importFromFile(new File([JSON.stringify(failedAuthoring)], 'failed-local-source.board.json', { type: 'application/json' })))
      .rejects.toThrow(/Local skill or MCP authoring failed/);
    expect(await manager.list()).toEqual([]);
  });

  it('checks the commit guard after the file is read and before any write', async () => {
    const existing = await manager.create({ title: 'Keep', mode: 'architecture', dslText: 'diagram: architecture\nservice Keep' });
    let read = false;
    const file = {
      name: 'next.json',
      size: 32,
      text: async () => {
        read = true;
        await manager.update(existing.id, { title: 'Edited during read', description: 'metadata' });
        return JSON.stringify({
          version: '3.0',
          kind: 'board',
          board: { title: 'Incoming', mode: 'flow', dslText: 'diagram: flow\nstart A' },
        });
      },
    } as unknown as File;
    await expect(manager.importFromFile(file, async () => {
      expect(read).toBe(true);
      return (await manager.get(existing.id))?.title === 'Keep';
    })).rejects.toBeInstanceOf(StaleWorkspaceEdit);
    expect((await manager.get(existing.id))?.title).toBe('Edited during read');
    expect(await manager.list()).toHaveLength(1);
    expect((await manager.list())[0].dslText).toContain('service Keep');
  });

  it('still imports when the commit guard sees an unchanged workspace', async () => {
    const report = await manager.importFromFile(
      asFile({ version: '3.0', kind: 'board', board: { title: 'Allowed', mode: 'flow', dslText: 'diagram: flow\nstart A' } }, 'ok.json'),
      async () => true,
    );
    expect(report.boards[0].title).toBe('Allowed');
  });

  it('does not store a board when the file cannot be read', async () => {
    const file = {
      name: 'missing.json',
      size: 4,
      text: async () => { throw new Error('The file could not be read.'); },
    } as unknown as File;
    await expect(manager.importFromFile(file)).rejects.toThrow(/could not be read/);
    expect(await manager.list()).toHaveLength(0);
  });

  it('keeps a remote URL as text and does not fetch it', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network'));
    const report = await manager.importFromFile(asFile({
      version: '3.0',
      kind: 'board',
      board: {
        title: 'Remote bait',
        description: 'https://remote-bait.example/board',
        mode: 'architecture',
        dslText: 'diagram: architecture\nservice API',
        thumbnail: 'https://remote-bait.example/thumb.png',
      },
    }, 'bait.json'));
    expect(report.boards[0].description).toBe('https://remote-bait.example/board');
    expect(report.boards[0].thumbnail).toBeUndefined();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('imports a raw sequenceDiagram mermaid file', async () => {
    const file = new File([`sequenceDiagram
title Imported Checkout
participant U as User
participant A as API
U->>A: GET /orders
`], 'checkout.mmd', { type: 'text/plain' });
    const report = await manager.importFromFile(file);
    expect(report.boards[0].mode).toBe('sequence');
    expect(report.boards[0].title).toBe('Imported Checkout');
    expect(report.boards[0].dslText).toContain('U->>A: GET /orders');
  });

  it('imports a mermaid gantt file as a native gantt board', async () => {
    const file = new File([`gantt
title Sprint Plan
dateFormat YYYY-MM-DD
Design :a1, 2026-08-01, 4d
Implement :after a1, 5d
`], 'sprint.mmd', { type: 'text/plain' });
    const report = await manager.importFromFile(file);
    expect(report.boards[0]).toMatchObject({ mode: 'gantt', title: 'Sprint Plan' });
    expect(report.boards[0].dslText).toMatch(/diagram:\s*gantt/);
    expect(report.boards[0].dslText).toContain('after: Design');
    expect(buildBoardDocument(report.boards[0]).version).toBe('3.0');
  });

  it('names an unsupported mermaid kind and does not create a board', async () => {
    const existing = await manager.create({ title: 'Keep Me', mode: 'flow', dslText: 'diagram: flow\nstart A' });
    await expect(manager.importFromFile(new File(
      ['erDiagram\n  CUSTOMER ||--o{ ORDER : places\n'],
      'schema.mmd',
      { type: 'text/plain' },
    ))).rejects.toThrow("Mermaid erDiagram isn't supported yet.");
    await expect(manager.importFromFile(new File(
      ['architecture-beta\n  group api(cloud)[API]\n  service db(database)[Database] in api\n'],
      'arch.mmd',
      { type: 'text/plain' },
    ))).rejects.toThrow("Mermaid architecture-beta isn't supported yet.");
    const boards = await manager.list();
    expect(boards).toHaveLength(1);
    expect(boards[0]).toMatchObject({ id: existing.id, title: 'Keep Me' });
  });

  it('rejects an empty mermaid gantt without creating a board', async () => {
    const existing = await manager.create({ title: 'Keep Me', mode: 'flow', dslText: 'diagram: flow\nstart A' });
    await expect(manager.importFromFile(new File(['gantt\ntitle Empty plan\n'], 'empty.mmd', { type: 'text/plain' })))
      .rejects.toThrow(/couldn't be opened/i);
    const boards = await manager.list();
    expect(boards).toHaveLength(1);
    expect(boards[0].id).toBe(existing.id);
  });

  it('imports a raw flowchart mermaid file', async () => {
    const file = new File(['flowchart TD\nA[Start] --> B[Done]\n'], 'flow.mmd', { type: 'text/plain' });
    const report = await manager.importFromFile(file);
    expect(report.boards[0].mode).toBe('flow');
    expect(report.boards[0].dslText).toContain('flowchart TD');
  });

  it('imports a draw.io file as a flow board with a mapped/skipped report', async () => {
    const xml = `<mxfile host="app.diagrams.net">
  <diagram name="Two Boxes">
    <mxGraphModel>
      <root>
        <mxCell id="0"/>
        <mxCell id="1" parent="0"/>
        <mxCell id="2" value="Intake" style="rounded=0;whiteSpace=wrap;html=1;" vertex="1" parent="1">
          <mxGeometry x="80" y="80" width="120" height="60" as="geometry"/>
        </mxCell>
        <mxCell id="3" value="Review" style="rounded=0;whiteSpace=wrap;html=1;" vertex="1" parent="1">
          <mxGeometry x="320" y="80" width="120" height="60" as="geometry"/>
        </mxCell>
        <mxCell id="4" edge="1" parent="1" source="2" target="3"/>
      </root>
    </mxGraphModel>
  </diagram>
</mxfile>`;
    const file = new File([xml], 'two-boxes.drawio', { type: 'application/xml' });
    const report = await manager.importFromFile(file);
    expect(report.boards[0]).toMatchObject({ mode: 'flow', title: 'Two Boxes' });
    expect(report.boards[0].dslText).toContain('Intake -> Review');
    expect(report.mapped).toBe(3);
    expect(report.skipped).toEqual([]);
    const exported = buildBoardDocument(report.boards[0]);
    expect(exported.version).toBe('3.0');
    expect(exported.board.frames).toEqual([]);
  });

  it('rejects huge or invalid files without wiping existing boards', async () => {
    const existing = await manager.create({ title: 'Keep Me', mode: 'flow', dslText: 'diagram: flow\nstart A' });
    const huge = new File(['tiny'], 'huge.drawio', { type: 'application/xml' });
    Object.defineProperty(huge, 'size', { value: MAX_IMPORT_BYTES + 1 });
    await expect(manager.importFromFile(huge)).rejects.toThrow(/too large/i);
    await expect(manager.importFromFile(new File(['not-a-diagram'], 'bad.xml', { type: 'text/xml' })))
      .rejects.toThrow(/valid board file/i);
    const boards = await manager.list();
    expect(boards).toHaveLength(1);
    expect(boards[0]).toMatchObject({ id: existing.id, title: 'Keep Me', dslText: 'diagram: flow\nstart A' });
  });
});

describe('durable workspace reload and quota recovery', () => {
  it('recovers the last 3 opened boards after a workspace restart', async () => {
    const workspace = createMemoryWorkspace();
    const first = workspace.open();
    const architecture = await first.create({ title: 'Train Arch', mode: 'architecture', dslText: 'diagram: architecture\nservice API' });
    const flow = await first.create({ title: 'Train Flow', mode: 'flow', dslText: 'diagram: flow\nstart A' });
    const sequence = await first.create({ title: 'Train Seq', mode: 'sequence', dslText: 'sequenceDiagram\nAlice->>Bob: hi' });
    await first.markOpened(architecture.id);
    await first.markOpened(flow.id);
    await first.markOpened(sequence.id);

    const restarted = workspace.open();
    const recent = (await restarted.list({ sort: 'lastOpened' })).slice(0, 3);
    expect(recent.map(board => board.title)).toEqual(['Train Seq', 'Train Flow', 'Train Arch']);
    expect((await restarted.get(architecture.id))?.dslText).toContain('service API');
    expect((await restarted.get(flow.id))?.mode).toBe('flow');
    expect((await restarted.get(sequence.id))?.mode).toBe('sequence');
  });

  it('keeps named checkpoints and the latest 20 autosaves after a workspace restart', async () => {
    const workspace = createMemoryWorkspace();
    const first = workspace.open();
    const board = await first.create({ title: 'Checkpointed', mode: 'gantt', dslText: 'diagram: gantt\ntitle: Plan' });
    await first.createVersion(board.id, 'Before redesign');
    for (let index = 0; index < 24; index += 1) {
      await first.update(board.id, { dslText: `diagram: gantt\n# change ${index}` });
      await first.createVersion(board.id, 'Automatic save', true);
    }

    const restarted = workspace.open();
    const versions = await restarted.listVersions(board.id);
    expect(versions.filter(version => version.automatic)).toHaveLength(MAX_AUTO_VERSIONS);
    expect(versions.some(version => version.name === 'Before redesign' && !version.automatic)).toBe(true);
    expect((await restarted.get(board.id))?.dslText).toContain('# change 23');
  });

  it('reloads a staged source write that the debounced save has not committed', async () => {
    const workspace = createMemoryWorkspace();
    const first = workspace.open();
    const board = await first.create({ title: 'Short Horizontal', mode: 'flow', dslText: 'node Beta {\n  at: 480, 180\n}' });
    first.stageBoardWrite(board.id, {
      dslText: 'node Beta {\n  at: 80, 340\n}',
      mode: 'flow',
      title: 'Short Horizontal',
    });

    const restarted = workspace.open();
    expect((await restarted.get(board.id))?.dslText).toContain('at: 80, 340');
    expect((await restarted.list()).find(item => item.id === board.id)?.dslText).toContain('at: 80, 340');

    await restarted.update(board.id, { dslText: 'node Beta {\n  at: 480, 180\n}', mode: 'flow' });
    expect((await restarted.get(board.id))?.dslText).toContain('at: 80, 340');
    expect(localStorage.getItem('diagram-tool-pending-board-writes')).toContain('at: 80, 340');

    await restarted.update(board.id, { dslText: 'node Beta {\n  at: 80, 340\n}', mode: 'flow' });
    expect((await restarted.get(board.id))?.dslText).toContain('at: 80, 340');
    expect(localStorage.getItem('diagram-tool-pending-board-writes')).toBeNull();
  });

  it('keeps the IndexedDB save when localStorage throws', async () => {
    const workspace = createMemoryWorkspace();
    const manager = workspace.open();
    const board = await manager.create({
      title: 'Quota',
      mode: 'flow',
      dslText: 'diagram: flow\ntitle: Quota\nstart A',
    });
    const storage = window.localStorage;
    const original = {
      getItem: storage.getItem,
      setItem: storage.setItem,
      removeItem: storage.removeItem,
    };
    const fail = () => {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    };
    storage.getItem = fail;
    storage.setItem = fail;
    storage.removeItem = fail;
    try {
      expect(() => manager.stageBoardWrite(board.id, {
        dslText: 'diagram: flow\ntitle: Quota\nstart B',
        mode: 'flow',
        title: 'Quota',
      })).not.toThrow();
      await expect(manager.update(board.id, {
        dslText: 'diagram: flow\ntitle: Quota\nstart B',
        mode: 'flow',
      })).resolves.toMatchObject({ dslText: expect.stringContaining('start B') });
      await expect(manager.get(board.id)).resolves.toMatchObject({
        dslText: expect.stringContaining('start B'),
      });
    } finally {
      storage.getItem = original.getItem;
      storage.setItem = original.setItem;
      storage.removeItem = original.removeItem;
    }
  });

  it('maps quota failures to a recovery message', () => {
    expect(toWorkspaceError(new DOMException('The quota has been exceeded.', 'QuotaExceededError')).message).toMatch(/out of storage/);
    expect(toWorkspaceError(new Error('IndexedDB quota exceeded'))).toMatchObject({ message: expect.stringMatching(/out of storage/) });
    expect(WORKSPACE_DB_NAME).toBe('diagram-tool-workspace');
    expect(WORKSPACE_STORES).toEqual(['boards', 'spaces', 'templates', 'versions', 'activity', 'preferences']);
  });
});
