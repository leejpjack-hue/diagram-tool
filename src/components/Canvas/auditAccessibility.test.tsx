import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ZoomControls } from './ZoomControls';
import { UndoRedoControls } from '../Editor/UndoRedoControls';
import { ShapeLibrary } from '../Panel/ShapeLibrary';
import { WalkThroughOverlay } from './WalkThroughOverlay';
import { ColorLegend, FlowStyleLegend } from './ColorLegend';
import { exportGanttChart, sanitizeGanttExportFilename } from '../Gantt/exportUtils';
import { MAX_DRAWIO_CELLS, importDrawio } from '../../utils/drawioImport';
import { useExport } from '../../utils/useExport';
import { useDiagramStore } from '../../store/diagramStore';

const zoomInMock = vi.fn();
const zoomOutMock = vi.fn();
const fitViewMock = vi.fn();
const getNodesMock = vi.fn(() => [{ id: 'a' }]);
const getZoomMock = vi.fn(() => 1);
const toPngMock = vi.fn<(...args: unknown[]) => Promise<string>>(async () => 'data:image/png;base64,iVBORw0KGgo=');
const html2canvasMock = vi.fn<(...args: unknown[]) => Promise<HTMLCanvasElement>>();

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

vi.mock('html-to-image', () => ({
  toPng: (...args: unknown[]) => toPngMock(...args),
  toJpeg: vi.fn(),
  toSvg: vi.fn(),
}));

vi.mock('html2canvas', () => ({
  default: (...args: unknown[]) => html2canvasMock(...args),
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

  it('gives UndoRedoControls and ShapeLibrary explicit button types, compatible ARIA names, and focus rings', () => {
    useDiagramStore.setState({ diagramMode: 'flow', dslText: 'diagram: flow\nA -> B\n' });
    const { container } = render(
      <>
        <UndoRedoControls />
        <ShapeLibrary />
      </>,
    );

    const undo = screen.getByRole('button', { name: 'Undo (Ctrl+Z)' });
    const redo = screen.getByRole('button', { name: 'Redo (Ctrl+Shift+Z)' });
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

  it('offsets Flow and Architecture legends below Shapes on narrow phones without affecting desktop', () => {
    useDiagramStore.setState({
      diagramMode: 'flow',
      iconStyle: 'clean',
      parsedDiagram: {
        mode: 'flow',
        title: 'Test',
        nodes: [{ id: 'a', name: 'Step A', type: 'flow', properties: {} }],
        edges: [],
        groups: [],
      },
    });
    const { unmount } = render(<FlowStyleLegend />);
    expect(screen.getByTestId('flow-style-legend').className).toContain('top-14 sm:top-3');
    unmount();

    useDiagramStore.setState({
      diagramMode: 'architecture',
      parsedDiagram: {
        mode: 'architecture',
        title: 'Arch',
        nodes: [{ id: 's1', name: 'API', type: 'service', properties: {}, connections: [] }],
        edges: [],
        groups: [],
      },
    });
    render(<ColorLegend />);
    expect(screen.getByTestId('architecture-legend').className).toContain('top-14 sm:top-4');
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

  it('restores empty inline display styles after export so hidden mobile MiniMap stays CSS-controlled', async () => {
    useDiagramStore.setState({
      diagramMode: 'flow',
      iconStyle: 'clean',
      parsedDiagram: { mode: 'flow', title: 'Demo', nodes: [], edges: [], groups: [] },
    });

    const canvas = document.createElement('div');
    canvas.className = 'react-flow';
    const minimap = document.createElement('div');
    minimap.className = 'react-flow__minimap hidden sm:block';
    const controls = document.createElement('div');
    controls.className = 'react-flow__controls';
    const attr = document.createElement('div');
    attr.className = 'react-flow__attribution';
    canvas.append(minimap, controls, attr);
    document.body.appendChild(canvas);

    let exporter: ReturnType<typeof useExport> | null = null;
    function Harness() {
      exporter = useExport();
      return null;
    }
    const { unmount } = render(<Harness />);
    await exporter!.exportPNG(1);

    expect(minimap.style.display).toBe('');
    expect(controls.style.display).toBe('');
    expect(attr.style.display).toBe('');

    unmount();
    canvas.remove();
  });

  it('sanitizes Gantt export filenames and removes offscreen container when html2canvas throws', async () => {
    const fixedDate = new Date(2026, 11, 29);
    expect(sanitizeGanttExportFilename('../../secret/Plan: Q4!', fixedDate)).toBe('secret-plan-q4-2026-12-29');
    expect(sanitizeGanttExportFilename('///...', fixedDate)).toBe('gantt-2026-12-29');

    html2canvasMock.mockRejectedValueOnce(new Error('canvas render failed'));
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {});
    const host = document.createElement('div');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', '400');
    svg.setAttribute('height', '200');
    host.appendChild(svg);
    document.body.appendChild(host);

    const childrenBefore = document.body.children.length;
    await exportGanttChart(host, { format: 'png' } as Parameters<typeof exportGanttChart>[1], 'Plan');
    expect(document.body.children.length).toBe(childrenBefore);

    host.remove();
    errorSpy.mockRestore();
    alertSpy.mockRestore();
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
