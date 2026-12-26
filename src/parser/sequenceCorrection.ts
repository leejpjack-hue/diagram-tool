import { messageLineIndices, parseSequenceSource } from '../components/Sequence/sequenceParser';
import { renameParticipant } from '../components/Sequence/sequenceEdit';
import { plainSequenceToMermaid, type PlainSequenceLine } from './plainSequence';
import { analyzeMessagesToBoard, type SequenceArrowStyle, type SequenceDesignCheckRow, type SequenceDesignCheckRowKind } from './sequenceDesignCheck';

type BoardAnalysis = NonNullable<ReturnType<typeof analyzeMessagesToBoard>>;

export const SEQUENCE_FIX_REQUEST_FORMAT_LOCK = 'Reply in Type messages, not Mermaid or JSON.';

/** Short plain-text fix request listing only the flagged Sequence Design check rows. */
export function formatSequenceFixRequest(rows: readonly SequenceDesignCheckRow[], messagesText: string): string | null {
  const normalized = messagesText.replace(/^\n+|\n+$/g, '');
  if (rows.length === 0 || !normalized.trim()) return null;
  const listed = rows.map(row => `- ${row.tag}: ${row.message}`).join('\n');
  return `${SEQUENCE_FIX_REQUEST_FORMAT_LOCK} Return the full Type messages, change only the listed lines, and keep all other lines unchanged.\n\nFlagged differences:\n${listed}\n\nCurrent Type messages:\n${normalized}`;
}

// DT-SEQ-FIX-10: local single-line Fix as text for Sequence Design check.
export type SequenceCorrectionOp = 'added' | 'changed';
export type SequenceCorrectionChange =
  | { op: SequenceCorrectionOp; target: 'participant'; label: string; beforeLabel?: string }
  | { op: SequenceCorrectionOp; target: 'branch'; keyword: string; label: string; beforeLabel?: string }
  | {
      op: SequenceCorrectionOp; target: 'message'; from: string; to: string; text: string; kind: SequenceArrowStyle;
      beforeFrom?: string; beforeTo?: string; beforeText?: string; beforeKind?: SequenceArrowStyle;
    };
export interface SequenceLineCorrection { messagesText: string; dsl: string; changes: SequenceCorrectionChange[]; lineIndex: number }

const RESERVED_IDS = new Set('sequencediagram autonumber activate deactivate title participant actor note loop alt opt par critical break else and end'.split(' '));
const arrowToken = (kind: SequenceArrowStyle) => (kind === 'reply' ? '-->>' : kind === 'async' ? '-)' : '->>');
const arrowName = (kind: SequenceArrowStyle) => (kind === 'dashed-async' ? 'dashed async' : kind);
const quote = (text: string) => (text ? `"${text}"` : '(empty)');
const leadingIndent = (line: string) => line.match(/^(\s*)/)?.[1] ?? '';

function nonBlankEnd(lines: string[]): number {
  let end = lines.length;
  while (end > 0 && !lines[end - 1].trim()) end--;
  return end;
}

function spliceLines(dsl: string, start: number, deleteCount: number, ...inserted: string[]): string {
  const lines = dsl.split('\n');
  lines.splice(start, deleteCount, ...inserted);
  return lines.join('\n');
}

/** Suggest a replacement for one Type messages line without mutating anything. */
export function suggestSequenceCorrectionLine(messagesText: string, lineIndex: number): string | null {
  return messagesText.split('\n')[lineIndex] ?? null;
}

