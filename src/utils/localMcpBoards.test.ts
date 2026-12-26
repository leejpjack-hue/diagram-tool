import { copyFileSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { parseOpenedBoardText } from './boardFile';
import { MAX_IMPORT_BYTES } from './importSanitizer';
import { seedTypeStepsForSkillBoard } from '../parser/boardToPlainSteps';
import {
  LocalMcpError,
  createBoard,
  getBoard,
  listBoards,
  resolveBoardsDir,
  setSource,
} from './localMcpBoards';

const fixtures = join(dirname(fileURLToPath(import.meta.url)), '../../mcp/fixtures');
const PAYMENTS = join(fixtures, 'payments.json');
const WORKSPACE = join(fixtures, 'workspace-backup.json');

const VALID_FLOW = `diagram: flow
title: Intake
start FNOL
FNOL -> Review
end Review
`;

const INVALID_ARCH = `diagram: architecture
service Gateway {
`;

const dirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'diagram-tool-mcp-'));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  // Leave temp dirs for the OS; tests never write back to fixtures/.
});

describe('list_boards', () => {
  it('lists version 3.x kind:board JSON and ignores workspace backups and unknown files', () => {
    const dir = tempDir();
    copyFileSync(PAYMENTS, join(dir, 'payments.json'));
    copyFileSync(WORKSPACE, join(dir, 'workspace-backup.json'));
    writeFileSync(join(dir, 'notes.txt'), 'not a board', 'utf8');
    writeFileSync(join(dir, 'random.json'), JSON.stringify({ hello: 'world' }), 'utf8');
    writeFileSync(join(dir, 'legacy.json'), JSON.stringify({
      version: '2.0',
      kind: 'board',
      board: {
        title: 'Legacy',
        mode: 'architecture',
        source: { kind: 'dsl', text: 'diagram: architecture\nservice Old' },
        dslText: 'diagram: architecture\nservice Old',
      },
    }), 'utf8');
    mkdirSync(join(dir, 'nested'));
    writeFileSync(join(dir, 'nested', 'hidden.json'), readFileSync(PAYMENTS, 'utf8'), 'utf8');

    const listed = listBoards(dir);
    expect(listed.map(item => item.filename)).toEqual(['payments.json']);
    expect(listed[0]).toMatchObject({
      filename: 'payments.json',
      title: 'Payments API',
      mode: 'architecture',
    });
    expect(listed[0].mtime).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });
});

describe('get_board', () => {
  it('returns title, mode, source text, and a short node/edge summary without presentation rasters', () => {
    const dir = tempDir();
    copyFileSync(PAYMENTS, join(dir, 'payments.json'));

    const board = getBoard('payments.json', dir);
    expect(board.title).toBe('Payments API');
    expect(board.mode).toBe('architecture');
    expect(board.source).toContain('service Gateway');
    expect(board.nodes.map(node => node.name)).toEqual(expect.arrayContaining(['Gateway', 'Ledger']));
    expect(board.edges).toEqual(expect.arrayContaining([
      expect.objectContaining({ from: 'gateway', to: 'ledger' }),
    ]));

    const serialized = JSON.stringify(board);
    expect(serialized).not.toMatch(/data:image/);
    expect(serialized).not.toContain('thumbnail');
    expect(serialized).not.toContain('presentation');
    expect(board).not.toHaveProperty('thumbnail');
    expect(board).not.toHaveProperty('presentation');
  });
});

