import { Position } from '@xyflow/react';

export interface NodeOutline {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The handle dot sits a few pixels outside the node, and a diamond only meets
 * the box at its four points. Move the stroke onto the painted outline.
 */
export function attachToNodeOutline(
  point: { x: number; y: number },
  position: Position | undefined,
  box: NodeOutline,
  diamond: boolean,
): { x: number; y: number } {
  let x = point.x;
  let y = point.y;
  if (position === Position.Left) x = box.x;
  else if (position === Position.Right) x = box.x + box.width;
  else if (position === Position.Top) y = box.y;
  else if (position === Position.Bottom) y = box.y + box.height;

  if (!diamond) return { x, y };

  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const hx = box.width / 2;
  const hy = box.height / 2;
  const dx = x - cx;
  const dy = y - cy;
  const norm = Math.abs(dx) / hx + Math.abs(dy) / hy;
  if (norm < 1e-6) return { x: cx, y: cy };
  // One pixel inside the diamond so a rounded point still meets the stroke.
  const scale = Math.max(0, 1 / norm - 1 / Math.max(hx, hy));
  return { x: cx + dx * scale, y: cy + dy * scale };
}

/** Same lift the flat Reviewer 2 → Run tool `ok` already uses. */
export const CARD_LABEL_CLEARANCE = 22;

/**
 * Offset a Card label off the stroke. A bottom-to-top step parks the label on
 * the horizontal crossbar, so that label lifts clear. A straight drop stays
 * beside the line.
 */
export function cardLabelShift(args: {
  sourceX: number;
  sourceY: number;
  targetX: number;
  targetY: number;
  sourcePosition?: Position;
  targetPosition?: Position;
  label: string;
}): { x: number; y: number } {
  const dx = args.targetX - args.sourceX;
  const dy = args.targetY - args.sourceY;
  const word = args.label.trim().toLowerCase();
  const reach = Math.max(24, word.length * 7.4) / 2 + 14;
  const verticalEnds = (args.sourcePosition === Position.Top || args.sourcePosition === Position.Bottom)
    && (args.targetPosition === Position.Top || args.targetPosition === Position.Bottom);
  if (verticalEnds && Math.abs(dx) >= 6) {
    return { x: 0, y: -CARD_LABEL_CLEARANCE };
  }
  if (Math.abs(dy) >= Math.abs(dx)) {
    let side = 1;
    if (word === 'yes') side = 1;
    else if (Math.abs(dx) >= 12) side = dx < 0 ? -1 : 1;
    return { x: side * reach, y: 0 };
  }
  return { x: 0, y: -CARD_LABEL_CLEARANCE };
}

/** Collapse a sub-pixel sideways offset so a vertical card arrow does not jog. */
export function straightenAlignedCardEdge(
  source: { x: number; y: number },
  target: { x: number; y: number },
  sourcePosition: Position | undefined,
  targetPosition: Position | undefined,
): { source: { x: number; y: number }; target: { x: number; y: number } } {
  const vertical = (sourcePosition === Position.Top || sourcePosition === Position.Bottom)
    && (targetPosition === Position.Top || targetPosition === Position.Bottom);
  if (vertical && Math.abs(source.x - target.x) < 6) {
    const x = (source.x + target.x) / 2;
    return { source: { ...source, x }, target: { ...target, x } };
  }
  const horizontal = (sourcePosition === Position.Left || sourcePosition === Position.Right)
    && (targetPosition === Position.Left || targetPosition === Position.Right);
  if (horizontal && Math.abs(source.y - target.y) < 6) {
    const y = (source.y + target.y) / 2;
    return { source: { ...source, y }, target: { ...target, y } };
  }
  return { source, target };
}
