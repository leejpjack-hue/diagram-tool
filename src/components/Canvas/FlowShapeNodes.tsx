import { memo, type CSSProperties } from 'react';
import type { NodeProps } from '@xyflow/react';
import type { FlowNodeData } from './types';
import { FLOW_COLORS, TITLE_FONT, MONO_FONT } from './flowShapeStyle';
import { FlowHandles } from './FlowHandles';
import { readFlowHandleSlots } from './connectionRouting';
import { RoleChip } from './RoleChip';
import { useDiagramStore } from '../../store/diagramStore';
import { faceBoxShadow, ICON_STYLES, resolveFace, type IconStyleId, type ResolvedFace } from './iconStyles';
import { FlowGlyph } from './FlowGlyph';
import { estimateFlowNodeBox } from '../../utils/flowLayout';
import { ClampedNodeLabel } from './ClampedNodeLabel';

/**
 * Standard flowchart shapes beyond process/decision/start/end.
 *
 * - Data (parallelogram) — represents input/output data
 * - Document (rectangle with wavy bottom) — report/document artifact
 * - Manual Input (trapezoid) — keyboard/manual input step
 * - Terminator (rounded pill) — generic terminator (neutral color)
 *
 * White card with a soft colour border + saturated label, matching the
 * process node (blue) so the flowchart reads consistently.
 */

const STROKE = FLOW_COLORS.blue.border;
const FILL = '#ffffff';
const TEXT = FLOW_COLORS.blue.text;

type ShapeProps = NodeProps;

function shapeBoxFor(
  d: FlowNodeData,
  kind: 'data' | 'document' | 'manualinput' | 'terminator',
): { w: number; h: number } {
  if (d.layoutBox) {
    return { w: d.layoutBox.width, h: d.layoutBox.height };
  }
  const est = estimateFlowNodeBox({
    type: kind,
    label: d.label ?? '',
    system: d.system,
    role: d.role,
  });
  return { w: est.width, h: est.height };
}

function Wrapper({ children, selected, w, h }: { children: React.ReactNode; selected?: boolean; w: number; h: number }) {
  return (
    <div
      className="transition-[transform,box-shadow,border-color,background-color] duration-200 motion-reduce:transition-none"
      style={{
        width: w,
        height: h,
        filter: selected
          ? 'drop-shadow(0 0 5px rgba(59,130,246,0.4))'
          : 'drop-shadow(0 1px 1px rgba(15,23,42,0.06))',
        transform: selected ? 'scale(1.05)' : undefined,
      }}
    >
      {children}
    </div>
  );
}

function LabelLayer({ data, padX = 12 }: { data: FlowNodeData; padX?: number }) {
  return (
    <div
      className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none"
      style={{ color: TEXT, paddingInline: padX }}
    >
      <ClampedNodeLabel
        text={data.label}
        className="w-full font-semibold text-[13px] leading-tight"
        style={{ fontFamily: TITLE_FONT }}
      />
      {data.system && (
        <div className="text-[10px] mt-0.5 break-words" style={{ color: '#64748b', fontFamily: MONO_FONT }}>
          {data.system}
        </div>
      )}
      <RoleChip role={data.role} />
    </div>
  );
}

export const DataNode = memo((props: ShapeProps) => {
  const iconStyle = useDiagramStore(s => s.iconStyle);
  if (iconStyle === 'clean') return <CleanDataNode {...props} />;
  return <StyledDataNode {...props} iconStyle={iconStyle} />;
});

const CleanDataNode = memo(({ data, selected }: ShapeProps) => {
  const d = data as unknown as FlowNodeData;
  const { w, h } = shapeBoxFor(d, 'data');
  return (
    <Wrapper selected={selected} w={w} h={h}>
      <div className="relative" style={{ width: w, height: h }}>
        <svg width={w} height={h} style={{ display: 'block' }}>
          <polygon
            points={`20,2 ${w - 2},2 ${w - 20},${h - 2} 2,${h - 2}`}
            fill={FILL}
            stroke={STROKE}
            strokeWidth={2}
          />
        </svg>
        <LabelLayer data={d} padX={24} />
        <FlowHandles accent={STROKE} slots={readFlowHandleSlots(data)} />
      </div>
    </Wrapper>
  );
});
DataNode.displayName = 'DataNode';
CleanDataNode.displayName = 'CleanDataNode';

export const DocumentNode = memo((props: ShapeProps) => {
  const iconStyle = useDiagramStore(s => s.iconStyle);
  if (iconStyle === 'clean') return <CleanDocumentNode {...props} />;
  return <StyledSvgNode {...props} iconStyle={iconStyle} variant="document" />;
});