describe('set_source', () => {
  it('replaces source.text and dslText and leaves nodes/edges untouched', () => {
    const dir = tempDir();
    copyFileSync(PAYMENTS, join(dir, 'payments.json'));
    const before = JSON.parse(readFileSync(join(dir, 'payments.json'), 'utf8')) as {
      board: { nodes: unknown; edges: unknown; thumbnail: string };
    };

    const next = `diagram: architecture
title: Payments API
service Gateway {
  connects: Ledger
}
service Ledger {
}
service Audit {
}
`;
    const view = setSource('payments.json', next, dir);
    expect(view.source).toBe(next);
    expect(view.nodes.map(node => node.name)).toEqual(expect.arrayContaining(['Gateway', 'Ledger', 'Audit']));

    const after = JSON.parse(readFileSync(join(dir, 'payments.json'), 'utf8')) as {
      board: {
        source: { text: string };
        dslText: string;
        nodes: unknown;
        edges: unknown;
        thumbnail: string;
      };
    };
    expect(after.board.source.text).toBe(next);
    expect(after.board.dslText).toBe(next);
    expect(after.board.nodes).toEqual(before.board.nodes);
    expect(after.board.edges).toEqual(before.board.edges);
    expect(after.board.thumbnail).toBe(before.board.thumbnail);
  });

  it('rejects invalid source and leaves the file unchanged', () => {
    const dir = tempDir();
    copyFileSync(PAYMENTS, join(dir, 'payments.json'));
    const before = readFileSync(join(dir, 'payments.json'), 'utf8');

    expect(() => setSource('payments.json', INVALID_ARCH, dir)).toThrow(LocalMcpError);
    expect(() => setSource('payments.json', INVALID_ARCH, dir)).toThrow(/Expected/i);
    expect(readFileSync(join(dir, 'payments.json'), 'utf8')).toBe(before);
  });
});

describe('create_board', () => {
  it('writes a version 3.0 kind:board file with source only (empty nodes/edges)', () => {
    const dir = tempDir();
    const created = createBoard({ title: 'Intake', mode: 'flow', source: VALID_FLOW }, dir);

    expect(created.filename).toBe('intake.json');
    expect(created.title).toBe('Intake');
    expect(created.mode).toBe('flow');
    expect(created.source).toBe(VALID_FLOW);
    expect(created.nodes.map(node => node.name)).toEqual(expect.arrayContaining(['FNOL', 'Review']));

    const document = JSON.parse(readFileSync(join(dir, 'intake.json'), 'utf8')) as {
      version: string;
      kind: string;
      board: { source: { text: string }; dslText: string; nodes: unknown[]; edges: unknown[] };
    };
    expect(document).toMatchObject({ version: '3.0', kind: 'board' });
    expect(document.board.source.text).toBe(VALID_FLOW);
    expect(document.board.dslText).toBe(VALID_FLOW);
    expect(document.board.nodes).toEqual([]);
    expect(document.board.edges).toEqual([]);
    expect(document.board).toMatchObject({ skillAuthored: true });
    expect(listBoards(dir).map(item => item.filename)).toEqual(['intake.json']);

    const portable = parseOpenedBoardText(readFileSync(join(dir, 'intake.json'), 'utf8'));
    expect(portable.skillAuthored).toBe(true);
    const steps = seedTypeStepsForSkillBoard(portable.mode, portable.dslText, portable.skillAuthored);
    expect(steps).toContain('FNOL');
    expect(steps).toContain('Review');
    expect(JSON.stringify(portable)).not.toMatch(/https?:\/\//);
  });

  it('keeps the skill mark when set_source replaces the text', () => {
    const dir = tempDir();
    createBoard({ title: 'Intake', mode: 'flow', source: VALID_FLOW }, dir);
    const next = `diagram: flow
title: Intake
start FNOL
FNOL -> Review
Review -> Pay
end Pay
`;
    setSource('intake.json', next, dir);
    const document = JSON.parse(readFileSync(join(dir, 'intake.json'), 'utf8')) as {
      board: { skillAuthored?: boolean; source: { text: string } };
    };
    expect(document.board.skillAuthored).toBe(true);
    expect(document.board.source.text).toBe(next);
  });

  it('rejects invalid source and does not write a file', () => {
    const dir = tempDir();
    expect(() => createBoard({
      title: 'Broken',
      mode: 'architecture',
      source: INVALID_ARCH,
    }, dir)).toThrow(/Expected/i);
    expect(listBoards(dir)).toEqual([]);
  });

  it('rejects the documented failing fixture and does not write a file', () => {
    const fixture = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../fixtures/authoring/failed-local-source.board.json'), 'utf8')) as {
      board: { title: string; mode: 'architecture'; source: { text: string } };
    };
    const dir = tempDir();
    expect(() => createBoard({
      title: fixture.board.title,
      mode: fixture.board.mode,
      source: fixture.board.source.text,
    }, dir)).toThrow(LocalMcpError);
    expect(() => createBoard({
      title: fixture.board.title,
      mode: fixture.board.mode,
      source: fixture.board.source.text,
    }, dir)).toThrow(/Expected/i);
    expect(listBoards(dir)).toEqual([]);
  });
});

