// DT-LABEL-03 (#227) — detect a step/label prefix repeated across ALL graph
// nodes of a board so the canvas can hide the redundant prefix while the typed
// text and DSL stay byte-identical.
//
// Pure local string analysis: zero network calls, zero source mutations, and
// strict anti-false-positive guards (never strips bare English verbs like
// "Check stock" / "Check payment" or hyphenated words like "Pre-check").

import type { DiagramNode, FlowNode, ParsedDiagram } from '../store/types';

export interface RepeatedPrefixMatch {
  /** True only when >= 2 board nodes exist and EVERY one shares the prefix with a non-empty remainder. */
  detected: boolean;
  kind: 'numbered' | 'literal' | null;
  /** Human-readable sample of the hidden pattern (e.g. "Step 1:" or "Order:"). */
  sample: string | null;
  /** Display labels parallel to the input `labels` array (stripped when detected, original otherwise). */
  displayLabels: string[];
}

const CARD_CHROME_NODE_TYPES = new Set([
  'columnhead',
  'caption',
  'divider',
  'calls',
  'meter',
  'takeaway',
  'citation',
]);

function normalizeSep(sep: string): string {
  const s = sep.trim();
  if (s === '–' || s === '—' || s === '-') return '-';
  return s;
}

interface ParsedPrefix {
  key: string;
  sample: string;
  remainder: string;
}

/**
 * Pass 1: numbered / lettered step prefixes (e.g. `Step 1: ...`, `Step 1 ...`,
 * `Phase 2 - ...`, `1: ...`, `1. ...`, `[1] ...`, `#1: ...`, `S1: ...`, `Step A: ...`).
 */
