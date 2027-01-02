import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ExportPanel } from './ExportPanel';
import { ImportPanel } from './ImportPanel';
import { ShapeLibrary } from './ShapeLibrary';
import { PresentationCanvas } from '../Dashboard/PresentationCanvas';
import { parseLegacyBoards, parsePendingBoardWrites, type Board } from '../../utils/boardManager';
import { MAX_IMPORT_BYTES } from '../../utils/importSanitizer';
import { useDiagramStore } from '../../store/diagramStore';

vi.mock('../../utils/boardManager', async importOriginal => {
  const actual = await importOriginal<typeof import('../../utils/boardManager')>();
  return {
    ...actual,
    boardManager: {
      ...actual.boardManager,
      setPresentation: vi.fn().mockResolvedValue(undefined),
    },
  };
});

describe('UI & Security Audit remediations (0ddf280e)', () => {
  it('validates pending board writes and legacy board arrays strictly against malformed localStorage', () => {
    expect(parsePendingBoardWrites(null)).toEqual({});
    expect(parsePendingBoardWrites('[]')).toEqual({});
    expect(parsePendingBoardWrites('not json')).toEqual({});

    const pending = parsePendingBoardWrites(JSON.stringify({
      __proto__: { dslText: 'evil', mode: 'flow', savedAt: '2027-01-01T00:00:00.000Z' },
      badMode: { dslText: 'A -> B', mode: 'evil', savedAt: '2027-01-01T00:00:00.000Z' },
      badType: { dslText: 12345, mode: 'flow', savedAt: '2027-01-01T00:00:00.000Z' },
      good: {
        dslText: 'diagram: flow\nA -> B',
        mode: 'flow',
        title: '<script>alert(1)</script>Draft Flow',
        savedAt: '2027-01-01T00:00:00.000Z',
        extra: 'strip',
      },
    }));
    expect(Object.keys(pending)).toEqual(['good']);
    expect(pending.good).toEqual({
      dslText: 'diagram: flow\nA -> B',
      mode: 'flow',
      title: 'Draft Flow',
      savedAt: '2027-01-01T00:00:00.000Z',
    });

    // Oversized pending payload fails closed cleanly.
    const oversizedPending = parsePendingBoardWrites(JSON.stringify({
      oversized: { dslText: 'x'.repeat(MAX_IMPORT_BYTES + 1), mode: 'flow', savedAt: '2027-01-01T00:00:00.000Z' },
    }));
    expect(Object.keys(oversizedPending)).toEqual([]);

    // Non-array legacy storage must return [] rather than crashing migration iteration.
    expect(parseLegacyBoards(JSON.stringify({ broken: true }))).toEqual([]);
    const legacy = parseLegacyBoards(JSON.stringify([
      { id: 'bad-mode', title: 'X', mode: 'invalid', dslText: 'A -> B', createdAt: '2026-01-01', updatedAt: '2026-01-01' },
      {
        id: 'ok-1',
        title: '<b>Legacy</b>',
        description: '<img src=x onerror=alert(1)>Note',
        mode: 'architecture',
        dslText: 'diagram: architecture\nservice API {}',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-02T00:00:00.000Z',
        tags: ['valid', 42],
        starred: true,
      },
    ]));
    expect(legacy).toHaveLength(1);
    expect(legacy[0]).toMatchObject({
      id: 'ok-1',
      title: 'Legacy',
      description: 'Note',
      mode: 'architecture',
      tags: ['valid'],
      starred: true,
    });
  });

  it('uses valid Tailwind v4 tokens, button semantics, and linked resolution label in ExportPanel', () => {
    useDiagramStore.setState({ diagramMode: 'flow', parsedDiagram: null });
    const onExport = vi.fn();
    render(<ExportPanel onExport={onExport} onExportWalk={vi.fn()} />);

    const pngBtn = screen.getByRole('button', { name: /Crisp image for docs/ });
    const jsonBtn = screen.getByRole('button', { name: /Structured data for tools/ });
    const downloadBtn = screen.getByRole('button', { name: 'Download PNG' });

    expect(pngBtn).toHaveAttribute('type', 'button');
    expect(pngBtn).toHaveAttribute('aria-pressed', 'true');
    expect(pngBtn.className).toContain('border-indigo-600');
    expect(pngBtn.className).not.toContain('border-primary-600');
    expect(pngBtn.className).toContain('focus-visible:ring-2');
    expect(pngBtn.className).toContain('motion-reduce:transition-none');
    expect(downloadBtn).toHaveAttribute('type', 'button');

    const resolutionSelect = screen.getByLabelText('Image resolution');
    expect(resolutionSelect).toHaveValue('3');

    fireEvent.click(jsonBtn);
    expect(jsonBtn).toHaveAttribute('aria-pressed', 'true');
    expect(jsonBtn.className).toContain('border-emerald-600');
    expect(jsonBtn.className).not.toContain('border-success-500');
    expect(screen.queryByLabelText('Image resolution')).not.toBeInTheDocument();
  });

  it('exposes accessible error alert, readable disabled contrast, and focus rings in ImportPanel', () => {
    const { container } = render(<ImportPanel onImport={vi.fn()} />);
    const chooseBtn = screen.getByRole('button', { name: /Choose a CSV file/ });
    const generateBtn = screen.getByRole('button', { name: 'Generate diagram' });

    expect(chooseBtn).toHaveAttribute('type', 'button');
    expect(chooseBtn.className).toContain('focus-visible:ring-2');
    expect(generateBtn).toHaveAttribute('type', 'button');
    expect(generateBtn).toBeDisabled();
    expect(generateBtn.className).toContain('text-gray-600');
    expect(generateBtn.className).not.toContain('text-gray-400');

    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const badFile = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    fireEvent.change(input, { target: { files: [badFile] } });
    expect(screen.getByRole('alert')).toHaveTextContent(/isn't a CSV/i);
  });

  it('exposes accessible names, focus rings, and responsive stacking in PresentationCanvas', () => {
    const board: Board = {
      id: 'b-deck',
      title: 'System Deck',
      description: '',
      mode: 'flow',
      dslText: 'diagram: flow\nA -> B',
      createdAt: '2026-08-01T00:00:00.000Z',
      updatedAt: '2026-08-01T00:00:00.000Z',
      tags: [],
      starred: false,
      schemaVersion: 2,
      presentation: {
        updatedAt: '2026-08-01T00:00:00.000Z',
        items: [{ id: 's1', type: 'shape', content: 'Box', x: 20, y: 20, width: 120, height: 80, style: { shape: 'rectangle' } }],
      },
    };
    render(
      <PresentationCanvas
        board={board}
        currentDiagramImage={null}
        onClose={vi.fn()}
        notify={vi.fn()}
      />,
    );

    for (const name of ['Back', 'Undo', 'Redo', 'Add current diagram', 'Upload image', 'Present deck', 'Export', 'Zoom out', 'Reset zoom to 100%', 'Zoom in']) {
      const btn = screen.getByRole('button', { name });
      expect(btn.className).toContain('focus-visible:ring-2');
    }

    const framesAside = screen.getByLabelText('Frames');
    expect(framesAside.className).toContain('w-full');
    expect(framesAside.className).toContain('md:w-64');
    expect(framesAside.parentElement?.className).toContain('flex-col md:flex-row');
  });

  it('renders crisp SVG glyphs in ShapeLibrary, links aria-controls, and dismisses on Escape', () => {
    useDiagramStore.setState({ diagramMode: 'architecture', dslText: 'diagram: architecture\nservice API {}' });
    render(<ShapeLibrary />);

    const trigger = screen.getByRole('button', { name: 'Shapes' });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).not.toHaveAttribute('aria-controls');

    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(trigger).toHaveAttribute('aria-controls', 'shape-library-menu');
    const menu = document.getElementById('shape-library-menu');
    expect(menu).not.toBeNull();
    const shapeButtons = menu!.querySelectorAll('button');
    expect(shapeButtons.length).toBe(8);
    shapeButtons.forEach(btn => {
      expect(btn.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    });

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(document.getElementById('shape-library-menu')).toBeNull();
  });
});
