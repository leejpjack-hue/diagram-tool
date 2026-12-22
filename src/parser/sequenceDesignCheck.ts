import {
  parseSequenceDiagram,
  type SequenceItem,
} from '../components/Sequence/sequenceParser';
import {
  plainSequenceToMermaid,
  type PlainSequenceBranchRef,
  type PlainSequenceFrameTrace,
  type PlainSequenceMessageTrace,
  type PlainSequenceTrace,
  type SequenceArrowKind,
} from './plainSequence';

// DT-SEQ-CHECK-09 — deterministic local comparison between Type messages text
// and the live Sequence board Mermaid source. Strictly read-only and local.

export type SequenceDesignCheckRowKind =
  | 'missing-participant'
  | 'changed-participant'
  | 'extra-participant'
  | 'missing-branch'
  | 'changed-branch'
  | 'extra-branch'
  | 'missing-message'
  | 'changed-message'
  | 'extra-message';

export interface SequenceDesignCheckRow {
  id: string;
  kind: SequenceDesignCheckRowKind;
  /** 0-based line index in the Type messages textarea when a typed line produced this check. */
  lineIndex?: number;
  /** 1-based line number for display when linked to a typed line. */
  lineNumber?: number;
  /** Short badge text, e.g. "Line 4" or "On board". */
  tag: string;
  /** Plain-English explanation of the mismatch. */
  message: string;
}

export interface SequenceDesignCheckResult {
  matches: boolean;
  summary: string;
  rows: SequenceDesignCheckRow[];
}

type ActualArrowKind = SequenceArrowKind | 'dashed-async' | 'lost';

interface ActualBranchSection {
  sectionIndex: number;
  kind: 'start' | 'else';
  label: string;
}

interface ActualFrame {
  frameIndex: number;
  frameType: string;
  label: string;
  sections: ActualBranchSection[];
}

interface ActualMessage {
  index: number;
  fromId: string;
  fromName: string;
  toId: string;
  toName: string;
  text: string;
  kind: ActualArrowKind;
  branchStack: PlainSequenceBranchRef[];
}

function makeTrace(): PlainSequenceTrace {
  return { participants: [], frames: [], messages: [] };
}

function actualArrowKind(msg: Extract<SequenceItem, { kind: 'message' }>): ActualArrowKind {
  if (msg.arrow === 'lost') return 'lost';
  if (msg.arrow === 'async') return msg.dashed ? 'dashed-async' : 'async';
  return msg.dashed ? 'reply' : 'call';
}

function arrowDisplayName(kind: ActualArrowKind): string {
  if (kind === 'dashed-async') return 'dashed async';
  return kind;
}

function quoteMessage(text: string): string {
  return text ? ` "${text}"` : '';
}

function formatBranchSection(frameType: string, sectionKind: 'start' | 'else', label: string): string {
  const kw = sectionKind === 'start' ? frameType : frameType === 'par' ? 'and' : 'else';
  return label ? `${kw} "${label}"` : `${kw} branch`;
}

function describeExpectedBranch(
  stack: readonly PlainSequenceBranchRef[],
  frames: readonly PlainSequenceFrameTrace[],
): string {
  if (stack.length === 0) return 'top level';
  const top = stack[stack.length - 1];
  const frame = frames[top.frameIndex];
  if (!frame) return 'top level';
  const section = frame.sections[top.sectionIndex];
  if (!section) return 'top level';
  return formatBranchSection(frame.frameType, section.kind, section.label);
}

function describeActualBranch(
  stack: readonly PlainSequenceBranchRef[],
  frames: readonly ActualFrame[],
): string {
  if (stack.length === 0) return 'top level';
  const top = stack[stack.length - 1];
  const frame = frames[top.frameIndex];
  if (!frame) return 'top level';
  const section = frame.sections[top.sectionIndex];
  if (!section) return 'top level';
  return formatBranchSection(frame.frameType, section.kind, section.label);
}

