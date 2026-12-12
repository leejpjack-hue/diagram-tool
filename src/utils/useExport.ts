import { toPng, toJpeg, toSvg } from 'html-to-image';
import { useDiagramStore } from '../store/diagramStore';
import { useGanttStore } from '../components/Gantt/ganttStore';
import type { DiagramNode } from '../store/types';
import { buildBoardDocument, EXPORT_WATERMARK, showStepNumbersForStorage } from './boardFormat';
import type { BoardMode } from './boardManager';
import { ICON_STYLES, iconStyleForStorage } from '../components/Canvas/iconStyles';
import { captionFontEmbedCss } from '../walk-mp4/captionFontCss';
import { captureWalkFrames } from '../walk-mp4/captureWalkFrames';
import { canvasesFromShots, encodeCanvasesToMp4 } from '../walk-mp4/encodeWalkMp4';

/** Local download name. A walk step is appended only while step-through is on. */
export function exportFileName(
  title: string,
  mode: string,
  format: string,
  walkStep: number | null,
  date: string,
): string {
  const cleanTitle = (title || 'diagram').toLowerCase().replace(/[^a-z0-9]/g, '-');
  const stepPart = walkStep === null ? '' : `-step-${walkStep + 1}`;
  return `${cleanTitle}-${mode}${stepPart}-${date}.${format}`;
}

let walkMp4Busy = false;

/** Editor chrome that must not appear in a PNG, SVG, JPEG, or PDF export. */
export function isExportChrome(node: unknown, keepWalkCaption = false): boolean {
  if (!node || typeof node !== 'object') return false;
  const classList = (node as { classList?: { contains?: (token: string) => boolean } }).classList;
  if (!classList || typeof classList.contains !== 'function') return false;
  if (classList.contains('walk-export-hide')) return true;
  if (classList.contains('react-flow__controls')) return true;
  if (classList.contains('react-flow__minimap')) return true;
  if (classList.contains('react-flow__attribution')) return true;
  if (!keepWalkCaption && classList.contains('walk-through-chrome')) return true;
  return false;
}

/** Local walk movie. The step number stays out of the name; the file is the whole walk. */
export function exportWalkFileName(title: string, mode: string, date: string): string {
  const cleanTitle = (title || 'diagram').toLowerCase().replace(/[^a-z0-9]/g, '-');
  return `${cleanTitle}-${mode}-walk-${date}.mp4`;
}

