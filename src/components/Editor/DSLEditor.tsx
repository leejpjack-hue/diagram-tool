import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Editor, { type OnMount } from '@monaco-editor/react';
import { useDiagramStore } from '../../store/diagramStore';
import { installDiagramDslTestHook } from '../../utils/devTestHook';
import { applyBoardSource, toDslSource, toMermaidSource } from '../../utils/sourceText';
import { applyAiFlowDefaultStyle } from '../../utils/aiFlowStyle';
import { plainStepsToDSL } from '../../parser/plainSteps';
import { parseDiagram } from '../../parser/parser';
import { plainArchitectureToDSL, plainPartsFromBoardSource, typePartsSuccessMessage } from '../../parser/plainArchitecture';
import { plainSequenceToMermaid, plainMessagesFromBoardSource, typeMessagesSuccessMessage } from '../../parser/plainSequence';
import { plainGanttToDSL, plainTasksFromBoardSource, typeTasksSuccessMessage } from '../../parser/plainGantt';
import { stepLineRange } from '../../parser/typeStepsPreview';
import { TypeStepsPreview } from './TypeStepsPreview';
import { DesignCheck } from './DesignCheck';
import { ReadabilityCheck } from './ReadabilityCheck';
import { WorkflowComparePanel } from './WorkflowComparePanel';
import { PlainReadbackPanel } from './PlainReadbackPanel';
import { WorkflowLogicCheck } from './WorkflowLogicCheck';
import { resolveReadbackDslLine, type PlainReadbackSentence } from '../../parser/plainReadback';
import type { WorkflowLogicFinding } from '../../parser/workflowLogicCheck';
import type { FlowReadabilityProblem } from '../../utils/flowReadability';
import { TypePartsPreview } from './TypePartsPreview';
import { TypeMessagesPreview } from './TypeMessagesPreview';
import { SequenceDesignCheck } from './SequenceDesignCheck';
import { TypeTasksPreview } from './TypeTasksPreview';
import { flowStepList, type FlowStep } from '../../parser/flowToPlainSteps';
import { architectureWalkSequence } from '../../parser/architectureWalk';
import { sequenceSourceCanWalk, sequenceWalkFromSource } from '../Sequence/sequenceWalk';
import { plainStepsFromBoardSource, applyLoadedPlainSteps, flowSourceForPlainLabelEdits, flowSourceFromTypedSteps, sourceMatchesRoleLanes, stepsMatchingBoard, typedFlowTitle } from '../../parser/boardToPlainSteps';
import { applyTypedLineCorrection, formatCorrectionChange, suggestCorrectionLine, type CorrectionChange } from '../../parser/typedCorrection';
import { compareStepsToBoard, type DesignCheckRow } from '../../parser/designCheck';
import { compareMessagesToBoard } from '../../parser/sequenceDesignCheck';
import { formatSequenceCorrectionChange, type SequenceCorrectionChange } from '../../parser/sequenceCorrection';
import { buildAiHandbackMarkdown } from '../../parser/aiHandback';
import { analyzeBoardRepeatedPrefixes } from '../../utils/repeatedStepPrefix';
import { resolveReadabilityLineTarget } from '../../parser/readabilityLineMap';
import { buildStepPlaybackLineMap } from '../../parser/stepPlayback';
import { insertRolePrefix, type RolePrefixRole } from '../../parser/insertRolePrefix';
import { nextShowStepsAfterBuild, statsFromPlainStepsDsl, buildFromStepsSuccessMessage } from './buildFromStepsPanel';
import { AI_PROMPT_TEXT } from './aiPrompt';
import { aiReplyToTypeSteps, approximateTokensFromChars } from './aiReply';
import { useToast } from '../../utils/useToast';
import { ToastContainer } from '../Toast/ToastContainer';
import type { BoardMode } from '../../utils/boardManager';
import { IconStylePicker } from '../Canvas/IconStylePicker';
import { activateSkill, isAbortError, type SkillCatalogEntry } from '../../utils/skillsHost';
import { clearLocalAuthoringError, rememberLocalAuthoringError } from '../../utils/localAuthoringError';
import { SkillCatalog } from './SkillCatalog';
import { AmbiguityConfirm } from './AmbiguityConfirm';
import { useTypeToFlowAmbiguity } from './useTypeToFlowAmbiguity';

function asBoardMode(mode: string): BoardMode {
  return mode === 'flow' || mode === 'sequence' || mode === 'gantt' ? mode : 'architecture';
}

