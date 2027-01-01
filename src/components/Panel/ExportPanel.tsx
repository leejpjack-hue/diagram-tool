import { useMemo, useState } from 'react';
import { flowStepList } from '../../parser/flowToPlainSteps';
import { useDiagramStore } from '../../store/diagramStore';

type ExportFormat = 'png' | 'svg' | 'jpg' | 'pdf' | 'json' | 'csv';

interface ExportPanelProps {
  onExport: (format: ExportFormat, quality?: number) => void;
  onExportWalk: () => void;
}

const RASTER_FORMATS: ExportFormat[] = ['png', 'jpg', 'pdf'];

export function ExportPanel({ onExport, onExportWalk }: ExportPanelProps) {
  const [selectedFormat, setSelectedFormat] = useState<ExportFormat>('png');
  const [quality, setQuality] = useState(3);
  const diagramMode = useDiagramStore(s => s.diagramMode);
  const parsedDiagram = useDiagramStore(s => s.parsedDiagram);
  const walkAvailable = useMemo(() => {
    if (diagramMode !== 'flow' || !parsedDiagram) return false;
    try {
      return flowStepList(parsedDiagram).length > 0;
    } catch {
      return false;
    }
  }, [diagramMode, parsedDiagram]);

  const handleExport = () => {
    onExport(selectedFormat, quality);
  };

  return (
    <div className="side-panel">
      {/* Header */}
      <div className="panel-header">
        <h2 className="panel-title">📤 Export</h2>
      </div>

      {/* Body */}
      <div className="panel-content">
        {/* Format Selection */}
        <div className="property-group">
          <div id="export-format-label" className="property-label">
            Format
          </div>
          <div role="group" aria-labelledby="export-format-label" className="space-y-2">
            <button
              type="button"
              aria-pressed={selectedFormat === 'png'}
              onClick={() => setSelectedFormat('png')}
              className={`w-full p-3 rounded-lg border-2 text-left transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 flex items-center gap-3 ${
                selectedFormat === 'png'
                  ? 'border-indigo-600 bg-blue-50'
                  : 'border-gray-300 hover:border-indigo-400'
              }`}
            >
              <span aria-hidden="true" className="text-2xl">🖼️</span>
              <div>
                <div className="font-bold text-gray-900">PNG</div>
                <div className="text-xs text-gray-600">Crisp image for docs and wikis</div>
              </div>
              {selectedFormat === 'png' && (
                <span aria-hidden="true" className="ml-auto font-bold text-indigo-600">✓</span>
              )}
            </button>

            <button
              type="button"
              aria-pressed={selectedFormat === 'svg'}
              onClick={() => setSelectedFormat('svg')}
              className={`w-full p-3 rounded-lg border-2 text-left transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 flex items-center gap-3 ${
                selectedFormat === 'svg'
                  ? 'border-indigo-500 bg-indigo-50'
                  : 'border-gray-300 hover:border-indigo-300'
              }`}
            >
              <span aria-hidden="true" className="text-2xl">📐</span>
              <div>
                <div className="font-bold text-gray-900">SVG</div>
                <div className="text-xs text-gray-600">Vector, free and portable</div>
              </div>
              {selectedFormat === 'svg' && (
                <span aria-hidden="true" className="ml-auto font-bold text-indigo-600">✓</span>
              )}
            </button>

            <button
              type="button"
              aria-pressed={selectedFormat === 'jpg'}
              onClick={() => setSelectedFormat('jpg')}
              className={`w-full p-3 rounded-lg border-2 text-left transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 flex items-center gap-3 ${
                selectedFormat === 'jpg'
                  ? 'border-rose-500 bg-rose-50'
                  : 'border-gray-300 hover:border-rose-300'
              }`}
            >
              <span aria-hidden="true" className="text-2xl">📷</span>
              <div>
                <div className="font-bold text-gray-900">JPG</div>
                <div className="text-xs text-gray-600">Smaller file for quick sharing</div>
              </div>
              {selectedFormat === 'jpg' && (
                <span aria-hidden="true" className="ml-auto font-bold text-rose-600">✓</span>
              )}
            </button>

            <button
              type="button"
              aria-pressed={selectedFormat === 'pdf'}
              onClick={() => setSelectedFormat('pdf')}
              className={`w-full p-3 rounded-lg border-2 text-left transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 flex items-center gap-3 ${
                selectedFormat === 'pdf'
                  ? 'border-purple-500 bg-purple-50'
                  : 'border-gray-300 hover:border-purple-300'
              }`}
            >
              <span aria-hidden="true" className="text-2xl">📄</span>
              <div>
                <div className="font-bold text-gray-900">PDF</div>
                <div className="text-xs text-gray-600">Print-ready document</div>
              </div>
              {selectedFormat === 'pdf' && (
                <span aria-hidden="true" className="ml-auto font-bold text-purple-600">✓</span>
              )}
            </button>

            <button
              type="button"
              aria-pressed={selectedFormat === 'json'}
              onClick={() => setSelectedFormat('json')}
              className={`w-full p-3 rounded-lg border-2 text-left transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 flex items-center gap-3 ${
                selectedFormat === 'json'
                  ? 'border-emerald-600 bg-green-50'
                  : 'border-gray-300 hover:border-emerald-400'
              }`}
            >
              <span aria-hidden="true" className="text-2xl">📄</span>
              <div>
                <div className="font-bold text-gray-900">JSON</div>
                <div className="text-xs text-gray-600">Structured data for tools</div>
              </div>
              {selectedFormat === 'json' && (
                <span aria-hidden="true" className="ml-auto font-bold text-emerald-600">✓</span>
              )}
            </button>

            <button
              type="button"
              aria-pressed={selectedFormat === 'csv'}
              onClick={() => setSelectedFormat('csv')}
              className={`w-full p-3 rounded-lg border-2 text-left transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 flex items-center gap-3 ${
                selectedFormat === 'csv'
                  ? 'border-amber-500 bg-amber-50'
                  : 'border-gray-300 hover:border-amber-300'
              }`}
            >
              <span aria-hidden="true" className="text-2xl">📊</span>
              <div>
                <div className="font-bold text-gray-900">CSV</div>
                <div className="text-xs text-gray-600">Open in Excel or Sheets</div>
              </div>
              {selectedFormat === 'csv' && (
                <span aria-hidden="true" className="ml-auto font-bold text-amber-600">✓</span>
              )}
            </button>
          </div>
        </div>

        {/* Quality Settings (raster formats) */}
        {RASTER_FORMATS.includes(selectedFormat) && (
          <div className="property-group">
            <label htmlFor="export-image-resolution" className="property-label">
              Image resolution
            </label>
            <select
              id="export-image-resolution"
              value={quality}
              onChange={(e) => setQuality(Number(e.target.value))}
              className="input"
            >
              <option value={1}>1× — Standard</option>
              <option value={2}>2× — High quality</option>
              <option value={3}>3× — Presentation (recommended)</option>
              <option value={4}>4× — Print</option>
            </select>
          </div>
        )}

        <button
          type="button"
          data-testid="export-walk-mp4"
          aria-label="Export walk as MP4"
          disabled={!walkAvailable}
          title={walkAvailable ? 'Download a walk movie on this device' : 'Export walk as MP4 works on Flow boards.'}
          onClick={onExportWalk}
          className="w-full rounded-lg border-2 border-indigo-200 bg-indigo-50 px-3 py-3 text-left font-bold text-indigo-800 hover:border-indigo-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:cursor-not-allowed disabled:opacity-40"
        >
          Export walk as MP4
          <span className="mt-0.5 block text-xs font-normal text-indigo-700">
            Steps the walk in order and downloads an MP4 on this device. Japanese captions play when the board matches the Saturday script.
          </span>
        </button>

        {/* Export Button */}
        <button
          type="button"
          onClick={handleExport}
          className="w-full py-3 bg-gradient-to-br from-blue-500 to-purple-600 text-white rounded-lg font-bold hover:shadow-lg hover:-translate-y-0.5 transition-[transform,box-shadow] duration-200 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2"
        >
          Download {selectedFormat.toUpperCase()}
        </button>

        <p data-testid="export-portable-copy" className="mt-4 text-xs leading-5 text-gray-600">
          This format is portable and free. SVG, PNG at 1×–4× (including 2×), PDF, and JSON backup
          download on this device with no account and no watermark.
        </p>
      </div>
    </div>
  );
}