export function formatSequenceCorrectionChange(change: SequenceCorrectionChange): string {
  if (change.target === 'participant') {
    const label = change.op === 'changed' && change.beforeLabel && change.beforeLabel !== change.label
      ? `"${change.beforeLabel}" → "${change.label}"` : `"${change.label}"`;
    return `${change.op} participant ${label}`;
  }
  if (change.target === 'branch') {
    const fmt = (label: string) => (label ? `"${label}"` : '(unlabeled)');
    const label = change.op === 'changed' && change.beforeLabel !== undefined && change.beforeLabel !== change.label
      ? `${fmt(change.beforeLabel)} → ${fmt(change.label)}` : fmt(change.label);
    return `${change.op} ${change.keyword} branch ${label}`;
  }
  if (change.op === 'added') return `added message ${change.from} → ${change.to} ${quote(change.text)} (${arrowName(change.kind)})`;
  const endsChanged = (change.beforeFrom && change.beforeFrom !== change.from) || (change.beforeTo && change.beforeTo !== change.to);
  const parts = [
    endsChanged ? `${change.beforeFrom ?? change.from} → ${change.beforeTo ?? change.to} to ${change.from} → ${change.to}` : '',
    change.beforeText !== undefined && change.beforeText !== change.text ? `${quote(change.beforeText)} → ${quote(change.text)}` : '',
    change.beforeKind !== undefined && change.beforeKind !== change.kind ? `${arrowName(change.beforeKind)} → ${arrowName(change.kind)}` : '',
  ].filter(Boolean);
  return parts.length > 0
    ? `changed message ${endsChanged ? quote(change.text) : `${change.from} → ${change.to}`} (${parts.join(', ')})`
    : `changed message ${change.from} → ${change.to} ${quote(change.text)}`;
}

function updateTypeMessagesComment(dsl: string, nextMessagesText: string, insertIfMissing: boolean): string {
  const lines = dsl.split('\n');
  const start = lines.findIndex(line => line.trim() === '%% @type-messages');
  const end = start < 0 ? -1 : lines.findIndex((line, i) => i > start && line.trim() === '%% @type-messages-end');
  const body = nextMessagesText.trim().split('\n').map(line => (line ? `%% ${line}` : '%%'));
  if (start >= 0 && end >= 0) return [...lines.slice(0, start + 1), ...body, ...lines.slice(end)].join('\n');
  return insertIfMissing ? ['%% @type-messages', ...body, '%% @type-messages-end', ...lines].join('\n') : dsl;
}

type FrameRange = { indent: string; sections: Array<{ headerLine: number; endLine: number }>; endLine: number };

function locateFrameLines(dsl: string): FrameRange[] {
  const lines = dsl.split('\n');
  const frames: FrameRange[] = [];
  const stack: Array<FrameRange | null> = [];
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.startsWith('%%') || trimmed.startsWith('#')) continue;
    if (/^box\b/i.test(trimmed)) stack.push(null);
    else if (/^(loop|alt|opt|par|critical|break)\b/i.test(trimmed)) {
      const frame: FrameRange = { indent: leadingIndent(lines[i]), sections: [{ headerLine: i, endLine: lines.length }], endLine: lines.length };
      frames.push(frame);
      stack.push(frame);
    } else if (/^(else|and)\b/i.test(trimmed)) {
      const top = stack[stack.length - 1];
      if (top) {
        top.sections[top.sections.length - 1].endLine = i;
        top.sections.push({ headerLine: i, endLine: lines.length });
      }
    } else if (/^end\b/i.test(trimmed)) {
      const top = stack.pop();
      if (top) {
        top.sections[top.sections.length - 1].endLine = i;
        top.endLine = i;
      }
    }
  }
  return frames;
}

function allocateParticipantId(name: string, used: Set<string>): string {
  let base = name.replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
  if (!base || /^\d/.test(base)) base = `P_${base || 'x'}`;
  if (RESERVED_IDS.has(base.toLowerCase())) base = `${base}_p`;
  let id = base;
  for (let n = 2; used.has(id); n++) id = `${base}_${n}`;
  used.add(id);
  return id;
}

