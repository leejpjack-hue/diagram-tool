import { memo } from 'react';
import type { NodeProps } from '@xyflow/react';
import type { FlowNodeData } from './types';
import { FLOW_COLORS, paletteFromColor, TITLE_FONT } from './flowShapeStyle';
import { RoleChip } from './RoleChip';
import { useDiagramStore } from '../../store/diagramStore';
import { faceBoxShadow, ICON_STYLES, resolveFace, type IconStyleId } from './iconStyles';
import { FlowGlyph } from './FlowGlyph';
import { FlowHandles } from './FlowHandles';
import { readFlowHandleSlots } from './connectionRouting';
import { CardDecisionNode } from './CardFlowNodes';
import { estimateFlowNodeBox } from '../../utils/flowLayout';
import { ClampedNodeLabel } from './ClampedNodeLabel';

/**
 * Rounded-corner diamond SVG path whose four tips sit cleanly on the node box
 * edges (matching FlowHandles at top/right/bottom/left 50%) for both square
 * (112x112) and wider label-sized decision boxes.
 */
function roundedDiamondPath(w: number, h: number, radius: number, pad = 2): string {
  const cx = w / 2;
  const cy = h / 2;
  const rx = cx - pad;
  const ry = cy - pad;
  const edgeLen = Math.hypot(rx, ry);
  const t = edgeLen > 0 ? Math.min(radius, edgeLen * 0.24) / edgeLen : 0;
  const dx = rx * t;
  const dy = ry * t;

  const top = { x: cx, y: pad };
  const right = { x: w - pad, y: cy };
  const bottom = { x: cx, y: h - pad };
  const left = { x: pad, y: cy };

  return [
    `M ${top.x + dx} ${top.y + dy}`,
    `L ${right.x - dx} ${right.y - dy}`,
    `Q ${right.x} ${right.y} ${right.x - dx} ${right.y + dy}`,
    `L ${bottom.x + dx} ${bottom.y - dy}`,
    `Q ${bottom.x} ${bottom.y} ${bottom.x - dx} ${bottom.y - dy}`,
    `L ${left.x + dx} ${left.y + dy}`,
    `Q ${left.x} ${left.y} ${left.x + dx} ${left.y - dy}`,
    `L ${top.x - dx} ${top.y + dy}`,
    `Q ${top.x} ${top.y} ${top.x + dx} ${top.y + dy}`,
    'Z',
  ].join(' ');
}

function decisionBoxFor(nodeData: FlowNodeData) {
  if (nodeData.layoutBox) {
    return {
      width: nodeData.layoutBox.width,
      height: nodeData.layoutBox.height,
      innerTextWidth: nodeData.layoutBox.innerTextWidth ?? Math.floor(nodeData.layoutBox.width * 0.62),
    };
  }
  const est = estimateFlowNodeBox({
    type: 'decision',
    label: nodeData.label ?? '',
    role: nodeData.role,
  });
  return { width: est.width, height: est.height, innerTextWidth: est.innerTextWidth };
}

export const DecisionNode = memo((props: NodeProps) => {
  const iconStyle = useDiagramStore(s => s.iconStyle);
  if (iconStyle === 'clean') return <CleanDecisionNode {...props} />;
  if (iconStyle === 'card') return <CardDecisionNode {...props} />;
  return <StyledDecisionNode {...props} iconStyle={iconStyle} />;
});

