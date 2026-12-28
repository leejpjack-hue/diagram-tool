// DT-STYLE-02 — Card flow node renderer. One component paints the plain card
// face (tinted surface, circle glyph chip, dark title, mono subtitle) plus the
// infographic parts an AI-drawn flow can declare: column headings, captions,
// the column divider, LLM-calls squares, token meters, takeaway lines, plan
// circles, and the footer citation. Every other icon style renders these
// nodes as its ordinary process box; only Card has this look.

import { memo } from 'react';
import type { CSSProperties } from 'react';
import type { NodeProps } from '@xyflow/react';
import { useDiagramStore } from '../../store/diagramStore';
import { ICON_STYLES, resolveFace, type IconStyleId, type StyleTokens } from './iconStyles';
import { StyleIcon } from './icons/styles/StyleIcon';
import type { FlowNodeData } from './types';
import { readFlowHandleSlots } from './connectionRouting';
import { FlowHandles } from './FlowHandles';
import { MONO_FONT, TITLE_FONT } from './flowShapeStyle';
import { CARD_ACCENT, CARD_INK } from './cardFlowTheme';
import { ClampedNodeLabel } from './ClampedNodeLabel';

const SUBTITLE_STYLE: CSSProperties = {
  fontFamily: MONO_FONT,
  fontSize: 14,
  color: CARD_INK.muted,
};

interface CardNodeProps {
  /** Raw node data — the handle slots live on it. */
  data: unknown;
  nodeData: FlowNodeData;
  face: ReturnType<typeof resolveFace>;
  tokens: StyleTokens;
  selected?: boolean;
}

