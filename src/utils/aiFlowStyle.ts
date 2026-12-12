// DT-STYLE-02 — the Card default for AI-drawn flows.
//
// A flow whose content arrives from AI (a pasted AI reply, a type-to-flow
// skill run, a skill-authored or local MCP board with no saved style) renders
// in the Card style. A flow a person draws, and any older file with no saved
// style, keep Clean. A style a person picked, or a board with a saved style,
// is never overridden.

import { useDiagramStore } from '../store/diagramStore';

/** The style an AI-origin flow board takes when no style is already decided. */
export function aiFlowDefaultStyle(): 'card' | null {
  const state = useDiagramStore.getState();
  if (state.diagramMode !== 'flow') return null;
  if (state.isReadOnlyShared) return null;
  if (state.styleChosen) return null;
  if (state.iconStyle !== 'clean') return null;
  return 'card';
}

/** Apply the Card default for AI-origin flow content. No-op when a style is already chosen or saved. */
export function applyAiFlowDefaultStyle(): void {
  if (aiFlowDefaultStyle() !== 'card') return;
  useDiagramStore.getState().setIconStyle('card', false);
}

/**
 * Style to restore when opening a board. DT-STYLE-02: a skill-authored or
 * local-MCP flow with no saved style opens in Card; everything else keeps the
 * saved style, or Clean when the file has none.
 */
export function styleForBoardOpen(
  board: { iconStyle?: unknown; skillAuthored?: boolean; mode?: string },
): unknown {
  if (board.iconStyle != null) return board.iconStyle;
  if (board.skillAuthored === true && board.mode === 'flow') return 'card';
  return undefined;
}
