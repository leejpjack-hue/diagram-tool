import { create } from 'zustand';
import type { DiagramMode, ParsedDiagram, ClipboardNode } from './types';
import { resolveIconStyle, type IconStyleId } from '../components/Canvas/iconStyles';
import type { FlowReadabilityReport } from '../utils/flowReadability';
import type { WorkflowDiffStatus } from '../parser/workflowCompare';

export interface ReadabilityHighlight {
  problemId: string;
  nodeIds: string[];
  edgeIds: string[];
}

export interface ReadbackHighlight {
  /** 1-based sentence number in PlainReadbackPanel. */
  sentenceNumber: number;
  nodeIds: string[];
}

export interface LogicHighlight {
  findingId: string;
  nodeIds: string[];
}

export interface WorkflowCompareOverlay {
  overlayDiagram: ParsedDiagram;
  nodeStatus: Record<string, WorkflowDiffStatus>;
  edgeStatus: Record<string, WorkflowDiffStatus>;
  summaryHeadline: string;
}

const MAX_HISTORY = 50;
// DT-157: consecutive settled edits in the typed-steps box inside this window
// merge into one undo step, so a typed sentence is not one step per pause.
const TYPED_COALESCE_MS = 1000;
// Timestamp of the last typed-steps commit, 0 = none. Any other writer or an
// undo/redo clears it, which ends the coalesce chain. Module state: the store
// is a singleton and this never renders.
let lastTypedCommit = 0;

interface HistoryEntry {
  dslText: string;
  diagramMode: DiagramMode;
  iconStyle: IconStyleId;
  showStepNumbers: boolean;
}

interface DiagramStore {
  // State
  dslText: string;
  parsedDiagram: ParsedDiagram | null;
  selectedNodeId: string | null;
  diagramMode: DiagramMode;
  isLoading: boolean;
  error: string | null;
  /** Non-blocking Gantt source notice, such as an unknown after: name. */
  sourceWarning: string | null;
  zoomLevel: number;
  
  // Clipboard state
  clipboard: ClipboardNode[];
  
  // History state
  history: HistoryEntry[];
  historyIndex: number;
  // DT-157: bumped on every undo/redo that restores a snapshot. Subscribers
  // re-parse the restored source inside the same notification, so the restored
  // text and its parse reach the canvas in one render pass.
  historyRestoreNonce: number;

  // Actions
  setDslText: (text: string, trackHistory?: boolean) => void;
  // DT-157: a settled edit in the typed-steps box commits as an undo step.
  // Consecutive settled edits inside TYPED_COALESCE_MS coalesce into one step.
  commitTypedStepsDsl: (text: string) => void;
  setParsedDiagram: (diagram: ParsedDiagram | null) => void;
  setSelectedNode: (nodeId: string | null) => void;
  setDiagramMode: (mode: DiagramMode) => void;
  setError: (error: string | null) => void;
  setSourceWarning: (warning: string | null) => void;
  setLoading: (loading: boolean) => void;
  setZoomLevel: (zoom: number) => void;
  
  // DT-AI-09: one-shot seed payload for the Type steps panel (template pick).
  typeStepsSeed: { payload: string; nonce: number } | null;
  queueTypeStepsSeed: (payload: string) => void;
  clearTypeStepsSeed: () => void;
  // A new blank flow from Home: typed steps write the board, and the canvas follows.
  typeStepsFollowsCanvas: boolean;
  setTypeStepsFollowsCanvas: (on: boolean) => void;
  // Shipped example: the fixture copy stays put until the person edits Type steps.
  typeStepsHoldUntilEdit: boolean;
  setTypeStepsHoldUntilEdit: (on: boolean) => void;

  // DT-SAVE-01: transient read-only mode when viewing a shared diagram link (?share=<token>).
  isReadOnlyShared: boolean;
  sharedBoardTitle: string | null;
  setReadOnlyShared: (readOnly: boolean, title?: string | null) => void;

