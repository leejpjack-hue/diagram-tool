import { memo } from 'react';
import type { NodeProps } from '@xyflow/react';
import type { FlowNodeData } from './types';
import { useDiagramStore } from '../../store/diagramStore';
import { FlowHandles } from './FlowHandles';
import { readFlowHandleSlots } from './connectionRouting';
import { ICON_STYLES, resolveFace } from './iconStyles';
import { FlowGlyph } from './FlowGlyph';
import { estimateFlowNodeBox } from '../../utils/flowLayout';
import { ClampedNodeLabel } from './ClampedNodeLabel';

/**
 * BPMN-style symbols:
 *  - Gateways: diamond with inner glyph
 *      • exclusive (X)   — XOR / decision
 *      • parallel  (+)   — AND / fork-join
 *      • inclusive (O)   — OR
 *  - Events: circle with inner glyph
 *      • start    (thin)  – plain
 *      • end      (thick) – plain
 *      • timer    (clock)
 *      • message  (envelope)
 */

const GATE = { size: 80, stroke: '#F59E0B', fill: '#FEF3C7', text: '#92400E' };
const EVT = { size: 64, stroke: '#10B981', fill: '#D1FAE5', text: '#065F46' };

function useFlowPaint(
  data: FlowNodeData | undefined,
  fallback: { stroke: string; fill: string; text: string },
  shape: 'card' | 'pill' | 'diamond' = 'diamond',
) {
  const iconStyle = useDiagramStore(s => s.iconStyle);
  if (!data || iconStyle === 'clean') return { ...fallback, iconStyle, face: null as ReturnType<typeof resolveFace> | null };
  const face = resolveFace(iconStyle, data, shape);
  return {
    stroke: face.borderWidth ? face.borderColor : face.color,
    fill: face.fill,
    text: face.labelColor,
    iconStyle,
    face,
  };
}

function GatewayShell({ glyph, selected, label, data }: { glyph: string; selected?: boolean; label?: string; reversed?: boolean; data?: FlowNodeData }) {
  const s = GATE.size;
  const paint = useFlowPaint(data ? { ...data, nodeType: data.nodeType ?? 'gatewayexclusive' } : undefined, GATE);
  return (
    <div
      className="relative transition-[transform,box-shadow,border-color,background-color] duration-200 motion-reduce:transition-none"
      style={{
        width: s,
        height: s,
        transform: selected ? 'scale(1.08)' : undefined,
        filter: paint.iconStyle === 'clean'
          ? (selected ? 'drop-shadow(0 0 0 3px rgba(245,158,11,0.3))' : 'drop-shadow(0 2px 6px rgba(0,0,0,0.12))')
          : undefined,
        outline: paint.iconStyle !== 'clean' && selected
          ? `${ICON_STYLES[paint.iconStyle].selection.width}px solid ${ICON_STYLES[paint.iconStyle].selection.color}`
          : undefined,
        outlineOffset: paint.iconStyle !== 'clean' && selected ? ICON_STYLES[paint.iconStyle].selection.offset : undefined,
      }}
    >
      <svg width={s} height={s} style={{ display: 'block' }}>
        <polygon
          points={`${s / 2},2 ${s - 2},${s / 2} ${s / 2},${s - 2} 2,${s / 2}`}
          fill={paint.fill}
          stroke={paint.stroke}
          strokeWidth={paint.iconStyle === 'clean' ? 2 : (ICON_STYLES[paint.iconStyle].shape.borderWidth || 1.5)}
        />
        <text
          x={s / 2}
          y={s / 2}
          textAnchor="middle"
          dominantBaseline="central"
          fontSize={28}
          fontWeight={700}
          fill={paint.iconStyle === 'bold' ? '#ffffff' : paint.text}
        >
          {glyph}
        </text>
      </svg>
      {label && (
        <div
          className={`absolute left-1/2 -translate-x-1/2 text-center text-[11px] font-semibold ${paint.face?.showIcon ? 'inline-flex items-center gap-1' : ''}`}
          style={{ top: s + 4, width: 'max-content', maxWidth: 160, color: paint.text, fontFamily: paint.face?.fontFamily }}
        >
          {paint.face?.showIcon && <FlowGlyph face={{ ...paint.face, iconSize: 14 }} />}
          <ClampedNodeLabel text={label} className="min-w-0 leading-tight" />
        </div>
      )}
      <FlowHandles accent={paint.stroke} slots={readFlowHandleSlots(data)} />
    </div>
  );
}

