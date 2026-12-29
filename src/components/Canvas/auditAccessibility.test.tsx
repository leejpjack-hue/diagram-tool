import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ZoomControls } from './ZoomControls';
import { UndoRedoControls } from '../Editor/UndoRedoControls';
import { ShapeLibrary } from '../Panel/ShapeLibrary';
import { WalkThroughOverlay } from './WalkThroughOverlay';
import { sanitizeGanttExportFilename } from '../Gantt/exportUtils';
import { MAX_DRAWIO_CELLS, importDrawio } from '../../utils/drawioImport';
import { useDiagramStore } from '../../store/diagramStore';

const zoomInMock = vi.fn();
const zoomOutMock = vi.fn();
const fitViewMock = vi.fn();
const getNodesMock = vi.fn(() => [{ id: 'a' }]);
const getZoomMock = vi.fn(() => 1);

vi.mock('@xyflow/react', () => ({
  useReactFlow: () => ({
    zoomIn: zoomInMock,
    zoomOut: zoomOutMock,
    fitView: fitViewMock,
    getNodes: getNodesMock,
    getZoom: getZoomMock,
  }),
  Panel: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

describe('UI & Security Audit remediations (c99875f8)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('exposes accessible names, hidden decorative SVGs, focus rings, and reduced-motion durations in ZoomControls', () => {
    const matchMediaMock = vi.fn().mockReturnValue({ matches: true });
    vi.stubGlobal('matchMedia', matchMediaMock);

    const { container } = render(<ZoomControls />);
    const zoomInBtn = screen.getByRole('button', { name: 'Zoom In' });
    const zoomOutBtn = screen.getByRole('button', { name: 'Zoom Out' });
    const fitBtn = screen.getByRole('button', { name: 'Fit to Screen' });
    const resetBtn = screen.getByRole('button', { name: 'Reset zoom to fit' });

    for (const btn of [zoomInBtn, zoomOutBtn, fitBtn, resetBtn]) {
      expect(btn).toHaveAttribute('type', 'button');
      expect(btn.className).toContain('focus-visible:ring-2');
    }
    container.querySelectorAll('svg').forEach(svg => {
      expect(svg).toHaveAttribute('aria-hidden', 'true');
    });

    fireEvent.click(zoomInBtn);
    fireEvent.click(zoomOutBtn);
    fireEvent.click(fitBtn);

    expect(zoomInMock).toHaveBeenCalledWith({ duration: 0 });
    expect(zoomOutMock).toHaveBeenCalledWith({ duration: 0 });
    expect(fitViewMock).toHaveBeenCalledWith(expect.objectContaining({ duration: 0 }));

    vi.unstubAllGlobals();
  });

  it('gives UndoRedoControls and ShapeLibrary explicit button types, ARIA states, and focus rings', () => {
    useDiagramStore.setState({ diagramMode: 'flow', dslText: 'diagram: flow\nA -> B\n' });
    const { container } = render(
      <>
        <UndoRedoControls />
        <ShapeLibrary />
      </>,
    );

    const undo = screen.getByRole('button', { name: 'Undo' });
    const redo = screen.getByRole('button', { name: 'Redo' });
    const shapes = screen.getByRole('button', { name: 'Shapes' });

    expect(undo).toHaveAttribute('type', 'button');
    expect(redo).toHaveAttribute('type', 'button');
    expect(shapes).toHaveAttribute('type', 'button');
    expect(shapes).toHaveAttribute('aria-expanded', 'false');
    expect(undo.className).toContain('focus-visible:ring-2');
    expect(shapes.className).toContain('focus-visible:ring-2');

    fireEvent.click(shapes);
    expect(shapes).toHaveAttribute('aria-expanded', 'true');

    container.querySelectorAll('svg').forEach(svg => {
      expect(svg).toHaveAttribute('aria-hidden', 'true');
    });
  });

  it('uses WCAG AA contrast for WalkThroughOverlay helper text and focus rings on step exports', () => {
    render(
      <WalkThroughOverlay
        step={1}
        total={3}
        label="Draft reply"
        onPrev={vi.fn()}
        onNext={vi.fn()}
        onExit={vi.fn()}
        onExportStep={vi.fn()}
      />,
    );

    const exportLabel = screen.getByText('Export this step');
    expect(exportLabel.className).toContain('text-slate-600');
    expect(exportLabel.className).not.toContain('text-slate-400');

    const hint = screen.getByText(/Esc to exit/);
    expect(hint.className).toContain('text-slate-600');

    const pngBtn = screen.getByTestId('walk-through-export-png');
    expect(pngBtn.className).toContain('focus-visible:outline-2');
  });

  it('sanitizes Gantt export filenames against path separators and traversal', () => {
    const fixedDate = new Date(2026, 11, 29);
    expect(sanitizeGanttExportFilename('../../secret/Plan: Q4!', fixedDate)).toBe('secret-plan-q4-2026-12-29');
    expect(sanitizeGanttExportFilename('///...', fixedDate)).toBe('gantt-2026-12-29');
  });

  it('hardens draw.io import against prototype-key styles, scripted extra page names, and cell floods', async () => {
    const xml = `<mxfile>
      <diagram name="Main">
        <mxGraphModel>
          <root>
            <mxCell id="0"/>
            <mxCell id="1" parent="0"/>
            <mxCell id="2" value="Step A" style="__proto__=polluted;constructor=bad;rounded=1;whiteSpace=wrap;" vertex="1" parent="1"/>
          </root>
        </mxGraphModel>
      </diagram>
      <diagram name="&lt;script&gt;alert(1)&lt;/script&gt;Backup">
        <mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/></root></mxGraphModel>
      </diagram>
    </mxfile>`;

    const imported = await importDrawio('safe.drawio', xml);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(imported.skipped[0]?.id).toBe('Backup');
    expect(imported.skipped[0]?.reason).not.toContain('<script');

    const floodCells = Array.from({ length: MAX_DRAWIO_CELLS + 2 }, (_, i) =>
      `<mxCell id="c${i}" value="N${i}" vertex="1" parent="1"/>`,
    ).join('');
    const floodXml = `<mxfile><diagram name="Flood"><mxGraphModel><root>${floodCells}</root></mxGraphModel></diagram></mxfile>`;
    await expect(importDrawio('flood.drawio', floodXml)).rejects.toThrow(/too large/i);
  });
});