describe('resolveBoardsDir', () => {
  it('requires DIAGRAM_TOOL_DIR to be an existing folder', () => {
    expect(() => resolveBoardsDir({})).toThrow(/DIAGRAM_TOOL_DIR is not set/);
    expect(() => resolveBoardsDir({ DIAGRAM_TOOL_DIR: join(tempDir(), 'missing') })).toThrow(/does not exist/);
  });
});

describe('localMcpBoards security boundaries', () => {
  it('blocks symlink escapes in listBoards, getBoard, and setSource and avoids clobbering symlinks on createBoard', () => {
    const dir = tempDir();
    const outsideDir = tempDir();
    const outsideFile = join(outsideDir, 'secret.json');
    copyFileSync(PAYMENTS, outsideFile);
    const originalOutside = readFileSync(outsideFile, 'utf8');

    symlinkSync(outsideFile, join(dir, 'escape.json'));
    symlinkSync(outsideFile, join(dir, 'intake.json'));

    expect(listBoards(dir)).toEqual([]);
    expect(() => getBoard('escape.json', dir)).toThrow(/Symbolic links are not allowed/i);
    expect(() => setSource('escape.json', VALID_FLOW, dir)).toThrow(/Symbolic links are not allowed/i);

    const created = createBoard({ title: 'Intake', mode: 'flow', source: VALID_FLOW }, dir);
    expect(created.filename).toBe('intake-2.json');
    expect(readFileSync(outsideFile, 'utf8')).toBe(originalOutside);
  });

  it('rejects path traversal, non-json names, and missing directories with LocalMcpError', () => {
    const dir = tempDir();
    const missingDir = join(tempDir(), 'does-not-exist');
    expect(() => getBoard('../secret.json', dir)).toThrow(LocalMcpError);
    expect(() => getBoard('nested/board.json', dir)).toThrow(LocalMcpError);
    expect(() => getBoard('notes.txt', dir)).toThrow(/must be a \.json file/i);
    expect(() => getBoard('board.json', missingDir)).toThrow(LocalMcpError);
    expect(() => listBoards(missingDir)).toThrow(LocalMcpError);
    expect(() => createBoard({ title: 'Intake', mode: 'flow', source: VALID_FLOW }, missingDir)).toThrow(LocalMcpError);
  });

  it('enforces MAX_IMPORT_BYTES on board files and source writes and sanitizes createBoard titles', () => {
    const dir = tempDir();
    const hugePath = join(dir, 'huge.json');
    writeFileSync(hugePath, ' '.repeat(MAX_IMPORT_BYTES + 16), 'utf8');

    expect(listBoards(dir)).toEqual([]);
    expect(() => getBoard('huge.json', dir)).toThrow(/size limit/i);

    const oversizedSource = `diagram: flow\n${'a -> b\n'.repeat(Math.ceil((MAX_IMPORT_BYTES + 64) / 7))}`;
    expect(() => createBoard({ title: 'Too Big', mode: 'flow', source: oversizedSource }, dir)).toThrow(/size limit/i);

    const created = createBoard({ title: '<script>alert(1)</script>Clean Flow', mode: 'flow', source: VALID_FLOW }, dir);
    expect(created.title).toBe('Clean Flow');
    expect(() => createBoard({ title: '<script>alert(1)</script>', mode: 'flow', source: VALID_FLOW }, dir)).toThrow(/title is required/i);
    expect(() => setSource(created.filename, oversizedSource, dir)).toThrow(/size limit/i);
  });
});
