import { parseSequenceDiagram, type SequenceItem } from '../components/Sequence/sequenceParser';
import { plainSequenceToMermaid, type PlainSequenceLine } from './plainSequence';

// DT-SEQ-CHECK-09: local, read-only comparison between Type messages and the
// live Sequence board Mermaid source. Never mutates inputs or calls network.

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
type BranchRef = { fi: number; si: number };
type Section = { si: number; kw: string; label: string; line: number };
type Frame = { fi: number; type: string; label: string; line: number; sections: Section[] };
type Msg = { i: number; from: string; to: string; text: string; kind: ArrowKind; line: number; stack: BranchRef[] };

const arrowOf = (m: Extract<SequenceItem, { kind: 'message' }>): ArrowKind =>
  m.arrow === 'lost' ? 'lost' : m.arrow === 'async' ? (m.dashed ? 'dashed-async' : 'async') : m.dashed ? 'reply' : 'call';
const q = (t: string) => (t ? ` "${t}"` : '');
const arrowLabel = (k: ArrowKind) => (k === 'dashed-async' ? 'dashed async' : k);

function branchName(stack: readonly BranchRef[], frames: readonly Frame[]) {
  const top = stack[stack.length - 1];
  const sec = top ? frames[top.fi]?.sections[top.si] : undefined;
  return !sec ? 'top level' : sec.label ? `${sec.kw} "${sec.label}"` : `${sec.kw} branch`;
}

function branchChangeMsg(kw: string, from: string, to: string) {
  const head = from ? `${kw} branch "${from}"` : `${kw} branch`;
  return from && !to ? `${head} lost its label on the board` : `${head} changed to ${to ? `"${to}"` : 'unlabeled'} on the board`;
}

function parseStructure(source: string, understood?: readonly PlainSequenceLine[]) {
  const model = parseSequenceDiagram(source);
  const valid = understood?.filter(u => !u.warning);
  const nameById = new Map(model.participants.map(p => [p.id, p.name]));
  const firstLine = new Map<string, number>();
  const frames: Frame[] = [];
  const messages: Msg[] = [];
  const stack: BranchRef[] = [];
  let cursor = 0;

  const mark = (id: string, line?: number) => { if (line !== undefined && !firstLine.has(id)) firstLine.set(id, line); };
  const take = (pred: (u: PlainSequenceLine) => boolean) => {
    while (valid && cursor < valid.length) {
      const u = valid[cursor++];
      if (pred(u)) return u;
    }
    return undefined;
  };

  for (const item of model.items) {
    if (item.kind === 'frameStart') {
      const u = take(l => !l.summary.includes(' → ') && /^(alt|loop|opt|par)\b/i.test(l.summary));
      const fi = frames.length;
      const label = item.label.trim();
      const line = u?.lineIndex ?? 0;
      frames.push({ fi, type: item.frameType, label, line, sections: [{ si: 0, kw: item.frameType, label, line }] });
      stack.push({ fi, si: 0 });
    } else if (item.kind === 'frameElse') {
      const u = take(l => !l.summary.includes(' → ') && /^(else|and)\b/i.test(l.summary));
      const top = stack[stack.length - 1];
      if (top) {
        const f = frames[top.fi];
        const kw = u?.summary.toLowerCase().startsWith('and') || f.type === 'par' ? 'and' : 'else';
        const si = f.sections.length;
        f.sections.push({ si, kw, label: item.label.trim(), line: u?.lineIndex ?? 0 });
        top.si = si;
      }
    } else if (item.kind === 'frameEnd') {
      if (valid && cursor < valid.length && valid[cursor].summary === 'end') cursor++;
      stack.pop();
    } else if (item.kind === 'note') {
      const u = take(l => !l.summary.includes(' → ') && l.summary.startsWith('Note over '));
      for (const id of item.targets) mark(id, u?.lineIndex);
    } else if (item.kind === 'message') {
      const u = take(l => l.summary.includes(' → '));
      mark(item.from, u?.lineIndex);
      mark(item.to, u?.lineIndex);
      messages.push({
        i: messages.length,
        from: nameById.get(item.from) ?? item.from,
        to: nameById.get(item.to) ?? item.to,
        text: item.text.trim(),
        kind: arrowOf(item),
        line: u?.lineIndex ?? 0,
        stack: stack.map(r => ({ ...r })),
      });
    }
  }
  return { participants: model.participants.map(p => ({ id: p.id, name: p.name, line: firstLine.get(p.id) ?? 0 })), frames, messages };
}

function overlap(a: readonly string[], b: readonly string[]) {
  const counts = new Map<string, number>();
  for (const t of b) if (t) counts.set(t, (counts.get(t) ?? 0) + 1);
  let score = 0;
  for (const t of a) {
    const n = t ? counts.get(t) ?? 0 : 0;
    if (n > 0) { score++; counts.set(t, n - 1); }
  }
  return score;
}

