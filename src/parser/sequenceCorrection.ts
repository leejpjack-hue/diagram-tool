import { messageLineIndices, parseSequenceSource } from '../components/Sequence/sequenceParser';
import { renameParticipant } from '../components/Sequence/sequenceEdit';
import { plainSequenceToMermaid, type PlainSequenceLine } from './plainSequence';
import { analyzeMessagesToBoard, type SequenceArrowStyle, type SequenceDesignCheckRow, type SequenceDesignCheckRowKind } from './sequenceDesignCheck';

type Analysis = NonNullable<ReturnType<typeof analyzeMessagesToBoard>>;
export const SEQUENCE_FIX_REQUEST_FORMAT_LOCK = 'Reply in Type messages, not Mermaid or JSON.';

export function formatSequenceFixRequest(rows: readonly SequenceDesignCheckRow[], messagesText: string): string | null {
  const body = messagesText.replace(/^\n+|\n+$/g, '');
  if (!rows.length || !body.trim()) return null;
  return `${SEQUENCE_FIX_REQUEST_FORMAT_LOCK} Return the full Type messages, change only the listed lines, and keep all other lines unchanged.\n\nFlagged differences:\n${rows.map(r => `- ${r.tag}: ${r.message}`).join('\n')}\n\nCurrent Type messages:\n${body}`;
}

export type SequenceCorrectionOp = 'added' | 'changed';
export type SequenceCorrectionChange =
  | { op: SequenceCorrectionOp; target: 'participant'; label: string; beforeLabel?: string }
  | { op: SequenceCorrectionOp; target: 'branch'; keyword: string; label: string; beforeLabel?: string }
  | { op: SequenceCorrectionOp; target: 'message'; from: string; to: string; text: string; kind: SequenceArrowStyle; beforeFrom?: string; beforeTo?: string; beforeText?: string; beforeKind?: SequenceArrowStyle };
export interface SequenceLineCorrection { messagesText: string; dsl: string; changes: SequenceCorrectionChange[]; lineIndex: number }

const RESERVED = new Set('sequencediagram autonumber activate deactivate title participant actor note loop alt opt par critical break else and end'.split(' '));
const arrowToken = (k: SequenceArrowStyle) => (k === 'reply' ? '-->>' : k === 'async' ? '-)' : '->>');
const arrowName = (k: SequenceArrowStyle) => (k === 'dashed-async' ? 'dashed async' : k);
const q = (t: string) => (t ? `"${t}"` : '(empty)');
const indentOf = (s: string) => s.match(/^(\s*)/)?.[1] ?? '';
const nonBlankEnd = (ls: string[]) => { let e = ls.length; while (e > 0 && !ls[e - 1].trim()) e--; return e; };
const splice = (dsl: string, at: number, del: number, ...add: string[]) => { const ls = dsl.split('\n'); ls.splice(at, del, ...add); return ls.join('\n'); };

export const suggestSequenceCorrectionLine = (messagesText: string, lineIndex: number): string | null => messagesText.split('\n')[lineIndex] ?? null;

export function formatSequenceCorrectionChange(c: SequenceCorrectionChange): string {
  if (c.target === 'participant') return `${c.op} participant ${c.op === 'changed' && c.beforeLabel && c.beforeLabel !== c.label ? `"${c.beforeLabel}" → "${c.label}"` : `"${c.label}"`}`;
  if (c.target === 'branch') {
    const f = (l: string) => (l ? `"${l}"` : '(unlabeled)');
    return `${c.op} ${c.keyword} branch ${c.op === 'changed' && c.beforeLabel !== undefined && c.beforeLabel !== c.label ? `${f(c.beforeLabel)} → ${f(c.label)}` : f(c.label)}`;
  }
  if (c.op === 'added') return `added message ${c.from} → ${c.to} ${q(c.text)} (${arrowName(c.kind)})`;
  const ends = (c.beforeFrom && c.beforeFrom !== c.from) || (c.beforeTo && c.beforeTo !== c.to);
  const parts = [
    ends ? `${c.beforeFrom ?? c.from} → ${c.beforeTo ?? c.to} to ${c.from} → ${c.to}` : '',
    c.beforeText !== undefined && c.beforeText !== c.text ? `${q(c.beforeText)} → ${q(c.text)}` : '',
    c.beforeKind !== undefined && c.beforeKind !== c.kind ? `${arrowName(c.beforeKind)} → ${arrowName(c.kind)}` : '',
  ].filter(Boolean);
  return parts.length ? `changed message ${ends ? q(c.text) : `${c.from} → ${c.to}`} (${parts.join(', ')})` : `changed message ${c.from} → ${c.to} ${q(c.text)}`;
}