function extractActualStructure(boardSource: string): {
  participants: Array<{ id: string; name: string }>;
  frames: ActualFrame[];
  messages: ActualMessage[];
} {
  const model = parseSequenceDiagram(boardSource);
  const nameById = new Map(model.participants.map(p => [p.id, p.name]));
  const frames: ActualFrame[] = [];
  const messages: ActualMessage[] = [];
  const openStack: PlainSequenceBranchRef[] = [];

  for (const item of model.items) {
    if (item.kind === 'frameStart') {
      const frameIndex = frames.length;
      const label = item.label.trim();
      frames.push({
        frameIndex,
        frameType: item.frameType,
        label,
        sections: [{ sectionIndex: 0, kind: 'start', label }],
      });
      openStack.push({ frameIndex, sectionIndex: 0 });
      continue;
    }
    if (item.kind === 'frameElse') {
      if (openStack.length > 0) {
        const top = openStack[openStack.length - 1];
        const frame = frames[top.frameIndex];
        const nextSection = frame.sections.length;
        frame.sections.push({
          sectionIndex: nextSection,
          kind: 'else',
          label: item.label.trim(),
        });
        top.sectionIndex = nextSection;
      }
      continue;
    }
    if (item.kind === 'frameEnd') {
      openStack.pop();
      continue;
    }
    if (item.kind === 'message') {
      messages.push({
        index: messages.length,
        fromId: item.from,
        fromName: nameById.get(item.from) ?? item.from,
        toId: item.to,
        toName: nameById.get(item.to) ?? item.to,
        text: item.text.trim(),
        kind: actualArrowKind(item),
        branchStack: openStack.map(entry => ({ ...entry })),
      });
    }
  }

  return {
    participants: model.participants.map(p => ({ id: p.id, name: p.name })),
    frames,
    messages,
  };
}

function textMultisetOverlap(aTexts: readonly string[], bTexts: readonly string[]): number {
  const counts = new Map<string, number>();
  for (const text of bTexts) {
    if (!text) continue;
    counts.set(text, (counts.get(text) ?? 0) + 1);
  }
  let score = 0;
  for (const text of aTexts) {
    if (!text) continue;
    const left = counts.get(text) ?? 0;
    if (left > 0) {
      score += 1;
      counts.set(text, left - 1);
    }
  }
  return score;
}

function messagesInFrame(
  messages: ReadonlyArray<{ text: string; branchStack: readonly PlainSequenceBranchRef[] }>,
  frameIndex: number,
  sectionIndex?: number,
): string[] {
  const out: string[] = [];
  for (const msg of messages) {
    const inside = msg.branchStack.some(
      ref => ref.frameIndex === frameIndex && (sectionIndex === undefined || ref.sectionIndex === sectionIndex),
    );
    if (inside) out.push(msg.text);
  }
  return out;
}

/**
 * Compare Type messages text against the current Sequence board Mermaid source.
 * Returns null when there are no parseable typed messages.
 * Never mutates either input and makes no network requests.
 */
