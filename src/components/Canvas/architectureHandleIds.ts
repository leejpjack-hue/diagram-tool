import type { ConnectionSide } from '../../store/types';

export type ArchitectureHandleKind = 'source' | 'target';

export function architectureHandleId(kind: ArchitectureHandleKind, side: ConnectionSide, slot: number): string {
  return `${kind}-${side}-${slot}`;
}

/** `source-right-0` / `target-left` → the side. Unknown ids return undefined. */
export function sideFromHandleId(id: string | null | undefined): ConnectionSide | undefined {
  if (!id) return undefined;
  const side = id.split('-')[1];
  if (side === 'top' || side === 'right' || side === 'bottom' || side === 'left') return side;
  return undefined;
}

/** `source-right-2` → `2`. Missing or non-numeric slot falls back to `0`. */
export function slotFromHandleId(id: string | null | undefined): number {
  if (!id) return 0;
  const raw = Number(id.split('-')[2]);
  return Number.isInteger(raw) && raw >= 0 ? raw : 0;
}