function parseNumberedPrefix(raw: string): ParsedPrefix | null {
  const text = raw.trim();
  if (!text) return null;

  // (a) Named or coded numbered prefix with explicit separator: "Step 1: ...", "Phase 02 - ...", "S1: ..."
  const namedSep = /^([A-Za-z][A-Za-z0-9_]*\s*#?)\d+(?:\.\d+)*\s*([:.)\-–—/])\s*(.+)$/.exec(text);
  if (namedSep) {
    const stem = namedSep[1].trim().replace(/\s+/g, ' ');
    const sep = normalizeSep(namedSep[2]);
    const remainder = namedSep[3].trim();
    if (!remainder) return null;
    return {
      key: `named-num|${stem.toLowerCase()}|${sep}`,
      sample: `${stem} N${sep}`,
      remainder,
    };
  }

  // (b) Explicit step keyword + number + whitespace (no punctuation): "Step 1 Read ticket"
  const keywordSpace = /^(step|stage|phase|task|part)\s+#?\d+\s+(.+)$/i.exec(text);
  if (keywordSpace) {
    const stem = keywordSpace[1];
    const remainder = keywordSpace[2].trim();
    if (!remainder) return null;
    return {
      key: `kw-num-space|${stem.toLowerCase()}`,
      sample: `${stem} N`,
      remainder,
    };
  }

  // (c) Step keyword + single letter + separator: "Step A: Read ticket"
  const keywordAlpha = /^(step|stage|phase|task|part)\s+[A-Z]\s*([:.)\-–—])\s*(.+)$/i.exec(text);
  if (keywordAlpha) {
    const stem = keywordAlpha[1];
    const sep = normalizeSep(keywordAlpha[2]);
    const remainder = keywordAlpha[3].trim();
    if (!remainder) return null;
    return {
      key: `kw-alpha|${stem.toLowerCase()}|${sep}`,
      sample: `${stem} A${sep}`,
      remainder,
    };
  }

  // (d) Leading bare number with separator: "1: ...", "1. ...", "1) ...", "#1: ...", "1 - ..."
  const bareNum = /^(#?)\d+(?:\.\d+)*\s*([:.)\-–—])\s*(.+)$/.exec(text);
  if (bareNum) {
    const hash = bareNum[1];
    const sep = normalizeSep(bareNum[2]);
    const remainder = bareNum[3].trim();
    if (!remainder) return null;
    return {
      key: `bare-num|${hash}|${sep}`,
      sample: `${hash}N${sep}`,
      remainder,
    };
  }

  // (e) Bracketed / parenthesized number: "[1] ...", "(1) ..."
  const bracketNum = /^([[(])#?\d+(?:\.\d+)*([\])])\s+(.+)$/.exec(text);
  if (bracketNum && ((bracketNum[1] === '[' && bracketNum[2] === ']') || (bracketNum[1] === '(' && bracketNum[2] === ')'))) {
    const remainder = bracketNum[3].trim();
    if (!remainder) return null;
    return {
      key: `wrap-num|${bracketNum[1]}${bracketNum[2]}`,
      sample: `${bracketNum[1]}N${bracketNum[2]}`,
      remainder,
    };
  }

  return null;
}

/**
 * Pass 2: identical literal delimiter prefix across all nodes (e.g. `Order: ...`,
 * `[Support] ...`, `Agent - ...`, `Workflow / ...`). Requires an explicit
 * delimiter (or surrounding spaces for `-`/`–`/`—`/`|`/`/`) so bare verbs or
 * hyphenated compound words are never stripped.
 */
function parseLiteralDelimiterPrefix(raw: string): ParsedPrefix | null {
  const text = raw.trim();
  if (!text) return null;

  const bracketed = /^(\[[^\]\r\n]{1,32}\]|\([^)\r\n]{1,32}\))\s+(.+)$/.exec(text);
  if (bracketed) {
    const prefix = bracketed[1].trim();
    const remainder = bracketed[2].trim();
    if (!remainder) return null;
    return {
      key: `lit-wrap|${prefix.toLowerCase()}`,
      sample: prefix,
      remainder,
    };
  }

  const delimited = /^([^:\r\n|/–—-]{1,32}?)(?:\s*(:)\s*|\s+([-–—|/])\s+)(.+)$/.exec(text);
  if (delimited) {
    const prefix = delimited[1].trim();
    const sep = normalizeSep(delimited[2] ?? delimited[3] ?? '');
    const remainder = delimited[4].trim();
    if (!prefix || !sep || !remainder) return null;
    return {
      key: `lit-sep|${prefix.toLowerCase()}|${sep}`,
      sample: sep === ':' ? `${prefix}:` : `${prefix} ${sep}`,
      remainder,
    };
  }

  return null;
}

/**
 * Detect whether EVERY label in `labels` (>= 2) starts with the same repeated
 * step/delimiter prefix. Returns stripped display labels when detected; never
 * mutates the input array.
 */
export function detectRepeatedStepPrefix(labels: readonly string[]): RepeatedPrefixMatch {
  const originals = labels.map(label => label ?? '');
  if (originals.length < 2) {
    return { detected: false, kind: null, sample: null, displayLabels: originals };
  }

  // Pass 1: numbered / coded step prefix across all nodes.
  const numbered = originals.map(parseNumberedPrefix);
  if (numbered.every((item): item is ParsedPrefix => item !== null)) {
    const firstKey = numbered[0].key;
    if (numbered.every(item => item.key === firstKey)) {
      return {
        detected: true,
        kind: 'numbered',
        sample: numbered[0].sample,
        displayLabels: numbered.map(item => item.remainder),
      };
    }
  }

  // Pass 2: identical literal delimiter prefix across all nodes.
  const literal = originals.map(parseLiteralDelimiterPrefix);
  if (literal.every((item): item is ParsedPrefix => item !== null)) {
    const firstKey = literal[0].key;
    if (literal.every(item => item.key === firstKey)) {
      return {
        detected: true,
        kind: 'literal',
        sample: literal[0].sample,
        displayLabels: literal.map(item => item.remainder),
      };
    }
  }

  return { detected: false, kind: null, sample: null, displayLabels: originals };
}

function rawGraphNodeLabel(node: DiagramNode): string {
  if (node.type === 'flow') {
    const fn = node as FlowNode;
    return String(fn.properties?.label ?? fn.name ?? fn.id).trim();
  }
  return String(node.name ?? node.id).trim();
}

function isPrefixCandidateNode(node: DiagramNode): boolean {
  if (node.type === 'annotation') return false;
  if (node.type === 'flow') {
    const kind = (node as FlowNode).properties?.nodeType;
    if (kind && CARD_CHROME_NODE_TYPES.has(kind)) return false;
  }
  return true;
}

export interface BoardRepeatedPrefixAnalysis {
  detected: boolean;
  kind: 'numbered' | 'literal' | null;
  sample: string | null;
  /** Map from node id -> stripped canvas-only label (empty when not detected). */
  hiddenLabelByNodeId: Map<string, string>;
}

/**
 * Inspect all graph nodes of a parsed diagram and compute canvas-only display
 * labels when a prefix is repeated on EVERY graph node.
 */
export function analyzeBoardRepeatedPrefixes(
  diagram: ParsedDiagram | null,
): BoardRepeatedPrefixAnalysis {
  const empty: BoardRepeatedPrefixAnalysis = {
    detected: false,
    kind: null,
    sample: null,
    hiddenLabelByNodeId: new Map(),
  };
  if (!diagram || diagram.nodes.length < 2) return empty;

  const candidates = diagram.nodes.filter(isPrefixCandidateNode);
  if (candidates.length < 2) return empty;

  const labels = candidates.map(rawGraphNodeLabel);
  const match = detectRepeatedStepPrefix(labels);
  if (!match.detected) return empty;

  const hiddenLabelByNodeId = new Map<string, string>();
  candidates.forEach((node, index) => {
    hiddenLabelByNodeId.set(node.id, match.displayLabels[index]);
  });

  return {
    detected: true,
    kind: match.kind,
    sample: match.sample,
    hiddenLabelByNodeId,
  };
}
