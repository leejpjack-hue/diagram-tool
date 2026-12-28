import { memo } from 'react';
import type { NodeProps } from '@xyflow/react';
import type { FlowNodeData } from './types';
import { FLOW_COLORS, flowShapeStyle, paletteFromColor, TITLE_FONT, MONO_FONT } from './flowShapeStyle';
import { FlowHandles } from './FlowHandles';
import { readFlowHandleSlots } from './connectionRouting';
import { RoleChip } from './RoleChip';
import { useDiagramStore } from '../../store/diagramStore';
import { faceBoxShadow, ICON_STYLES, resolveFace, type IconStyleId } from './iconStyles';
import { FlowGlyph } from './FlowGlyph';
import { CardFlowNode } from './CardFlowNodes';
import { estimateFlowNodeBox } from '../../utils/flowLayout';
import { ClampedNodeLabel } from './ClampedNodeLabel';

function processBoxFor(nodeData: FlowNodeData) {
  if (nodeData.layoutBox) {
    return { width: nodeData.layoutBox.width, height: nodeData.layoutBox.height };
  }
  const est = estimateFlowNodeBox({
    type: 'flow',
    label: nodeData.label ?? '',
    system: nodeData.system,
    duration: nodeData.duration,
    role: nodeData.role,
  });
  return { width: est.width, height: est.height };
}

export const ProcessNode = memo((props: NodeProps) => {
  const iconStyle = useDiagramStore(s => s.iconStyle);
  if (iconStyle === 'clean') return <CleanProcessNode {...props} />;
  if (iconStyle === 'card') return <CardFlowNode {...props} />;
  return <StyledProcessNode {...props} iconStyle={iconStyle} />;
});

function CleanProcessNode({ data, selected }: NodeProps) {
  const nodeData = data as unknown as FlowNodeData;
  const C = nodeData.color ? paletteFromColor(nodeData.color) : FLOW_COLORS.blue;
  const box = processBoxFor(nodeData);

  return (
    <div
      className={`
        relative px-5 py-3 rounded-xl transition-[transform,box-shadow,border-color,background-color] duration-200 motion-reduce:transition-none flex flex-col justify-center
        ${selected ? 'scale-105' : 'hover:scale-102'}
        min-w-[150px]
      `}
      style={{
        ...flowShapeStyle(C, !!selected),
        width: box.width,
        minHeight: box.height,
        boxSizing: 'border-box',
      }}
    >
      <RoleChip role={nodeData.role} />

      <ClampedNodeLabel
        text={nodeData.label}
        className="w-full font-semibold text-[13px] text-center leading-snug"
        style={{ color: C.text, fontFamily: TITLE_FONT }}
      />

      {nodeData.system && (
        <div
          className="text-[10px] text-center mt-1 break-words"
          style={{ color: C.text, opacity: 0.7, fontFamily: MONO_FONT }}
        >
          {nodeData.system}
        </div>
      )}

      {nodeData.duration && (
        <div
          className="text-[10px] text-center mt-0.5 break-words"
          style={{ color: '#64748b', fontFamily: MONO_FONT }}
        >
          ⏱️ {nodeData.duration}
        </div>
      )}

      <FlowHandles accent={C.border} slots={readFlowHandleSlots(data)} />
    </div>
  );
}

ProcessNode.displayName = 'ProcessNode';

function StyledProcessNode({ data, selected, iconStyle }: NodeProps & { iconStyle: IconStyleId }) {
  const nodeData = data as unknown as FlowNodeData;
  const face = resolveFace(iconStyle, nodeData, 'card');
  const tokens = ICON_STYLES[iconStyle];
  const shadow = faceBoxShadow(face);
  const box = processBoxFor(nodeData);
  return (
    <div
      className="relative px-5 py-3 min-w-[150px] flex flex-col justify-center"
      data-style-kind={face.kind}
      style={{
        background: face.fill,
        border: face.borderWidth ? `${face.borderWidth}px solid ${face.borderColor}` : 'none',
        borderRadius: face.radius,
        boxShadow: shadow,
        outline: selected ? `${tokens.selection.width}px solid ${tokens.selection.color}` : undefined,
        outlineOffset: selected ? tokens.selection.offset : undefined,
        width: box.width,
        minHeight: box.height,
        boxSizing: 'border-box',
      }}
    >
      <div className="flex items-center justify-center" style={{ gap: 8 }}>
        <FlowGlyph face={face} />
        <ClampedNodeLabel
          text={nodeData.label}
          className="min-w-0 text-[13px] text-center leading-snug"
          style={{ color: face.labelColor, fontFamily: face.fontFamily, fontWeight: face.fontWeight }}
        />
      </div>
      {nodeData.system && (
        <div
          className="text-[10px] text-center mt-1 break-words"
          style={{ color: face.labelColor, opacity: 0.75, fontFamily: MONO_FONT }}
        >
          {nodeData.system}
        </div>
      )}
      {nodeData.duration && (
        <div
          className="text-[10px] text-center mt-0.5 break-words"
          style={{ color: face.labelColor, opacity: 0.75, fontFamily: MONO_FONT }}
        >
          {nodeData.duration}
        </div>
      )}
      <FlowHandles accent={face.borderWidth ? face.borderColor : face.labelColor} slots={readFlowHandleSlots(data)} />
    </div>
  );
}