  // DT-STYLE-01 / DT-ARCH-03: icon style for Flow and Architecture.
  // Clean is the default and today's rendering.
  // Persisted on the board, not in the DSL. One undo step per change.
  iconStyle: IconStyleId;
  setIconStyle: (style: unknown, trackHistory?: boolean) => void;
  /**
   * DT-STYLE-02: true once a person picked a style in this session or the
   * board carries a saved style. An AI-drawn flow then keeps that style
   * instead of taking the Card default.
   */
  styleChosen: boolean;
  setStyleChosen: (on: boolean) => void;

  // DT-AI-29: Flow step numbers. Off when the board omits the field.
  // Persisted on the board, not in the DSL. One undo step per change.
  showStepNumbers: boolean;
  setShowStepNumbers: (on: boolean, trackHistory?: boolean) => void;

  // DT-LABEL-03 (#227): pure view toggle — repeated step prefixes are hidden on
  // the canvas by default while typed source stays untouched; toggling true shows
  // the repeated prefixes again on the canvas.
  showRepeatedPrefixes: boolean;
  setShowRepeatedPrefixes: (show: boolean) => void;

  // Local skill or MCP authorship. Not an undo step and not a second diagram.
  skillAuthored: boolean;
  setSkillAuthored: (on: boolean) => void;

  // DT-AI-14: transient walk-through state — current step index, or null = off.
  // Pure view state: never persisted, never written to undo history.
  // DT-AI-19: session stack of visited step indices for Prev — pushed on every
  // Next or Choose, cleared when a walk session starts/ends.
  walkThroughStep: number | null;
  walkThroughStack: number[];
  /** DT-MOTION-01: auto-advance playback active (pure view state). */
  walkPlaying: boolean;
  /** DT-MOTION-01: keep source editor visible when started via Play. */
  walkKeepSourceOpen: boolean;
  /** DT-MOTION-02: true when playback paused at a decision waiting for the reader's branch choice. */
  walkPausedAtDecision: boolean;
  /** DT-MOTION-02: true after the reader chooses a branch so playback follows that branch only. */
  walkFollowingBranch: boolean;
  /** Set while a walk MP4 is recording so the overlay shows that step's caption. */
  walkCaptionOverride: string | null;
  enterWalkThrough: () => void;
  enterPlayback: () => void;
  setWalkPlaying: (playing: boolean) => void;
  setWalkPausedAtDecision: (paused: boolean) => void;
  chooseWalkBranch: (step: number, continuePlaying: boolean) => void;
  setWalkThroughStep: (step: number) => void;
  pushWalkThroughStep: (step: number) => void;
  popWalkThroughStep: () => void;
  exitWalkThrough: () => void;

  // DT-AI-READABLE-08: transient local readability check state — pure view state,
  // never persisted and never written to undo history.
  readabilityReport: FlowReadabilityReport | null;
  setReadabilityReport: (report: FlowReadabilityReport | null) => void;
  readabilityHighlight: ReadabilityHighlight | null;
  setReadabilityHighlight: (highlight: ReadabilityHighlight | null) => void;

  // DT-PLAIN-02: transient readback sentence highlight — pure view state,
  // never persisted and cleared on the next edit or mode switch.
  readbackHighlight: ReadbackHighlight | null;
  setReadbackHighlight: (highlight: ReadbackHighlight | null) => void;

  // DT-LOGIC-01: transient workflow logic finding highlight — pure view state,
  // never persisted and cleared on the next edit or mode switch.
  logicHighlight: LogicHighlight | null;
  setLogicHighlight: (highlight: LogicHighlight | null) => void;

  // DT-COMPARE-14: transient read-only workflow comparison overlay — never
  // persisted and never written to board source or undo history.
  compareOverlay: WorkflowCompareOverlay | null;
  setCompareOverlay: (overlay: WorkflowCompareOverlay | null) => void;

  // Clipboard actions
  setClipboard: (nodes: ClipboardNode[]) => void;
  clearClipboard: () => void;
  
  // Undo/Redo actions
  undo: () => void;
  redo: () => void;
  canUndo: () => boolean;
  canRedo: () => boolean;
  clearHistory: () => void;
}