function insertParticipantDecl(dsl: string, id: string, name: string): string {
  const lines = dsl.split('\n');
  let insertAt = 0;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (/^(?:create\s+)?(?:participant|actor)\b/i.test(trimmed)) insertAt = i + 1;
    else if (insertAt === 0 && /^(?:sequenceDiagram|title)\b/i.test(trimmed)) insertAt = i + 1;
  }
  return spliceLines(dsl, insertAt, 0, id === name ? `participant ${id}` : `participant ${id} as ${name}`);
}

function ensureParticipant(dsl: string, name: string, analysis: BoardAnalysis, changes: SequenceCorrectionChange[]) {
  const existing = analysis.actual.participants.find(p => p.name === name) ?? analysis.matchedParticipants.get(name);
  if (existing) return { dsl, id: existing.id };
  const id = allocateParticipantId(name, new Set(analysis.actual.participants.map(p => p.id)));
  analysis.actual.participants.push({ id, name, lineIndex: 0 });
  changes.push({ op: 'added', target: 'participant', label: name });
  return { dsl: insertParticipantDecl(dsl, id, name), id };
}

function findMessageInsertionPoint(dsl: string, expectedMsg: BoardAnalysis['expected']['messages'][number], analysis: BoardAnalysis) {
  const lines = dsl.split('\n');
  const frameLines = locateFrameLines(dsl);
  const rawLines = messageLineIndices(dsl);
  const topBranch = expectedMsg.branchStack[expectedMsg.branchStack.length - 1];
  const mappedSection = topBranch ? analysis.matchedSections.get(`${topBranch.frameIndex}:${topBranch.sectionIndex}`) : undefined;
  if (mappedSection) {
    const [frameIdx, sectionIdx] = mappedSection.split(':').map(Number);
    const frame = frameLines[frameIdx];
    const section = frame?.sections[sectionIdx];
    if (frame && section) {
      const sectionIndent = `${frame.indent}  `;
      const targetSig = expectedMsg.branchStack.map(r => analysis.matchedSections.get(`${r.frameIndex}:${r.sectionIndex}`)).join('/');
      const actualSig = (stack: BoardAnalysis['actual']['messages'][number]['branchStack']) =>
        stack.map(r => `${r.frameIndex}:${r.sectionIndex}`).join('/');
      for (let i = expectedMsg.index - 1; i >= 0; i--) {
        const actualIdx = analysis.matchedMessages.get(i);
        if (actualIdx === undefined || rawLines[actualIdx] === undefined) continue;
        const prevActual = analysis.actual.messages[actualIdx];
        if (prevActual && actualSig(prevActual.branchStack) === targetSig) {
          return { insertAt: rawLines[actualIdx] + 1, indent: sectionIndent };
        }
      }
      for (let i = expectedMsg.index + 1; i < analysis.expected.messages.length; i++) {
        const actualIdx = analysis.matchedMessages.get(i);
        if (actualIdx === undefined || rawLines[actualIdx] === undefined) continue;
        const nextActual = analysis.actual.messages[actualIdx];
        if (nextActual && actualSig(nextActual.branchStack) === targetSig) {
          return { insertAt: rawLines[actualIdx], indent: sectionIndent };
        }
      }
      const nextNested = analysis.expected.frames.find(f =>
        f.parent?.frameIndex === topBranch.frameIndex
        && f.parent.sectionIndex === topBranch.sectionIndex
        && f.lineIndex > expectedMsg.lineIndex
        && analysis.matchedFrames.has(f.frameIndex),
      );
      if (nextNested) {
        const nestedLine = frameLines[analysis.matchedFrames.get(nextNested.frameIndex)!]?.sections[0]?.headerLine;
        if (nestedLine !== undefined) return { insertAt: nestedLine, indent: sectionIndent };
      }
      return { insertAt: section.endLine, indent: sectionIndent };
    }
  }
  for (let i = expectedMsg.index - 1; i >= 0; i--) {
    const actualIdx = analysis.matchedMessages.get(i);
    if (actualIdx === undefined || rawLines[actualIdx] === undefined) continue;
    const prevActual = analysis.actual.messages[actualIdx];
    // Never anchor a top-level message inside a preceding frame; place it after that frame's `end`.
    if (expectedMsg.branchStack.length === 0 && prevActual && prevActual.branchStack.length > 0) {
      const outerFrame = frameLines[prevActual.branchStack[0].frameIndex];
      if (outerFrame) return { insertAt: outerFrame.endLine + 1, indent: '' };
      continue;
    }
    return { insertAt: rawLines[actualIdx] + 1, indent: leadingIndent(lines[rawLines[actualIdx]]) };
  }
  return { insertAt: nonBlankEnd(lines), indent: '' };
}

