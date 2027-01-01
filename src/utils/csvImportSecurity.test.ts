import { describe, expect, it } from 'vitest';
import { MAX_CSV_ROWS, getNodeTypeFromProtocol, parseCSV } from './csvParser';
import { csvToDSL, importCSVFile } from './csvToDiagram';
import { MAX_IMPORT_BYTES } from './importSanitizer';
import { saveManager } from './saveManager';

describe('CSV and legacy diagram import hardening', () => {
  it('enforces row and byte limits in parseCSV', () => {
    const header = 'source_service,target_service,protocol';
    const oversized = `${header}\n${Array.from({ length: MAX_CSV_ROWS + 1 }, (_, i) => `a${i},b${i},http`).join('\n')}`;
    expect(() => parseCSV(oversized)).toThrow(/row import limit/i);

    const huge = `${header}\n${'a,b,http\n'.repeat(Math.ceil((MAX_IMPORT_BYTES + 100) / 9))}`;
    expect(() => parseCSV(huge)).toThrow(/too large/i);
  });

  it('sanitizes service identifiers and title in csvToDSL deterministically without DSL injection or collisions', () => {
    const dsl = csvToDSL(
      [
        {
          source_service: 'Auth { }\nnote "phish" {',
          target_service: '123-db;drop',
          protocol: 'postgresql',
        },
        {
          source_service: '123-db;drop',
          target_service: 'api/v1',
          protocol: 'http',
        },
        {
          source_service: 'api:v1',
          target_service: 'api/v1',
          protocol: 'grpc',
        },
      ],
      'Title\nnode Injected { }',
    );
    expect(dsl).not.toContain('note "phish"');
    expect(dsl).not.toContain('\nnode Injected');
    expect(dsl).toContain('diagram: architecture');
    expect(dsl).toContain('database svc_123-db_drop');
    expect(dsl).toContain('connects: svc_123-db_drop');
    expect(dsl).toContain('service api_v1 {');
    expect(dsl).toContain('service api_v1_2 {');
  });

  it('rejects oversized files before reading in importCSVFile and saveManager.importFromFile', async () => {
    const fakeBigCsv = { name: 'big.csv', size: MAX_IMPORT_BYTES + 1 } as unknown as File;
    await expect(importCSVFile(fakeBigCsv)).rejects.toThrow(/too large/i);

    const fakeBigDiagram = { name: 'big.diagram', size: MAX_IMPORT_BYTES + 1 } as unknown as File;
    await expect(saveManager.importFromFile(fakeBigDiagram)).rejects.toThrow(/too large/i);
  });

  it('validates mode and sanitizes title in saveManager.importFromFile without spreading unknown keys', async () => {
    const badModeFile = new File(
      [JSON.stringify({ version: '1.0', exportedAt: '2026-01-01', diagram: { title: 'X', dslText: 'diagram: flow', mode: 'evil' } })],
      'bad.diagram',
      { type: 'application/json' },
    );
    await expect(saveManager.importFromFile(badModeFile)).rejects.toThrow(/Failed to parse/i);

    const validFile = new File(
      [
        JSON.stringify({
          version: '1.0',
          exportedAt: '2026-01-01',
          diagram: {
            title: '<script>alert(1)</script>Orders',
            dslText: 'diagram: flow\nnode A { label: "Go" }',
            mode: 'flow',
            createdAt: '2026-01-01T00:00:00.000Z',
            extraUntrusted: 'polluted',
          },
        }),
      ],
      'ok.diagram',
      { type: 'application/json' },
    );
    const loaded = await saveManager.importFromFile(validFile);
    expect(loaded.title).toBe('Orders');
    expect(loaded.mode).toBe('flow');
    expect('extraUntrusted' in loaded).toBe(false);
  });

  it('prevents Object.prototype collisions in getNodeTypeFromProtocol, parseCSV headers, and CSV titles', async () => {
    for (const key of ['toString', 'constructor', 'valueOf', '__proto__', 'hasOwnProperty']) {
      expect(getNodeTypeFromProtocol(key)).toBe('service');
    }
    const dsl = csvToDSL([{ source_service: 'api', target_service: 'worker', protocol: 'toString' }]);
    expect(dsl).toContain('service worker {');
    expect(dsl).not.toContain('function toString');

    const rows = parseCSV('__proto__,constructor,source_service,target_service,protocol\nx,y,gateway,orders,http');
    expect(({} as Record<string, unknown>).x).toBeUndefined();
    expect(rows).toEqual([{
      source_service: 'gateway',
      target_service: 'orders',
      protocol: 'http',
      operation: undefined,
      details: undefined,
    }]);

    const file = new File(
      ['source_service,target_service,protocol\ngateway,orders,http\n'],
      '<script>alert(1)</script>ServiceMap.csv',
      { type: 'text/csv' },
    );
    const diagram = await importCSVFile(file);
    expect(diagram.title).toBe('ServiceMap');
    expect(diagram.title).not.toContain('<script');
  });
});