function matchSections<E extends { label: string }, A extends { label: string }>(
  expected: readonly E[], actual: readonly A[],
  expTexts: (e: E) => string[], actTexts: (a: A) => string[],
  canPair: (e: E, a: A) => boolean,
  onPair: (e: E, a: A, sameLabel: boolean) => void,
  allowSole: boolean,
) {
  const matchedE = new Set<E>();
  const usedA = new Set<A>();
  for (const sameLabel of [true, false]) {
    const pending = expected.filter(e => !matchedE.has(e));
    for (const e of pending) {
      const cands = actual.filter(a => !usedA.has(a) && canPair(e, a) && (!sameLabel || a.label === e.label));
      const et = expTexts(e);
      let best: A | undefined;
      let top = sameLabel ? -1 : 0;
      for (const c of cands) { const s = overlap(et, actTexts(c)); if (s > top) { top = s; best = c; } }
      if (!best && !sameLabel) {
        best = allowSole && pending.length === 1 && cands.length === 1 ? cands[0] : (!allowSole && et.length === 0 ? cands.find(c => actTexts(c).length === 0) : undefined);
      }
      if (best) { matchedE.add(e); usedA.add(best); onPair(e, best, sameLabel); }
    }
  }
  return { matchedE, usedA };
}

const textsIn = (msgs: readonly Msg[], fi: number, si?: number) =>
  msgs.filter(m => m.stack.some(r => r.fi === fi && (si === undefined || r.si === si))).map(m => m.text);

