import { useEffect, useState, useMemo } from 'react';
import { TEMPLATES, templateMatchesQuery, type DiagramTemplate, type TemplateCategory } from './templates';
import { TemplateThumb } from './TemplateThumb';

interface TemplatePickerProps {
  open: boolean;
  onClose: () => void;
  onPick: (tpl: DiagramTemplate) => void;
}

const CATEGORIES: (TemplateCategory | 'All')[] = ['All', 'Workshop', 'Architecture', 'Flow', 'Sequence', 'Gantt'];

const CATEGORY_BADGE: Record<TemplateCategory, string> = {
  Architecture: 'bg-purple-100 text-purple-700',
  Flow: 'bg-blue-100 text-blue-700',
  Sequence: 'bg-sky-100 text-sky-700',
  Gantt: 'bg-emerald-100 text-emerald-700',
  Workshop: 'bg-amber-100 text-amber-800',
};

export function TemplatePicker({ open, onClose, onPick }: TemplatePickerProps) {
  const [category, setCategory] = useState<TemplateCategory | 'All'>('All');
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    return TEMPLATES.filter(t => {
      if (category !== 'All' && t.category !== category) return false;
      return templateMatchesQuery(t, query);
    });
  }, [category, query]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center overscroll-contain bg-black/50 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="template-picker-title"
        className="bg-white rounded-xl shadow-2xl w-[min(980px,94vw)] max-h-[88vh] flex flex-col overflow-hidden overscroll-contain"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200">
          <div>
            <h2 id="template-picker-title" className="text-lg font-semibold text-gray-900">Template Gallery</h2>
            <p className="text-xs text-gray-600">Start from a professionally designed pattern</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-gray-600 hover:text-gray-900 text-xl leading-none px-2 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            aria-label="Close"
          >
            ×
          </button>
        </div>

        {/* Toolbar */}
        <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 px-4 sm:px-6 py-3 border-b border-gray-100 bg-gray-50">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter templates by category">
            {CATEGORIES.map(c => (
              <button
                key={c}
                type="button"
                aria-pressed={category === c}
                onClick={() => setCategory(c)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                  category === c
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'bg-white text-gray-700 border border-gray-200 hover:bg-gray-100'
                }`}
              >
                {c}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2 flex-1 min-w-0">
            <input
              type="search"
              aria-label="Search templates"
              placeholder="Search templates..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="flex-1 min-w-0 px-3 py-1.5 text-sm border border-gray-200 rounded-md bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            />
            <span className="text-xs text-gray-600 whitespace-nowrap tabular-nums" aria-live="polite">
              {filtered.length} template{filtered.length === 1 ? '' : 's'}
            </span>
          </div>
        </div>

        {/* Grid */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6">
          {filtered.length === 0 ? (
            <div className="text-center text-gray-600 text-sm py-12">No templates match your search.</div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {filtered.map(t => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => { onPick(t); onClose(); }}
                  className="text-left border border-gray-200 rounded-xl p-3 hover:border-indigo-400 hover:shadow-lg hover:-translate-y-0.5 transition-[border-color,box-shadow,transform] duration-200 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 bg-white group"
                >
                  <TemplateThumb template={t} />
                  <div className="flex items-center gap-2 mt-3 mb-1.5">
                    <span className={`text-[10px] font-semibold uppercase tracking-wide px-2 py-0.5 rounded ${CATEGORY_BADGE[t.category]}`}>
                      {t.category}
                    </span>
                    {t.tags.slice(0, 2).map(tag => (
                      <span key={tag} className="text-[10px] text-gray-700 bg-gray-100 px-1.5 py-0.5 rounded">
                        {tag}
                      </span>
                    ))}
                  </div>
                  <div className="font-semibold text-gray-900 text-sm mb-1 group-hover:text-indigo-600">
                    {t.name}
                  </div>
                  <div className="text-xs text-gray-600 leading-relaxed line-clamp-2">
                    {t.description}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
