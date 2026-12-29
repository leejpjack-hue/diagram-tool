import { memo, useMemo } from 'react';
import { useDiagramStore } from '../../store/diagramStore';
import { ICON_STYLES, STYLE_KIND_LABEL, STYLE_KIND_ROLE } from './iconStyles';
import { StyleIcon } from './icons/styles/StyleIcon';
import {
  FLOW_LEGEND_EDGE_LABEL,
  collectUsedArchitectureLegend,
  collectUsedFlowLegend,
  type ArchLegendKind,
  type FlowLegendEdgeKind,
} from './boardLegend';

// DT-LABEL-04 (#228): Legends list only node and edge kinds actually present on
// the current board and update automatically after edits.

const ARCH_LEGEND_META: Record<ArchLegendKind, { label: string; color: string }> = {
  service: { label: 'service', color: '#3b82f6' },
  database: { label: 'database', color: '#a855f7' },
  queue: { label: 'queue', color: '#10b981' },
  cloud: { label: 'cloud', color: '#fb923c' },
  class: { label: 'class', color: '#0d9488' },
  group: { label: 'group', color: '#64748b' },
};

export const ColorLegend = memo(() => {
  const parsedDiagram = useDiagramStore(s => s.parsedDiagram);
  const usedKinds = useMemo(
    () => collectUsedArchitectureLegend(parsedDiagram),
    [parsedDiagram],
  );

  if (usedKinds.length === 0) return null;

  return (
    <div
      data-testid="architecture-legend"
      className="absolute top-14 sm:top-4 left-1/2 -translate-x-1/2 z-10 flex max-w-[92%] flex-wrap gap-1.5 justify-center pointer-events-none"
    >
      {usedKinds.map(kind => {
        const meta = ARCH_LEGEND_META[kind];
        return (
          <span
            key={kind}
            data-legend-kind={kind}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium border border-slate-200 bg-white shadow-sm"
            style={{
              fontFamily: "'JetBrains Mono', ui-monospace, monospace",
              color: '#64748b',
            }}
          >
            <span
              className="inline-block w-2 h-2 rounded-sm"
              style={{
                background: kind === 'group' ? 'transparent' : meta.color,
                border: kind === 'group' ? `1.5px dashed ${meta.color}` : undefined,
              }}
            />
            {meta.label}
          </span>
        );
      })}
    </div>
  );
});

ColorLegend.displayName = 'ColorLegend';

function edgeLegendColor(kind: FlowLegendEdgeKind, dark: boolean): string {
  if (kind === 'yes') return dark ? '#4ade80' : '#16a34a';
  if (kind === 'no') return dark ? '#f87171' : '#dc2626';
  return dark ? '#93c5fd' : '#475569';
}

function EdgeLegendGlyph({ kind, color }: { kind: FlowLegendEdgeKind; color: string }) {
  if (kind === 'loop') {
    return (
      <svg aria-hidden width={12} height={12} viewBox="0 0 12 12" fill="none">
        <path
          d="M9.5 8.5V4.5a2 2 0 0 0-2-2H3.5M3.5 2.5L5.5 1M3.5 2.5L5.5 4"
          stroke={color}
          strokeWidth={1.5}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  return (
    <svg aria-hidden width={12} height={12} viewBox="0 0 12 12" fill="none">
      <path
        d="M1.5 6h8.5M7.5 3.5L10 6 7.5 8.5"
        stroke={color}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Flow boards: the active style's icon and colour for only the kinds used on this board. */
export const FlowStyleLegend = memo(() => {
  const iconStyle = useDiagramStore(s => s.iconStyle);
  const parsedDiagram = useDiagramStore(s => s.parsedDiagram);
  const tokens = ICON_STYLES[iconStyle];
  const dark = iconStyle === 'blueprint';

  const used = useMemo(
    () => collectUsedFlowLegend(parsedDiagram),
    [parsedDiagram],
  );
  const isEmpty = used.nodeKinds.length === 0 && used.edgeKinds.length === 0;

  return (
    <div
      data-testid="flow-style-legend"
      aria-hidden={isEmpty || undefined}
      className="absolute top-14 sm:top-3 left-1/2 z-10 flex max-w-[92%] -translate-x-1/2 flex-wrap justify-center gap-1 pointer-events-none"
    >
      {used.nodeKinds.map(kind => {
        const type = tokens.types[kind];
        const role = STYLE_KIND_ROLE[kind];
        const swatch = tokens.shape.fill === 'solid' ? type.color : tokens.shape.fill === 'canvas' ? tokens.canvas : '#ffffff';
        const border = tokens.shape.fill === 'solid' ? 'transparent' : tokens.shape.fill === 'canvas' ? type.color : '#cbd5e1';
        return (
          <span
            key={kind}
            data-legend-kind={kind}
            className="inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-medium shadow-sm"
            style={{
              fontFamily: tokens.label.font,
              color: dark ? '#e0f2fe' : '#334155',
              background: dark ? '#0b1f3a' : '#ffffff',
              borderColor: dark ? '#12305a' : '#e2e8f0',
            }}
          >
            <span
              className="inline-flex items-center justify-center"
              style={{
                width: 14,
                height: 14,
                borderRadius: tokens.shape.radius > 12 ? 4 : Math.min(tokens.shape.radius, 4),
                background: swatch,
                border: `1px solid ${border}`,
                color: tokens.icon.color === 'white' ? '#ffffff' : type.color,
              }}
            >
              <StyleIcon
                name={type.icon}
                size={10}
                strokeWidth={1.5}
                filled={tokens.icon.filled}
                markColor={tokens.icon.filled ? type.color : undefined}
                role={role}
                kind={kind}
                decorative
              />
            </span>
            {STYLE_KIND_LABEL[kind]}
          </span>
        );
      })}
      {used.edgeKinds.map(edgeKind => {
        const color = edgeLegendColor(edgeKind, dark);
        return (
          <span
            key={`edge-${edgeKind}`}
            data-legend-edge-kind={edgeKind}
            className="inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-medium shadow-sm"
            style={{
              fontFamily: tokens.label.font,
              color: dark ? '#e0f2fe' : '#334155',
              background: dark ? '#0b1f3a' : '#ffffff',
              borderColor: dark ? '#12305a' : '#e2e8f0',
            }}
          >
            <EdgeLegendGlyph kind={edgeKind} color={color} />
            {FLOW_LEGEND_EDGE_LABEL[edgeKind]}
          </span>
        );
      })}
    </div>
  );
});

FlowStyleLegend.displayName = 'FlowStyleLegend';
