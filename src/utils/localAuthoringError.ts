// Local skill and MCP authoring failures stay on this device.
// The message is a parser or host error. It has no cloud retry and no remote control.
import { applyBoardSource } from './sourceText';
import type { BoardMode } from './boardManager';

export const LOCAL_AUTHORING_ERROR_LEAD = 'Local skill or MCP authoring failed.';

const STORAGE_KEY = 'diagram-tool.local-authoring-error';

export function localAuthoringError(detail: string): string {
  const text = detail.trim();
  if (text.startsWith(LOCAL_AUTHORING_ERROR_LEAD)) return text;
  if (!text) return `${LOCAL_AUTHORING_ERROR_LEAD} The source could not be read.`;
  return `${LOCAL_AUTHORING_ERROR_LEAD} ${text}`;
}

export function isLocalAuthoringError(message: string): boolean {
  return message.trim().startsWith(LOCAL_AUTHORING_ERROR_LEAD);
}

/** Same source check `create_board` uses. Null means the source can be stored. */
export function localAuthoringSourceError(source: string, mode: BoardMode): string | null {
  if (!source.trim()) return localAuthoringError('The source is empty.');
  const result = applyBoardSource(source, mode);
  if (result.ok) return null;
  return localAuthoringError(result.error);
}

export function rememberLocalAuthoringError(detail: string): string {
  const message = localAuthoringError(detail);
  try {
    sessionStorage.setItem(STORAGE_KEY, message);
  } catch {
    // A blocked session store still lets the caller show `message` in the page.
  }
  return message;
}

export function readLocalAuthoringError(): string | null {
  try {
    const value = sessionStorage.getItem(STORAGE_KEY);
    return value && value.trim() ? value : null;
  } catch {
    return null;
  }
}

export function clearLocalAuthoringError(): void {
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore a blocked session store.
  }
}