export const useExport = () => {
  const { parsedDiagram, diagramMode, iconStyle } = useDiagramStore();
  // Clean architecture keeps today's export fill. Other architecture styles,
  // and every Flow style, paint the style canvas (Blueprint is the navy grid).
  const exportBackground = diagramMode === 'flow'
    || ((diagramMode === 'architecture' || diagramMode === 'sequence') && iconStyle !== 'clean')
    ? ICON_STYLES[iconStyle].canvas
    : null;

  const getFileName = (format: string) => {
    const title = parsedDiagram?.title || 'diagram';
    const date = new Date().toISOString().split('T')[0];
    return exportFileName(title, diagramMode, format, useDiagramStore.getState().walkThroughStep, date);
  };

  const walkChrome = () => document.querySelectorAll<HTMLElement>('.walk-through-chrome');

  const hideControls = (keepWalkCaption = false) => {
    const minimap = document.querySelector('.react-flow__minimap') as HTMLElement;
    const controls = document.querySelector('.react-flow__controls') as HTMLElement;
    const attribution = document.querySelector('.react-flow__attribution') as HTMLElement;
    
    if (minimap) minimap.style.display = 'none';
    if (controls) controls.style.display = 'none';
    if (attribution) attribution.style.display = 'none';
    // Zoom and other editor chrome leave every export. A walk movie still
    // keeps the caption; a still hides the whole step-through chrome.
    document.querySelectorAll<HTMLElement>('.walk-export-hide').forEach(el => {
      el.style.display = 'none';
    });
    if (keepWalkCaption) {
      document.querySelectorAll<HTMLElement>('.walk-through-controls').forEach(el => {
        el.style.display = 'none';
      });
    } else {
      walkChrome().forEach(el => { el.style.display = 'none'; });
    }
  };

  const showControls = () => {
    const minimap = document.querySelector('.react-flow__minimap') as HTMLElement;
    const controls = document.querySelector('.react-flow__controls') as HTMLElement;
    const attribution = document.querySelector('.react-flow__attribution') as HTMLElement;
    
    if (minimap) minimap.style.display = 'block';
    if (controls) controls.style.display = 'flex';
    if (attribution) attribution.style.display = 'block';
    walkChrome().forEach(el => { el.style.display = ''; });
    document.querySelectorAll<HTMLElement>('.walk-through-controls, .walk-export-hide').forEach(el => {
      el.style.display = '';
    });
  };

  const getCanvas = () =>
    document.querySelector(
      diagramMode === 'sequence' ? '.sequence-canvas svg' : '.react-flow',
    ) as HTMLElement | null;

  // Render the canvas to a raster data URL, hiding the editor-only overlays
  // (minimap / controls / attribution) for the duration of the capture.
  const captureCanvas = async (
    encoder: typeof toPng | typeof toJpeg,
    pixelRatio: number,
    backgroundColor: string,
    options?: { keepWalkCaption?: boolean; fontEmbedCSS?: string },
  ): Promise<string | null> => {
    const canvas = getCanvas();
    if (!canvas) {
      console.error('Canvas not found');
      return null;
    }

    try {
      hideControls(options?.keepWalkCaption === true);
      // Wait a bit for DOM to update
      await new Promise(resolve => setTimeout(resolve, 100));
      // skipFonts: html-to-image otherwise scans every document stylesheet to
      // inline @font-face rules, which throws SecurityError/SyntaxError on
      // cross-origin sheets (Google Fonts, the Monaco CDN CSS) and spams the
      // console. The canvas fonts (Inter) are already loaded in the page, so
      // foreignObject rasterization still renders them correctly. Walk MP4
      // passes fontEmbedCSS for the local Japanese subset only.
      return await encoder(canvas, {
        backgroundColor,
        pixelRatio,
        quality: 0.95,
        skipFonts: true,
        filter: node => !isExportChrome(node, options?.keepWalkCaption === true),
        ...(options?.fontEmbedCSS ? { fontEmbedCSS: options.fontEmbedCSS } : {}),
      });
    } finally {
      showControls();
    }
  };

  const triggerDownload = (href: string, filename: string) => {
    const link = document.createElement('a');
    link.download = filename;
    link.href = href;
    link.click();
  };

  const exportPNG = async (quality = 3) => {
    try {
      const dataUrl = await captureCanvas(toPng, quality, exportBackground ?? '#FDFDFD');
      if (dataUrl) triggerDownload(assertUnwatermarked(dataUrl), getFileName('png'));
    } catch (error) {
      console.error('Export failed:', error);
    }
  };

  const exportSVG = async () => {
    try {
      const dataUrl = await captureCanvas(toSvg, 1, exportBackground ?? '#FDFDFD');
      if (dataUrl) triggerDownload(assertUnwatermarked(dataUrl), getFileName('svg'));
    } catch (error) {
      console.error('Export failed:', error);
    }
  };

  const exportJPG = async (quality = 3) => {
    try {
      // JPEG has no alpha channel, so a solid background is required.
      const dataUrl = await captureCanvas(toJpeg, quality, exportBackground ?? '#FFFFFF');
      if (dataUrl) triggerDownload(dataUrl, getFileName('jpg'));
    } catch (error) {
      console.error('Export failed:', error);
    }
  };

  const exportPDF = async (quality = 3) => {
    const canvas = getCanvas();
    if (!canvas) {
      console.error('Canvas not found');
      return;
    }

    try {
      const dataUrl = await captureCanvas(toPng, quality, exportBackground ?? '#FFFFFF');
      if (!dataUrl) return;

      // Size the PDF page to the canvas (in CSS px → pt) and embed the
      // high-resolution capture at full page size so it stays crisp.
      // Sequence capture targets an <svg>, which has no HTMLElement offset box,
      // so fall through to the rendered box and the width/height attributes.
      const pageWidth = positiveLength(
        canvas.offsetWidth,
        canvas.getBoundingClientRect().width,
        canvas.scrollWidth,
        Number(canvas.getAttribute('width')),
      );
      const pageHeight = positiveLength(
        canvas.offsetHeight,
        canvas.getBoundingClientRect().height,
        canvas.scrollHeight,
        Number(canvas.getAttribute('height')),
      );

      const { default: jsPDF } = await import('jspdf');
      const pdf = new jsPDF({
        orientation: pageWidth >= pageHeight ? 'landscape' : 'portrait',
        unit: 'pt',
        format: [pageWidth, pageHeight],
      });
      pdf.addImage(assertUnwatermarked(dataUrl), 'PNG', 0, 0, pageWidth, pageHeight);
      pdf.save(getFileName('pdf'));
    } catch (error) {
      console.error('Export failed:', error);
    }
  };

  const exportJSON = () => {
    const { dslText, iconStyle: liveStyle, showStepNumbers, skillAuthored } = useDiagramStore.getState();
    const mode = (diagramMode === 'c4' ? 'architecture' : diagramMode) as BoardMode;
    if (!dslText.trim() && diagramMode !== 'gantt') return;
    const title = parsedDiagram?.title || 'diagram';
    const json = JSON.stringify(buildBoardDocument({
      title,
      mode,
      dslText,
      ...((mode === 'flow' || mode === 'architecture' || mode === 'sequence') && iconStyleForStorage(liveStyle)
        ? { iconStyle: iconStyleForStorage(liveStyle) }
        : {}),
      ...(showStepNumbersForStorage(showStepNumbers) ? { showStepNumbers: true } : {}),
      ...(skillAuthored ? { skillAuthored: true as const } : {}),
    }), null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);

    const link = document.createElement('a');
    link.download = getFileName('json');
    link.href = url;
    link.click();

    URL.revokeObjectURL(url);
  };

  const csvEscape = (value: unknown): string => {
    if (value === null || value === undefined) return '';
    const s = String(value);
    if (/[",\n\r]/.test(s)) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };

  const downloadCSV = (rows: string[][], filenameExt: string) => {
    const csv = '\uFEFF' + rows.map(r => r.map(csvEscape).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);

    const link = document.createElement('a');
    link.download = getFileName(filenameExt);
    link.href = url;
    link.click();

    URL.revokeObjectURL(url);
  };

  const exportCSV = () => {
    if (diagramMode === 'gantt') {
      const { tasks, dependencies } = useGanttStore.getState();
      const depsByTask = new Map<string, string[]>();
      dependencies.forEach(d => {
        const list = depsByTask.get(d.successorId) || [];
        list.push(d.predecessorId);
        depsByTask.set(d.successorId, list);
      });

      const fmtDate = (d: Date) => {
        const dt = d instanceof Date ? d : new Date(d);
        const y = dt.getFullYear();
        const m = String(dt.getMonth() + 1).padStart(2, '0');
        const day = String(dt.getDate()).padStart(2, '0');
        return `${y}-${m}-${day}`;
      };

      const rows: string[][] = [
        ['id', 'name', 'start', 'end', 'progress', 'assignee', 'color', 'milestone', 'depends'],
        ...tasks.map(t => {
          const depIds = depsByTask.get(t.id) || [];
          const depNames = depIds
            .map(id => tasks.find(x => x.id === id)?.name ?? id)
            .join(';');
          return [
            t.id,
            t.name,
            fmtDate(t.startDate),
            fmtDate(t.endDate),
            String(t.progress ?? 0),
            t.assignee ?? '',
            t.color ?? '',
            t.milestone ? 'true' : 'false',
            depNames,
          ];
        }),
      ];
      downloadCSV(rows, 'csv');
      return;
    }

    if (!parsedDiagram) {
      console.warn('No diagram to export');
      return;
    }

    const nodeById = new Map(parsedDiagram.nodes.map(n => [n.id, n]));

    const protocolOf = (node?: DiagramNode): string => {
      if (!node) return '';
      if (node.type === 'database') return node.properties?.type || 'database';
      if (node.type === 'queue') return node.properties?.type || 'queue';
      if (node.type === 'service') return node.properties?.tech || 'http';
      return node.type || '';
    };

    const rows: string[][] = [
      ['source_service', 'target_service', 'protocol', 'operation', 'details'],
    ];

    if (parsedDiagram.edges && parsedDiagram.edges.length > 0) {
      parsedDiagram.edges.forEach(edge => {
        const fromNode = nodeById.get(edge.from);
        const toNode = nodeById.get(edge.to);
        rows.push([
          fromNode?.name ?? edge.from,
          toNode?.name ?? edge.to,
          protocolOf(toNode),
          edge.label ?? '',
          '',
        ]);
      });
    } else {
      parsedDiagram.nodes.forEach(node => {
        if (node.type === 'service' && Array.isArray(node.connections)) {
          node.connections.forEach((targetId: string) => {
            const toNode = nodeById.get(targetId);
            rows.push([
              node.name,
              toNode?.name ?? targetId,
              protocolOf(toNode),
              '',
              '',
            ]);
          });
        }
      });
    }

    downloadCSV(rows, 'csv');
  };

  const exportWalkMp4 = async (): Promise<boolean> => {
    if (walkMp4Busy) return false;
    walkMp4Busy = true;
    try {
      const fontEmbedCSS = await captionFontEmbedCss();
      const shots = await captureWalkFrames(() => captureCanvas(
        toPng,
        2,
        exportBackground ?? '#FDFDFD',
        { keepWalkCaption: true, fontEmbedCSS },
      ));
      const bytes = await encodeCanvasesToMp4(await canvasesFromShots(shots));
      const url = URL.createObjectURL(new Blob([bytes], { type: 'video/mp4' }));
      const { parsedDiagram: liveDiagram, diagramMode: liveMode } = useDiagramStore.getState();
      const date = new Date().toISOString().split('T')[0];
      triggerDownload(url, exportWalkFileName(liveDiagram?.title || 'diagram', liveMode, date));
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
      return true;
    } catch (error) {
      console.error('Export failed:', error);
      throw error instanceof Error ? error : new Error('Export failed. Please try again.');
    } finally {
      walkMp4Busy = false;
    }
  };

  return {
    exportPNG,
    exportJPG,
    exportSVG,
    exportPDF,
    exportJSON,
    exportCSV,
    exportWalkMp4,
  };
};

function assertUnwatermarked(payload: string): string {
  if (EXPORT_WATERMARK) throw new Error('Export watermark is not allowed on the free path.');
  return payload;
}

function positiveLength(...candidates: number[]): number {
  for (const value of candidates) {
    if (Number.isFinite(value) && value > 0) return Math.round(value);
  }
  return 1;
}