function updateComment(dsl: string, text: string, insert: boolean): string {
  const ls = dsl.split('\n'), s = ls.findIndex(l => l.trim() === '%% @type-messages');
  const e = s < 0 ? -1 : ls.findIndex((l, i) => i > s && l.trim() === '%% @type-messages-end');
  const body = text.trim().split('\n').map(l => (l ? `%% ${l}` : '%%'));
  if (s >= 0 && e >= 0) return [...ls.slice(0, s + 1), ...body, ...ls.slice(e)].join('\n');
  return insert ? ['%% @type-messages', ...body, '%% @type-messages-end', ...ls].join('\n') : dsl;
}

type FrameLines = { indent: string; sections: Array<{ header: number; end: number }>; end: number };

function locateFrames(dsl: string): FrameLines[] {
  const ls = dsl.split('\n'), out: FrameLines[] = [], stack: Array<FrameLines | null> = [];
  for (let i = 0; i < ls.length; i++) {
    const t = ls[i].trim();
    if (!t || t.startsWith('%%') || t.startsWith('#')) continue;
    if (/^box\b/i.test(t)) stack.push(null);
    else if (/^(loop|alt|opt|par|critical|break)\b/i.test(t)) {
      const f: FrameLines = { indent: indentOf(ls[i]), sections: [{ header: i, end: ls.length }], end: ls.length };
      out.push(f); stack.push(f);
    } else if (/^(else|and)\b/i.test(t)) {
      const top = stack[stack.length - 1];
      if (top) { top.sections[top.sections.length - 1].end = i; top.sections.push({ header: i, end: ls.length }); }
    } else if (/^end\b/i.test(t)) {
      const top = stack.pop();
      if (top) { top.sections[top.sections.length - 1].end = i; top.end = i; }
    }
  }
  return out;
}

function allocateId(name: string, used: Set<string>): string {
  let b = name.replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
  if (!b || /^\d/.test(b)) b = `P_${b || 'x'}`;
  if (RESERVED.has(b.toLowerCase())) b = `${b}_p`;
  let id = b;
  for (let n = 2; used.has(id); n++) id = `${b}_${n}`;
  used.add(id);
  return id;
}

function insertParticipant(dsl: string, id: string, name: string): string {
  const ls = dsl.split('\n');
  let at = 0;
  for (let i = 0; i < ls.length; i++) {
    const t = ls[i].trim();
    if (/^(?:create\s+)?(?:participant|actor)\b/i.test(t)) at = i + 1;
    else if (at === 0 && /^(?:sequenceDiagram|title)\b/i.test(t)) at = i + 1;
  }
  return splice(dsl, at, 0, id === name ? `participant ${id}` : `participant ${id} as ${name}`);
}

function ensureParticipant(dsl: string, name: string, a: Analysis, changes: SequenceCorrectionChange[]) {
  const hit = a.actual.participants.find(p => p.name === name) ?? a.matchedParticipants.get(name);
  if (hit) return { dsl, id: hit.id };
  const id = allocateId(name, new Set(a.actual.participants.map(p => p.id)));
  a.actual.participants.push({ id, name, lineIndex: 0 });
  changes.push({ op: 'added', target: 'participant', label: name });
  return { dsl: insertParticipant(dsl, id, name), id };
}

