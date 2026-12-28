import { memo } from 'react';
import type { NodeProps } from '@xyflow/react';
import type { FlowNodeData } from './types';
import { FLOW_COLORS, flowPillStyle, paletteFromColor, TITLE_FONT } from './flowShapeStyle';
import { FlowHandles } from './FlowHandles';
import { readFlowHandleSlots } from './connectionRouting';
import { useDiagramStore } from '../../store/diagramStore';
import { faceBoxShadow, ICON_STYLES, resolveFace, type IconStyleId } from './iconStyles';
import { FlowGlyph } from './FlowGlyph';
import { estimateFlowNodeBox } from '../../utils/flowLayout';
import { ClampedNodeLabel } from './ClampedNodeLabel';

function startEndBoxFor(nodeData: FlowNodeData) {
  if (nodeData.layoutBox) {
    return { width: nodeData.layoutBox.width, height: nodeData.layoutBox.height };
  }
  const est = estimateFlowNodeBox({
    type: nodeData.isEnd ? 'end' : 'start',
    label: nodeData.label ?? '',
  });
  return { width: est.width, height: est.height };
}

export const StartEndNode = memo((props: NodeProps) => {
  const iconStyle = useDiagramStore(s => s.iconStyle);
  if (iconStyle === 'clean') return <CleanStartEndNode {...props} />;
  return <StyledStartEndNode {...props} iconStyle={iconStyle} />;
});

const CleanStartEndNode = memo(({ data, selected }: NodeProps) => {
  const nodeData = data as unknown as FlowNodeData;
  const isStart = nodeData.isStart;
  const isEnd = nodeData.isEnd;
  const box = startEndBoxFor(nodeData);

  // A `color:` override wins; otherwise start = green, end = red, else neutral.
  const c = nodeData.color
    ? paletteFromColor(nodeData.color)
    : isStart ? FLOW_COLORS.green : isEnd ? FLOW_COLORS.red : FLOW_COLORS.slate;

  return (
    <div
      className={`
        px-6 py-2.5 rounded-full transition-[transform,box-shadow,border-color,background-color] duration-200 motion-reduce:transition-none flex items-center justify-center
        relative ${selected ? 'scale-105' : 'hover:scale-105'}
        min-w-[110px] text-center
      `}
      style={{
        ...flowPillStyle(c, !!selected),
        width: box.width,
        minHeight: box.height,
        boxSizing: 'border-box',
      }}
    >
      <ClampedNodeLabel
        text={nodeData.label}
        className="w-full font-bold text-[12px] uppercase leading-snug"
        style={{ color: c.text, fontFamily: TITLE_FONT, letterSpacing: '0.05em' }}
      />

      <FlowHandles accent={c.border} slots={readFlowHandleSlots(data)} />
    </div>
  );
});

StartEndNode.displayName = 'StartEndNode';
CleanStartEndNode.displayName = 'CleanStartEndNode';

const StyledStartEndNode = memo(({ data, selected, iconStyle }: NodeProps & { iconStyle: IconStyleId }) => {
  const nodeData = data as unknown as FlowNodeData;
  const isStart = nodeData.isStart;
  const isEnd = nodeData.isEnd;
  const face = resolveFace(iconStyle, {
    ...nodeData,
    isStart: isStart || (!isEnd && !nodeData.role),
    isEnd,
  }, 'pill');
  const tokens = ICON_STYLES[iconStyle];
  const handleColor = face.borderWidth ? face.borderColor : face.labelColor;
  const box = iconStyle === 'card' ? null : startEndBoxFor(nodeData);
  return (
    <div
      data-style-kind={face.kind}
      className="relative px-6 py-2.5 min-w-[110px] text-center flex items-center justify-center"
      style={{
        background: face.fill,
        border: face.borderWidth ? `${face.borderWidth}px solid ${face.borderColor}` : 'none',
        borderRadius: face.radius,
        boxShadow: faceBoxShadow(face),
        outline: selected ? `${tokens.selection.width}px solid ${tokens.selection.color}` : undefined,
        outlineOffset: selected ? tokens.selection.offset : undefined,
        ...(box ? { width: box.width, minHeight: box.height, boxSizing: 'border-box' as const } : {}),
      }}
    >
      <div className="inline-flex items-center justify-center max-w-full" style={{ gap: 8 }}>
        <FlowGlyph face={face} />
        <ClampedNodeLabel
          text={nodeData.label}
          className="min-w-0 leading-snug"
          style={{ color: face.labelColor, fontFamily: face.fontFamily, fontWeight: face.fontWeight, fontSize: 12, letterSpacing: '0.04em' }}
        />
      </div>
      <FlowHandles accent={handleColor} slots={readFlowHandleSlots(data)} />
    </div>
  );
});
StyledStartEndNode.displayName = 'StyledStartEndNode';
