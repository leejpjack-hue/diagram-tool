import { parseSequenceDiagram, type SequenceItem } from '../components/Sequence/sequenceParser';
import { plainSequenceToMermaid, type PlainSequenceLine } from './plainSequence';
import { stripListMarker } from './plainSteps';

// DT-SEQ-CHECK-09: local, read-only comparison between Type messages text and
// the live Sequence board Mermaid source. Never mutates inputs or calls network.

export type SequenceDesignCheckRowKind =
  | 'missing-participant' | 'changed-participant' | 'extra-participant'
  | 'missing-branch' | 'changed-branch' | 'extra-branch'
  | 'missing-message' | 'changed-message' | 'extra-message';

export interface SequenceDesignCheckRow {
  id: string;
  kind: SequenceDesignCheckRowKind;
  lineIndex?: number;
  lineNumber?: number;
  tag: string;
  message: string;
}

export interface SequenceDesignCheckResult {
  matches: boolean;
  summary: string;
  rows: SequenceDesignCheckRow[];
}

type ArrowKind = 'call' | 'reply' | 'async' | 'dashed-async' | 'lost';
export type SequenceArrowStyle = ArrowKind;
type BranchRef = { frameIndex: number; sectionIndex: number };
type Section = { sectionIndex: number; keyword: string; label: string; lineIndex: number };
type Frame = { frameIndex: number; frameType: string; label: string; lineIndex: number; parent?: BranchRef; sections: Section[] };
type Message = { index: number; from: string; to: string; text: string; kind: ArrowKind; lineIndex: number; branchStack: BranchRef[] };
type LineQueues = {
  starts: number[];
  elses: Array<{ lineIndex: number; keyword: 'else' | 'and' }>;
  messages: number[];
  notes: Array<{ lineIndex: number; text: string }>;
};

const FRAME_START_RE = /^(alt|loop|if|repeat|maybe|at the same time)\b/i;
const arrowOf = (m: Extract<SequenceItem, { kind: 'message' }>): ArrowKind =>
  m.arrow === 'lost' ? 'lost' : m.arrow === 'async' ? (m.dashed ? 'dashed-async' : 'async') : m.dashed ? 'reply' : 'call';
const quote = (t: string) => (t ? ` "${t}"` : '');
const arrowLabel = (k: ArrowKind) => (k === 'dashed-async' ? 'dashed async' : k);

function branchDisplayName(stack: readonly BranchRef[], frames: readonly Frame[]): string {
  const top = stack[stack.length - 1];
  const sec = top ? frames[top.frameIndex]?.sections[top.sectionIndex] : undefined;
  return !sec ? 'top level' : sec.label ? `${sec.keyword} "${sec.label}"` : `${sec.keyword} branch`;
}

function branchChangeMessage(keyword: string, fromLabel: string, toLabel: string): string {
  const head = fromLabel ? `${keyword} branch "${fromLabel}"` : `${keyword} branch`;
  return fromLabel && !toLabel
    ? `${head} lost its label on the board`
    : `${head} changed to ${toLabel ? `"${toLabel}"` : 'unlabeled'} on the board`;
}

function classifyTypedLines(messagesText: string, understood: readonly PlainSequenceLine[]): LineQueues {
  const rawLines = messagesText.split('\n');
  const queues: LineQueues = { starts: [], elses: [], messages: [], notes: [] };
  for (const { lineIndex, warning } of understood) {
    if (warning) continue;
    const raw = stripListMarker((rawLines[lineIndex] ?? '').trim()).trim();
    if (/^end\b/i.test(raw)) continue;
    if (/^else\b/i.test(raw)) queues.elses.push({ lineIndex, keyword: 'else' });
    else if (/^and\b/i.test(raw)) queues.elses.push({ lineIndex, keyword: 'and' });
    else if (FRAME_START_RE.test(raw)) queues.starts.push(lineIndex);
    else if (/^note\s+on\b/i.test(raw)) queues.notes.push({ lineIndex, text: raw });
    else queues.messages.push(lineIndex);
  }
  return queues;
}