export const GatewayExclusiveNode = memo(({ data, selected }: NodeProps) => {
  const d = data as unknown as FlowNodeData;
  return <GatewayShell glyph="✕" selected={selected} label={d.label} reversed={!!d.reversed} data={{ ...d, nodeType: d.nodeType ?? 'gatewayexclusive' }} />;
});
GatewayExclusiveNode.displayName = 'GatewayExclusiveNode';

export const GatewayParallelNode = memo(({ data, selected }: NodeProps) => {
  const d = data as unknown as FlowNodeData;
  return <GatewayShell glyph="+" selected={selected} label={d.label} reversed={!!d.reversed} data={{ ...d, nodeType: d.nodeType ?? 'gatewayparallel' }} />;
});
GatewayParallelNode.displayName = 'GatewayParallelNode';

export const GatewayInclusiveNode = memo(({ data, selected }: NodeProps) => {
  const d = data as unknown as FlowNodeData;
  return <GatewayShell glyph="○" selected={selected} label={d.label} reversed={!!d.reversed} data={{ ...d, nodeType: d.nodeType ?? 'gatewayinclusive' }} />;
});
GatewayInclusiveNode.displayName = 'GatewayInclusiveNode';

function EventShell({
  glyph, selected, label, ringWidth = 2, data,
}: { glyph: string; selected?: boolean; label?: string; ringWidth?: number; reversed?: boolean; data?: FlowNodeData }) {
  const s = EVT.size;
  const paint = useFlowPaint(data, EVT, 'pill');
  const strokeWidth = paint.iconStyle === 'clean' ? ringWidth : (data?.isEnd || data?.nodeType === 'eventend' ? 3.5 : ICON_STYLES[paint.iconStyle].shape.borderWidth || 1.5);
  return (
    <div
      className="relative transition-[transform,box-shadow,border-color,background-color] duration-200 motion-reduce:transition-none"
      style={{
        width: s,
        height: s,
        transform: paint.iconStyle === 'clean' && selected ? 'scale(1.08)' : undefined,
        filter: paint.iconStyle === 'clean'
          ? (selected ? 'drop-shadow(0 0 0 3px rgba(16,185,129,0.3))' : 'drop-shadow(0 2px 6px rgba(0,0,0,0.12))')
          : undefined,
        outline: paint.iconStyle !== 'clean' && selected
          ? `${ICON_STYLES[paint.iconStyle].selection.width}px solid ${ICON_STYLES[paint.iconStyle].selection.color}`
          : undefined,
        outlineOffset: paint.iconStyle !== 'clean' && selected ? ICON_STYLES[paint.iconStyle].selection.offset : undefined,
      }}
    >
      <svg width={s} height={s} style={{ display: 'block' }}>
        <circle cx={s / 2} cy={s / 2} r={s / 2 - strokeWidth - 1} fill={paint.fill} stroke={paint.stroke} strokeWidth={strokeWidth} />
        {paint.iconStyle === 'blueprint' && (
          <circle cx={s / 2} cy={s / 2} r={s / 2 - strokeWidth - 5} fill="none" stroke={paint.stroke} strokeWidth={1.5} />
        )}
        <text
          x={s / 2}
          y={s / 2}
          textAnchor="middle"
          dominantBaseline="central"
          fontSize={20}
          fill={paint.iconStyle === 'bold' ? '#ffffff' : paint.text}
        >
          {glyph}
        </text>
      </svg>
      {label && (
        <div
          className="absolute left-1/2 -translate-x-1/2 text-center text-[11px] font-semibold"
          style={{ top: s + 4, width: 'max-content', maxWidth: 160, color: paint.text, fontFamily: paint.face?.fontFamily }}
        >
          <ClampedNodeLabel text={label} className="leading-tight" />
        </div>
      )}
      <FlowHandles accent={paint.stroke} slots={readFlowHandleSlots(data)} />
    </div>
  );
}

export const EventStartNode = memo(({ data, selected }: NodeProps) => {
  const d = data as unknown as FlowNodeData;
  return <EventShell glyph="" selected={selected} label={d.label} ringWidth={2} reversed={!!d.reversed} data={{ ...d, nodeType: d.nodeType ?? 'eventstart', isStart: true }} />;
});
EventStartNode.displayName = 'EventStartNode';

export const EventEndNode = memo(({ data, selected }: NodeProps) => {
  const d = data as unknown as FlowNodeData;
  return <EventShell glyph="" selected={selected} label={d.label} ringWidth={5} reversed={!!d.reversed} data={{ ...d, nodeType: d.nodeType ?? 'eventend', isEnd: true }} />;
});
EventEndNode.displayName = 'EventEndNode';

export const EventTimerNode = memo(({ data, selected }: NodeProps) => {
  const d = data as unknown as FlowNodeData;
  return <EventShell glyph="⏱" selected={selected} label={d.label} ringWidth={2} reversed={!!d.reversed} data={{ ...d, nodeType: d.nodeType ?? 'eventtimer' }} />;
});
EventTimerNode.displayName = 'EventTimerNode';

