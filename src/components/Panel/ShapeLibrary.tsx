import { useEffect, useState } from 'react';
import { useDiagramStore } from '../../store/diagramStore';
import { parseDiagram } from '../../parser/parser';

// Shape library: a collapsible palette floating over the canvas. Clicking a
// shape appends a ready-made DSL block (the source of truth) and re-parses,
// so the new node appears on the canvas and in the editor at once.

type ShapeGlyphKind =
  | 'service' | 'api' | 'database' | 'queue' | 'cloud' | 'class' | 'card' | 'note'
  | 'process' | 'decision' | 'data' | 'document' | 'input' | 'start' | 'end' | 'xor' | 'and' | 'subprocess';

interface ShapeDef {
  label: string;
  glyph: ShapeGlyphKind;
  accent: string;
  // Builds the DSL block for a fresh node with the given unique name.
  dsl: (name: string) => string;
}

function ShapeGlyph({ kind }: { kind: ShapeGlyphKind }) {
  const paths: Record<ShapeGlyphKind, React.ReactNode> = {
    service: <><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1 7 17M17 7l2.1-2.1" /></>,
    api: <path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z" />,
    database: <><ellipse cx="12" cy="5.5" rx="7.5" ry="2.5" /><path d="M4.5 5.5v13c0 1.4 3.4 2.5 7.5 2.5s7.5-1.1 7.5-2.5v-13M4.5 12c0 1.4 3.4 2.5 7.5 2.5s7.5-1.1 7.5-2.5" /></>,
    queue: <><rect x="3" y="6" width="18" height="12" rx="2" /><path d="m4 7 8 6 8-6" /></>,
    cloud: <path d="M7 18h10.5a4 4 0 0 0 .8-7.9A5.5 5.5 0 0 0 7.6 8.6 4.5 4.5 0 0 0 7 18Z" />,
    class: <><rect x="4" y="3.5" width="16" height="17" rx="2" /><path d="M4 9h16M4 14.5h16" /></>,
    card: <><rect x="3.5" y="5" width="17" height="14" rx="2.5" /><path d="M7.5 10h9M7.5 14h5" /></>,
    note: <><path d="M5 3.5h14v11.5l-5 5.5H5V3.5Z" /><path d="M14 15v5.5M14 15h5" /></>,
    process: <rect x="3.5" y="6.5" width="17" height="11" rx="2" />,
    decision: <path d="M12 3.5 20.5 12 12 20.5 3.5 12 12 3.5Z" />,
    data: <path d="M6.5 6.5h14l-3 11h-14l3-11Z" />,
    document: <path d="M5 4h14v13c-3.5-2-7 2-14 0V4Z" />,
    input: <path d="M4 9.5 20 6v12H4V9.5Z" />,
    start: <circle cx="12" cy="12" r="7.5" />,
    end: <><circle cx="12" cy="12" r="7.5" /><circle cx="12" cy="12" r="3.5" fill="currentColor" stroke="none" /></>,
    xor: <path d="M6.5 6.5 17.5 17.5M17.5 6.5 6.5 17.5" />,
    and: <path d="M12 5.5v13M5.5 12h13" />,
    subprocess: <><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M12 8.5v7M8.5 12h7" /></>,
  };
  return (
    <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      {paths[kind]}
    </svg>
  );
}

const ARCHITECTURE_SHAPES: ShapeDef[] = [
  { label: 'Service', glyph: 'service', accent: '#7c3aed', dsl: n => `service ${n} {\n  type: microservice\n  tech: "Edit me"\n}` },
  { label: 'API', glyph: 'api', accent: '#2563eb', dsl: n => `service ${n} {\n  type: api\n  tech: "Edit me"\n}` },
  { label: 'Database', glyph: 'database', accent: '#be185d', dsl: n => `database ${n} {\n  type: postgresql\n}` },
  { label: 'Queue', glyph: 'queue', accent: '#047857', dsl: n => `queue ${n} {\n  type: kafka\n}` },
  { label: 'Cloud', glyph: 'cloud', accent: '#b45309', dsl: n => `cloud ${n} {\n  provider: aws\n  kind: lambda\n}` },
  { label: 'Class', glyph: 'class', accent: '#0f766e', dsl: n => `class ${n} {\n  attributes: id: int\n  methods: run(): void\n}` },
  { label: 'Card', glyph: 'card', accent: '#4f46e5', dsl: n => `service ${n} {\n  icon: "✨"\n  color: "#6366f1"\n  tech: "Edit me"\n}` },
  // Sticky-note annotation — call out a risk, decision, or piece of context.
  { label: 'Note', glyph: 'note', accent: '#b45309', dsl: n => `note "${n.replace(/^NewNote/, 'Add a note…')}" {\n  color: "#fbbf24"\n}` },
];