export const useDiagramStore = create<DiagramStore>((set, get) => ({
  // Initial state — the Diagram Kit reference sample (Web/Mobile → CDN → Gateway
  // → Services → Data). Loaded the first time the app runs, before autosave
  // restores any user-saved diagram.
  dslText: `diagram: architecture
title: Request Path — Services to Data
direction: LR
edges: orthogonal

service Client {
  icon: "USR"
  color: "#ec4899"
  tech: "client"
  at: 40, 312
  connects: CDN, Gateway
}

cloud CDN {
  icon: "CDN"
  color: "#f97316"
  tech: "static · cache"
  at: 290, 180
  connects: Gateway
}

cloud Gateway {
  icon: "GW"
  color: "#8b5cf6"
  tech: "tls · rate-limit"
  at: 285, 440
  connects: Auth, Orders, Payments
}

service Auth {
  icon: "API"
  color: "#3b82f6"
  tech: "svc · :8081"
  at: 560, 120
  connects: Postgres
}

service Orders {
  icon: "API"
  color: "#3b82f6"
  tech: "svc · :8082"
  at: 560, 300
  connects: Postgres, Redis, Events
}

service Payments {
  icon: "API"
  color: "#3b82f6"
  tech: "svc · :8083"
  at: 560, 480
  connects: Postgres
}

database Postgres {
  color: "#a855f7"
  type: primary
  at: 840, 100
}

database Redis {
  color: "#06b6d4"
  type: cache
  at: 840, 260
}

queue Events {
  icon: "MQ"
  color: "#0ea5e9"
  topic: kafka
  at: 840, 430
  connects: Worker
}

service Worker {
  icon: "WK"
  color: "#3b82f6"
  tech: "consumer"
  at: 840, 580
  connects: ObjectStore, Analytics
}

cloud ObjectStore {
  icon: "S3"
  color: "#f97316"
  tech: "bucket"
  at: 1060, 240
}

cloud Analytics {
  icon: "AN"
  color: "#a855f7"
  tech: "warehouse"
  at: 1060, 420
}

group Edge {
  label: "Edge · cdn + ingress"
  color: "#f97316"
  at: 250, 150
  size: 260, 380
  contains: CDN, Gateway
}

group Services {
  label: "Services · k8s"
  color: "#3b82f6"
  at: 535, 85
  size: 215, 470
  contains: Auth, Orders, Payments, Worker
}

group Data {
  label: "Data & Processing"
  color: "#a855f7"
  at: 815, 75
  size: 405, 600
  contains: Postgres, Redis, Events, ObjectStore, Analytics
}

note "All ingress terminates TLS & is rate-limited at the gateway." {
  color: "#fbbf24"
  at: 280, 560
}

# Connector colour + connection-point demo:
# use color/colour plus from/to: top, right, bottom, or left.
edge Client -> CDN { label: "REST" color: "#ef4444" from: right to: left }
edge CDN -> Gateway { label: "dynamic" color: "#22c55e" from: bottom to: top }
edge Events -> Worker { label: "consume" colour: #f59e0b from: bottom to: top }`,
  parsedDiagram: null,
  selectedNodeId: null,
  diagramMode: 'architecture',
  isLoading: false,
  error: null,
  sourceWarning: null,
  zoomLevel: 100,
  clipboard: [],
  typeStepsSeed: null,
  typeStepsFollowsCanvas: false,
  typeStepsHoldUntilEdit: false,
  iconStyle: 'clean',
  styleChosen: false,
  showStepNumbers: false,
  showRepeatedPrefixes: false,
  skillAuthored: false,
  history: [],
  historyIndex: -1,
  historyRestoreNonce: 0,

  // Actions
  setDslText: (text, trackHistory = true) => {
    if (!trackHistory) {
      set(state => (text === state.dslText
        ? { dslText: text }
        : { dslText: text, readbackHighlight: null, logicHighlight: null }));
      return;
    }
    if (text === get().dslText) return;
    if (get().readbackHighlight || get().logicHighlight) {
      set({ readbackHighlight: null, logicHighlight: null });
    }
    commitHistory(set, get, { dslText: text });
  },

  commitTypedStepsDsl: (text) => {
    if (text === get().dslText) return;
    if (get().readbackHighlight || get().logicHighlight) {
      set({ readbackHighlight: null, logicHighlight: null });
    }
    commitHistory(set, get, { dslText: text }, { typedAt: Date.now() });
  },

  setIconStyle: (style, trackHistory = true) => {
    const next = resolveIconStyle(style);
    // A person picking a style in the picker pins it for this session, so a
    // later AI-drawn flow will not override the choice.
    if (trackHistory !== false && next !== get().iconStyle) set({ styleChosen: true });
    if (next === get().iconStyle) return;
    if (!trackHistory) {
      set({ iconStyle: next });
      return;
    }
    if (get().isReadOnlyShared) return;
    commitHistory(set, get, { iconStyle: next });
  },

  setStyleChosen: (on) => {
    const next = on === true;
    if (next === get().styleChosen) return;
    set({ styleChosen: next });
  },

  setShowStepNumbers: (on, trackHistory = true) => {
    const next = on === true;
    if (next === get().showStepNumbers) return;
    if (!trackHistory) {
      set({ showStepNumbers: next });
      return;
    }
    if (get().isReadOnlyShared) return;
    commitHistory(set, get, { showStepNumbers: next });
  },

  setShowRepeatedPrefixes: (show) => {
    const next = show === true;
    if (next === get().showRepeatedPrefixes) return;
    set({ showRepeatedPrefixes: next });
  },

  setSkillAuthored: (on) => {
    const next = on === true;
    if (next === get().skillAuthored) return;
    set({ skillAuthored: next });
  },
  
  setParsedDiagram: (diagram) => set(state => ({
    parsedDiagram: diagram,
    // Clearing the architecture/flow graph must not relabel Sequence or Gantt.
    // Gantt has no parsed graph; dropping the mode showed Architecture controls
    // on a Gantt board, so Type tasks could not tell which board was open.
    diagramMode: diagram?.mode
      || ((diagram === null && (state.diagramMode === 'sequence' || state.diagramMode === 'gantt'))
        ? state.diagramMode
        : 'architecture'),
  })),
  setSelectedNode: (nodeId) => set({ selectedNodeId: nodeId }),
  setDiagramMode: (mode) => {
    if (get().diagramMode === mode) return;
    set({ showRepeatedPrefixes: false });
    const clearReadability = mode !== 'flow'
      ? {
          readabilityReport: null,
          readabilityHighlight: null,
          readbackHighlight: null,
          logicHighlight: null,
          compareOverlay: null,
        }
      : {};
    const { history, historyIndex } = get();
    if (historyIndex >= 0 && history[historyIndex]) {
      const nextHistory = history.slice();
      nextHistory[historyIndex] = { ...nextHistory[historyIndex], diagramMode: mode };
      set({ diagramMode: mode, history: nextHistory, ...clearReadability });
      return;
    }
    set({ diagramMode: mode, ...clearReadability });
  },
  setError: (error) => set({ error }),
  setSourceWarning: (sourceWarning) => set({ sourceWarning }),
  setLoading: (loading) => set({ isLoading: loading }),
  setZoomLevel: (zoom) => set({ zoomLevel: zoom }),
  
  // Clipboard actions
  setClipboard: (nodes) => set({ clipboard: nodes }),
  clearClipboard: () => set({ clipboard: [] }),

  // DT-AI-09: bump nonce so repeat seeds always retrigger the DSLEditor effect.
  queueTypeStepsSeed: (payload) =>
    set(state => ({ typeStepsSeed: { payload, nonce: (state.typeStepsSeed?.nonce ?? 0) + 1 } })),
  clearTypeStepsSeed: () => set({ typeStepsSeed: null }),
  setTypeStepsFollowsCanvas: (on) => set({ typeStepsFollowsCanvas: on === true }),
  setTypeStepsHoldUntilEdit: (on) => set({ typeStepsHoldUntilEdit: on === true }),

  isReadOnlyShared: false,
  sharedBoardTitle: null,
  setReadOnlyShared: (readOnly, title = null) =>
    set({ isReadOnlyShared: readOnly, sharedBoardTitle: readOnly ? title : null }),

  walkThroughStep: null,
  walkThroughStack: [],
  walkPlaying: false,
  walkKeepSourceOpen: false,
  walkPausedAtDecision: false,
  walkFollowingBranch: false,
  walkCaptionOverride: null,
  enterWalkThrough: () => set({
    walkThroughStep: 0,
    walkThroughStack: [],
    walkPlaying: false,
    walkKeepSourceOpen: false,
    walkPausedAtDecision: false,
    walkFollowingBranch: false,
    walkCaptionOverride: null,
    readabilityHighlight: null,
    readbackHighlight: null,
    logicHighlight: null,
    compareOverlay: null,
  }),
  enterPlayback: () => set({
    walkThroughStep: 0,
    walkThroughStack: [],
    walkPlaying: true,
    walkKeepSourceOpen: true,
    walkPausedAtDecision: false,
    walkFollowingBranch: false,
    walkCaptionOverride: null,
    readabilityHighlight: null,
    readbackHighlight: null,
    logicHighlight: null,
    compareOverlay: null,
  }),
  setWalkPlaying: (playing) => set(state => ({
    walkPlaying: playing,
    walkPausedAtDecision: playing ? false : state.walkPausedAtDecision,
  })),
  setWalkPausedAtDecision: (paused) => set(state => ({
    walkPausedAtDecision: paused,
    walkPlaying: paused ? false : state.walkPlaying,
  })),
  chooseWalkBranch: (step, continuePlaying) =>
    set(state => ({
      walkThroughStep: step,
      walkThroughStack: state.walkThroughStep === null
        ? []
        : [...state.walkThroughStack, state.walkThroughStep],
      walkPausedAtDecision: false,
      walkFollowingBranch: true,
      walkPlaying: continuePlaying,
    })),
  readabilityReport: null,
  setReadabilityReport: (report) => set({ readabilityReport: report }),
  readabilityHighlight: null,
  setReadabilityHighlight: (highlight) => set({ readabilityHighlight: highlight }),
  readbackHighlight: null,
  setReadbackHighlight: (highlight) => set({ readbackHighlight: highlight }),
  logicHighlight: null,
  setLogicHighlight: (highlight) => set({ logicHighlight: highlight }),
  compareOverlay: null,
  setCompareOverlay: (overlay) => set({ compareOverlay: overlay }),
  setWalkThroughStep: (step) => set({ walkThroughStep: step }),
  // DT-AI-19: Next/Choose record where the walk came from so Prev follows the
  // path actually taken, not the board's topological order.
  pushWalkThroughStep: (step) =>
    set(state => {
      if (state.walkThroughStep === null) return { walkThroughStep: step, walkThroughStack: [] };
      return {
        walkThroughStep: step,
        walkThroughStack: [...state.walkThroughStack, state.walkThroughStep],
      };
    }),
  popWalkThroughStep: () =>
    set(state => {
      if (state.walkThroughStep === null) return state;
      if (state.walkThroughStack.length === 0) {
        // No session history (e.g. state seeded by an older path): keep the
        // pre-DT-AI-19 linear Prev behaviour rather than doing nothing.
        return {
          walkThroughStep: Math.max(0, state.walkThroughStep - 1),
          walkThroughStack: [],
          walkPausedAtDecision: false,
          walkFollowingBranch: false,
        };
      }
      const stack = state.walkThroughStack.slice();
      const prev = stack.pop()!;
      return {
        walkThroughStep: prev,
        walkThroughStack: stack,
        walkPausedAtDecision: false,
        walkFollowingBranch: stack.length > 0 ? state.walkFollowingBranch : false,
      };
    }),
  exitWalkThrough: () => set({
    walkThroughStep: null,
    walkThroughStack: [],
    walkPlaying: false,
    walkKeepSourceOpen: false,
    walkPausedAtDecision: false,
    walkFollowingBranch: false,
    walkCaptionOverride: null,
  }),
  
  // Undo/Redo implementation. History stores full snapshots, including the
  // live one at historyIndex, so one style or text edit is a single step
  // that both undo and redo can restore.
  undo: () => {
    const { history, historyIndex, historyRestoreNonce } = get();
    if (historyIndex <= 0) return;
    lastTypedCommit = 0;
    const entry = history[historyIndex - 1];
    set({
      dslText: entry.dslText,
      diagramMode: entry.diagramMode,
      iconStyle: entry.iconStyle ?? 'clean',
      showStepNumbers: entry.showStepNumbers === true,
      readbackHighlight: null,
      logicHighlight: null,
      historyIndex: historyIndex - 1,
      historyRestoreNonce: historyRestoreNonce + 1,
    });
  },

  redo: () => {
    const { history, historyIndex, historyRestoreNonce } = get();
    if (historyIndex >= history.length - 1) return;
    lastTypedCommit = 0;
    const entry = history[historyIndex + 1];
    set({
      dslText: entry.dslText,
      diagramMode: entry.diagramMode,
      iconStyle: entry.iconStyle ?? 'clean',
      showStepNumbers: entry.showStepNumbers === true,
      readbackHighlight: null,
      logicHighlight: null,
      historyIndex: historyIndex + 1,
      historyRestoreNonce: historyRestoreNonce + 1,
    });
  },

  canUndo: () => {
    const { historyIndex } = get();
    return historyIndex > 0;
  },
  
  canRedo: () => {
    const { history, historyIndex } = get();
    return historyIndex < history.length - 1;
  },
  
  clearHistory: () => set({ history: [], historyIndex: -1 }),
}));