const CleanDocumentNode = memo(({ data, selected }: ShapeProps) => {
  const d = data as unknown as FlowNodeData;
  const { w, h } = shapeBoxFor(d, 'document');
  const path = `M 2 2 L ${w - 2} 2 L ${w - 2} ${h - 12} Q ${w * 0.75} ${h + 2} ${w / 2} ${h - 10} Q ${w * 0.25} ${h - 18} 2 ${h - 10} Z`;
  return (
    <Wrapper selected={selected} w={w} h={h}>
      <div className="relative" style={{ width: w, height: h }}>
        <svg width={w} height={h + 6} style={{ display: 'block' }}>
          <path d={path} fill={FILL} stroke={STROKE} strokeWidth={2} strokeLinejoin="round" />
        </svg>
        <LabelLayer data={d} padX={16} />
        <FlowHandles accent={STROKE} slots={readFlowHandleSlots(data)} />
      </div>
    </Wrapper>
  );
});
DocumentNode.displayName = 'DocumentNode';
CleanDocumentNode.displayName = 'CleanDocumentNode';

export const ManualInputNode = memo((props: ShapeProps) => {
  const iconStyle = useDiagramStore(s => s.iconStyle);
  if (iconStyle === 'clean') return <CleanManualInputNode {...props} />;
  return <StyledSvgNode {...props} iconStyle={iconStyle} variant="manual" />;
});

const CleanManualInputNode = memo(({ data, selected }: ShapeProps) => {
  const d = data as unknown as FlowNodeData;
  const { w, h } = shapeBoxFor(d, 'manualinput');
  return (
    <Wrapper selected={selected} w={w} h={h}>
      <div className="relative" style={{ width: w, height: h }}>
        <svg width={w} height={h} style={{ display: 'block' }}>
          <polygon
            points={`2,20 ${w - 2},2 ${w - 2},${h - 2} 2,${h - 2}`}
            fill={FILL}
            stroke={STROKE}
            strokeWidth={2}
          />
        </svg>
        <LabelLayer data={d} padX={16} />
        <FlowHandles accent={STROKE} slots={readFlowHandleSlots(data)} />
      </div>
    </Wrapper>
  );
});
ManualInputNode.displayName = 'ManualInputNode';
CleanManualInputNode.displayName = 'CleanManualInputNode';

export const TerminatorNode = memo((props: ShapeProps) => {
  const iconStyle = useDiagramStore(s => s.iconStyle);
  if (iconStyle === 'clean') return <CleanTerminatorNode {...props} />;
  return <StyledTerminatorNode {...props} iconStyle={iconStyle} />;
});

const CleanTerminatorNode = memo(({ data, selected }: ShapeProps) => {
  const d = data as unknown as FlowNodeData;
  const { w, h } = shapeBoxFor(d, 'terminator');
  return (
    <div
      className={`relative px-6 py-2.5 rounded-full transition-[transform,box-shadow,border-color,background-color] duration-200 motion-reduce:transition-none flex items-center justify-center text-center ${
        selected ? 'scale-105' : 'hover:scale-105'
      }`}
      style={{
        background: FLOW_COLORS.slate.tint,
        border: `1.5px solid ${selected ? FLOW_COLORS.slate.text : FLOW_COLORS.slate.border}`,
        boxShadow: selected
          ? `0 0 0 3px color-mix(in srgb, ${FLOW_COLORS.slate.text} 18%, transparent), 0 8px 18px -12px rgba(17,24,39,0.25)`
          : '0 1px 2px rgba(17,24,39,0.05), 0 8px 18px -12px rgba(17,24,39,0.25)',
        width: w,
        minHeight: h,
        boxSizing: 'border-box',
      }}
    >
      <ClampedNodeLabel
        text={d.label}
        className="w-full font-semibold text-[13px] leading-snug"
        style={{ color: FLOW_COLORS.slate.text, fontFamily: TITLE_FONT }}
      />
      <FlowHandles accent={FLOW_COLORS.slate.border} slots={readFlowHandleSlots(data)} />
    </div>
  );
});
TerminatorNode.displayName = 'TerminatorNode';
CleanTerminatorNode.displayName = 'CleanTerminatorNode';

function StyledLabel({ face, data }: { face: ResolvedFace; data: FlowNodeData }) {
  return (
    <div
      className="absolute inset-0 flex items-center justify-center text-center px-4 pointer-events-none"
      style={{ color: face.labelColor, gap: 8 }}
    >
      <FlowGlyph face={face} />
      <div className="min-w-0">
        <ClampedNodeLabel
          text={data.label}
          className="leading-tight"
          style={{ fontFamily: face.fontFamily, fontWeight: face.fontWeight, fontSize: 13 }}
        />
        {data.system && (
          <div className="text-[10px] mt-0.5 break-words" style={{ fontFamily: MONO_FONT, opacity: 0.75 }}>
            {data.system}
          </div>
        )}
      </div>
    </div>
  );
}

function selectionOutline(iconStyle: IconStyleId, selected?: boolean): CSSProperties {
  if (!selected) return {};
  const ring = ICON_STYLES[iconStyle].selection;
  return { outline: `${ring.width}px solid ${ring.color}`, outlineOffset: ring.offset };
}