function findElseSectionAt(frames: BoardAnalysis['expected']['frames'], lineIndex: number) {
  for (const frame of frames) {
    const section = frame.sections.slice(1).find(sec => sec.lineIndex === lineIndex);
    if (section) return { frame, section };
  }
  return undefined;
}

export function applySequenceLineCorrection(input: {
  dsl: string; messagesText: string; lineIndex: number; nextLine: string;
  rowKind?: SequenceDesignCheckRowKind; rowId?: string;
}): SequenceLineCorrection | null {
  if (/[\r\n]/.test(input.nextLine) || !input.nextLine.trim()) return null;
  const originalLines = input.messagesText.split('\n');
  if (input.lineIndex < 0 || input.lineIndex >= originalLines.length) return null;
  const origIndent = leadingIndent(originalLines[input.lineIndex]);
  const nextTypedLine = origIndent && !leadingIndent(input.nextLine) ? `${origIndent}${input.nextLine}` : input.nextLine;
  const nextMessagesText = originalLines.map((line, i) => (i === input.lineIndex ? nextTypedLine : line)).join('\n');

  const understood: PlainSequenceLine[] = [];
  try { plainSequenceToMermaid(nextMessagesText, { understood }); } catch { return null; }
  const parsedLine = understood.find(u => u.lineIndex === input.lineIndex);
  if (!parsedLine || parsedLine.warning) return null;

  const before = analyzeMessagesToBoard(input.messagesText, input.dsl);
  const after = analyzeMessagesToBoard(nextMessagesText, input.dsl);
  if (!before || !after) return null;

  let nextDsl = input.dsl;
  const changes: SequenceCorrectionChange[] = [];
  const kind = input.rowKind;

  // 1. Participant fix (targeted by rowId when one line introduces two participants)
  if (kind === 'changed-participant' || kind === 'missing-participant') {
    const targetId = input.rowId?.startsWith(`${kind}:`) ? input.rowId.slice(kind.length + 1) : undefined;
    const beforeParts = before.expected.participants.filter(p => p.lineIndex === input.lineIndex);
    const afterParts = after.expected.participants.filter(p => p.lineIndex === input.lineIndex);
    for (let i = 0; i < Math.max(beforeParts.length, afterParts.length); i++) {
      const beforePart = beforeParts[i];
      const afterPart = afterParts[i] ?? beforePart;
      if (!afterPart || (targetId && beforePart && beforePart.id !== targetId)) continue;
      const actualMatch = beforePart ? before.matchedParticipants.get(beforePart.name) : undefined;
      if (kind === 'changed-participant' && actualMatch) {
        if (actualMatch.name !== afterPart.name) {
          nextDsl = renameParticipant(nextDsl, actualMatch.id, afterPart.name);
          changes.push({ op: 'changed', target: 'participant', label: afterPart.name, beforeLabel: actualMatch.name });
        } else if (beforePart && beforePart.name !== afterPart.name) {
          changes.push({ op: 'changed', target: 'participant', label: afterPart.name, beforeLabel: beforePart.name });
        }
      } else if (kind === 'missing-participant' && !actualMatch && !before.actual.participants.some(p => p.name === afterPart.name)) {
        const id = allocateParticipantId(afterPart.name, new Set(before.actual.participants.map(p => p.id)));
        nextDsl = insertParticipantDecl(nextDsl, id, afterPart.name);
        changes.push({ op: 'added', target: 'participant', label: afterPart.name });
      }
    }
  }

  // 2. Branch fix (frame start or else/and divider)
  const expectedFrame = after.expected.frames.find(f => f.lineIndex === input.lineIndex);
  const expectedElse = findElseSectionAt(after.expected.frames, input.lineIndex);
  if ((kind === 'changed-branch' || kind === 'missing-branch' || !kind) && (expectedFrame || expectedElse)) {
    const frameLines = locateFrameLines(nextDsl);
    const keyword = expectedFrame ? expectedFrame.frameType : expectedElse!.section.keyword;
    const label = expectedFrame ? expectedFrame.label : expectedElse!.section.label;
    const header = label ? `${keyword} ${label}` : keyword;
    const beforeFrame = expectedFrame ? before.expected.frames.find(f => f.lineIndex === input.lineIndex) : undefined;
    const beforeElse = expectedElse ? findElseSectionAt(before.expected.frames, input.lineIndex) : undefined;
    const mappedSection = expectedFrame
      ? (beforeFrame && before.matchedFrames.has(beforeFrame.frameIndex) ? [before.matchedFrames.get(beforeFrame.frameIndex)!, 0] : null)
      : (beforeElse && before.matchedSections.has(`${beforeElse.frame.frameIndex}:${beforeElse.section.sectionIndex}`)
          ? before.matchedSections.get(`${beforeElse.frame.frameIndex}:${beforeElse.section.sectionIndex}`)!.split(':').map(Number) : null);

    if (mappedSection && frameLines[mappedSection[0]]?.sections[mappedSection[1]]) {
      const [frameIdx, sectionIdx] = mappedSection;
      const actualLabel = before.actual.frames[frameIdx]?.sections[sectionIdx]?.label ?? before.actual.frames[frameIdx]?.label ?? '';
      nextDsl = spliceLines(nextDsl, frameLines[frameIdx].sections[sectionIdx].headerLine, 1, `${frameLines[frameIdx].indent}${header}`);
      changes.push({ op: 'changed', target: 'branch', keyword, label, beforeLabel: actualLabel !== label ? actualLabel : (beforeFrame?.label ?? beforeElse?.section.label) });
    } else if (expectedFrame) {
      const parentRef = beforeFrame?.parent ?? expectedFrame.parent;
      const mappedParent = parentRef ? before.matchedSections.get(`${parentRef.frameIndex}:${parentRef.sectionIndex}`) : undefined;
      const [parentFrameIdx, parentSectionIdx] = mappedParent ? mappedParent.split(':').map(Number) : [-1, -1];
      const parentFrame = parentFrameIdx >= 0 ? frameLines[parentFrameIdx] : undefined;
      const parentSection = parentFrame?.sections[parentSectionIdx];
      if (parentFrame && parentSection) {
        const nestedIndent = `${parentFrame.indent}  `;
        nextDsl = spliceLines(nextDsl, parentSection.endLine, 0, `${nestedIndent}${header}`, `${nestedIndent}end`);
      } else {
        nextDsl = spliceLines(nextDsl, nonBlankEnd(nextDsl.split('\n')), 0, header, 'end');
      }
      changes.push({ op: 'added', target: 'branch', keyword, label });
    } else {
      const ownerFrame = beforeElse && before.matchedFrames.has(beforeElse.frame.frameIndex) ? frameLines[before.matchedFrames.get(beforeElse.frame.frameIndex)!] : undefined;
      if (!ownerFrame) return null;
      nextDsl = spliceLines(nextDsl, ownerFrame.endLine, 0, `${ownerFrame.indent}${header}`);
      changes.push({ op: 'added', target: 'branch', keyword, label });
    }
  }

  // 3. Message fix
  const expectedMsg = after.expected.messages.find(m => m.lineIndex === input.lineIndex);
  if (expectedMsg && !kind?.endsWith('-participant') && !kind?.endsWith('-branch')) {
    const beforeMsg = before.expected.messages.find(m => m.lineIndex === input.lineIndex);
    const actualIdx = beforeMsg !== undefined ? before.matchedMessages.get(beforeMsg.index) : undefined;
    const fromRef = ensureParticipant(nextDsl, expectedMsg.from, before, changes);
    const toRef = ensureParticipant(fromRef.dsl, expectedMsg.to, before, changes);
    nextDsl = toRef.dsl;
    const rawLines = messageLineIndices(nextDsl);
    const body = `${fromRef.id}${arrowToken(expectedMsg.kind)}${toRef.id}: ${expectedMsg.text}`;

    if (actualIdx !== undefined && rawLines[actualIdx] !== undefined) {
      const actualMsg = before.actual.messages[actualIdx];
      const rawLineIdx = rawLines[actualIdx];
      const movedBranch = expectedMsg.branchStack.every(r => before.matchedSections.has(`${r.frameIndex}:${r.sectionIndex}`))
        && expectedMsg.branchStack.map(r => before.matchedSections.get(`${r.frameIndex}:${r.sectionIndex}`)).join('/')
          !== actualMsg.branchStack.map(r => `${r.frameIndex}:${r.sectionIndex}`).join('/');

      if (movedBranch) {
        const withoutOld = spliceLines(nextDsl, rawLineIdx, 1);
        const point = findMessageInsertionPoint(withoutOld, expectedMsg, before);
        nextDsl = spliceLines(withoutOld, point.insertAt, 0, `${point.indent}${body}`);
      } else {
        const currentIndent = leadingIndent(nextDsl.split('\n')[rawLineIdx]);
        const topActual = actualMsg.branchStack[actualMsg.branchStack.length - 1];
        const enclosing = topActual ? locateFrameLines(nextDsl)[topActual.frameIndex] : undefined;
        const minIndent = enclosing ? `${enclosing.indent}  ` : '';
        const indent = currentIndent.length >= minIndent.length ? currentIndent : minIndent;
        nextDsl = spliceLines(nextDsl, rawLineIdx, 1, `${indent}${body}`);
      }

      const fromName = before.actual.participants.find(p => p.id === fromRef.id)?.name ?? expectedMsg.from;
      const toName = before.actual.participants.find(p => p.id === toRef.id)?.name ?? expectedMsg.to;
      const boardDiffers = actualMsg.from !== fromName || actualMsg.to !== toName || actualMsg.text !== expectedMsg.text || actualMsg.kind !== expectedMsg.kind || movedBranch;
      if (boardDiffers || nextMessagesText !== input.messagesText) {
        const prior = !boardDiffers && beforeMsg ? beforeMsg : actualMsg;
        changes.push({ op: 'changed', target: 'message', from: fromName, to: toName, text: expectedMsg.text, kind: expectedMsg.kind, beforeFrom: prior.from, beforeTo: prior.to, beforeText: prior.text, beforeKind: prior.kind });
      }
    } else {
      const point = findMessageInsertionPoint(nextDsl, expectedMsg, before);
      nextDsl = spliceLines(nextDsl, point.insertAt, 0, `${point.indent}${body}`);
      changes.push({ op: 'added', target: 'message', from: expectedMsg.from, to: expectedMsg.to, text: expectedMsg.text, kind: expectedMsg.kind });
    }
  }

  if (changes.length === 0) return null;
  nextDsl = updateTypeMessagesComment(nextDsl, nextMessagesText, nextDsl === input.dsl && nextMessagesText !== input.messagesText);
  return parseSequenceSource(nextDsl).error === null ? { messagesText: nextMessagesText, dsl: nextDsl, changes, lineIndex: input.lineIndex } : null;
}