function parseStructure(source: string, queues?: LineQueues) {
  const model = parseSequenceDiagram(source);
  const nameById = new Map(model.participants.map(p => [p.id, p.name]));
  const firstLine = new Map<string, number>();
  const frames: Frame[] = [];
  const messages: Message[] = [];
  const openStack: BranchRef[] = [];
  let startIdx = 0, elseIdx = 0, msgIdx = 0, noteIdx = 0;
  const mark = (id: string, line?: number) => { if (line !== undefined && !firstLine.has(id)) firstLine.set(id, line); };

  for (const item of model.items) {
    if (item.kind === 'frameStart') {
      const frameIndex = frames.length, label = item.label.trim(), lineIndex = queues ? (queues.starts[startIdx++] ?? 0) : 0;
      const parent = openStack[openStack.length - 1];
      frames.push({ frameIndex, frameType: item.frameType, label, lineIndex, parent: parent ? { ...parent } : undefined, sections: [{ sectionIndex: 0, keyword: item.frameType, label, lineIndex }] });
      openStack.push({ frameIndex, sectionIndex: 0 });
    } else if (item.kind === 'frameElse') {
      const info = queues ? queues.elses[elseIdx++] : undefined;
      const top = openStack[openStack.length - 1];
      if (top) {
        const frame = frames[top.frameIndex];
        const sectionIndex = frame.sections.length;
        frame.sections.push({ sectionIndex, keyword: info?.keyword ?? (frame.frameType === 'par' ? 'and' : 'else'), label: item.label.trim(), lineIndex: info?.lineIndex ?? 0 });
        top.sectionIndex = sectionIndex;
      }
    } else if (item.kind === 'frameEnd') {
      openStack.pop();
    } else if (item.kind === 'note') {
      let note = queues ? queues.notes[noteIdx++] : undefined;
      while (note && queues && note.text.endsWith(':')) note = queues.notes[noteIdx++];
      for (const id of item.targets) mark(id, note?.lineIndex);
    } else if (item.kind === 'message') {
      const lineIndex = queues ? (queues.messages[msgIdx++] ?? 0) : 0;
      mark(item.from, lineIndex);
      mark(item.to, lineIndex);
      messages.push({ index: messages.length, from: nameById.get(item.from) ?? item.from, to: nameById.get(item.to) ?? item.to, text: item.text.trim(), kind: arrowOf(item), lineIndex, branchStack: openStack.map(r => ({ ...r })) });
    }
  }

  if (queues && queues.notes.length > 0) {
    for (const p of model.participants) {
      if (firstLine.has(p.id)) continue;
      const hit = queues.notes.find(n => n.text.toLowerCase().includes(p.name.toLowerCase()));
      if (hit) firstLine.set(p.id, hit.lineIndex);
    }
  }

  return {
    participants: model.participants.map(p => ({ id: p.id, name: p.name, lineIndex: firstLine.get(p.id) ?? 0 })),
    frames,
    messages,
  };
}

function multisetOverlap(a: readonly string[], b: readonly string[]): number {
  const counts = new Map<string, number>();
  for (const text of b) if (text) counts.set(text, (counts.get(text) ?? 0) + 1);
  let score = 0;
  for (const text of a) {
    const left = text ? counts.get(text) ?? 0 : 0;
    if (left > 0) { score += 1; counts.set(text, left - 1); }
  }
  return score;
}