const StyledDataNode = memo(({ data, selected, iconStyle }: ShapeProps & { iconStyle: IconStyleId }) => {
  const d = data as unknown as FlowNodeData;
  const face = resolveFace(iconStyle, { ...d, nodeType: d.nodeType ?? 'data' }, 'card');
  const { w, h } = iconStyle === 'card' ? { w: 160, h: 60 } : shapeBoxFor(d, 'data');
  const ry = 12;
  const stroke = face.borderWidth ? face.borderColor : 'none';
  return (
    <div style={{ width: w, height: h, ...selectionOutline(iconStyle, selected) }} data-style-kind={face.kind}>
      <div className="relative" style={{ width: w, height: h }}>
        <svg width={w} height={h} style={{ display: 'block' }}>
          <path
            d={`M2 ${ry} V ${h - ry} C 2 ${h - 2}, ${w - 2} ${h - 2}, ${w - 2} ${h - ry} V ${ry}`}
            fill={face.fill}
            stroke={stroke}
            strokeWidth={face.borderWidth || 1.5}
          />
          <ellipse cx={w / 2} cy={ry} rx={(w - 4) / 2} ry={ry - 2} fill={face.fill} stroke={stroke} strokeWidth={face.borderWidth || 1.5} />
        </svg>
        <StyledLabel face={face} data={d} />
        <FlowHandles accent={face.color} slots={readFlowHandleSlots(data)} />
      </div>
    </div>
  );
});
StyledDataNode.displayName = 'StyledDataNode';

const StyledSvgNode = memo(({ data, selected, iconStyle, variant }: ShapeProps & { iconStyle: IconStyleId; variant: 'document' | 'manual' }) => {
  const d = data as unknown as FlowNodeData;
  const kind = variant === 'document' ? 'document' : 'manualinput';
  const face = resolveFace(iconStyle, { ...d, nodeType: d.nodeType ?? kind }, 'card');
  const { w, h } = iconStyle === 'card' ? { w: 160, h: 60 } : shapeBoxFor(d, kind);
  const stroke = face.borderWidth ? face.borderColor : face.color;
  const path = variant === 'document'
    ? `M 2 2 L ${w - 2} 2 L ${w - 2} ${h - 12} Q ${w * 0.75} ${h + 2} ${w / 2} ${h - 10} Q ${w * 0.25} ${h - 18} 2 ${h - 10} Z`
    : null;
  return (
    <div style={{ width: w, height: h, ...selectionOutline(iconStyle, selected), boxShadow: faceBoxShadow(face) }} data-style-kind={face.kind}>
      <div className="relative" style={{ width: w, height: h }}>
        <svg width={w} height={variant === 'document' ? h + 6 : h} style={{ display: 'block' }}>
          {variant === 'document' ? (
            <path d={path!} fill={face.fill} stroke={stroke} strokeWidth={face.borderWidth || 1.5} strokeLinejoin="round" />
          ) : (
            <polygon points={`2,20 ${w - 2},2 ${w - 2},${h - 2} 2,${h - 2}`} fill={face.fill} stroke={stroke} strokeWidth={face.borderWidth || 1.5} />
          )}
        </svg>
        <StyledLabel face={face} data={d} />
        <FlowHandles accent={stroke} slots={readFlowHandleSlots(data)} />
      </div>
    </div>
  );
});
StyledSvgNode.displayName = 'StyledSvgNode';

const StyledTerminatorNode = memo(({ data, selected, iconStyle }: ShapeProps & { iconStyle: IconStyleId }) => {
  const d = data as unknown as FlowNodeData;
  const face = resolveFace(iconStyle, { ...d, nodeType: d.nodeType ?? 'terminator', isStart: d.isStart ?? !d.isEnd }, 'pill');
  const tokens = ICON_STYLES[iconStyle];
  const box = iconStyle === 'card' ? null : shapeBoxFor(d, 'terminator');
  return (
    <div
      data-style-kind={face.kind}
      className="relative px-6 py-2.5 text-center flex items-center justify-center"
      style={{
        background: face.fill,
        border: face.borderWidth ? `${face.borderWidth}px solid ${face.borderColor}` : 'none',
        borderRadius: face.radius,
        boxShadow: faceBoxShadow(face),
        outline: selected ? `${tokens.selection.width}px solid ${tokens.selection.color}` : undefined,
        outlineOffset: selected ? tokens.selection.offset : undefined,
        ...(box ? { width: box.w, minHeight: box.h, boxSizing: 'border-box' as const } : {}),
      }}
    >
      <div
        className="inline-flex items-center max-w-full leading-snug"
        style={{ gap: 8, color: face.labelColor, fontFamily: face.fontFamily, fontWeight: face.fontWeight, fontSize: 13 }}
      >
        <FlowGlyph face={face} />
        <ClampedNodeLabel text={d.label} className="min-w-0" />
      </div>
      <FlowHandles accent={face.borderColor} slots={readFlowHandleSlots(data)} />
    </div>
  );
});
StyledTerminatorNode.displayName = 'StyledTerminatorNode';