export function compareMessagesToBoard(
  messagesText: string,
  boardSource: string,
): SequenceDesignCheckResult | null {
  if (!messagesText.trim()) return null;

  const trace = makeTrace();
  try {
    plainSequenceToMermaid(messagesText, { trace });
  } catch {
    return null;
  }

  const actual = extractActualStructure(boardSource);
  const rows: SequenceDesignCheckRow[] = [];

  // ---------------------------------------------------------------------------
  // 1. Compare participants (exact display name -> rename -> missing / extra)
  // ---------------------------------------------------------------------------
  const expectedToActualName = new Map<string, string>();
  const claimedActualParticipantIds = new Set<string>();
  const matchedExpectedParticipantNames = new Set<string>();

  for (const exp of trace.participants) {
    const exact = actual.participants.find(
      act => !claimedActualParticipantIds.has(act.id) && act.name === exp.name,
    );
    if (exact) {
      claimedActualParticipantIds.add(exact.id);
      matchedExpectedParticipantNames.add(exp.name);
      expectedToActualName.set(exp.name, exact.name);
    }
  }

  for (const exp of trace.participants) {
    if (matchedExpectedParticipantNames.has(exp.name)) continue;

    // Rename Case A: same Mermaid participant ID with a new display name (e.g. canvas rename).
    let renamedTo = actual.participants.find(
      act => !claimedActualParticipantIds.has(act.id) && act.id === exp.id,
    );

    // Rename Case B: ID also changed, paired by shared role-consistent message texts.
    if (!renamedTo) {
      let bestScore = 0;
      for (const act of actual.participants) {
        if (claimedActualParticipantIds.has(act.id)) continue;
        let score = 0;
        for (const expMsg of trace.messages) {
          if (!expMsg.text) continue;
          if (expMsg.fromName === exp.name) {
            const expectedPeer = expectedToActualName.get(expMsg.toName);
            const hit = actual.messages.some(
              actMsg =>
                actMsg.text === expMsg.text
                && actMsg.fromName === act.name
                && (expectedPeer === undefined || actMsg.toName === expectedPeer),
            );
            if (hit) score += 1;
          }
          if (expMsg.toName === exp.name) {
            const expectedPeer = expectedToActualName.get(expMsg.fromName);
            const hit = actual.messages.some(
              actMsg =>
                actMsg.text === expMsg.text
                && actMsg.toName === act.name
                && (expectedPeer === undefined || actMsg.fromName === expectedPeer),
            );
            if (hit) score += 1;
          }
        }
        if (score > bestScore) {
          bestScore = score;
          renamedTo = act;
        }
      }
    }

    if (renamedTo) {
      claimedActualParticipantIds.add(renamedTo.id);
      matchedExpectedParticipantNames.add(exp.name);
      expectedToActualName.set(exp.name, renamedTo.name);
      rows.push({
        id: `changed-participant:${exp.id}:${exp.lineIndex}`,
        kind: 'changed-participant',
        lineIndex: exp.lineIndex,
        lineNumber: exp.lineIndex + 1,
        tag: `Line ${exp.lineIndex + 1}`,
        message: `Participant "${exp.name}" renamed to "${renamedTo.name}" on the board`,
      });
    } else {
      rows.push({
        id: `missing-participant:${exp.id}:${exp.lineIndex}`,
        kind: 'missing-participant',
        lineIndex: exp.lineIndex,
        lineNumber: exp.lineIndex + 1,
        tag: `Line ${exp.lineIndex + 1}`,
        message: `Participant "${exp.name}" is not on the board`,
      });
    }
  }

  for (const act of actual.participants) {
    if (claimedActualParticipantIds.has(act.id)) continue;
    rows.push({
      id: `extra-participant:${act.id}`,
      kind: 'extra-participant',
      tag: 'On board',
      message: `Participant "${act.name}" — on the board, not in your messages`,
    });
  }

  // ---------------------------------------------------------------------------
  // 2. Compare frames & alt/else (and loop/opt/par) branches
  // ---------------------------------------------------------------------------
  const matchedFrame = new Map<number, number>();
  const matchedSection = new Map<string, string>();
  const claimedActualFrames = new Set<number>();

  // Pass 2a: exact (frameType, label) match
  for (const expFrame of trace.frames) {
    const expTexts = messagesInFrame(trace.messages, expFrame.frameIndex);
    let best: ActualFrame | undefined;
    let bestScore = -1;
    for (const actFrame of actual.frames) {
      if (claimedActualFrames.has(actFrame.frameIndex)) continue;
      if (actFrame.frameType !== expFrame.frameType || actFrame.label !== expFrame.label) continue;
      const score = textMultisetOverlap(expTexts, messagesInFrame(actual.messages, actFrame.frameIndex));
      if (score > bestScore) {
        bestScore = score;
        best = actFrame;
      }
    }
    if (best) {
      claimedActualFrames.add(best.frameIndex);
      matchedFrame.set(expFrame.frameIndex, best.frameIndex);
    }
  }

  // Pass 2b: renamed frame match (same frameType, different label)
  for (const expFrame of trace.frames) {
    if (matchedFrame.has(expFrame.frameIndex)) continue;
    const expTexts = messagesInFrame(trace.messages, expFrame.frameIndex);
    let best: ActualFrame | undefined;
    let bestScore = 0;
    for (const actFrame of actual.frames) {
      if (claimedActualFrames.has(actFrame.frameIndex)) continue;
      if (actFrame.frameType !== expFrame.frameType) continue;
      const actTexts = messagesInFrame(actual.messages, actFrame.frameIndex);
      const score = textMultisetOverlap(expTexts, actTexts);
      if (score > bestScore) {
        bestScore = score;
        best = actFrame;
      }
    }
    if (!best && expTexts.length === 0) {
      best = actual.frames.find(
        actFrame =>
          !claimedActualFrames.has(actFrame.frameIndex)
          && actFrame.frameType === expFrame.frameType
          && messagesInFrame(actual.messages, actFrame.frameIndex).length === 0,
      );
    }
    if (best) {
      claimedActualFrames.add(best.frameIndex);
      matchedFrame.set(expFrame.frameIndex, best.frameIndex);
      const fromDesc = expFrame.label
        ? `${expFrame.frameType} branch "${expFrame.label}"`
        : `${expFrame.frameType} branch`;
      const toDesc = best.label ? `"${best.label}"` : 'unlabeled';
      rows.push({
        id: `changed-branch:${expFrame.frameIndex}:0:${expFrame.lineIndex}`,
        kind: 'changed-branch',
        lineIndex: expFrame.lineIndex,
        lineNumber: expFrame.lineIndex + 1,
        tag: `Line ${expFrame.lineIndex + 1}`,
        message: expFrame.label && !best.label
          ? `${fromDesc} lost its label on the board`
          : `${fromDesc} changed to ${toDesc} on the board`,
      });
    }
  }

  // Pass 2c: match else / and sections within each matched frame
  for (const expFrame of trace.frames) {
    const actFrameIdx = matchedFrame.get(expFrame.frameIndex);
    if (actFrameIdx === undefined) continue;
    const actFrame = actual.frames[actFrameIdx];
    matchedSection.set(`${expFrame.frameIndex}:0`, `${actFrame.frameIndex}:0`);

    const expElses = expFrame.sections.slice(1);
    const actElses = actFrame.sections.slice(1);
    const claimedActSections = new Set<number>();
    const matchedExpSections = new Set<number>();

    // Exact else/and label match
    for (const expSec of expElses) {
      const expTexts = messagesInFrame(trace.messages, expFrame.frameIndex, expSec.sectionIndex);
      let best: ActualBranchSection | undefined;
      let bestScore = -1;
      for (const actSec of actElses) {
        if (claimedActSections.has(actSec.sectionIndex)) continue;
        if (actSec.label !== expSec.label) continue;
        const score = textMultisetOverlap(
          expTexts,
          messagesInFrame(actual.messages, actFrame.frameIndex, actSec.sectionIndex),
        );
        if (score > bestScore) {
          bestScore = score;
          best = actSec;
        }
      }
      if (best) {
        claimedActSections.add(best.sectionIndex);
        matchedExpSections.add(expSec.sectionIndex);
        matchedSection.set(
          `${expFrame.frameIndex}:${expSec.sectionIndex}`,
          `${actFrame.frameIndex}:${best.sectionIndex}`,
        );
      }
    }

    // Renamed else/and branch match
    const unmatchedExpElses = expElses.filter(s => !matchedExpSections.has(s.sectionIndex));
    for (const expSec of unmatchedExpElses) {
      const remainingAct = actElses.filter(s => !claimedActSections.has(s.sectionIndex));
      if (remainingAct.length === 0) break;
      const expTexts = messagesInFrame(trace.messages, expFrame.frameIndex, expSec.sectionIndex);
      let best: ActualBranchSection | undefined;
      let bestScore = 0;
      for (const actSec of remainingAct) {
        const score = textMultisetOverlap(
          expTexts,
          messagesInFrame(actual.messages, actFrame.frameIndex, actSec.sectionIndex),
        );
        if (score > bestScore) {
          bestScore = score;
          best = actSec;
        }
      }
      if (!best && unmatchedExpElses.length === 1 && remainingAct.length === 1) {
        best = remainingAct[0];
      }
      if (best) {
        claimedActSections.add(best.sectionIndex);
        matchedExpSections.add(expSec.sectionIndex);
        matchedSection.set(
          `${expFrame.frameIndex}:${expSec.sectionIndex}`,
          `${actFrame.frameIndex}:${best.sectionIndex}`,
        );
        const fromDesc = expSec.label
          ? `${expSec.keyword} branch "${expSec.label}"`
          : `${expSec.keyword} branch`;
        const toDesc = best.label ? `"${best.label}"` : 'unlabeled';
        rows.push({
          id: `changed-branch:${expFrame.frameIndex}:${expSec.sectionIndex}:${expSec.lineIndex}`,
          kind: 'changed-branch',
          lineIndex: expSec.lineIndex,
          lineNumber: expSec.lineIndex + 1,
          tag: `Line ${expSec.lineIndex + 1}`,
          message: expSec.label && !best.label
            ? `${fromDesc} lost its label on the board`
            : `${fromDesc} changed to ${toDesc} on the board`,
        });
      }
    }

    // Dropped else/and sections
    for (const expSec of expElses) {
      if (matchedExpSections.has(expSec.sectionIndex)) continue;
      const labelPart = expSec.label ? ` "${expSec.label}"` : '';
      rows.push({
        id: `missing-branch:${expFrame.frameIndex}:${expSec.sectionIndex}:${expSec.lineIndex}`,
        kind: 'missing-branch',
        lineIndex: expSec.lineIndex,
        lineNumber: expSec.lineIndex + 1,
        tag: `Line ${expSec.lineIndex + 1}`,
        message: `${expSec.keyword} branch${labelPart} is not on the board`,
      });
    }

    // Extra else/and sections on the board
    for (const actSec of actElses) {
      if (claimedActSections.has(actSec.sectionIndex)) continue;
      const kw = actFrame.frameType === 'par' ? 'and' : 'else';
      const labelPart = actSec.label ? ` "${actSec.label}"` : '';
      rows.push({
        id: `extra-branch:${actFrame.frameIndex}:${actSec.sectionIndex}`,
        kind: 'extra-branch',
        tag: 'On board',
        message: `${kw} branch${labelPart} — on the board, not in your messages`,
      });
    }
  }

  // Pass 2d: dropped entire frames
  for (const expFrame of trace.frames) {
    if (matchedFrame.has(expFrame.frameIndex)) continue;
    const labelPart = expFrame.label ? ` "${expFrame.label}"` : '';
    rows.push({
      id: `missing-branch:${expFrame.frameIndex}:0:${expFrame.lineIndex}`,
      kind: 'missing-branch',
      lineIndex: expFrame.lineIndex,
      lineNumber: expFrame.lineIndex + 1,
      tag: `Line ${expFrame.lineIndex + 1}`,
      message: `${expFrame.frameType} branch${labelPart} is not on the board`,
    });
    for (const expSec of expFrame.sections.slice(1)) {
      const secLabelPart = expSec.label ? ` "${expSec.label}"` : '';
      rows.push({
        id: `missing-branch:${expFrame.frameIndex}:${expSec.sectionIndex}:${expSec.lineIndex}`,
        kind: 'missing-branch',
        lineIndex: expSec.lineIndex,
        lineNumber: expSec.lineIndex + 1,
        tag: `Line ${expSec.lineIndex + 1}`,
        message: `${expSec.keyword} branch${secLabelPart} is not on the board`,
      });
    }
  }

  // Pass 2e: extra frames on the board
  for (const actFrame of actual.frames) {
    if (claimedActualFrames.has(actFrame.frameIndex)) continue;
    const labelPart = actFrame.label ? ` "${actFrame.label}"` : '';
    rows.push({
      id: `extra-branch:${actFrame.frameIndex}:0`,
      kind: 'extra-branch',
      tag: 'On board',
      message: `${actFrame.frameType} branch${labelPart} — on the board, not in your messages`,
    });
  }

  // ---------------------------------------------------------------------------
  // 3. Compare messages (exact -> changed -> missing / extra)
  // ---------------------------------------------------------------------------
  const actualBranchSig = (stack: readonly PlainSequenceBranchRef[]): string =>
    stack.map(ref => `${ref.frameIndex}:${ref.sectionIndex}`).join('/');

  const mapExpectedBranchSig = (
    stack: readonly PlainSequenceBranchRef[],
  ): { sig: string; dropped: boolean } => {
    const parts: string[] = [];
    for (const ref of stack) {
      const mapped = matchedSection.get(`${ref.frameIndex}:${ref.sectionIndex}`);
      if (!mapped) return { sig: '', dropped: true };
      parts.push(mapped);
    }
    return { sig: parts.join('/'), dropped: false };
  };

  const endpointsMatch = (expMsg: PlainSequenceMessageTrace, actMsg: ActualMessage): boolean => {
    const mappedFrom = expectedToActualName.get(expMsg.fromName);
    const mappedTo = expectedToActualName.get(expMsg.toName);
    return mappedFrom !== undefined
      && mappedTo !== undefined
      && actMsg.fromName === mappedFrom
      && actMsg.toName === mappedTo;
  };

  const claimedActualMessages = new Set<number>();
  const matchedExpectedMessages = new Set<number>();

  // Pass 3a: exact match (endpoints + text + arrow kind + branch context)
  for (const expMsg of trace.messages) {
    const expBranch = mapExpectedBranchSig(expMsg.branchStack);
    const hit = actual.messages.find(
      actMsg =>
        !claimedActualMessages.has(actMsg.index)
        && endpointsMatch(expMsg, actMsg)
        && actMsg.text === expMsg.text
        && actMsg.kind === expMsg.kind
        && (expBranch.dropped || actualBranchSig(actMsg.branchStack) === expBranch.sig),
    );
    if (hit) {
      claimedActualMessages.add(hit.index);
      matchedExpectedMessages.add(expMsg.index);
    }
  }

  // Pass 3b: same endpoints + same text, but arrow kind or branch changed
  for (const expMsg of trace.messages) {
    if (matchedExpectedMessages.has(expMsg.index)) continue;
    const expBranch = mapExpectedBranchSig(expMsg.branchStack);
    const hit = actual.messages.find(
      actMsg =>
        !claimedActualMessages.has(actMsg.index)
        && endpointsMatch(expMsg, actMsg)
        && actMsg.text === expMsg.text,
    );
    if (!hit) continue;
    claimedActualMessages.add(hit.index);
    matchedExpectedMessages.add(expMsg.index);

    const arrowChanged = hit.kind !== expMsg.kind;
    const branchChanged = !expBranch.dropped && actualBranchSig(hit.branchStack) !== expBranch.sig;
    const parts: string[] = [];
    if (arrowChanged) {
      parts.push(`changed from ${expMsg.kind} to ${arrowDisplayName(hit.kind)}`);
    }
    if (branchChanged) {
      parts.push(
        `moved from ${describeExpectedBranch(expMsg.branchStack, trace.frames)} to ${describeActualBranch(hit.branchStack, actual.frames)}`,
      );
    }
    const detail = parts.length > 0 ? parts.join(' and ') : 'changed on the board';
    rows.push({
      id: `changed-message:${expMsg.index}:${expMsg.lineIndex}`,
      kind: 'changed-message',
      lineIndex: expMsg.lineIndex,
      lineNumber: expMsg.lineIndex + 1,
      tag: `Line ${expMsg.lineIndex + 1}`,
      message: `${expMsg.fromName} → ${expMsg.toName}${quoteMessage(expMsg.text)} ${detail}`,
    });
  }

  // Pass 3c-1: same endpoints & branch, edited text (e.g. inline message rewrite)
  for (const expMsg of trace.messages) {
    if (matchedExpectedMessages.has(expMsg.index)) continue;
    const expBranch = mapExpectedBranchSig(expMsg.branchStack);
    const hit = actual.messages.find(
      actMsg =>
        !claimedActualMessages.has(actMsg.index)
        && endpointsMatch(expMsg, actMsg)
        && (expBranch.dropped || actualBranchSig(actMsg.branchStack) === expBranch.sig),
    );
    if (!hit) continue;
    claimedActualMessages.add(hit.index);
    matchedExpectedMessages.add(expMsg.index);

    const arrowNote = hit.kind !== expMsg.kind
      ? ` (${expMsg.kind} → ${arrowDisplayName(hit.kind)})`
      : '';
    rows.push({
      id: `changed-message:${expMsg.index}:${expMsg.lineIndex}`,
      kind: 'changed-message',
      lineIndex: expMsg.lineIndex,
      lineNumber: expMsg.lineIndex + 1,
      tag: `Line ${expMsg.lineIndex + 1}`,
      message: `${expMsg.fromName} → ${expMsg.toName} changed from "${expMsg.text}" to "${hit.text}"${arrowNote}`,
    });
  }

  // Pass 3c-2: same non-empty text, changed sender/receiver direction or endpoint
  for (const expMsg of trace.messages) {
    if (matchedExpectedMessages.has(expMsg.index)) continue;
    if (!expMsg.text) continue;
    const expBranch = mapExpectedBranchSig(expMsg.branchStack);
    const candidates = actual.messages.filter(
      actMsg => !claimedActualMessages.has(actMsg.index) && actMsg.text === expMsg.text,
    );
    const sameBranch = candidates.find(
      actMsg => expBranch.dropped || actualBranchSig(actMsg.branchStack) === expBranch.sig,
    );
    const hit = sameBranch ?? candidates[0];
    if (!hit) continue;
    claimedActualMessages.add(hit.index);
    matchedExpectedMessages.add(expMsg.index);

    rows.push({
      id: `changed-message:${expMsg.index}:${expMsg.lineIndex}`,
      kind: 'changed-message',
      lineIndex: expMsg.lineIndex,
      lineNumber: expMsg.lineIndex + 1,
      tag: `Line ${expMsg.lineIndex + 1}`,
      message: `Message "${expMsg.text}" changed from ${expMsg.fromName} → ${expMsg.toName} to ${hit.fromName} → ${hit.toName}`,
    });
  }

  // Pass 3d: missing typed messages
  for (const expMsg of trace.messages) {
    if (matchedExpectedMessages.has(expMsg.index)) continue;
    rows.push({
      id: `missing-message:${expMsg.index}:${expMsg.lineIndex}`,
      kind: 'missing-message',
      lineIndex: expMsg.lineIndex,
      lineNumber: expMsg.lineIndex + 1,
      tag: `Line ${expMsg.lineIndex + 1}`,
      message: `${expMsg.fromName} → ${expMsg.toName}${quoteMessage(expMsg.text)} is not on the board`,
    });
  }

  // Pass 3e: extra / invented board messages
  for (const actMsg of actual.messages) {
    if (claimedActualMessages.has(actMsg.index)) continue;
    rows.push({
      id: `extra-message:${actMsg.index}`,
      kind: 'extra-message',
      tag: 'On board',
      message: `${actMsg.fromName} → ${actMsg.toName}${quoteMessage(actMsg.text)} — on the board, not in your messages`,
    });
  }

  // Order line-linked rows by typed line order, followed by "On board" rows.
  rows.sort((a, b) => {
    const aHasLine = a.lineIndex !== undefined;
    const bHasLine = b.lineIndex !== undefined;
    if (aHasLine && bHasLine) return a.lineIndex! - b.lineIndex!;
    if (aHasLine) return -1;
    if (bHasLine) return 1;
    return 0;
  });

  if (rows.length === 0) {
    return {
      matches: true,
      summary: 'Matches your messages',
      rows: [],
    };
  }

  return {
    matches: false,
    summary: rows.length === 1 ? '1 difference' : `${rows.length} differences`,
    rows,
  };
}