/** One node face + optional infographic body, painted only for Card. */
export const CardFlowNode = memo(({ data, selected }: NodeProps) => {
  const nodeData = data as unknown as FlowNodeData;
  const iconStyle = useDiagramStore(s => s.iconStyle) as IconStyleId;
  const face = resolveFace(iconStyle, nodeData, 'card');
  const tokens = ICON_STYLES[iconStyle];

  switch (nodeData.nodeType) {
    case 'columnhead':
      return <ColumnHead nodeData={nodeData} selected={selected} />;
    case 'caption':
      return <Caption nodeData={nodeData} />;
    case 'divider':
      return <Divider />;
    case 'calls':
      return <CallsStrip nodeData={nodeData} />;
    case 'meter':
      return <Meter nodeData={nodeData} />;
    case 'takeaway':
      return <Takeaway nodeData={nodeData} />;
    case 'citation':
      return <Citation nodeData={nodeData} />;
    case 'plan':
      return <PlanCircles nodeData={nodeData} face={face} tokens={tokens} selected={selected} data={data} />;
    default:
      break;
  }

  return (
    <div
      className="relative"
      data-card-node="process"
      data-style-kind={face.kind}
      style={{
        width: 340,
        background: face.fill,
        border: `${face.borderWidth}px solid ${face.borderColor}`,
        borderRadius: face.radius,
        padding: '14px 16px',
        boxShadow: 'none',
        outline: selected ? `${tokens.selection.width}px solid ${tokens.selection.color}` : undefined,
        outlineOffset: selected ? tokens.selection.offset : undefined,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
        <span
          aria-hidden
          data-card-part="icon-chip"
          style={{
            width: 50,
            height: 50,
            borderRadius: 999,
            border: `1.5px solid ${face.borderColor}`,
            background: 'rgba(255,255,255,0.55)',
            color: face.color,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
          }}
        >
          <StyleIcon name={face.icon} size={20} strokeWidth={1.75} decorative cardGlyph />
        </span>
        <span style={{ minWidth: 0 }}>
          <ClampedNodeLabel
            text={nodeData.label}
            style={{
              color: face.labelColor,
              fontFamily: face.fontFamily,
              fontWeight: face.fontWeight,
              fontSize: 24,
              lineHeight: 1.2,
            }}
          />
          {nodeData.system && (
            <span style={{ display: 'block', marginTop: 2, ...SUBTITLE_STYLE }}>{nodeData.system}</span>
          )}
        </span>
      </div>
      {kindOf(nodeData) === 'agent' && (
        <span aria-hidden data-card-part="ellipsis" style={{ position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)', display: 'inline-flex', gap: 3 }}>
          {[0, 1, 2].map(i => (
            <span key={i} style={{ width: 4, height: 4, borderRadius: 99, background: '#b9afcf' }} />
          ))}
        </span>
      )}
      <FlowHandles accent={face.borderColor} slots={readFlowHandleSlots(data)} />
    </div>
  );
});

CardFlowNode.displayName = 'CardFlowNode';

function kindOf(nodeData: FlowNodeData): string {
  if (nodeData.role) return nodeData.role === 'model' ? 'agent' : nodeData.role;
  return 'step';
}

function ColumnHead({ nodeData, selected }: { nodeData: FlowNodeData; selected?: boolean }) {
  const color = nodeData.color ?? CARD_INK.dark;
  return (
    <div
      className="relative"
      data-card-node="columnhead"
      style={{ width: 'max-content', padding: '4px 6px', outline: selected ? '3px solid #8b5cf6' : undefined }}
    >
      <div data-card-part="column-title" style={{ color, fontFamily: '"Card Inter", Inter, system-ui, sans-serif', fontWeight: 600, fontSize: 38, lineHeight: 1.05 }}>
        {nodeData.label}
      </div>
      {nodeData.system && (
        <div style={{ marginTop: 12, fontFamily: MONO_FONT, fontSize: 13, color: CARD_INK.muted }}>
          {nodeData.system}
        </div>
      )}
    </div>
  );
}

function Caption({ nodeData }: { nodeData: FlowNodeData }) {
  return (
    <div
      className="relative"
      data-card-node="caption"
      style={{ padding: '2px 4px', color: nodeData.color ?? CARD_INK.dark, fontFamily: TITLE_FONT, fontWeight: 700, fontSize: 20 }}
    >
      {nodeData.label}
    </div>
  );
}

function Divider() {
  return (
    <div className="relative" data-card-node="divider" style={{ width: 14, height: 1068 }}>
      <span
        aria-hidden
        data-card-part="divider-line"
        style={{ position: 'absolute', left: '50%', top: 5, bottom: 5, width: 2, transform: 'translateX(-50%)', background: CARD_ACCENT.divider }}
      />
      <span aria-hidden data-card-part="divider-dot-top" style={{ position: 'absolute', left: '50%', top: 0, width: 7, height: 7, borderRadius: 99, transform: 'translateX(-50%)', background: CARD_ACCENT.divider }} />
      <span aria-hidden data-card-part="divider-dot-bottom" style={{ position: 'absolute', left: '50%', bottom: 0, width: 7, height: 7, borderRadius: 99, transform: 'translateX(-50%)', background: CARD_ACCENT.divider }} />
    </div>
  );
}

function CallsStrip({ nodeData }: { nodeData: FlowNodeData }) {
  const total = Math.max(1, Math.min(12, nodeData.calls ?? 6));
  const filled = Math.max(0, Math.min(total, nodeData.filled ?? 0));
  const dot = Math.max(0, Math.min(total, nodeData.dot ?? 0));
  return (
    <div className="relative" data-card-node="calls" style={{ width: 300, padding: '2px 2px' }}>
      <div style={{ textAlign: 'center', fontFamily: MONO_FONT, fontSize: 14, color: CARD_INK.muted }}>
        {nodeData.label}
      </div>
      <div data-card-part="calls-squares" style={{ marginTop: 9, display: 'flex', justifyContent: 'center', gap: 12 }}>
        {Array.from({ length: total }, (_, i) => {
          const isFilled = i < filled;
          const hasDot = i + 1 === dot;
          return (
            <span
              key={i}
              data-card-square={isFilled ? 'filled' : hasDot ? 'dot' : 'open'}
              style={{
                width: 33,
                height: 33,
                borderRadius: 9,
                background: isFilled ? CARD_ACCENT.callFilled : 'transparent',
                border: isFilled ? 'none' : `1.5px solid ${CARD_ACCENT.callOutline}`,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {hasDot && !isFilled && <span style={{ width: 6, height: 6, borderRadius: 99, background: CARD_ACCENT.callFilled }} />}
            </span>
          );
        })}
      </div>
    </div>
  );
}

function Meter({ nodeData }: { nodeData: FlowNodeData }) {
  const share = Math.max(0, Math.min(100, nodeData.fill ?? 0));
  const tone = nodeData.color ?? (nodeData.fill !== undefined && nodeData.fill > 30 ? CARD_ACCENT.coral : CARD_ACCENT.sage);
  return (
    <div className="relative" data-card-node="meter" style={{ width: 340, padding: '2px 2px' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 }}>
        <span style={{ fontFamily: MONO_FONT, fontSize: 15, color: CARD_INK.muted }}>{nodeData.label}</span>
        <span data-card-part="meter-value" style={{ fontFamily: MONO_FONT, fontSize: 19, fontWeight: 600, color: CARD_INK.dark }}>
          {nodeData.value}
        </span>
      </div>
      <div data-card-part="meter-track" style={{ marginTop: 9, height: 14, borderRadius: 999, background: CARD_ACCENT.track, overflow: 'hidden' }}>
        <div data-card-part="meter-fill" style={{ width: `${share}%`, height: '100%', borderRadius: 999, background: tone }} />
      </div>
    </div>
  );
}

function Takeaway({ nodeData }: { nodeData: FlowNodeData }) {
  const good = nodeData.tone !== 'bad';
  return (
    <div className="relative" data-card-node="takeaway" style={{ width: 340, display: 'flex', gap: 11, alignItems: 'flex-start', padding: '2px 2px' }}>
      <span
        aria-hidden
        data-card-part="takeaway-icon"
        style={{
          width: 26,
          height: 26,
          borderRadius: 99,
          border: `1.5px solid ${good ? CARD_ACCENT.good : CARD_ACCENT.bad}`,
          color: good ? CARD_ACCENT.good : CARD_ACCENT.bad,
          background: good ? 'rgba(21,128,61,0.08)' : 'rgba(219,39,119,0.07)',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: 13,
          fontWeight: 700,
          flexShrink: 0,
          lineHeight: 1,
        }}
      >
        {good ? '✓' : '✕'}
      </span>
      <span style={{ fontFamily: TITLE_FONT, fontSize: 16, lineHeight: 1.4, color: '#3d4450', paddingTop: 3, maxWidth: 258 }}>
        {nodeData.label}
      </span>
    </div>
  );
}

function Citation({ nodeData }: { nodeData: FlowNodeData }) {
  return (
    <div
      className="relative"
      data-card-node="citation"
      style={{ padding: '2px 2px', fontFamily: MONO_FONT, fontSize: 13.5, color: CARD_INK.faint }}
    >
      {nodeData.label}
    </div>
  );
}

function PlanCircles({ nodeData, face, tokens, selected, data }: CardNodeProps) {
  const states = (nodeData.plan ?? '').split(',').map(s => s.trim()).filter(Boolean);
  const list = states.length > 0 ? states : ['filled', 'open'];
  return (
    <div
      className="relative"
      data-card-node="plan"
      data-style-kind={face.kind}
      style={{
        width: 340,
        background: face.fill,
        border: `${face.borderWidth}px solid ${face.borderColor}`,
        borderRadius: face.radius,
        padding: '18px 18px 20px',
        outline: selected ? `${tokens.selection.width}px solid ${tokens.selection.color}` : undefined,
        outlineOffset: selected ? tokens.selection.offset : undefined,
      }}
    >
      <div style={{ color: face.labelColor, fontFamily: face.fontFamily, fontWeight: 700, fontSize: 24 }}>
        {nodeData.label}
      </div>
      <div data-card-part="plan-circles" style={{ marginTop: 12, display: 'flex', alignItems: 'center' }}>
        {list.map((state, i) => (
          <span key={i} style={{ display: 'inline-flex', alignItems: 'center' }}>
            {i > 0 && <span aria-hidden style={{ width: 32, height: 1.5, background: CARD_ACCENT.sage }} />}
            <span
              data-card-circle={state}
              style={{
                width: 24,
                height: 24,
                borderRadius: 99,
                background: state === 'filled' ? '#6f9448' : 'transparent',
                border: state === 'dashed'
                  ? '1.5px dashed #6f9448'
                  : `1.5px solid ${state === 'filled' ? '#6f9448' : '#8fae6b'}`,
              }}
            />
          </span>
        ))}
      </div>
      <FlowHandles accent={face.borderColor} slots={readFlowHandleSlots(data)} />
    </div>
  );
}

/**
 * Card decision diamond. The title sits in the wide middle of the diamond,
 * clear of the points where arrows arrive. A lock with no title is only used
 * when the node has nothing to say.
 */
export const CardDecisionNode = memo(({ data, selected }: NodeProps) => {
  const nodeData = data as unknown as FlowNodeData;
  const iconStyle = useDiagramStore(s => s.iconStyle) as IconStyleId;
  const face = resolveFace(iconStyle, { ...nodeData, nodeType: nodeData.nodeType ?? 'decision' }, 'diamond');
  const tokens = ICON_STYLES[iconStyle];
  const title = nodeData.label?.trim();
  // The rotated square's vertices are the diamond points. Size it so those
  // points meet the node edge, and keep the corner tight so the point is a point.
  const diamondSide = 120 / Math.SQRT2;
  const diamondInset = (120 - diamondSide) / 2;
  return (
    <div className="relative" data-card-node="decision" data-style-kind={face.kind} style={{ width: 120, height: 120 }}>
      <div
        className="absolute transform rotate-45"
        style={{
          inset: diamondInset,
          background: face.fill,
          border: face.borderWidth ? `${face.borderWidth}px solid ${face.borderColor}` : 'none',
          borderRadius: 2,
          outline: selected ? `${tokens.selection.width}px solid ${tokens.selection.color}` : undefined,
          outlineOffset: selected ? tokens.selection.offset : undefined,
        }}
      />
      {title ? (
        <div
          className="absolute flex items-center justify-center text-center"
          style={{ left: 22, right: 22, top: 36, bottom: 36, pointerEvents: 'none' }}
        >
          <ClampedNodeLabel
            cardPart="decision-title"
            text={title}
            style={{
              color: face.labelColor,
              fontFamily: face.fontFamily,
              fontWeight: 650,
              fontSize: 12.5,
              lineHeight: 1.15,
              maxWidth: 78,
            }}
          />
        </div>
      ) : (
        <div className="absolute inset-0 flex items-center justify-center" style={{ color: face.color }}>
          <StyleIcon name={face.icon} size={20} strokeWidth={1.75} decorative cardGlyph />
        </div>
      )}
      <FlowHandles accent={face.borderColor} slots={readFlowHandleSlots(data)} />
    </div>
  );
});

CardDecisionNode.displayName = 'CardDecisionNode';