export const EventMessageNode = memo(({ data, selected }: NodeProps) => {
  const d = data as unknown as FlowNodeData;
  return <EventShell glyph="✉" selected={selected} label={d.label} ringWidth={2} reversed={!!d.reversed} data={{ ...d, nodeType: d.nodeType ?? 'eventmessage' }} />;
});
EventMessageNode.displayName = 'EventMessageNode';

/**
 * BPMN Subprocess: rectangle with rounded corners and a small marker badge
 * on the bottom edge. A "+" badge means collapsed (drillable into details);
 * "−" means expanded. The shape itself otherwise behaves like a process box.
 */
const SUB = { w: 180, h: 80, stroke: '#3B82F6', fill: '#EFF6FF', text: '#1E40AF' };

function SubprocessShell({ glyph, selected, label, system, data }: { glyph: '+' | '−'; selected?: boolean; label?: string; system?: string; reversed?: boolean; data?: FlowNodeData }) {
  const paint = useFlowPaint(data, SUB, 'card');
  const borderW = paint.iconStyle === 'clean' ? 2 : (ICON_STYLES[paint.iconStyle].shape.borderWidth || 1.5);
  const radius = paint.iconStyle === 'clean' ? 12 : ICON_STYLES[paint.iconStyle].shape.radius;
  const est = paint.iconStyle === 'card'
    ? { width: SUB.w, height: SUB.h }
    : data?.layoutBox
      ? { width: data.layoutBox.width, height: data.layoutBox.height }
      : estimateFlowNodeBox({
          type: data?.nodeType ?? 'subprocesscollapsed',
          label: label ?? '',
          system,
        });
  return (
    <div
      className="relative transition-[transform,box-shadow,border-color,background-color] duration-200 motion-reduce:transition-none"
      style={{
        width: est.width,
        height: est.height,
        transform: paint.iconStyle === 'clean' && selected ? 'scale(1.04)' : undefined,
        filter: paint.iconStyle === 'clean'
          ? (selected ? 'drop-shadow(0 0 0 3px rgba(59,130,246,0.3))' : 'drop-shadow(0 2px 6px rgba(0,0,0,0.12))')
          : undefined,
        outline: paint.iconStyle !== 'clean' && selected
          ? `${ICON_STYLES[paint.iconStyle].selection.width}px solid ${ICON_STYLES[paint.iconStyle].selection.color}`
          : undefined,
        outlineOffset: paint.iconStyle !== 'clean' && selected ? ICON_STYLES[paint.iconStyle].selection.offset : undefined,
      }}
    >
      <div
        className="absolute inset-0 flex flex-col items-center justify-center text-center px-4"
        style={{
          background: paint.fill,
          border: borderW ? `${borderW}px solid ${paint.stroke}` : 'none',
          borderRadius: radius,
          color: paint.text,
          fontFamily: paint.face?.fontFamily,
        }}
      >
        <ClampedNodeLabel text={label} className="w-full font-semibold text-sm leading-tight" />
        {system && <div className="text-[10px] font-mono mt-0.5 opacity-80 break-words">{system}</div>}
      </div>
      {/* Marker badge on bottom edge */}
      <div
        className="absolute left-1/2 -translate-x-1/2 flex items-center justify-center font-bold"
        style={{
          bottom: -1,
          width: 18,
          height: 18,
          fontSize: 14,
          background: paint.iconStyle === 'bold' ? paint.fill : 'white',
          border: `1.5px solid ${paint.stroke}`,
          borderRadius: 3,
          color: paint.iconStyle === 'bold' ? '#ffffff' : paint.stroke,
          transform: 'translate(-50%, 50%)',
          lineHeight: 1,
        }}
      >
        {glyph}
      </div>
      <FlowHandles accent={paint.stroke} slots={readFlowHandleSlots(data)} />
    </div>
  );
}

export const SubprocessNode = memo(({ data, selected }: NodeProps) => {
  const d = data as unknown as FlowNodeData;
  return <SubprocessShell glyph="+" selected={selected} label={d.label} system={d.system} reversed={!!d.reversed} data={d} />;
});
SubprocessNode.displayName = 'SubprocessNode';

export const SubprocessExpandedNode = memo(({ data, selected }: NodeProps) => {
  const d = data as unknown as FlowNodeData;
  return <SubprocessShell glyph="−" selected={selected} label={d.label} system={d.system} reversed={!!d.reversed} data={d} />;
});
SubprocessExpandedNode.displayName = 'SubprocessExpandedNode';