const CleanDecisionNode = memo(({ data, selected }: NodeProps) => {
  const nodeData = data as unknown as FlowNodeData;
  const C = nodeData.color ? paletteFromColor(nodeData.color) : FLOW_COLORS.amber;
  const box = decisionBoxFor(nodeData);
  const path = roundedDiamondPath(box.width, box.height, 10, 2);

  return (
    <div
      className={`
        relative transition-[transform,box-shadow,border-color,background-color] duration-200 motion-reduce:transition-none
        ${selected ? 'scale-105' : 'hover:scale-105'}
      `}
      style={{ width: box.width, height: box.height }}
    >
      {/* Size-aware diamond SVG — tips meet the box edges where FlowHandles sit. */}
      <svg
        width={box.width}
        height={box.height}
        viewBox={`0 0 ${box.width} ${box.height}`}
        style={{
          display: 'block',
          overflow: 'visible',
          filter: selected
            ? `drop-shadow(0 0 4px color-mix(in srgb, ${C.text} 35%, transparent)) drop-shadow(0 4px 10px rgba(17,24,39,0.14))`
            : 'drop-shadow(0 1px 2px rgba(17,24,39,0.08)) drop-shadow(0 6px 12px rgba(17,24,39,0.08))',
        }}
      >
        <path
          d={path}
          fill="#ffffff"
          stroke={selected ? C.text : C.border}
          strokeWidth={1.5}
          strokeLinejoin="round"
        />
      </svg>

      {/* Role chip (DT-AI-03) — top-right corner; handles sit on centre lines/points. */}
      <RoleChip role={nodeData.role} />

      {/* Label sits on the unrotated node box so decision text stays horizontal. */}
      <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
        <div className="text-center px-2" style={{ maxWidth: box.innerTextWidth }}>
          <ClampedNodeLabel
            text={nodeData.label}
            className="font-semibold text-[11.5px] leading-tight"
            style={{ color: C.text, fontFamily: TITLE_FONT }}
          />
        </div>
      </div>

      <FlowHandles accent={C.border} slots={readFlowHandleSlots(data)} />
    </div>
  );
});

DecisionNode.displayName = 'DecisionNode';
CleanDecisionNode.displayName = 'CleanDecisionNode';

const StyledDecisionNode = memo(({ data, selected, iconStyle }: NodeProps & { iconStyle: IconStyleId }) => {
  const nodeData = data as unknown as FlowNodeData;
  const face = resolveFace(iconStyle, { ...nodeData, nodeType: nodeData.nodeType ?? 'decision' }, 'diamond');
  const tokens = ICON_STYLES[iconStyle];
  const handleColor = face.borderWidth ? face.borderColor : face.labelColor;
  const shadow = faceBoxShadow(face);
  const box = decisionBoxFor(nodeData);
  const path = roundedDiamondPath(box.width, box.height, Math.min(face.radius, 12), 2);
  const dropFilter = shadow && shadow !== 'none' ? 'drop-shadow(0 4px 10px rgba(15,23,42,0.14))' : undefined;

  return (
    <div
      className="relative"
      data-style-kind={face.kind}
      style={{
        width: box.width,
        height: box.height,
        outline: selected ? `${tokens.selection.width}px solid ${tokens.selection.color}` : undefined,
        outlineOffset: selected ? tokens.selection.offset : undefined,
      }}
    >
      <svg
        width={box.width}
        height={box.height}
        viewBox={`0 0 ${box.width} ${box.height}`}
        style={{ display: 'block', overflow: 'visible', filter: dropFilter }}
      >
        <path
          d={path}
          fill={face.fill}
          stroke={face.borderWidth ? face.borderColor : 'none'}
          strokeWidth={face.borderWidth || 0}
          strokeLinejoin="round"
        />
      </svg>
      <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
        <div
          className="flex items-center justify-center text-center px-2"
          style={{ gap: 4, maxWidth: box.innerTextWidth }}
        >
          <FlowGlyph face={{ ...face, iconSize: Math.min(face.iconSize, 14) }} />
          <ClampedNodeLabel
            text={nodeData.label}
            className="min-w-0 leading-tight"
            style={{ color: face.labelColor, fontFamily: face.fontFamily, fontWeight: face.fontWeight, fontSize: 11 }}
          />
        </div>
      </div>
      <FlowHandles accent={handleColor} slots={readFlowHandleSlots(data)} />
    </div>
  );
});
StyledDecisionNode.displayName = 'StyledDecisionNode';