export function compareMessagesToBoard(messagesText: string, boardSource: string): SequenceDesignCheckResult | null {
  if (!messagesText.trim()) return null;
  const understood: PlainSequenceLine[] = [];
  let expectedMermaid: string;
  try { expectedMermaid = plainSequenceToMermaid(messagesText, { understood }); } catch { return null; }

  const exp = parseStructure(expectedMermaid, understood);
  const act = parseStructure(boardSource);
  const rows: SequenceDesignCheckRow[] = [];
  const addLine = (id: string, kind: SequenceDesignCheckRowKind, lineIndex: number, message: string) =>
    rows.push({ id, kind, lineIndex, lineNumber: lineIndex + 1, tag: `Line ${lineIndex + 1}`, message });
  const addBoard = (id: string, kind: SequenceDesignCheckRowKind, message: string) =>
    rows.push({ id, kind, tag: 'On board', message });

  // 1. Participants
  const expToAct = new Map<string, string>();
  const usedP = new Set<string>();
  for (const ep of exp.participants) {
    const hit = act.participants.find(ap => !usedP.has(ap.id) && ap.name === ep.name);
    if (hit) { usedP.add(hit.id); expToAct.set(ep.name, hit.name); }
  }
  for (const ep of exp.participants) {
    if (expToAct.has(ep.name)) continue;
    let renamed = act.participants.find(ap => !usedP.has(ap.id) && ap.id === ep.id);
    if (!renamed) {
      let top = 0;
      for (const ap of act.participants) {
        if (usedP.has(ap.id)) continue;
        const score = exp.messages.reduce((n, em) => {
          if (!em.text) return n;
          const f = em.from === ep.name && act.messages.some(am => am.text === em.text && am.from === ap.name && (!expToAct.get(em.to) || am.to === expToAct.get(em.to)));
          const t = em.to === ep.name && act.messages.some(am => am.text === em.text && am.to === ap.name && (!expToAct.get(em.from) || am.from === expToAct.get(em.from)));
          return n + (f ? 1 : 0) + (t ? 1 : 0);
        }, 0);
        if (score > top) { top = score; renamed = ap; }
      }
    }
    if (renamed) {
      usedP.add(renamed.id);
      expToAct.set(ep.name, renamed.name);
      addLine(`cp:${ep.id}:${ep.line}`, 'changed-participant', ep.line, `Participant "${ep.name}" renamed to "${renamed.name}" on the board`);
    } else {
      addLine(`mp:${ep.id}:${ep.line}`, 'missing-participant', ep.line, `Participant "${ep.name}" is not on the board`);
    }
  }
  for (const ap of act.participants) if (!usedP.has(ap.id)) addBoard(`ep:${ap.id}`, 'extra-participant', `Participant "${ap.name}" — on the board, not in your messages`);

  // 2. Frames & alt/else branches
  const matchedFrame = new Map<number, number>();
  const matchedSec = new Map<string, string>();
  const { usedA: usedFrames } = matchSections(
    exp.frames, act.frames, ef => textsIn(exp.messages, ef.fi), af => textsIn(act.messages, af.fi), (ef, af) => ef.type === af.type,
    (ef, af, same) => { matchedFrame.set(ef.fi, af.fi); if (!same) addLine(`cb:${ef.fi}:0:${ef.line}`, 'changed-branch', ef.line, branchChangeMsg(ef.type, ef.label, af.label)); },
    false,
  );
  for (const ef of exp.frames) {
    const afIdx = matchedFrame.get(ef.fi);
    if (afIdx === undefined) {
      for (const s of ef.sections) addLine(`mb:${ef.fi}:${s.si}:${s.line}`, 'missing-branch', s.line, `${s.kw} branch${q(s.label)} is not on the board`);
      continue;
    }
    const af = act.frames[afIdx];
    matchedSec.set(`${ef.fi}:0`, `${af.fi}:0`);
    const expElses = ef.sections.slice(1);
    const actElses = af.sections.slice(1);
    const { matchedE, usedA } = matchSections(
      expElses, actElses, es => textsIn(exp.messages, ef.fi, es.si), as => textsIn(act.messages, af.fi, as.si), () => true,
      (es, as, same) => { matchedSec.set(`${ef.fi}:${es.si}`, `${af.fi}:${as.si}`); if (!same) addLine(`cb:${ef.fi}:${es.si}:${es.line}`, 'changed-branch', es.line, branchChangeMsg(es.kw, es.label, as.label)); },
      true,
    );
    for (const es of expElses) if (!matchedE.has(es)) addLine(`mb:${ef.fi}:${es.si}:${es.line}`, 'missing-branch', es.line, `${es.kw} branch${q(es.label)} is not on the board`);
    for (const as of actElses) if (!usedA.has(as)) addBoard(`eb:${af.fi}:${as.si}`, 'extra-branch', `${as.kw} branch${q(as.label)} — on the board, not in your messages`);
  }
  for (const af of act.frames) if (!usedFrames.has(af)) addBoard(`eb:${af.fi}:0`, 'extra-branch', `${af.type} branch${q(af.label)} — on the board, not in your messages`);

  // 3. Messages
  const actSig = (s: readonly BranchRef[]) => s.map(r => `${r.fi}:${r.si}`).join('/');
  const expSig = (s: readonly BranchRef[]) => {
    const out = s.map(r => matchedSec.get(`${r.fi}:${r.si}`));
    return out.some(v => !v) ? { sig: '', dropped: true } : { sig: out.join('/'), dropped: false };
  };
  const sameEnds = (em: Msg, am: Msg) => expToAct.get(em.from) === am.from && expToAct.get(em.to) === am.to;
  const usedM = new Set<number>();
  const matchedM = new Set<number>();
  const pair = (pick: (em: Msg, eb: { sig: string; dropped: boolean }) => Msg | undefined, onHit?: (em: Msg, am: Msg, eb: { sig: string; dropped: boolean }) => void) => {
    for (const em of exp.messages) {
      if (matchedM.has(em.i)) continue;
      const eb = expSig(em.stack);
      const hit = pick(em, eb);
      if (!hit) continue;
      usedM.add(hit.i);
      matchedM.add(em.i);
      onHit?.(em, hit, eb);
    }
  };

  pair((em, eb) => act.messages.find(am => !usedM.has(am.i) && sameEnds(em, am) && am.text === em.text && am.kind === em.kind && (eb.dropped || actSig(am.stack) === eb.sig)));
  pair(
    em => act.messages.find(am => !usedM.has(am.i) && sameEnds(em, am) && am.text === em.text),
    (em, am, eb) => {
      const notes = [
        am.kind !== em.kind ? `changed from ${em.kind} to ${arrowLabel(am.kind)}` : '',
        !eb.dropped && actSig(am.stack) !== eb.sig ? `moved from ${branchName(em.stack, exp.frames)} to ${branchName(am.stack, act.frames)}` : '',
      ].filter(Boolean);
      addLine(`cm:${em.i}:${em.line}`, 'changed-message', em.line, `${em.from} → ${em.to}${q(em.text)} ${notes.join(' and ') || 'changed on the board'}`);
    },
  );
  pair(
    (em, eb) => act.messages.find(am => !usedM.has(am.i) && sameEnds(em, am) && (eb.dropped || actSig(am.stack) === eb.sig)),
    (em, am) => addLine(`cm:${em.i}:${em.line}`, 'changed-message', em.line, `${em.from} → ${em.to} changed from "${em.text}" to "${am.text}"${am.kind !== em.kind ? ` (${em.kind} → ${arrowLabel(am.kind)})` : ''}`),
  );
  pair(
    (em, eb) => {
      if (!em.text) return undefined;
      const cands = act.messages.filter(am => !usedM.has(am.i) && am.text === em.text);
      return cands.find(am => eb.dropped || actSig(am.stack) === eb.sig) ?? cands[0];
    },
    (em, am) => addLine(`cm:${em.i}:${em.line}`, 'changed-message', em.line, `Message "${em.text}" changed from ${em.from} → ${em.to} to ${am.from} → ${am.to}`),
  );
  for (const em of exp.messages) if (!matchedM.has(em.i)) addLine(`mm:${em.i}:${em.line}`, 'missing-message', em.line, `${em.from} → ${em.to}${q(em.text)} is not on the board`);
  for (const am of act.messages) if (!usedM.has(am.i)) addBoard(`em:${am.i}`, 'extra-message', `${am.from} → ${am.to}${q(am.text)} — on the board, not in your messages`);

  rows.sort((a, b) => (a.lineIndex ?? Infinity) - (b.lineIndex ?? Infinity));
  return rows.length === 0
    ? { matches: true, summary: 'Matches your messages', rows: [] }
    : { matches: false, summary: rows.length === 1 ? '1 difference' : `${rows.length} differences`, rows };
}