function snapshot(state: {
  dslText: string;
  diagramMode: DiagramMode;
  iconStyle?: IconStyleId;
  showStepNumbers?: boolean;
}): HistoryEntry {
  return {
    dslText: state.dslText,
    diagramMode: state.diagramMode,
    iconStyle: state.iconStyle ?? 'clean',
    showStepNumbers: state.showStepNumbers === true,
  };
}

function entriesEqual(a: HistoryEntry, b: HistoryEntry): boolean {
  return a.dslText === b.dslText
    && a.diagramMode === b.diagramMode
    && (a.iconStyle ?? 'clean') === (b.iconStyle ?? 'clean')
    && (a.showStepNumbers === true) === (b.showStepNumbers === true);
}

function commitHistory(
  set: (partial: Partial<DiagramStore>) => void,
  get: () => DiagramStore,
  partial: Partial<HistoryEntry>,
  opts?: { typedAt?: number },
) {
  const state = get();
  const current = snapshot(state);
  const next: HistoryEntry = { ...current, ...partial };
  if (entriesEqual(current, next)) return;
  let history = state.history.slice(0, Math.max(0, state.historyIndex + 1));
  const tip = history[history.length - 1];
  const tipMatches = !!tip && entriesEqual(tip, current);
  if (!tipMatches) history.push(current);

  // DT-157: a change landing back on the snapshot before the live one is an
  // inverse (e.g. Monaco's native text undo reaching the store). Retract the
  // live step instead of stacking a copy, so redo still walks forward.
  if (history.length >= 2 && entriesEqual(history[history.length - 2], next)) {
    lastTypedCommit = 0;
    set({ ...partial, historyIndex: history.length - 2 });
    return;
  }

  // DT-157: coalesce consecutive typed-steps commits into one undo step.
  // lastTypedCommit is 0 here whenever another writer (canvas tweak, source
  // edit) or an undo/redo intervened, so those always start a fresh step.
  if (opts?.typedAt && lastTypedCommit > 0 && opts.typedAt - lastTypedCommit <= TYPED_COALESCE_MS) {
    history[history.length - 1] = next;
    lastTypedCommit = opts.typedAt;
    set({ ...partial, history, historyIndex: history.length - 1 });
    return;
  }
  lastTypedCommit = opts?.typedAt ?? 0;

  history.push(next);
  if (history.length > MAX_HISTORY) history = history.slice(history.length - MAX_HISTORY);
  set({ ...partial, history, historyIndex: history.length - 1 });
}