function insertionPoint(dsl: string, msg: Analysis['expected']['messages'][number], a: Analysis) {
  const ls = dsl.split('\n'), top = msg.branchStack[msg.branchStack.length - 1];
  const mapped = top ? a.matchedSections.get(`${top.frameIndex}:${top.sectionIndex}`) : undefined;
  if (mapped) {
    const [fi, si] = mapped.split(':').map(Number), fl = locateFrames(dsl)[fi];
    if (fl?.sections[si]) return { at: fl.sections[si].end, indent: `${fl.indent}  ` };
  }
  const raw = messageLineIndices(dsl);
  for (let i = msg.index - 1; i >= 0; i--) {
    const ai = a.matchedMessages.get(i);
    if (ai !== undefined && raw[ai] !== undefined) return { at: raw[ai] + 1, indent: indentOf(ls[raw[ai]]) };
  }
  return { at: nonBlankEnd(ls), indent: '' };
}

const findElseAt = (frames: Analysis['expected']['frames'], line: number) =>
  frames.flatMap(f => f.sections.slice(1).filter(s => s.lineIndex === line).map(s => ({ frame: f, section: s })))[0];

export function applySequenceLineCorrection(input: {
  dsl: string; messagesText: string; lineIndex: number; nextLine: string; rowKind?: SequenceDesignCheckRowKind;
}): SequenceLineCorrection | null {
  if (/[\r\n]/.test(input.nextLine) || !input.nextLine.trim()) return null;
  const orig = input.messagesText.split('\n');
  if (input.lineIndex < 0 || input.lineIndex >= orig.length) return null;
  const nextText = orig.map((l, i) => (i === input.lineIndex ? input.nextLine : l)).join('\n');

  const understood: PlainSequenceLine[] = [];
  try { plainSequenceToMermaid(nextText, { understood }); } catch { return null; }
  const entry = understood.find(u => u.lineIndex === input.lineIndex);
  if (!entry || entry.warning) return null;

  const before = analyzeMessagesToBoard(input.messagesText, input.dsl);
  const after = analyzeMessagesToBoard(nextText, input.dsl);
  if (!before || !after) return null;

  let dsl = input.dsl;
  const changes: SequenceCorrectionChange[] = [], kind = input.rowKind;

  if (kind === 'changed-participant' || kind === 'missing-participant') {
    const bps = before.expected.participants.filter(p => p.lineIndex === input.lineIndex);
    const aps = after.expected.participants.filter(p => p.lineIndex === input.lineIndex);
    for (let i = 0; i < Math.max(bps.length, aps.length); i++) {
      const bp = bps[i], ap = aps[i] ?? bp;
      if (!ap) continue;
      const act = bp ? before.matchedParticipants.get(bp.name) : undefined;
      if (kind === 'changed-participant' && act) {
        if (act.name !== ap.name) { dsl = renameParticipant(dsl, act.id, ap.name); changes.push({ op: 'changed', target: 'participant', label: ap.name, beforeLabel: act.name }); }
        else if (bp && bp.name !== ap.name) changes.push({ op: 'changed', target: 'participant', label: ap.name, beforeLabel: bp.name });
      } else if (kind === 'missing-participant' && !act && !before.actual.participants.some(p => p.name === ap.name)) {
        dsl = insertParticipant(dsl, allocateId(ap.name, new Set(before.actual.participants.map(p => p.id))), ap.name);
        changes.push({ op: 'added', target: 'participant', label: ap.name });
      }
    }
  }

  const expF = after.expected.frames.find(f => f.lineIndex === input.lineIndex);
  const expE = findElseAt(after.expected.frames, input.lineIndex);
  if ((kind === 'changed-branch' || kind === 'missing-branch' || !kind) && (expF || expE)) {
    const fls = locateFrames(dsl), kw = expF ? expF.frameType : expE!.section.keyword;
    const label = expF ? expF.label : expE!.section.label, hdr = label ? `${kw} ${label}` : kw;
    const bf = expF ? before.expected.frames.find(f => f.lineIndex === input.lineIndex) : undefined;
    const be = expE ? findElseAt(before.expected.frames, input.lineIndex) : undefined;
    const mapped = expF
      ? (bf && before.matchedFrames.has(bf.frameIndex) ? [before.matchedFrames.get(bf.frameIndex)!, 0] : null)
      : (be && before.matchedSections.has(`${be.frame.frameIndex}:${be.section.sectionIndex}`)
          ? before.matchedSections.get(`${be.frame.frameIndex}:${be.section.sectionIndex}`)!.split(':').map(Number) : null);
    if (mapped && fls[mapped[0]]?.sections[mapped[1]]) {
      const [fi, si] = mapped, actLabel = before.actual.frames[fi]?.sections[si]?.label ?? before.actual.frames[fi]?.label ?? '';
      dsl = splice(dsl, fls[fi].sections[si].header, 1, `${fls[fi].indent}${hdr}`);
      changes.push({ op: 'changed', target: 'branch', keyword: kw, label, beforeLabel: actLabel !== label ? actLabel : (bf?.label ?? be?.section.label) });
    } else if (expF) {
      dsl = splice(dsl, nonBlankEnd(dsl.split('\n')), 0, hdr, 'end');
      changes.push({ op: 'added', target: 'branch', keyword: kw, label });
    } else {
      const fl = be && before.matchedFrames.has(be.frame.frameIndex) ? fls[before.matchedFrames.get(be.frame.frameIndex)!] : undefined;
      if (!fl) return null;
      dsl = splice(dsl, fl.end, 0, `${fl.indent}${hdr}`);
      changes.push({ op: 'added', target: 'branch', keyword: kw, label });
    }
  }

  const expM = after.expected.messages.find(m => m.lineIndex === input.lineIndex);
  if (expM && !kind?.endsWith('-participant') && !kind?.endsWith('-branch')) {
    const bM = before.expected.messages.find(m => m.lineIndex === input.lineIndex);
    const ai = bM !== undefined ? before.matchedMessages.get(bM.index) : undefined;
    const fE = ensureParticipant(dsl, expM.from, before, changes), tE = ensureParticipant(fE.dsl, expM.to, before, changes);
    dsl = tE.dsl;
    const raw = messageLineIndices(dsl), body = `${fE.id}${arrowToken(expM.kind)}${tE.id}: ${expM.text}`;
    if (ai !== undefined && raw[ai] !== undefined) {
      const aM = before.actual.messages[ai], ri = raw[ai];
      const moved = expM.branchStack.every(r => before.matchedSections.has(`${r.frameIndex}:${r.sectionIndex}`))
        && expM.branchStack.map(r => before.matchedSections.get(`${r.frameIndex}:${r.sectionIndex}`)).join('/')
          !== aM.branchStack.map(r => `${r.frameIndex}:${r.sectionIndex}`).join('/');
      if (moved) {
        const without = splice(dsl, ri, 1), pt = insertionPoint(without, expM, before);
        dsl = splice(without, pt.at, 0, `${pt.indent}${body}`);
      } else {
        dsl = splice(dsl, ri, 1, `${indentOf(dsl.split('\n')[ri])}${body}`);
      }
      const from = before.actual.participants.find(p => p.id === fE.id)?.name ?? expM.from;
      const to = before.actual.participants.find(p => p.id === tE.id)?.name ?? expM.to;
      const diff = aM.from !== from || aM.to !== to || aM.text !== expM.text || aM.kind !== expM.kind || moved;
      if (diff || nextText !== input.messagesText) {
        const s = !diff && bM ? bM : aM;
        changes.push({ op: 'changed', target: 'message', from, to, text: expM.text, kind: expM.kind, beforeFrom: s.from, beforeTo: s.to, beforeText: s.text, beforeKind: s.kind });
      }
    } else {
      const pt = insertionPoint(dsl, expM, before);
      dsl = splice(dsl, pt.at, 0, `${pt.indent}${body}`);
      changes.push({ op: 'added', target: 'message', from: expM.from, to: expM.to, text: expM.text, kind: expM.kind });
    }
  }

  if (!changes.length) return null;
  dsl = updateComment(dsl, nextText, dsl === input.dsl && nextText !== input.messagesText);
  return parseSequenceSource(dsl).error === null ? { messagesText: nextText, dsl, changes, lineIndex: input.lineIndex } : null;
}