const FLOW_SHAPES: ShapeDef[] = [
  { label: 'Process', glyph: 'process', accent: '#2563eb', dsl: n => `node ${n} {\n  label: ${n}\n}` },
  { label: 'Decision', glyph: 'decision', accent: '#b45309', dsl: n => `node ${n} {\n  type: decision\n  label: ${n}?\n}` },
  { label: 'Data', glyph: 'data', accent: '#2563eb', dsl: n => `node ${n} {\n  type: data\n  label: ${n}\n}` },
  { label: 'Document', glyph: 'document', accent: '#2563eb', dsl: n => `node ${n} {\n  type: document\n  label: ${n}\n}` },
  { label: 'Manual input', glyph: 'input', accent: '#2563eb', dsl: n => `node ${n} {\n  type: manualinput\n  label: ${n}\n}` },
  { label: 'Start event', glyph: 'start', accent: '#047857', dsl: n => `node ${n} {\n  type: eventstart\n  label: ${n}\n}` },
  { label: 'End event', glyph: 'end', accent: '#b91c1c', dsl: n => `node ${n} {\n  type: eventend\n  label: ${n}\n}` },
  { label: 'XOR gateway', glyph: 'xor', accent: '#b45309', dsl: n => `node ${n} {\n  type: gatewayexclusive\n  label: ${n}?\n}` },
  { label: 'AND gateway', glyph: 'and', accent: '#b45309', dsl: n => `node ${n} {\n  type: gatewayparallel\n  label: ${n}\n}` },
  { label: 'Subprocess', glyph: 'subprocess', accent: '#7c3aed', dsl: n => `node ${n} {\n  type: subprocesscollapsed\n  label: ${n}\n}` },
];

// Find a name like Step2 that doesn't appear in the DSL yet.
function uniqueName(dsl: string, base: string): string {
  const clean = base.replace(/[^A-Za-z0-9]/g, '');
  if (!new RegExp(`\\b${clean}\\b`).test(dsl)) return clean;
  for (let i = 2; i < 100; i++) {
    if (!new RegExp(`\\b${clean}${i}\\b`).test(dsl)) return `${clean}${i}`;
  }
  return `${clean}${Date.now() % 1000}`;
}

export function ShapeLibrary() {
  const { dslText, setDslText, setParsedDiagram, diagramMode } = useDiagramStore();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  if (diagramMode === 'gantt') return null;
  const shapes = diagramMode === 'flow' ? FLOW_SHAPES : ARCHITECTURE_SHAPES;

  const insert = (shape: ShapeDef) => {
    const name = uniqueName(dslText, `New${shape.label}`);
    const next = `${dslText.replace(/\s+$/, '')}\n\n${shape.dsl(name)}\n`;
    setDslText(next);
    try {
      setParsedDiagram(parseDiagram(next));
    } catch (err) {
      console.error('Shape insert parse error:', err);
    }
  };

  return (
    <div className="absolute top-4 left-4 z-20" data-testid="shape-library">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? 'shape-library-menu' : undefined}
        onClick={() => setOpen(o => !o)}
        className="bg-white/95 backdrop-blur-md rounded-lg shadow-md border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:text-indigo-600 transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 flex items-center gap-1.5"
        title={open ? 'Hide the shape library' : 'Add shapes to the canvas'}
      >
        <svg aria-hidden="true" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
          <rect x="3" y="3" width="7" height="7" rx="1.5" />
          <circle cx="17.5" cy="6.5" r="3.5" />
          <path d="M17.5 13.5 L21 20 H14 Z" strokeLinejoin="round" />
          <rect x="3" y="14" width="7" height="7" rx="3.5" />
        </svg>
        Shapes
      </button>

      {open && (
        <div id="shape-library-menu" className="mt-2 bg-white/95 backdrop-blur-md rounded-lg shadow-lg border border-slate-200 p-2 w-44">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-600 px-1 pb-1.5">
            Click to add
          </div>
          <div className="grid grid-cols-2 gap-1">
            {shapes.map(s => (
              <button
                key={s.label}
                type="button"
                onClick={() => insert(s)}
                className="flex flex-col items-center gap-1 rounded-md border border-slate-100 hover:border-indigo-300 hover:bg-indigo-50/60 transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 px-1.5 py-2"
                title={`Add a ${s.label.toLowerCase()} to the diagram`}
              >
                <span
                  aria-hidden="true"
                  className="w-7 h-7 rounded-md flex items-center justify-center text-white"
                  style={{ background: s.accent }}
                >
                  <ShapeGlyph kind={s.glyph} />
                </span>
                <span className="text-[10px] font-medium text-slate-700 leading-tight text-center">
                  {s.label}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