function pairByOverlap<E extends { label: string }, A extends { label: string }>(
  expected: readonly E[], actual: readonly A[],
  expTexts: (item: E) => string[], actTexts: (item: A) => string[],
  canPair: (e: E, a: A) => boolean,
  onPair: (e: E, a: A, sameLabel: boolean) => void,
  allowSoleFallback: boolean,
) {
  const matched = new Set<E>();
  const used = new Set<A>();
  for (const sameLabel of [true, false]) {
    const pending = expected.filter(e => !matched.has(e));
    for (const e of pending) {
      const cands = actual.filter(a => !used.has(a) && canPair(e, a) && (!sameLabel || a.label === e.label));
      const target = expTexts(e);
      let best: A | undefined;
      let top = sameLabel ? -1 : 0;
      for (const c of cands) { const s = multisetOverlap(target, actTexts(c)); if (s > top) { top = s; best = c; } }
      if (!best && !sameLabel) {
        if (allowSoleFallback && cands.length === 1 && pending.filter(p => canPair(p, cands[0])).length === 1) best = cands[0];
        else if (!allowSoleFallback && target.length === 0) best = cands.find(c => actTexts(c).length === 0);
      }
      if (best) { matched.add(e); used.add(best); onPair(e, best, sameLabel); }
    }
  }
  return { matched, used };
}

const textsInBranch = (msgs: readonly Message[], frameIndex: number, sectionIndex?: number) =>
  msgs.filter(m => m.branchStack.some(r => r.frameIndex === frameIndex && (sectionIndex === undefined || r.sectionIndex === sectionIndex))).map(m => m.text);

