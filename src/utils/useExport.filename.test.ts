import { describe, expect, it } from 'vitest';
import { exportFileName, exportWalkFileName, isExportChrome } from './useExport';

describe('exportFileName', () => {
  it('keeps the existing name when step-through is off', () => {
    expect(exportFileName('Untitled Workflow', 'flow', 'png', null, '2026-11-22')).toBe(
      'untitled-workflow-flow-2026-11-22.png',
    );
  });

  it('names the file for the current 1-based step while a walk is open', () => {
    expect(exportFileName('Untitled Workflow', 'flow', 'svg', 0, '2026-11-22')).toBe(
      'untitled-workflow-flow-step-1-2026-11-22.svg',
    );
    expect(exportFileName('diagram', 'sequence', 'pdf', 1, '2026-11-22')).toBe(
      'diagram-sequence-step-2-2026-11-22.pdf',
    );
  });

  it('names a walk movie without a single step number', () => {
    expect(exportWalkFileName('Flowchart', 'flow', '2026-12-08')).toBe(
      'flowchart-flow-walk-2026-12-08.mp4',
    );
  });
});

describe('isExportChrome', () => {
  const node = (token: string) => ({ classList: { contains: (name: string) => name === token } });

  it('hides the zoom control and the React Flow editor chrome', () => {
    expect(isExportChrome(node('walk-export-hide'))).toBe(true);
    expect(isExportChrome(node('react-flow__controls'))).toBe(true);
    expect(isExportChrome(node('react-flow__minimap'))).toBe(true);
    expect(isExportChrome(node('react-flow__node'))).toBe(false);
  });

  it('keeps the walk caption when a movie asks for it', () => {
    expect(isExportChrome(node('walk-through-chrome'), true)).toBe(false);
    expect(isExportChrome(node('walk-through-chrome'), false)).toBe(true);
  });
});