export function DSLEditor() {
  const { dslText, setDslText, setParsedDiagram, setError, setSourceWarning, setLoading, diagramMode, setDiagramMode, error, sourceWarning, parsedDiagram, isReadOnlyShared } = useDiagramStore();
  // DT-157: typed-steps edits commit as undo steps (coalesced in the store).
  const commitTypedStepsDsl = useDiagramStore(s => s.commitTypedStepsDsl);
  const walkThroughStep = useDiagramStore(s => s.walkThroughStep);
  const walkThroughStack = useDiagramStore(s => s.walkThroughStack);
  const walkPlaying = useDiagramStore(s => s.walkPlaying);
  const walkPausedAtDecision = useDiagramStore(s => s.walkPausedAtDecision);
  const enterWalkThrough = useDiagramStore(s => s.enterWalkThrough);
  const enterPlayback = useDiagramStore(s => s.enterPlayback);
  const setWalkPlaying = useDiagramStore(s => s.setWalkPlaying);
  const setWalkPausedAtDecision = useDiagramStore(s => s.setWalkPausedAtDecision);
  const showStepNumbers = useDiagramStore(s => s.showStepNumbers);
  const setShowStepNumbers = useDiagramStore(s => s.setShowStepNumbers);
  const showRepeatedPrefixes = useDiagramStore(s => s.showRepeatedPrefixes);
  const setShowRepeatedPrefixes = useDiagramStore(s => s.setShowRepeatedPrefixes);
  const iconStyle = useDiagramStore(s => s.iconStyle);
  const readabilityReport = useDiagramStore(s => s.readabilityReport);
  const readabilityHighlight = useDiagramStore(s => s.readabilityHighlight);
  const setReadabilityHighlight = useDiagramStore(s => s.setReadabilityHighlight);
  const readbackHighlight = useDiagramStore(s => s.readbackHighlight);
  const setReadbackHighlight = useDiagramStore(s => s.setReadbackHighlight);
  const logicHighlight = useDiagramStore(s => s.logicHighlight);
  const setLogicHighlight = useDiagramStore(s => s.setLogicHighlight);
  const setCompareOverlay = useDiagramStore(s => s.setCompareOverlay);
  const [showCompare, setShowCompare] = useState(false);
  const [compareSeed, setCompareSeed] = useState<{ baseline: string; revised: string }>({ baseline: '', revised: '' });
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const copyStatusTimerRef = useRef<number | null>(null);
  const showCopyStatus = useCallback((message: string) => {
    if (copyStatusTimerRef.current !== null) window.clearTimeout(copyStatusTimerRef.current);
    setCopyStatus(message);
    copyStatusTimerRef.current = window.setTimeout(() => {
      setCopyStatus(null);
      copyStatusTimerRef.current = null;
    }, 2000);
  }, []);
  useEffect(() => () => {
    if (copyStatusTimerRef.current !== null) window.clearTimeout(copyStatusTimerRef.current);
  }, []);
  // DT-AI-01: thin "Type steps" box for plain sentences (Flow boards only).
  const [showSteps, setShowSteps] = useState(false);
  const [stepsText, setStepsText] = useState('');
  // DT-PLAIN-01: tracks which dslText snapshot was active when the user edited
  // Type steps, so live typing updates Readback immediately while subsequent
  // Build/Monaco/Undo edits automatically read from the updated board diagram.
  const [stepsEditDslSnapshot, setStepsEditDslSnapshot] = useState<string | null>(null);
  const pendingReadbackLineRef = useRef<number | null>(null);
  // DT-AI-FIDELITY-04: steps snapshot that Design check compares against the
  // board. Starts null until a build runs (Build board or Run type-to-flow)
  // and keeps the user's typed steps even if skill-authored board sync later
  // refreshes the textarea from board edits.
  const [designCheckSteps, setDesignCheckSteps] = useState<string | null>(null);
  // DT-AI-CORRECT-05: a suggested line is edited here and applied only on Apply.
  const [correctionDraft, setCorrectionDraft] = useState<{ lineIndex: number; text: string } | null>(null);
  const [correctionChanges, setCorrectionChanges] = useState<CorrectionChange[] | null>(null);
  // Board source that the visible Changes list describes. Any other source
  // write, including undo, drops the list.
  const correctionAppliedDsl = useRef<string | null>(null);
  // DT-AI-COST-01: last Paste AI reply, so the local size line can compare
  // pasted characters with the Type steps that replaced them. No upload.
  const [aiReplySize, setAiReplySize] = useState<{ pasted: number; steps: number } | null>(null);
  const [aiReplyError, setAiReplyError] = useState<string | null>(null);
  const [skillBusy, setSkillBusy] = useState(false);
  // One in-flight host skill at a time. The hold-gate writes only after confirm.
  const skillLock = useRef(false);
  // DT-AI-27: off until the user ticks it. The board remembers it by the
  // lane blocks in the DSL, so Load steps restores the tick. No new field.
  const [lanesByRole, setLanesByRole] = useState(false);
  // DT-ARCH-01: "Type parts" is the architecture twin of Type steps.
  const [showParts, setShowParts] = useState(false);
  const [partsText, setPartsText] = useState('');
  const [partsHandwritten, setPartsHandwritten] = useState(false);
  const [partsError, setPartsError] = useState<string | null>(null);
  const partsInputRef = useRef<HTMLTextAreaElement | null>(null);
  // DT-SEQ-02: "Type messages" is the sequence twin of Type steps.
  const [showMessages, setShowMessages] = useState(false);
  const [messagesText, setMessagesText] = useState('');
  const [messagesHandwritten, setMessagesHandwritten] = useState(false);
  const [messagesError, setMessagesError] = useState<string | null>(null);
  // DT-SEQ-CHECK-09: messages snapshot compared against the live Sequence board.
  const [designCheckMessages, setDesignCheckMessages] = useState<string | null>(null);
  // DT-DIFF-EXPORT-12 (#204): baseline typed workflow snapshots for Copy for AI.
  const flowBaselineRef = useRef<string | null>(null);
  const sequenceBaselineRef = useRef<string | null>(null);
  const sequenceChangesRef = useRef<SequenceCorrectionChange[] | null>(null);
  const sequenceMessagesByDslRef = useRef<Map<string, string>>(new Map());
  useEffect(() => useDiagramStore.subscribe((state, prev) => {
    if (prev.diagramMode === 'flow' && state.diagramMode !== 'flow') {
      flowBaselineRef.current = null;
      setShowCompare(false);
    }
    if (prev.walkThroughStep === null && state.walkThroughStep !== null) {
      setShowCompare(false);
    }
    if (prev.diagramMode === 'sequence' && state.diagramMode !== 'sequence') {
      setShowMessages(false);
      setDesignCheckMessages(null);
      sequenceBaselineRef.current = null;
      sequenceChangesRef.current = null;
      sequenceMessagesByDslRef.current.clear();
      return;
    }
    if (state.diagramMode === 'sequence' && state.historyRestoreNonce !== prev.historyRestoreNonce) {
      const restored = sequenceMessagesByDslRef.current.get(state.dslText) ?? plainMessagesFromBoardSource(state.dslText);
      if (restored !== null) {
        setMessagesText(restored);
        setMessagesHandwritten(false);
        setDesignCheckMessages(restored);
      } else {
        setMessagesText('');
        setMessagesHandwritten(true);
        setDesignCheckMessages(null);
      }
    }
  }), []);
  const messagesInputRef = useRef<HTMLTextAreaElement | null>(null);
  // DT-GANTT-02: "Type tasks" is the Gantt twin of Type steps.
  const [showTasks, setShowTasks] = useState(false);
  const [tasksText, setTasksText] = useState('');
  const [tasksHandwritten, setTasksHandwritten] = useState(false);
  const tasksInputRef = useRef<HTMLTextAreaElement | null>(null);
  const toast = useToast();
  const editorRef = useRef<Parameters<OnMount>[0] | null>(null);
  // setValue/executeEdits fires onChange. Ignore that echo while we replace
  // pasted Mermaid with the converted native DSL.
  const applyingConversion = useRef(false);
  // DT-STYLE-02: set by a real paste into the Monaco source (capture phase, so
  // it runs before the editor consumes the event). A pasted AI reply that
  // parses as a flow takes the Card style; hand typing never sets it.
  const sourcePasted = useRef(false);
  const editorWrapRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = editorWrapRef.current;
    if (!el) return;
    const onPaste = () => { sourcePasted.current = true; };
    el.addEventListener('paste', onPaste, true);
    return () => el.removeEventListener('paste', onPaste, true);
  }, []);
  // DT-STYLE-02: same signal for the Type steps box — a pasted AI reply built
  // with Build board also takes the Card default.
  const stepsPasted = useRef(false);
  // DT-AI-08: textarea ref so role-prefix buttons can read the caret/selection.
  const stepsInputRef = useRef<HTMLTextAreaElement | null>(null);
  // DSL last written from the type-steps box (or Run type-to-flow). Canvas→text
  // skips that echo so a keystroke or skill run is not replaced by the
  // serializer (including StrictMode's second effect run).
  const stepsWroteDsl = useRef<string | null>(null);
  const openTypeSteps = useCallback(() => setShowSteps(true), []);
  const handleSkillCommitted = useCallback((source: string, typedSteps: string) => {
    stepsWroteDsl.current = source;
    const current = stepsInputRef.current?.value;
    const nextSteps = current && current.trim() === typedSteps ? current : typedSteps;
    flowBaselineRef.current = nextSteps;
    setDesignCheckSteps(nextSteps);
  }, []);
  const {
    pending: pendingAmbiguity,
    skillResult,
    applyTypeToFlowRun,
    confirm: confirmAmbiguity,
    cancel: cancelAmbiguity,
    editNoTarget: editAmbiguityNoTarget,
  } = useTypeToFlowAmbiguity({
    stepsInputRef,
    lanesByRole,
    openSteps: openTypeSteps,
    onCommitted: handleSkillCommitted,
    notifySuccess: toast.success,
    notifyError: toast.error,
  });
  // DT-AI-09: one-shot seed from picking the AI workflow template.
  const typeStepsSeed = useDiagramStore(s => s.typeStepsSeed);
  const clearTypeStepsSeed = useDiagramStore(s => s.clearTypeStepsSeed);
  const typeStepsFollowsCanvas = useDiagramStore(s => s.typeStepsFollowsCanvas);
  const typeStepsHoldUntilEdit = useDiagramStore(s => s.typeStepsHoldUntilEdit);
  const skillAuthored = useDiagramStore(s => s.skillAuthored);
  const didFocusTypedBlank = useRef(false);
  // True only after the person edits Type steps. Canvas refreshes and the
  // open-board seed must not be written back over the skill source.
  const stepsEditedByUser = useRef(false);
  // Text already in the box when the board becomes skill-authored is the
  // skill input, not a later edit. Writing it back would replace the result.
  const skillStepsArmed = useRef(false);

  // Apply a template seed like Load steps: writes the payload via
  // applyLoadedPlainSteps (opens the panel) and clears the one-shot signal.
  // Failure never wipes the existing stepsText — the seed payload is only
  // queued after a successful serialize, so nothing to catch here.
  useEffect(() => {
    if (!typeStepsSeed) return;
    const payload = typeStepsSeed.payload;
    const current = stepsText;
    queueMicrotask(() => {
      const next = applyLoadedPlainSteps(current, payload);
      flowBaselineRef.current = next.stepsText;
      setStepsText(next.stepsText);
      setShowSteps(next.showSteps);
      // A shipped example is already a typed board. Show Design and
      // readability immediately so Home can open it and see both checks.
      if (useDiagramStore.getState().typeStepsHoldUntilEdit && next.stepsText.trim()) {
        setDesignCheckSteps(next.stepsText);
      }
      clearTypeStepsSeed();
    });
    // stepsText intentionally omitted: applyLoadedPlainSteps overwrites it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typeStepsSeed, clearTypeStepsSeed]);

  // A new blank flow from Home: the typed sentences are the source. The same
  // local converter Build board uses writes them into the board, so the canvas
  // follows. No skill run, and no undo step per keystroke — the textarea is the edit.
  useEffect(() => {
    if (!typeStepsFollowsCanvas || isReadOnlyShared) return;
    // The shipped example already has steps. Leave that copy alone until the
    // person changes the text, so opening it does not rewrite the board.
    if (typeStepsHoldUntilEdit && !stepsEditedByUser.current) return;
    const handle = window.setTimeout(() => {
      const current = useDiagramStore.getState().dslText;
      const next = flowSourceFromTypedSteps(stepsText, {
        title: typedFlowTitle(current),
        lanesByRole,
      });
      if (!next || next === current) return;
      const result = applyBoardSource(next, 'flow');
      if (!result.ok || result.kind !== 'diagram') return;
      stepsWroteDsl.current = next;
      commitTypedStepsDsl(next);
      setParsedDiagram(result.parsed);
      setDiagramMode(result.mode);
      setError(null);
      setSourceWarning(result.warnings.length > 0 ? result.warnings.join('\n') : null);
    }, 120);
    return () => window.clearTimeout(handle);
  }, [
    typeStepsFollowsCanvas,
    typeStepsHoldUntilEdit,
    stepsText,
    lanesByRole,
    isReadOnlyShared,
    commitTypedStepsDsl,
    setParsedDiagram,
    setDiagramMode,
    setError,
    setSourceWarning,
  ]);

  // A skill-authored flow keeps the same contract after it is open: the
  // textarea is the source. Canvas writes (a renamed node, a new arrow)
  // refresh that text. Typing writes the board only once the text differs
  // from the steps already on the board, so the walk still sees the original source.
  useEffect(() => {
    if (!skillAuthored || diagramMode !== 'flow' || !showSteps || isReadOnlyShared) {
      skillStepsArmed.current = false;
      return;
    }
    if (!skillStepsArmed.current) {
      skillStepsArmed.current = true;
      stepsEditedByUser.current = false;
      return;
    }
    if (!stepsEditedByUser.current) return;
    const handle = window.setTimeout(() => {
      if (!stepsEditedByUser.current) return;
      const current = useDiagramStore.getState().dslText;
      const previous = stepsMatchingBoard(current);
      const next = previous
        ? flowSourceForPlainLabelEdits(current, previous, stepsText)
        : null;
      if (!next) {
        stepsEditedByUser.current = false;
        return;
      }
      const result = applyBoardSource(next, 'flow');
      if (!result.ok || result.kind !== 'diagram') return;
      stepsWroteDsl.current = next;
      stepsEditedByUser.current = false;
      commitTypedStepsDsl(next);
      setParsedDiagram(result.parsed);
      setDiagramMode(result.mode);
      setError(null);
      setSourceWarning(result.warnings.length > 0 ? result.warnings.join('\n') : null);
    }, 120);
    return () => window.clearTimeout(handle);
  }, [
    skillAuthored,
    diagramMode,
    showSteps,
    stepsText,
    isReadOnlyShared,
    commitTypedStepsDsl,
    setParsedDiagram,
    setDiagramMode,
    setError,
    setSourceWarning,
  ]);

  useEffect(() => {
    if (!skillAuthored || diagramMode !== 'flow' || !showSteps || isReadOnlyShared) return;
    if (dslText === stepsWroteDsl.current || stepsEditedByUser.current) return;
    const payload = stepsMatchingBoard(dslText);
    if (!payload) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      setStepsText(prev => (prev === payload ? prev : payload));
    });
    return () => { cancelled = true; };
  }, [skillAuthored, diagramMode, showSteps, dslText, isReadOnlyShared]);

  // DT-157: undo/redo (or a canvas writeback) restores dslText without this
  // box writing it. Pull the restored board back into the textarea so the
  // typed text, the DSL source, and the canvas show the same state after an
  // undo or redo, instead of the next keystroke resurrecting stale steps.
  useEffect(() => {
    if (!typeStepsFollowsCanvas || !showSteps || isReadOnlyShared) return;
    if (dslText === stepsWroteDsl.current) return;
    let payload: string | null = null;
    try {
      payload = plainStepsFromBoardSource(dslText);
    } catch {
      // A parseable flow with zero steps (undo past the first typed edit)
      // restores an empty Type steps box. Any other failure leaves the
      // textarea as it is, so an unreadable board never loses typed text.
      try {
        if (parseDiagram(toDslSource(dslText, 'flow')).mode === 'flow') payload = '';
      } catch {
        payload = null;
      }
    }
    if (payload == null) return;
    // The box adopts the restored board, so a later redo of the text this box
    // wrote is still a mismatch and resyncs too. A shipped example holds its
    // source until the next real edit, so this restore is not written back.
    stepsWroteDsl.current = dslText;
    if (typeStepsHoldUntilEdit) stepsEditedByUser.current = false;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled || payload == null) return;
      setStepsText(prev => (prev === payload ? prev : payload));
      setDesignCheckSteps(prev => (prev !== null ? payload : null));
    });
    return () => { cancelled = true; };
  }, [typeStepsFollowsCanvas, typeStepsHoldUntilEdit, showSteps, dslText, isReadOnlyShared]);

  useEffect(() => {
    if (!typeStepsFollowsCanvas || !showSteps || didFocusTypedBlank.current) return;
    const id = window.requestAnimationFrame(() => {
      const input = stepsInputRef.current;
      if (!input) return;
      didFocusTypedBlank.current = true;
      input.focus();
    });
    return () => window.cancelAnimationFrame(id);
  }, [typeStepsFollowsCanvas, showSteps]);

  const STEPS_PLACEHOLDER = `Model: draft reply
then Send reply
If error then Retry
else Flag for review`;

  const applySource = useCallback((value: string) => {
    const mode = asBoardMode(useDiagramStore.getState().diagramMode || diagramMode);

    setLoading(true);
    const result = applyBoardSource(value, mode);
    // A Gantt board stores the converted native DSL, not the pasted Mermaid.
    const nextText = result.ok && result.kind === 'gantt' && result.dslText ? result.dslText : value;
    setDslText(nextText);
    const editor = editorRef.current;
    const model = editor?.getModel();
    if (nextText !== value && editor && model && editor.getValue() !== nextText) {
      applyingConversion.current = true;
      editor.executeEdits('mermaid-gantt', [{
        range: model.getFullModelRange(),
        text: nextText,
        forceMoveMarkers: true,
      }]);
      applyingConversion.current = false;
    }
    if (result.ok) {
      setError(null);
      setSourceWarning(result.warnings.length > 0 ? result.warnings.join('\n') : null);
      if (result.kind === 'diagram') {
        setParsedDiagram(result.parsed);
        setDiagramMode(result.mode);
      } else {
        setDiagramMode(result.mode);
        setParsedDiagram(null);
      }
      // DT-STYLE-02: a pasted AI reply that lands as a flow takes the Card
      // style, unless a style was already picked or saved. One paste, one use.
      if (sourcePasted.current && result.kind === 'diagram' && result.mode === 'flow') {
        applyAiFlowDefaultStyle();
      }
    } else {
      setError(result.error);
      setSourceWarning(null);
    }
    sourcePasted.current = false;
    setLoading(false);
  }, [diagramMode, setDiagramMode, setDslText, setParsedDiagram, setError, setSourceWarning, setLoading]);

  const handleEditorChange = useCallback((value: string | undefined) => {
    if (value === undefined) return;
    if (applyingConversion.current) return;
    if (useDiagramStore.getState().isReadOnlyShared) return;
    // Ignore Monaco echoes after a canvas writeback updates `dslText`.
    if (value === useDiagramStore.getState().dslText) return;
    applySource(value);
  }, [applySource]);

  // DT-AI-01: convert typed sentences into existing flow DSL, then re-parse via
  // the same applySource path as manual typing. Bad/empty input → one teachable
  // toast; the board is untouched because dslText is never updated.
  // DT-AI-11: successful Build keeps Type steps open (textarea unchanged) for
  // iterate-create; empty/error leave panel visibility as today.
  const buildFromSteps = useCallback(() => {
    const input = stepsText.trim();
    if (!input) {
      toast.error('Type one step per line first. Example: "Model: draft reply", "then Send reply", "If error then Retry".');
      return;
    }
    try {
      const loopMisses = { count: 0 };
      const parallelHints = { count: 0 };
      const dsl = plainStepsToDSL(input, {
        title: useDiagramStore.getState().dslText.match(/^\s*title\s*:\s*(.+)\s*$/im)?.[1]?.trim(),
        loopMisses,
        parallelHints,
        lanesByRole,
      });
      // DT-AI-11: keep panel open; DT-AI-13: success toast with step→node count (+ roles).
      setShowSteps(prev => nextShowStepsAfterBuild(prev, 'success'));
      // DT-157: Build writes through applySource, not the typed-steps writer.
      // Mark it so the undo-resync does not rewrite the textarea over the
      // text just built (textarea stays as typed until the next restore).
      stepsWroteDsl.current = dsl;
      if (flowBaselineRef.current === null) {
        flowBaselineRef.current = stepsText;
      }
      setDesignCheckSteps(stepsText);
      setReadabilityHighlight(null);
      setReadbackHighlight(null);
      setLogicHighlight(null);
      applySource(dsl);
      // DT-STYLE-02: an AI reply pasted into Type steps and built with
      // Build board takes the Card default on a fresh flow board.
      if (stepsPasted.current) {
        stepsPasted.current = false;
        applyAiFlowDefaultStyle();
      }
      // DT-AI-16: offer Walk through on the success toast when the freshly
      // built board has steps to walk (same flowStepList rule that enables the
      // toolbar control). Re-read the store because the walkSteps memo above
      // still reflects the pre-build board.
      const built = useDiagramStore.getState().parsedDiagram;
      let canWalk = false;
      if (diagramMode === 'flow' && built) {
        try {
          canWalk = flowStepList(built).length > 0;
        } catch {
          canWalk = false;
        }
      }
      toast.success(
        buildFromStepsSuccessMessage(statsFromPlainStepsDsl(dsl), loopMisses.count, parallelHints.count),
        undefined,
        canWalk ? { label: 'Walk through', onSelect: enterWalkThrough } : undefined,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not read those steps. Type one step per line.');
    }
  }, [stepsText, lanesByRole, toast, applySource, diagramMode, enterWalkThrough, setReadabilityHighlight, setReadbackHighlight, setLogicHighlight]);

  // This explicitly sends the workflow to the DT skills host. The existing
  // Build board action remains local; a failed/stale run never changes a board.
  const runTypeToFlowSkill = useCallback(async () => {
    const text = stepsText.trim();
    if (!text) {
      toast.error('Type one workflow step per line first.');
      return;
    }
    if (skillLock.current) return;
    skillLock.current = true;
    setSkillBusy(true);
    try {
      const outcome = await applyTypeToFlowRun(text);
      if (outcome.committed) toast.success(`Built ${outcome.count} workflow nodes with type-to-flow.`);
      clearLocalAuthoringError();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'The skill could not run.';
      if (!isAbortError(err)) rememberLocalAuthoringError(message);
      toast.error(message);
    } finally {
      skillLock.current = false;
      setSkillBusy(false);
    }
  }, [stepsText, toast, applyTypeToFlowRun]);

  // Catalog Activate calls the host activate path first. type-to-flow then maps.
  // Any failure leaves the store untouched (the hold-gate writes last).
  const activateFromCatalog = useCallback(async (skill: SkillCatalogEntry) => {
    if (skillLock.current) throw new Error('A skill is already activating.');
    skillLock.current = true;
    setSkillBusy(true);
    try {
      await activateSkill(skill.name);
      if (skill.name !== 'type-to-flow') return;
      const state = useDiagramStore.getState();
      if (state.diagramMode !== 'flow') {
        throw new Error('type-to-flow maps onto a Flow board. Open a workflow board and type steps first. The board was not changed.');
      }
      if (state.isReadOnlyShared) {
        throw new Error('This shared board is read-only. The board was not changed.');
      }
      const text = (stepsInputRef.current?.value ?? stepsText).trim();
      if (!text) {
        setShowSteps(true);
        throw new Error('Type one workflow step per line in Type steps, then activate type-to-flow again. The board was not changed.');
      }
      setShowSteps(true);
      const outcome = await applyTypeToFlowRun(text);
      if (outcome.committed) toast.success(`Built ${outcome.count} workflow nodes with type-to-flow.`);
      return outcome;
    } finally {
      skillLock.current = false;
      setSkillBusy(false);
    }
  }, [stepsText, toast, applyTypeToFlowRun]);

  // Undo/redo replaces dslText without going through Monaco. The canvas
  // derives its layout from parsedDiagram and re-runs only when its own key
  // (which contains dslText) changes — one render before a plain effect can
  // supply a fresh parse. So the restored source is parsed inside the store
  // subscription instead: the restored text and its parse reach the canvas in
  // one render pass, the same atomicity every applySource write already has.
  useEffect(() => {
    return useDiagramStore.subscribe((state, prev) => {
      if (state.historyRestoreNonce === prev.historyRestoreNonce) return;
      if (state.diagramMode !== 'architecture' && state.diagramMode !== 'flow') return;
      const result = applyBoardSource(state.dslText, state.diagramMode);
      if (result.ok && result.kind === 'diagram') {
        useDiagramStore.setState({ parsedDiagram: result.parsed });
      }
    });
  }, []);

  // Fallback re-parse for architecture whenever dslText changes outside
  // applySource (board loads, template picks). Flow writes parse at their
  // writers; undo/redo restores are handled by the subscription above.
  useEffect(() => {
    if (diagramMode !== 'architecture') return;
    const result = applyBoardSource(dslText, 'architecture');
    if (result.ok) {
      setError(null);
      setSourceWarning(result.warnings.length > 0 ? result.warnings.join('\n') : null);
      if (result.kind === 'diagram') setParsedDiagram(result.parsed);
    } else {
      setError(result.error);
      setSourceWarning(null);
    }
  }, [dslText, diagramMode, setParsedDiagram, setError, setSourceWarning]);

  const PARTS_PLACEHOLDER = `User -> Chat app: asks
Chat app -> Agent: question
Agent -> Vector DB: search
inside Cloud: Chat app, Agent`;

  const toggleParts = useCallback(() => {
    setShowParts(open => {
      const next = !open;
      setPartsError(null);
      if (!next) return next;
      const loaded = plainPartsFromBoardSource(useDiagramStore.getState().dslText);
      if (loaded == null) {
        setPartsText('');
        setPartsHandwritten(true);
      } else {
        setPartsText(loaded);
        setPartsHandwritten(false);
      }
      return next;
    });
  }, []);

  const buildFromParts = useCallback(() => {
    const input = partsText.trim();
    if (!input) {
      const msg = 'Type one part per line first. Example: "User -> Chat app: asks", "Agent -> Vector DB: search".';
      setPartsError(msg);
      toast.error(msg);
      return;
    }
    try {
      const stats = { parts: 0, connections: 0 };
      const dsl = plainArchitectureToDSL(input, {
        title: useDiagramStore.getState().dslText.match(/^\s*title\s*:\s*(.+)\s*$/im)?.[1]?.trim(),
        stats,
      });
      setPartsError(null);
      setShowParts(true);
      setPartsHandwritten(false);
      applySource(dsl);
      toast.success(typePartsSuccessMessage(stats.parts, stats.connections));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not read those parts. Type one connection per line.';
      setPartsError(msg);
      toast.error(msg);
    }
  }, [partsText, toast, applySource]);

  const focusPartsLine = useCallback((lineIndex: number) => {
    const input = partsInputRef.current;
    if (!input) return;
    const range = stepLineRange(partsText, lineIndex);
    input.focus();
    input.setSelectionRange(range.start, range.end);
  }, [partsText]);

  const MESSAGES_PLACEHOLDER = `User asks Agent: plan my trip
Agent calls Search tool: flights
Search tool replies Agent: 3 options
if no flights:
Agent tells User: try other dates
else:
Agent tells User: book it
end`;

  const toggleMessages = useCallback(() => {
    setShowMessages(open => {
      const next = !open;
      setMessagesError(null);
      if (!next) return next;
      const currentDsl = useDiagramStore.getState().dslText;
      const loaded = sequenceMessagesByDslRef.current.get(currentDsl) ?? plainMessagesFromBoardSource(currentDsl);
      if (loaded == null) {
        setMessagesText('');
        setMessagesHandwritten(true);
        setDesignCheckMessages(null);
      } else {
        setMessagesText(loaded);
        setMessagesHandwritten(false);
        setDesignCheckMessages(loaded);
        sequenceBaselineRef.current = loaded;
      }
      return next;
    });
  }, []);

  const buildFromMessages = useCallback(() => {
    const input = messagesText.trim();
    if (!input) {
      const msg = 'Type one message per line first. Example: "User asks Agent: plan my trip".';
      setMessagesError(msg);
      toast.error(msg);
      return;
    }
    try {
      const stats = { participants: 0, messages: 0 };
      const mermaid = plainSequenceToMermaid(input, {
        title: useDiagramStore.getState().dslText.match(/^\s*title\s*:?\s+(.+)\s*$/im)?.[1]?.trim(),
        stats,
      });
      setMessagesError(null);
      setShowMessages(true);
      setMessagesHandwritten(false);
      if (sequenceBaselineRef.current === null) {
        sequenceBaselineRef.current = messagesText;
      }
      if (sequenceMessagesByDslRef.current.size > 40) sequenceMessagesByDslRef.current.clear();
      sequenceMessagesByDslRef.current.set(mermaid, messagesText);
      setDesignCheckMessages(messagesText);
      applySource(mermaid);
      toast.success(typeMessagesSuccessMessage(stats.participants, stats.messages));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not read those messages. Type one message per line.';
      setMessagesError(msg);
      toast.error(msg);
    }
  }, [messagesText, toast, applySource]);

  const TASKS_PLACEHOLDER = `Phase: Build
Collect data — 3d — Human: Jack
Train model — 5d after Collect data — AI agent
Review — 2d after Train model — Human: May
Go live — milestone after Review`;

  const toggleTasks = useCallback(() => {
    setShowTasks(open => {
      const next = !open;
      if (!next) return next;
      const loaded = plainTasksFromBoardSource(useDiagramStore.getState().dslText);
      if (loaded == null) {
        setTasksText('');
        setTasksHandwritten(true);
      } else {
        setTasksText(loaded);
        setTasksHandwritten(false);
      }
      return next;
    });
  }, []);

  const buildFromTasks = useCallback(() => {
    const input = tasksText.trim();
    if (!input) {
      toast.error('Type one task per line first. Example: "Collect data — 3d — Human: Jack".');
      return;
    }
    try {
      const stats = { tasks: 0, groups: 0, milestones: 0 };
      const dsl = plainGanttToDSL(input, {
        title: useDiagramStore.getState().dslText.match(/^\s*title\s*:\s*(.+)\s*$/im)?.[1]?.trim(),
        stats,
      });
      setShowTasks(true);
      setTasksHandwritten(false);
      applySource(dsl);
      toast.success(typeTasksSuccessMessage(stats.tasks, stats.groups));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not read those tasks. Type one task per line.');
    }
  }, [tasksText, toast, applySource]);

  const focusTasksLine = useCallback((lineIndex: number) => {
    const input = tasksInputRef.current;
    if (!input) return;
    const range = stepLineRange(tasksText, lineIndex);
    input.focus();
    input.setSelectionRange(range.start, range.end);
  }, [tasksText]);

  const focusMessagesLine = useCallback((lineIndex: number) => {
    const input = messagesInputRef.current;
    if (!input) return;
    const range = stepLineRange(messagesText, lineIndex);
    input.focus();
    input.setSelectionRange(range.start, range.end);
  }, [messagesText]);

  // DT-AI-07: fill Type steps from the live board (same serializer as Copy; no clipboard).
  const loadSteps = useCallback(() => {
    const previous = stepsText;
    try {
      const payload = plainStepsFromBoardSource(dslText);
      const next = applyLoadedPlainSteps(previous, payload);
      flowBaselineRef.current = next.stepsText;
      setStepsText(next.stepsText);
      setShowSteps(next.showSteps);
      setLanesByRole(sourceMatchesRoleLanes(dslText));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not load steps from this board.');
      // textarea unchanged on failure
    }
  }, [dslText, stepsText, toast]);

  // DT-AI-17: copy the fixed AI instruction — clipboard only, never any AI call.
  const copyAiPrompt = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(AI_PROMPT_TEXT);
      toast.success('AI prompt copied');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not copy the AI prompt.');
      // clipboard unchanged on failure
    }
  }, [toast]);

  // DT-AI-COST-01: fill Type steps from an AI reply. Mermaid flowchart/graph
  // and native diagram: flow become Type steps locally. A bad paste leaves
  // the box and the board as they are.
  const applyAiReply = useCallback((raw: string) => {
    const result = aiReplyToTypeSteps(raw);
    if (!result.ok) {
      setAiReplyError(result.error);
      return;
    }
    stepsPasted.current = true;
    stepsEditedByUser.current = true;
    setAiReplyError(null);
    flowBaselineRef.current = result.steps;
    setStepsEditDslSnapshot(useDiagramStore.getState().dslText);
    setReadbackHighlight(null);
    setLogicHighlight(null);
    setStepsText(result.steps);
    setDesignCheckSteps(prev => (prev !== null ? (result.steps.trim() ? result.steps : null) : null));
    setAiReplySize({ pasted: raw.length, steps: result.steps.length });
  }, [setReadbackHighlight, setLogicHighlight]);

  const pasteAiReply = useCallback(async () => {
    try {
      applyAiReply(await navigator.clipboard.readText());
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not paste the AI reply.');
    }
  }, [applyAiReply, toast]);

  // DT-AI-08: tab-reachable role-prefix buttons (no global shortcuts).
  // Decides where the prefix goes via the pure helper; restores the
  // caret/selection once React commits the new value.
  // DT-AI-28: a warning row selects that line. The board stays as it is.
  const focusStepsLine = useCallback((lineIndex: number) => {
    const input = stepsInputRef.current;
    if (!input) return;
    const range = stepLineRange(stepsText, lineIndex);
    input.scrollIntoView?.({ block: 'nearest' });
    input.focus();
    input.setSelectionRange(range.start, range.end);
    const lineCount = Math.max(1, stepsText.split('\n').length);
    if (input.scrollHeight > input.clientHeight && lineCount > 1) {
      const ratio = lineIndex / lineCount;
      input.scrollTop = Math.max(0, Math.round(ratio * input.scrollHeight - input.clientHeight / 3));
    }
  }, [stepsText]);

  // DT-AI-CORRECT-05: select the flagged line and show a suggestion. Nothing
  // is written to Type steps or the board until Apply.
  const beginFixAsText = useCallback((row: DesignCheckRow) => {
    if (row.lineIndex === undefined) return;
    const baseline = designCheckSteps ?? stepsText;
    const suggestion = suggestCorrectionLine(baseline, row.lineIndex, {
      message: row.message,
      diagram: parsedDiagram,
    });
    if (suggestion === null) return;
    focusStepsLine(row.lineIndex);
    setCorrectionDraft({ lineIndex: row.lineIndex, text: suggestion });
  }, [designCheckSteps, stepsText, focusStepsLine, parsedDiagram]);

  const applyFixAsText = useCallback(() => {
    if (!correctionDraft || isReadOnlyShared) return;
    const baseline = designCheckSteps ?? stepsText;
    const current = useDiagramStore.getState().dslText;
    const result = applyTypedLineCorrection({
      dsl: current,
      stepsText: baseline,
      lineIndex: correctionDraft.lineIndex,
      nextLine: correctionDraft.text,
    });
    if (!result) {
      toast.error('That line could not be applied on its own. The board was left unchanged.');
      return;
    }
    const applied = applyBoardSource(result.dsl, 'flow');
    if (!applied.ok || applied.kind !== 'diagram') {
      toast.error('That line could not be applied on its own. The board was left unchanged.');
      return;
    }
    stepsEditedByUser.current = false;
    stepsWroteDsl.current = result.dsl;
    correctionAppliedDsl.current = result.dsl;
    setStepsText(result.stepsText);
    setDesignCheckSteps(result.stepsText);
    setCorrectionChanges(result.changes);
    setCorrectionDraft(null);
    commitTypedStepsDsl(result.dsl);
    setParsedDiagram(applied.parsed);
    setDiagramMode(applied.mode);
    setError(null);
    setSourceWarning(applied.warnings.length > 0 ? applied.warnings.join('\n') : null);
  }, [
    correctionDraft,
    designCheckSteps,
    stepsText,
    isReadOnlyShared,
    toast,
    commitTypedStepsDsl,
    setParsedDiagram,
    setDiagramMode,
    setError,
    setSourceWarning,
  ]);

  // The list belongs to the source Apply just wrote. Undo and any other
  // board write drop it; Apply sets correctionAppliedDsl before the store updates.
  useEffect(() => {
    if (correctionChanges == null) return;
    if (dslText === correctionAppliedDsl.current) return;
    correctionAppliedDsl.current = null;
    setCorrectionChanges(null);
  }, [dslText, correctionChanges]);

  const clearReadabilityHighlight = useCallback(() => {
    setReadabilityHighlight(null);
  }, [setReadabilityHighlight]);

  // DT-AI-READABLE-08 + DT-READABLE-FIX-13: selecting a readability problem
  // highlights its named items on the canvas and jumps to the matching typed
  // line in Type steps (or DSL line in Monaco) without mutating text/positions.
  const toggleReadabilityProblem = useCallback((problem: FlowReadabilityProblem) => {
    const current = useDiagramStore.getState().readabilityHighlight;
    if (current?.problemId === problem.id) {
      setReadabilityHighlight(null);
      return;
    }
    setReadbackHighlight(null);
    setLogicHighlight(null);
    setReadabilityHighlight({
      problemId: problem.id,
      nodeIds: problem.nodeIds,
      edgeIds: problem.edgeIds,
    });
    const target = resolveReadabilityLineTarget(problem, stepsText, dslText, parsedDiagram);
    const editor = editorRef.current;
    if (target.typedLineIndex !== null) {
      setShowSteps(true);
      focusStepsLine(target.typedLineIndex);
      if (target.dslLineNumber !== null && editor) {
        editor.revealLineInCenter?.(target.dslLineNumber);
      }
    } else if (target.dslLineNumber !== null && editor) {
      const model = editor.getModel?.();
      const maxCol = model ? model.getLineMaxColumn(target.dslLineNumber) : 1;
      editor.revealLineInCenter?.(target.dslLineNumber);
      editor.setSelection?.({
        startLineNumber: target.dslLineNumber,
        startColumn: 1,
        endLineNumber: target.dslLineNumber,
        endColumn: maxCol,
      });
      editor.focus?.();
    }
  }, [setReadabilityHighlight, setReadbackHighlight, setLogicHighlight, stepsText, dslText, parsedDiagram, focusStepsLine]);

  const jumpToSourceLine = useCallback((typedLineIndex: number | null, dslLineNumber: number | null) => {
    const editor = editorRef.current;
    if (typedLineIndex !== null) {
      if (showSteps && stepsInputRef.current) {
        focusStepsLine(typedLineIndex);
      } else {
        pendingReadbackLineRef.current = typedLineIndex;
        setShowSteps(true);
      }
      if (dslLineNumber !== null && editor) {
        editor.revealLineInCenter?.(dslLineNumber);
      }
    } else if (dslLineNumber !== null && editor) {
      const model = editor.getModel?.();
      const maxCol = model ? model.getLineMaxColumn(dslLineNumber) : 1;
      editor.revealLineInCenter?.(dslLineNumber);
      editor.setSelection?.({
        startLineNumber: dslLineNumber,
        startColumn: 1,
        endLineNumber: dslLineNumber,
        endColumn: maxCol,
      });
      editor.focus?.();
    }
  }, [showSteps, focusStepsLine]);

  const selectReadbackSentence = useCallback((sentence: PlainReadbackSentence) => {
    const current = useDiagramStore.getState().readbackHighlight;
    if (current?.sentenceNumber === sentence.number) {
      setReadbackHighlight(null);
      return;
    }
    setReadabilityHighlight(null);
    setLogicHighlight(null);
    setReadbackHighlight({ sentenceNumber: sentence.number, nodeIds: sentence.nodeIds });
    jumpToSourceLine(sentence.lineIndex, resolveReadbackDslLine(sentence.nodeIds, dslText));
  }, [dslText, jumpToSourceLine, setReadbackHighlight, setReadabilityHighlight, setLogicHighlight]);

  const selectLogicFinding = useCallback((finding: WorkflowLogicFinding) => {
    const current = useDiagramStore.getState().logicHighlight;
    if (current?.findingId === finding.id) {
      setLogicHighlight(null);
      return;
    }
    setReadabilityHighlight(null);
    setReadbackHighlight(null);
    setLogicHighlight({ findingId: finding.id, nodeIds: finding.nodeIds });
    jumpToSourceLine(finding.typedLineIndex, finding.dslLineNumber);
  }, [jumpToSourceLine, setLogicHighlight, setReadabilityHighlight, setReadbackHighlight]);

  useEffect(() => {
    if (!showSteps || pendingReadbackLineRef.current === null) return;
    const lineIndex = pendingReadbackLineRef.current;
    pendingReadbackLineRef.current = null;
    focusStepsLine(lineIndex);
  }, [showSteps, focusStepsLine]);

  const insertRole = useCallback((role: RolePrefixRole) => {
    const input = stepsInputRef.current;
    if (!input) return;
    const next = insertRolePrefix(stepsText, input.selectionStart, input.selectionEnd, role);
    stepsEditedByUser.current = true;
    setStepsEditDslSnapshot(useDiagramStore.getState().dslText);
    setReadbackHighlight(null);
    setLogicHighlight(null);
    setStepsText(next.text);
    setDesignCheckSteps(prev => (prev !== null ? next.text : null));
    requestAnimationFrame(() => {
      input.focus();
      input.setSelectionRange(next.selectionStart, next.selectionEnd);
    });
  }, [stepsText, setReadbackHighlight, setLogicHighlight]);

  useEffect(() => {
    applySource(dslText);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    return installDiagramDslTestHook(text => handleEditorChange(text));
  }, [handleEditorChange]);

  const showCopy = diagramMode === 'flow' || diagramMode === 'sequence';

  // DT-AI-14: Walk through shares the Copy as steps serializer's ordered step
  // list (same source of order), so the two never disagree. null = nothing to
  // walk on this board (non-Flow or empty) → control is hidden/disabled.
  const walkSteps = useMemo((): FlowStep[] | null => {
    if (diagramMode !== 'flow' || !parsedDiagram) return null;
    try {
      return flowStepList(parsedDiagram);
    } catch {
      return null;
    }
  }, [diagramMode, parsedDiagram]);

  // DT-MOTION-01 (#213): resolve active step to its typed source line and DSL line (read-only).
  const playbackLineMap = useMemo(
    () => (diagramMode === 'flow' && walkThroughStep !== null ? buildStepPlaybackLineMap(stepsText, dslText, parsedDiagram) : null),
    [diagramMode, walkThroughStep, stepsText, dslText, parsedDiagram],
  );
  const activePlaybackStep = useMemo(() => {
    if (diagramMode !== 'flow' || walkThroughStep === null || !walkSteps || walkSteps.length === 0) return null;
    const index = Math.min(walkThroughStep, walkSteps.length - 1);
    const prevIndex = walkThroughStack.length > 0 ? walkThroughStack[walkThroughStack.length - 1] : null;
    const target = playbackLineMap?.resolveStep(walkSteps[index], prevIndex !== null ? walkSteps[prevIndex] : null) ?? null;
    return { index, total: walkSteps.length, step: walkSteps[index], target };
  }, [diagramMode, walkThroughStep, walkThroughStack, walkSteps, playbackLineMap]);

  const playbackDecorationsRef = useRef<string[]>([]);
  const activeTypedLineRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const typedLine = activePlaybackStep?.target?.typedLineIndex ?? null;
    if (typedLine !== null) {
      activeTypedLineRef.current?.scrollIntoView?.({ block: 'nearest' });
    }
    const input = stepsInputRef.current;
    if (typedLine !== null && input && input.scrollHeight > input.clientHeight) {
      const lineCount = Math.max(1, stepsText.split('\n').length);
      input.scrollTop = Math.max(0, Math.round((typedLine / lineCount) * input.scrollHeight - input.clientHeight / 3));
    }
    const editor = editorRef.current;
    const dslLine = activePlaybackStep?.target?.dslLineNumber ?? null;
    if (editor && typeof editor.deltaDecorations === 'function') {
      playbackDecorationsRef.current = editor.deltaDecorations(
        playbackDecorationsRef.current,
        dslLine !== null
          ? [{
              range: { startLineNumber: dslLine, startColumn: 1, endLineNumber: dslLine, endColumn: 1 },
              options: { isWholeLine: true, className: 'playback-active-dsl-line' },
            }]
          : [],
      );
      if (dslLine !== null) editor.revealLineInCenterIfOutsideViewport?.(dslLine);
    }
  }, [activePlaybackStep, stepsText]);

  const toggleFlowPlayback = useCallback(() => {
    if (!walkSteps || walkSteps.length === 0) return;
    if (walkThroughStep !== null && walkPlaying) {
      setWalkPlaying(false);
      return;
    }
    if (stepsText.trim()) setShowSteps(true);
    if (walkThroughStep !== null && walkPausedAtDecision) {
      setWalkPausedAtDecision(true);
      return;
    }
    if (walkThroughStep !== null && walkThroughStep < walkSteps.length - 1) {
      setWalkPlaying(true);
    } else {
      enterPlayback();
    }
  }, [walkSteps, walkThroughStep, walkPlaying, walkPausedAtDecision, stepsText, setWalkPlaying, setWalkPausedAtDecision, enterPlayback]);

  const archCanWalk = useMemo(() => {
    if (diagramMode !== 'architecture' || !parsedDiagram) return false;
    return architectureWalkSequence(parsedDiagram).length > 0;
  }, [diagramMode, parsedDiagram]);

  const seqCanWalk = useMemo(() => {
    if (diagramMode !== 'sequence') return false;
    return sequenceSourceCanWalk(dslText);
  }, [diagramMode, dslText]);

  const seqWalkCount = useMemo(() => {
    if (diagramMode !== 'sequence' || !seqCanWalk) return 0;
    return sequenceWalkFromSource(dslText).length;
  }, [diagramMode, seqCanWalk, dslText]);

  const toggleSequencePlayback = useCallback(() => {
    if (!seqCanWalk || seqWalkCount === 0) return;
    if (walkThroughStep !== null && walkPlaying) {
      setWalkPlaying(false);
      return;
    }
    if (walkThroughStep !== null && walkThroughStep < seqWalkCount - 1) {
      setWalkPlaying(true);
    } else {
      enterPlayback();
    }
  }, [seqCanWalk, seqWalkCount, walkThroughStep, walkPlaying, setWalkPlaying, enterPlayback]);


  // DT-DIFF-EXPORT-12 (#204): one-click copyable markdown block (current typed
  // workflow + human edits since last load/check + remaining Design-check flags).
  const copyForAi = useCallback(async () => {
    const mode = diagramMode === 'sequence' ? 'sequence' : diagramMode === 'flow' ? 'flow' : null;
    if (!mode) return;

    let currentText = '';
    let baselineText: string | null = null;
    let recordedChanges: string[] = [];
    let remainingFlags: Array<{ tag: string; message: string }> = [];

    if (mode === 'flow') {
      if (stepsText.trim()) {
        currentText = stepsText;
      } else {
        try {
          currentText = plainStepsFromBoardSource(dslText);
        } catch {
          currentText = dslText;
        }
      }
      baselineText = flowBaselineRef.current;
      recordedChanges = (correctionChanges ?? []).map(formatCorrectionChange);
      const checkInput = designCheckSteps ?? (stepsText.trim() ? stepsText : null);
      if (checkInput && parsedDiagram) {
        const check = compareStepsToBoard(checkInput, parsedDiagram);
        remainingFlags = check?.rows.map(row => ({ tag: row.tag, message: row.message })) ?? [];
      }
    } else {
      currentText = messagesText.trim()
        ? messagesText
        : (plainMessagesFromBoardSource(dslText) ?? dslText);
      baselineText = sequenceBaselineRef.current;
      recordedChanges = (sequenceChangesRef.current ?? []).map(formatSequenceCorrectionChange);
      const checkInput = designCheckMessages ?? (messagesText.trim() ? messagesText : null);
      if (checkInput) {
        const check = compareMessagesToBoard(checkInput, dslText);
        remainingFlags = check?.rows.map(row => ({ tag: row.tag, message: row.message })) ?? [];
      }
    }

    const handback = buildAiHandbackMarkdown({
      mode,
      currentText,
      baselineText,
      recordedChanges,
      remainingFlags,
    });
    if (!handback) {
      toast.error('No typed workflow to copy yet.');
      return;
    }

    try {
      await navigator.clipboard.writeText(handback.markdown);
      showCopyStatus(
        handback.hasLocalEdits
          ? `Copied for AI (${handback.changeCount} ${handback.changeCount === 1 ? 'change' : 'changes'})`
          : 'Copied for AI (0 changes)',
      );
      toast.success(
        handback.hasLocalEdits
          ? 'Copied workflow and change list for AI.'
          : 'Copied workflow for AI (no local edits).',
      );
    } catch {
      showCopyStatus('Copy failed');
      toast.error('Could not copy for AI. Check clipboard permissions.');
    }
  }, [
    diagramMode,
    stepsText,
    messagesText,
    dslText,
    correctionChanges,
    designCheckSteps,
    designCheckMessages,
    parsedDiagram,
    showCopyStatus,
    toast,
  ]);

  const copy = async (kind: 'mermaid' | 'dsl' | 'steps') => {
    if (kind === 'steps') {
      // DT-AI-05: local serialize via shared board→steps helper.
      try {
        const payload = plainStepsFromBoardSource(dslText);
        await navigator.clipboard.writeText(payload);
        showCopyStatus('Copied steps');
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Could not copy steps from this board.');
        // clipboard unchanged on failure
      }
      return;
    }
    const payload = kind === 'mermaid'
      ? toMermaidSource(dslText, asBoardMode(diagramMode))
      : toDslSource(dslText, asBoardMode(diagramMode));
    try {
      await navigator.clipboard.writeText(payload);
      showCopyStatus(kind === 'mermaid' ? 'Copied Mermaid' : 'Copied DSL');
    } catch {
      showCopyStatus('Copy failed');
    }
  };

  const toggleCompare = useCallback(() => {
    if (showCompare) {
      setShowCompare(false);
      setCompareOverlay(null);
      return;
    }
    let boardSteps = '';
    try { boardSteps = plainStepsFromBoardSource(useDiagramStore.getState().dslText); } catch { boardSteps = ''; }
    const baseline = flowBaselineRef.current?.trim()
      ? flowBaselineRef.current
      : (boardSteps.trim() ? boardSteps : stepsText);
    setCompareSeed({ baseline, revised: stepsText.trim() ? stepsText : baseline });
    setReadabilityHighlight(null);
    setReadbackHighlight(null);
    setLogicHighlight(null);
    setShowCompare(true);
  }, [showCompare, stepsText, setCompareOverlay, setReadabilityHighlight, setReadbackHighlight, setLogicHighlight]);

  const repeatedPrefixInfo = useMemo(
    () => (diagramMode === 'flow' || diagramMode === 'architecture' ? analyzeBoardRepeatedPrefixes(parsedDiagram) : null),
    [diagramMode, parsedDiagram],
  );

  const exitCompare = useCallback(() => {
    setShowCompare(false);
    setCompareOverlay(null);
  }, [setCompareOverlay]);

  return (
    <div className="editor-panel" style={{ height: '100%', minHeight: '100%', display: 'flex', flexDirection: 'column', overflowY: 'auto', overflowX: 'hidden' }}>
      <div className="editor-header">
        <h1 className="editor-title">Editor</h1>
        <div className="editor-subtitle">Describe your diagram in plain text</div>
        {diagramMode === 'flow' && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="toggle-type-steps"
              onClick={() => setShowSteps(v => !v)}
              className="rounded-md border border-indigo-200 bg-indigo-50 px-2 py-1 text-[11px] font-semibold text-indigo-700 hover:border-indigo-400"
            >
              {showSteps ? 'Hide Type steps' : 'Type steps'}
            </button>
            <button
              type="button"
              data-testid="toggle-compare"
              aria-pressed={showCompare}
              onClick={toggleCompare}
              className={`min-h-6 rounded-md border px-2 py-1 text-[11px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600 ${
                showCompare
                  ? 'border-indigo-400 bg-indigo-600 text-white hover:bg-indigo-700'
                  : 'border-indigo-200 bg-white text-indigo-700 hover:border-indigo-400 hover:bg-indigo-50'
              }`}
            >
              {showCompare ? 'Exit compare' : 'Compare'}
            </button>
          </div>
        )}
        {diagramMode === 'architecture' && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="toggle-type-parts"
              onClick={toggleParts}
              className="rounded-md border border-indigo-200 bg-indigo-50 px-2 py-1 text-[11px] font-semibold text-indigo-700 hover:border-indigo-400"
            >
              {showParts ? 'Hide Type parts' : 'Type parts'}
            </button>
            {!isReadOnlyShared && <IconStylePicker />}
            {archCanWalk && (
              <button
                type="button"
                data-testid="walk-through"
                onClick={enterWalkThrough}
                className="rounded-md border border-indigo-200 bg-indigo-50 px-2 py-1 text-[11px] font-semibold text-indigo-700 hover:border-indigo-400"
              >
                Walk through
              </button>
            )}
          </div>
        )}
        {diagramMode === 'sequence' && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="toggle-type-messages"
              onClick={toggleMessages}
              className="rounded-md border border-indigo-200 bg-indigo-50 px-2 py-1 text-[11px] font-semibold text-indigo-700 hover:border-indigo-400"
            >
              {showMessages ? 'Hide Type messages' : 'Type messages'}
            </button>
            {!isReadOnlyShared && <IconStylePicker />}
            {seqCanWalk && (
              <>
                <button
                  type="button"
                  data-testid="sequence-play-steps"
                  onClick={toggleSequencePlayback}
                  className={`rounded-md border px-2 py-1 text-[11px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600 ${
                    walkThroughStep !== null && walkPlaying
                      ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                      : 'border-indigo-300 bg-indigo-600 text-white hover:bg-indigo-700'
                  }`}
                >
                  {walkThroughStep !== null && walkPlaying ? 'Pause' : 'Play'}
                </button>
                <button
                  type="button"
                  data-testid="walk-through"
                  onClick={enterWalkThrough}
                  className="rounded-md border border-indigo-200 bg-indigo-50 px-2 py-1 text-[11px] font-semibold text-indigo-700 hover:border-indigo-400"
                >
                  Walk through
                </button>
              </>
            )}
          </div>
        )}
        {diagramMode === 'gantt' && (
          <div className="mt-2">
            <button
              type="button"
              data-testid="toggle-type-tasks"
              onClick={toggleTasks}
              className="rounded-md border border-indigo-200 bg-indigo-50 px-2 py-1 text-[11px] font-semibold text-indigo-700 hover:border-indigo-400"
            >
              {showTasks ? 'Hide Type tasks' : 'Type tasks'}
            </button>
          </div>
        )}
        {showCopy && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="copy-as-mermaid"
              onClick={() => void copy('mermaid')}
              className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600 hover:border-indigo-300 hover:text-indigo-700"
            >
              Copy as Mermaid
            </button>
            <button
              type="button"
              data-testid="copy-as-dsl"
              onClick={() => void copy('dsl')}
              className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600 hover:border-indigo-300 hover:text-indigo-700"
            >
              Copy as DSL
            </button>
            <button
              type="button"
              data-testid="copy-for-ai"
              onClick={() => void copyForAi()}
              className="min-h-6 rounded-md border border-indigo-200 bg-indigo-50 px-2 py-1 text-[11px] font-semibold text-indigo-700 hover:border-indigo-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600"
            >
              Copy for AI
            </button>
            {repeatedPrefixInfo?.detected && (
              <button
                type="button"
                data-testid="toggle-repeated-prefixes"
                aria-pressed={showRepeatedPrefixes}
                title={
                  showRepeatedPrefixes
                    ? `Showing repeated prefix (${repeatedPrefixInfo.sample}) on the board`
                    : `Repeated prefix (${repeatedPrefixInfo.sample}) hidden on the board — click to show`
                }
                onClick={() => setShowRepeatedPrefixes(!showRepeatedPrefixes)}
                className={`rounded-md border px-2 py-1 text-[11px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600 ${
                  showRepeatedPrefixes
                    ? 'border-indigo-300 bg-indigo-50 text-indigo-700'
                    : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-300 hover:text-indigo-700'
                }`}
              >
                Show prefixes
              </button>
            )}
            {diagramMode === 'flow' && (
              <>
                <button
                  type="button"
                  data-testid="copy-as-steps"
                  onClick={() => void copy('steps')}
                  className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600 hover:border-indigo-300 hover:text-indigo-700"
                >
                  Copy as steps
                </button>
                {/* DT-AI-14: read-only walk-through, step order = Copy as steps order. */}
                {!isReadOnlyShared && (
                  <>
                    <IconStylePicker />
                    <button
                      type="button"
                      data-testid="toggle-step-numbers"
                      aria-pressed={showStepNumbers}
                      title={showStepNumbers ? 'Step numbers on' : 'Step numbers off'}
                      onClick={() => setShowStepNumbers(!showStepNumbers)}
                      className={`rounded-md border px-2 py-1 text-[11px] font-semibold ${
                        showStepNumbers
                          ? 'border-indigo-300 bg-indigo-50 text-indigo-700'
                          : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-300 hover:text-indigo-700'
                      }`}
                    >
                      Step numbers
                    </button>
                  </>
                )}
                <button
                  type="button"
                  data-testid="flow-play-steps"
                  disabled={!walkSteps}
                  title={walkSteps ? undefined : 'No steps on this board yet. Add a few nodes, or use Type steps to build one.'}
                  onClick={toggleFlowPlayback}
                  className={`rounded-md border px-2 py-1 text-[11px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-white disabled:text-slate-400 ${
                    walkThroughStep !== null && walkPlaying
                      ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                      : 'border-indigo-300 bg-indigo-600 text-white hover:bg-indigo-700'
                  }`}
                >
                  {walkThroughStep !== null && walkPlaying ? 'Pause' : 'Play'}
                </button>
                <button
                  type="button"
                  data-testid="walk-through"
                  disabled={!walkSteps}
                  title={walkSteps ? undefined : 'No steps on this board yet. Add a few nodes, or use Type steps to build one.'}
                  onClick={enterWalkThrough}
                  className="rounded-md border border-indigo-200 bg-indigo-50 px-2 py-1 text-[11px] font-semibold text-indigo-700 hover:border-indigo-400 disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-white disabled:text-slate-400"
                >
                  Walk through
                </button>
                {!walkSteps && (
                  <span data-testid="walk-through-unavailable" className="text-[11px] font-medium text-slate-500">
                    No steps on this board yet. Add a few nodes, or use Type steps to build one.
                  </span>
                )}
                <button
                  type="button"
                  data-testid="load-steps"
                  onClick={loadSteps}
                  className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600 hover:border-indigo-300 hover:text-indigo-700"
                >
                  Load steps
                </button>
              </>
            )}
            {copyStatus && (
              <span
                data-testid="editor-copy-status"
                role="status"
                aria-live="polite"
                className="text-[11px] font-medium text-slate-600"
              >
                {copyStatus}
              </span>
            )}
          </div>
        )}
      </div>

      <SkillCatalog disabled={skillBusy} onActivate={activateFromCatalog} />

      {diagramMode === 'flow' && showCompare && (
        <WorkflowComparePanel
          initialBaseline={compareSeed.baseline}
          initialRevised={compareSeed.revised}
          onExit={exitCompare}
          onNotify={(kind, message) => (kind === 'success' ? toast.success(message) : toast.error(message))}
        />
      )}

      {diagramMode === 'flow' && (
        <PlainReadbackPanel
          stepsText={stepsText}
          diagram={parsedDiagram}
          preferStepsText={stepsText.trim().length > 0 && stepsEditDslSnapshot === dslText}
          selectedSentenceNumber={readbackHighlight?.sentenceNumber ?? null}
          onSelectSentence={selectReadbackSentence}
          onNotify={(kind, message) => (kind === 'success' ? toast.success(message) : toast.error(message))}
        />
      )}

      {diagramMode === 'flow' && !showCompare && (
        <WorkflowLogicCheck
          diagram={parsedDiagram}
          stepsText={stepsText}
          dslText={dslText}
          selectedFindingId={logicHighlight?.findingId ?? null}
          onSelectFinding={selectLogicFinding}
        />
      )}

      {diagramMode === 'flow' && showSteps && (
        <div
          data-testid="type-steps-box"
          className="mx-3 mb-2 rounded-md border border-indigo-100 bg-indigo-50/60 p-3"
        >
          <label className="mb-1 block text-[11px] font-semibold text-indigo-700">
            Type steps — one step per line. Optional words: then, if, else, go back to, and at the same time, Human:/User:, Model:/Assistant:/AI:, Tool:, Check:/System:, Data:/Memory:/DB:/File:. Optional note: Step — why
          </label>
          {activePlaybackStep?.target && activePlaybackStep.target.typedLineIndex !== null && (
            <div
              ref={activeTypedLineRef}
              data-testid="walk-active-typed-line"
              data-line-index={activePlaybackStep.target.typedLineIndex}
              data-line-number={activePlaybackStep.target.typedLineIndex + 1}
              data-step-index={activePlaybackStep.index}
              data-decision-pause={walkPausedAtDecision ? 'true' : undefined}
              aria-live="polite"
              className={`mb-1.5 flex items-baseline gap-2 rounded border px-2 py-1 text-[11px] ${
                walkPausedAtDecision
                  ? 'border-amber-300 bg-amber-50 text-amber-950'
                  : 'border-indigo-300 bg-indigo-100/90 text-indigo-950'
              }`}
            >
              <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold text-white ${
                walkPausedAtDecision ? 'bg-amber-600' : 'bg-indigo-600'
              }`}>
                Line {activePlaybackStep.target.typedLineIndex + 1}
              </span>
              <span className="min-w-0 truncate font-mono font-semibold">
                {activePlaybackStep.target.typedLineText}
              </span>
              {walkPausedAtDecision && (
                <span className="ml-auto shrink-0 text-[10px] font-semibold text-amber-800">
                  Choose branch
                </span>
              )}
            </div>
          )}
          <textarea
            ref={stepsInputRef}
            data-testid="type-steps-input"
            data-active-line={activePlaybackStep?.target?.typedLineIndex ?? undefined}
            value={stepsText}
            onPaste={event => {
              const text = event.clipboardData?.getData('text/plain');
              if (!text) {
                stepsPasted.current = true;
                return;
              }
              event.preventDefault();
              applyAiReply(text);
            }}
            onChange={e => {
              const next = e.target.value;
              stepsEditedByUser.current = true;
              setStepsEditDslSnapshot(dslText);
              setReadbackHighlight(null);
              setLogicHighlight(null);
              setStepsText(next);
              setAiReplyError(null);
              setAiReplySize(null);
              setCorrectionDraft(null);
              setCorrectionChanges(null);
              setDesignCheckSteps(prev => (prev !== null ? (next.trim() ? next : null) : null));
            }}
            placeholder={STEPS_PLACEHOLDER}
            rows={4}
            className="w-full rounded border border-indigo-200 bg-white p-2 font-mono text-xs text-slate-800 focus:border-indigo-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          />
          <div className="mt-2">
            <button
              type="button"
              data-testid="run-type-to-flow"
              disabled={skillBusy || isReadOnlyShared}
              onClick={() => void runTypeToFlowSkill()}
              className="rounded-md border border-indigo-200 bg-white px-2 py-1 text-[11px] font-semibold text-indigo-700 hover:border-indigo-400 disabled:opacity-50"
            >
              {skillBusy ? 'Running type-to-flow…' : 'Run type-to-flow'}
            </button>
            <p className="mt-1 text-[11px] text-slate-500">Run type-to-flow sends these steps to the DiagramTool skills host.</p>
          </div>
          {/* DT-AI-28: live reading of the same converter Build uses. Read-only. */}
          {pendingAmbiguity && (
            <AmbiguityConfirm
              result={pendingAmbiguity.result}
              disabled={skillBusy}
              onConfirm={confirmAmbiguity}
              onCancel={cancelAmbiguity}
              onEditNoTarget={editAmbiguityNoTarget}
            />
          )}
          <TypeStepsPreview
            text={stepsText}
            onFocusLine={focusStepsLine}
            activeLineIndex={activePlaybackStep?.target?.typedLineIndex ?? null}
          />
          {/* DT-AI-08: role prefix inserts (#37) — plain buttons, tab-reachable, no shortcuts. */}
          <div className="mt-1 flex flex-wrap items-center gap-1">
            <span className="text-[11px] font-medium text-slate-500">Add role:</span>
            {(['Human', 'Model', 'Tool', 'Check'] as const).map(role => (
              <button
                key={role}
                type="button"
                data-testid={`role-prefix-${role.toLowerCase()}`}
                onClick={() => insertRole(role)}
                className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-600 hover:border-indigo-400 hover:text-indigo-700"
              >
                {role}:
              </button>
            ))}
          </div>
          <label className="mt-2 flex items-center gap-1.5 text-[11px] font-medium text-slate-700">
            <input
              type="checkbox"
              data-testid="type-steps-lanes-by-role"
              checked={lanesByRole}
              onChange={event => setLanesByRole(event.target.checked)}
            />
            Lanes by role
          </label>
          <div className="mt-2 flex items-center gap-2">
            <button
              type="button"
              data-testid="build-steps"
              onClick={buildFromSteps}
              className="rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              Build board
            </button>
            {/* DT-AI-17: hands the fixed instruction to any chat AI (copy-only). */}
            <button
              type="button"
              data-testid="copy-ai-prompt"
              onClick={() => void copyAiPrompt()}
              className="rounded-md border border-indigo-200 bg-white px-2 py-1 text-[11px] font-semibold text-indigo-700 hover:border-indigo-400"
            >
              Copy AI prompt
            </button>
            <button
              type="button"
              data-testid="paste-ai-reply"
              onClick={() => void pasteAiReply()}
              className="rounded-md border border-indigo-200 bg-white px-2 py-1 text-[11px] font-semibold text-indigo-700 hover:border-indigo-400"
            >
              Paste AI reply
            </button>
            <span className="text-[11px] text-slate-500">Build board runs locally.</span>
          </div>
          {aiReplyError && (
            <p
              data-testid="type-steps-paste-error"
              role="alert"
              className="mt-2 rounded border border-red-200 bg-red-50 px-2 py-1 text-[11px] font-medium text-red-700"
            >
              {aiReplyError}
            </p>
          )}
          {aiReplySize && (
            <p data-testid="ai-reply-size" className="mt-1 text-[11px] text-slate-600">
              Pasted {aiReplySize.pasted} characters · Type steps {aiReplySize.steps} characters
              {' '}(about {approximateTokensFromChars(aiReplySize.pasted)} → {approximateTokensFromChars(aiReplySize.steps)} tokens, characters ÷ 4).
            </p>
          )}
          {/* DT-AI-FIDELITY-04: local read-only comparison between Type steps and the board. */}
          {designCheckSteps !== null && (
            <>
            <DesignCheck
              stepsText={designCheckSteps}
              diagram={parsedDiagram}
              onFocusLine={focusStepsLine}
              onFixAsText={beginFixAsText}
            />
            <ReadabilityCheck
              report={readabilityReport}
              diagram={parsedDiagram}
              iconStyle={iconStyle}
              stepsText={stepsText}
              selectedProblemId={readabilityHighlight?.problemId ?? null}
              onSelectProblem={toggleReadabilityProblem}
              onClearHighlight={clearReadabilityHighlight}
            />
            {correctionDraft && (
              <form
                data-testid="correction-suggestion-panel"
                className="mt-2 rounded border border-indigo-200 bg-white px-2 py-1.5"
                onSubmit={event => {
                  event.preventDefault();
                  applyFixAsText();
                }}
              >
                <label htmlFor="correction-suggestion" className="block text-[11px] font-semibold text-indigo-700">
                  Suggested line
                </label>
                <input
                  id="correction-suggestion"
                  data-testid="correction-suggestion"
                  value={correctionDraft.text}
                  onChange={event => setCorrectionDraft(prev => (prev ? { ...prev, text: event.target.value } : prev))}
                  className="mt-1 w-full rounded border border-indigo-200 bg-white px-2 py-1 font-mono text-xs text-slate-800"
                />
                <p className="mt-1 text-[11px] text-slate-500">Edit this line if you want, then apply it. Nothing is written until you apply.</p>
                <button
                  type="submit"
                  data-testid="correction-apply"
                  disabled={isReadOnlyShared}
                  className="mt-1 rounded-md bg-indigo-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  Apply
                </button>
              </form>
            )}
            {correctionChanges && correctionChanges.length > 0 && (
              <div className="mt-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[11px] font-semibold text-slate-700">Changes</p>
                  <button
                    type="button"
                    data-testid="changes-copy-for-ai"
                    onClick={() => void copyForAi()}
                    className="min-h-6 rounded border border-indigo-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-indigo-700 hover:border-indigo-400 hover:bg-indigo-50/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600"
                  >
                    Copy for AI
                  </button>
                </div>
                <ul data-testid="correction-changes" aria-label="Changes" className="mt-1 space-y-0.5">
                  {correctionChanges.map((change, index) => (
                    <li
                      key={`${change.op}-${change.target}-${index}`}
                      data-testid="correction-change"
                      data-change-op={change.op}
                      data-change-target={change.target}
                      {...(change.target === 'node'
                        ? {
                          'data-node-label': change.label,
                          'data-node-kind': change.kind,
                          'data-node-role': change.role,
                        }
                        : {
                          'data-edge-from': change.from,
                          'data-edge-to': change.to,
                          'data-edge-label': change.label,
                        })}
                      className="text-[11px] text-slate-700"
                    >
                      {formatCorrectionChange(change)}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            </>
          )}
          {skillResult && skillResult.source === dslText && (
            <div className="mt-2" data-testid="skill-mermaid-pane">
              {skillResult.warnings.map((warning, index) => <p key={index} className="text-[11px] text-amber-800">{warning}</p>)}
              <details open>
                <summary className="cursor-pointer text-[11px] font-semibold text-slate-700">Mermaid</summary>
                <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded bg-white p-2 text-[11px] text-slate-700">{skillResult.mermaid}</pre>
              </details>
            </div>
          )}
        </div>
      )}

      {diagramMode === 'architecture' && showParts && (
        <div
          data-testid="type-parts-box"
          className="mx-3 mb-2 rounded-md border border-indigo-100 bg-indigo-50/60 p-3"
        >
          <label className="mb-1 block text-[11px] font-semibold text-indigo-700">
            Type parts — one connection per line. A -&gt; B or A -&gt; B: label. Kinds from (db), (queue), (AI), (tool), (user), or a name ending in DB, Queue, Agent, Tool, or User. Groups: inside Cloud: A, B
          </label>
          <textarea
            ref={partsInputRef}
            data-testid="type-parts-input"
            value={partsText}
            onChange={e => {
              setPartsText(e.target.value);
              setPartsError(null);
              if (e.target.value.trim()) setPartsHandwritten(false);
            }}
            placeholder={PARTS_PLACEHOLDER}
            rows={4}
            className="w-full rounded border border-indigo-200 bg-white p-2 font-mono text-xs text-slate-800 focus:border-indigo-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          />
          {partsHandwritten && !partsText.trim() && (
            <p data-testid="type-parts-handwritten-hint" className="mt-1 text-[11px] text-slate-500">
              This board was not built with Type parts. The box starts empty so the current DSL stays as it is.
            </p>
          )}
          {partsError && (
            <p
              data-testid="type-parts-error"
              role="alert"
              className="mt-1 rounded border border-red-200 bg-red-50 px-2 py-1 text-[11px] font-medium text-red-700"
            >
              {partsError}
            </p>
          )}
          <TypePartsPreview text={partsText} onFocusLine={focusPartsLine} />
          <div className="mt-2 flex items-center gap-2">
            <button
              type="button"
              data-testid="build-parts"
              onClick={buildFromParts}
              className="rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              Build board
            </button>
            <span className="text-[11px] text-slate-500">Parsed locally — nothing leaves this device.</span>
          </div>
        </div>
      )}

      {diagramMode === 'gantt' && showTasks && (
        <div
          data-testid="type-tasks-box"
          className="mx-3 mb-2 rounded-md border border-indigo-100 bg-indigo-50/60 p-3"
        >
          <label className="mb-1 block text-[11px] font-semibold text-indigo-700">
            Type tasks — one task per line. Length: 3d, 2w, or 3 days. Waits for: after X, or after X and Y. milestone. Owner: Human: Name, AI agent, AI:, Tool:. Phase: Build or ## Build starts a group. 50% done. starts 2026-11-02. Separators: —, -, or comma.
          </label>
          <textarea
            ref={tasksInputRef}
            data-testid="type-tasks-input"
            value={tasksText}
            onChange={e => {
              setTasksText(e.target.value);
              if (e.target.value.trim()) setTasksHandwritten(false);
            }}
            placeholder={TASKS_PLACEHOLDER}
            rows={5}
            className="w-full rounded border border-indigo-200 bg-white p-2 font-mono text-xs text-slate-800 focus:border-indigo-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          />
          {tasksHandwritten && !tasksText.trim() && (
            <p data-testid="type-tasks-handwritten-hint" className="mt-1 text-[11px] text-slate-500">
              This board was not built with Type tasks. The box starts empty so the current plan stays as it is.
            </p>
          )}
          <TypeTasksPreview text={tasksText} onFocusLine={focusTasksLine} />
          <div className="mt-2 flex items-center gap-2">
            <button
              type="button"
              data-testid="build-tasks"
              onClick={buildFromTasks}
              className="rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              Build chart
            </button>
            <span className="text-[11px] text-slate-500">Parsed locally — nothing leaves this device.</span>
          </div>
        </div>
      )}

      {diagramMode === 'sequence' && showMessages && (
        <div
          data-testid="type-messages-box"
          className="mx-3 mb-2 rounded-md border border-indigo-100 bg-indigo-50/60 p-3"
        >
          <label className="mb-1 block text-[11px] font-semibold text-indigo-700">
            Type messages — one message per line. asks/calls/sends/tells/uses are solid; replies/returns/answers/responds are dashed; notifies/fires/emits are async. A -&gt; B: text and A =&gt; B: text. Frames: alt, else, loop, end (or if, repeat, maybe, at the same time, and). note on User: text. Roles: Human:, AI:, Tool:, Data:.
          </label>
          <textarea
            ref={messagesInputRef}
            data-testid="type-messages-input"
            value={messagesText}
            onChange={e => {
              const next = e.target.value;
              setMessagesText(next);
              setMessagesError(null);
              if (next.trim()) setMessagesHandwritten(false);
              setDesignCheckMessages(prev => (prev !== null ? (next.trim() ? next : null) : null));
            }}
            placeholder={MESSAGES_PLACEHOLDER}
            rows={4}
            className="w-full rounded border border-indigo-200 bg-white p-2 font-mono text-xs text-slate-800 focus:border-indigo-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          />
          {messagesHandwritten && !messagesText.trim() && (
            <p data-testid="type-messages-handwritten-hint" className="mt-1 text-[11px] text-slate-500">
              This board was not built with Type messages. The box starts empty so the current Mermaid stays as it is.
            </p>
          )}
          {messagesError && (
            <p
              data-testid="type-messages-error"
              role="alert"
              className="mt-1 rounded border border-red-200 bg-red-50 px-2 py-1 text-[11px] font-medium text-red-700"
            >
              {messagesError}
            </p>
          )}
          <TypeMessagesPreview text={messagesText} onFocusLine={focusMessagesLine} />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="build-messages"
              onClick={buildFromMessages}
              className="rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              Build board
            </button>
            <span className="text-[11px] text-slate-500">Parsed locally — nothing leaves this device.</span>
          </div>
          {/* DT-SEQ-CHECK-09 + DT-SEQ-FIX-10: local Sequence Design check, Fix as text, Changes, Copy fix request. */}
          {designCheckMessages !== null && (
            <SequenceDesignCheck
              messagesText={designCheckMessages}
              boardSource={dslText}
              onFocusLine={focusMessagesLine}
              isReadOnlyShared={isReadOnlyShared}
              onCommitFix={(nextMessages, nextDsl, warnings) => {
                const prevDsl = useDiagramStore.getState().dslText;
                if (sequenceMessagesByDslRef.current.size > 40) sequenceMessagesByDslRef.current.clear();
                sequenceMessagesByDslRef.current.set(prevDsl, designCheckMessages);
                sequenceMessagesByDslRef.current.set(nextDsl, nextMessages);
                setMessagesText(nextMessages);
                setDesignCheckMessages(nextMessages);
                setDslText(nextDsl);
                setError(null);
                setSourceWarning(warnings.length > 0 ? warnings.join('\n') : null);
              }}
              onRestoreMessages={restored => {
                setMessagesText(restored);
                setDesignCheckMessages(cur => (cur !== null ? restored : cur));
              }}
              onFixError={msg => toast.error(msg)}
              onChangesChange={items => { sequenceChangesRef.current = items; }}
              onCopyForAi={() => void copyForAi()}
            />
          )}
        </div>
      )}

      {error && (
        <div
          data-testid="dsl-parse-error"
          role="alert"
          className="mx-3 mb-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700"
        >
          {error}
        </div>
      )}
      {sourceWarning && (
        <div
          data-testid="dsl-parse-warning"
          role="status"
          className="mx-3 mb-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800"
        >
          {sourceWarning}
        </div>
      )}

      <div className="editor-content" style={{ flex: '1 1 auto', minHeight: '400px', display: 'flex', flexDirection: 'column' }}>
        <div ref={editorWrapRef} style={{ flex: 1, width: '100%', minHeight: '400px' }}>
          <Editor
            height="100%"
            width="100%"
            defaultLanguage="plaintext"
            value={dslText}
            onMount={editor => { editorRef.current = editor; }}
            onChange={handleEditorChange}
            theme="vs-dark"
            loading={<div style={{ padding: '20px', color: '#666' }}>Loading editor...</div>}
            options={{
              minimap: { enabled: false },
              stickyScroll: { enabled: false },
              fontSize: 14,
              fontFamily: 'JetBrains Mono, Consolas, monospace',
              lineNumbers: 'on',
              scrollBeyondLastLine: false,
              wordWrap: 'on',
              automaticLayout: true,
              tabSize: 2,
              padding: { top: 16 },
              readOnly: isReadOnlyShared,
            }}
          />
        </div>
      </div>
      <ToastContainer toasts={toast.toasts} onRemove={toast.removeToast} />
    </div>
  );
}