export function analyzeMessagesToBoard(messagesText: string, boardSource: string) {
  if (!messagesText.trim()) return null;
  const understood: PlainSequenceLine[] = [];
  let expectedMermaid: string;
  try { expectedMermaid = plainSequenceToMermaid(messagesText, { understood }); } catch { return null; }

  const exp = parseStructure(expectedMermaid, classifyTypedLines(messagesText, understood));
  const act = parseStructure(boardSource);
  const rows: SequenceDesignCheckRow[] = [];
  const addLine = (kind: SequenceDesignCheckRowKind, key: string | number, lineIndex: number, message: string) =>
    rows.push({ id: `${kind}:${key}:${lineIndex}`, kind, lineIndex, lineNumber: lineIndex + 1, tag: `Line ${lineIndex + 1}`, message });
  const addBoard = (kind: SequenceDesignCheckRowKind, key: string | number, message: string) =>
    rows.push({ id: `${kind}:${key}`, kind, tag: 'On board', message });

  // 1. Participants: exact display name -> rename -> missing / extra
  const matchedParticipants = new Map<string, { id: string; name: string }>();
  const expToAct = new Map<string, string>();
  const usedP = new Set<string>();
  for (const ep of exp.participants) {
    const exact = act.participants.find(ap => !usedP.has(ap.id) && ap.name === ep.name);
    if (exact) { usedP.add(exact.id); expToAct.set(ep.name, exact.name); matchedParticipants.set(ep.name, exact); }
  }
  for (const ep of exp.participants) {
    if (expToAct.has(ep.name)) continue;
    let renamed = act.participants.find(ap => !usedP.has(ap.id) && ap.id === ep.id);
    if (!renamed) {
      let top = 0;
      for (const ap of act.participants) {
        if (usedP.has(ap.id)) continue;
        const score = exp.messages.reduce((acc, m) => {
          if (!m.text) return acc;
          const asSender = m.from === ep.name && act.messages.some(am => am.text === m.text && am.from === ap.name && (!expToAct.get(m.to) || am.to === expToAct.get(m.to)));
          const asReceiver = m.to === ep.name && act.messages.some(am => am.text === m.text && am.to === ap.name && (!expToAct.get(m.from) || am.from === expToAct.get(m.from)));
          return acc + (asSender ? 1 : 0) + (asReceiver ? 1 : 0);
        }, 0);
        if (score > top) { top = score; renamed = ap; }
      }
    }
    if (renamed) {
      usedP.add(renamed.id);
      expToAct.set(ep.name, renamed.name);
      matchedParticipants.set(ep.name, renamed);
      addLine('changed-participant', ep.id, ep.lineIndex, `Participant "${ep.name}" renamed to "${renamed.name}" on the board`);
    } else {
      addLine('missing-participant', ep.id, ep.lineIndex, `Participant "${ep.name}" is not on the board`);
    }
  }
  for (const ap of act.participants) {
    if (!usedP.has(ap.id)) addBoard('extra-participant', ap.id, `Participant "${ap.name}" — on the board, not in your messages`);
  }

  // 2. Frames & alt/else branches
  const matchedFrame = new Map<number, number>();
  const matchedSection = new Map<string, string>();
  const { used: usedFrames } = pairByOverlap(
    exp.frames, act.frames,
    f => textsInBranch(exp.messages, f.frameIndex), f => textsInBranch(act.messages, f.frameIndex),
    (ef, af) => ef.frameType === af.frameType,
    (ef, af, same) => {
      matchedFrame.set(ef.frameIndex, af.frameIndex);
      if (!same) addLine('changed-branch', `${ef.frameIndex}:0`, ef.lineIndex, branchChangeMessage(ef.frameType, ef.label, af.label));
    },
    true,
  );
  for (const ef of exp.frames) {
    const afIdx = matchedFrame.get(ef.frameIndex);
    if (afIdx === undefined) {
      for (const s of ef.sections) addLine('missing-branch', `${ef.frameIndex}:${s.sectionIndex}`, s.lineIndex, `${s.keyword} branch${quote(s.label)} is not on the board`);
      continue;
    }
    const af = act.frames[afIdx];
    matchedSection.set(`${ef.frameIndex}:0`, `${af.frameIndex}:0`);
    const expElses = ef.sections.slice(1);
    const actElses = af.sections.slice(1);
    const { matched: matchedElses, used: usedElses } = pairByOverlap(
      expElses, actElses,
      s => textsInBranch(exp.messages, ef.frameIndex, s.sectionIndex),
      s => textsInBranch(act.messages, af.frameIndex, s.sectionIndex),
      () => true,
      (es, as, same) => {
        matchedSection.set(`${ef.frameIndex}:${es.sectionIndex}`, `${af.frameIndex}:${as.sectionIndex}`);
        if (!same) addLine('changed-branch', `${ef.frameIndex}:${es.sectionIndex}`, es.lineIndex, branchChangeMessage(es.keyword, es.label, as.label));
      },
      true,
    );
    for (const s of expElses) if (!matchedElses.has(s)) addLine('missing-branch', `${ef.frameIndex}:${s.sectionIndex}`, s.lineIndex, `${s.keyword} branch${quote(s.label)} is not on the board`);
    for (const s of actElses) if (!usedElses.has(s)) addBoard('extra-branch', `${af.frameIndex}:${s.sectionIndex}`, `${s.keyword} branch${quote(s.label)} — on the board, not in your messages`);
  }
  for (const af of act.frames) {
    if (!usedFrames.has(af)) addBoard('extra-branch', `${af.frameIndex}:0`, `${af.frameType} branch${quote(af.label)} — on the board, not in your messages`);
  }

  // 3. Messages: exact -> arrow/branch -> text edit -> endpoint change -> missing / extra
  const actSig = (stack: readonly BranchRef[]) => stack.map(r => `${r.frameIndex}:${r.sectionIndex}`).join('/');
  const expSig = (stack: readonly BranchRef[]) => {
    const mapped = stack.map(r => matchedSection.get(`${r.frameIndex}:${r.sectionIndex}`));
    return mapped.some(v => !v) ? { sig: '', dropped: true } : { sig: mapped.join('/'), dropped: false };
  };
  const sameEnds = (em: Message, am: Message) => expToAct.get(em.from) === am.from && expToAct.get(em.to) === am.to;
  const usedM = new Set<number>();
  const matchedM = new Map<number, number>();
  const pairMessages = (
    pick: (em: Message, eb: { sig: string; dropped: boolean }) => Message | undefined,
    onMatch?: (em: Message, am: Message, eb: { sig: string; dropped: boolean }) => void,
  ) => {
    for (const em of exp.messages) {
      if (matchedM.has(em.index)) continue;
      const eb = expSig(em.branchStack);
      const hit = pick(em, eb);
      if (!hit) continue;
      usedM.add(hit.index);
      matchedM.set(em.index, hit.index);
      onMatch?.(em, hit, eb);
    }
  };

  pairMessages((em, eb) => act.messages.find(am => !usedM.has(am.index) && sameEnds(em, am) && am.text === em.text && am.kind === em.kind && (eb.dropped || actSig(am.branchStack) === eb.sig)));
  pairMessages(
    em => act.messages.find(am => !usedM.has(am.index) && sameEnds(em, am) && am.text === em.text),
    (em, am, eb) => {
      const notes = [
        am.kind !== em.kind ? `changed from ${em.kind} to ${arrowLabel(am.kind)}` : '',
        !eb.dropped && actSig(am.branchStack) !== eb.sig ? `moved from ${branchDisplayName(em.branchStack, exp.frames)} to ${branchDisplayName(am.branchStack, act.frames)}` : '',
      ].filter(Boolean);
      addLine('changed-message', em.index, em.lineIndex, `${em.from} → ${em.to}${quote(em.text)} ${notes.join(' and ') || 'changed on the board'}`);
    },
  );
  pairMessages(
    (em, eb) => act.messages.find(am => !usedM.has(am.index) && sameEnds(em, am) && (eb.dropped || actSig(am.branchStack) === eb.sig)),
    (em, am) => {
      const arrowNote = am.kind !== em.kind ? ` (${em.kind} → ${arrowLabel(am.kind)})` : '';
      addLine('changed-message', em.index, em.lineIndex, `${em.from} → ${em.to} changed from ${em.text ? `"${em.text}"` : '(empty)'} to ${am.text ? `"${am.text}"` : '(empty)'}${arrowNote}`);
    },
  );
  pairMessages(
    (em, eb) => {
      if (!em.text) return undefined;
      const cands = act.messages.filter(am => !usedM.has(am.index) && am.text === em.text);
      return cands.find(am => am.kind === em.kind && (eb.dropped || actSig(am.branchStack) === eb.sig))
        ?? cands.find(am => eb.dropped || actSig(am.branchStack) === eb.sig)
        ?? cands[0];
    },
    (em, am) => addLine('changed-message', em.index, em.lineIndex, `Message "${em.text}" changed from ${em.from} → ${em.to} to ${am.from} → ${am.to}${am.kind !== em.kind ? ` (${em.kind} → ${arrowLabel(am.kind)})` : ''}`),
  );
  for (const em of exp.messages) if (!matchedM.has(em.index)) addLine('missing-message', em.index, em.lineIndex, `${em.from} → ${em.to}${quote(em.text)} is not on the board`);
  for (const am of act.messages) if (!usedM.has(am.index)) addBoard('extra-message', am.index, `${am.from} → ${am.to}${quote(am.text)} — on the board, not in your messages`);

  rows.sort((a, b) => (a.lineIndex ?? Infinity) - (b.lineIndex ?? Infinity));
  const result: SequenceDesignCheckResult = rows.length === 0
    ? { matches: true, summary: 'Matches your messages', rows: [] }
    : { matches: false, summary: rows.length === 1 ? '1 difference' : `${rows.length} differences`, rows };
  return { result, expected: exp, actual: act, matchedParticipants, matchedFrames: matchedFrame, matchedSections: matchedSection, matchedMessages: matchedM };
}

export function compareMessagesToBoard(messagesText: string, boardSource: string): SequenceDesignCheckResult | null {
  return analyzeMessagesToBoard(messagesText, boardSource)?.result ?? null;
}
