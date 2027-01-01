import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { DSLEditor } from './components/Editor/DSLEditor';
import { UndoRedoControls } from './components/Editor/UndoRedoControls';
import { DiagramCanvas } from './components/Canvas/DiagramCanvas';
import { GanttCanvas } from './components/Gantt/GanttCanvas';
import { GanttBoardView } from './components/Gantt/GanttBoardView';
import { SequenceCanvas } from './components/Sequence/SequenceCanvas';
import { GanttPanel } from './components/Gantt/GanttPanel';
import { GanttResourcePanel } from './components/Gantt/GanttResourcePanel';
import { GanttFilterBar } from './components/Gantt/GanttFilterBar';
import { DelayImpactPanel } from './components/Gantt/DelayImpactPanel';
import { MobileViewToggle } from './components/Gantt/MobileViewToggle';
import { PropertiesPanel } from './components/Panel/PropertiesPanel';
import { ExportPanel } from './components/Panel/ExportPanel';
import { ImportPanel } from './components/Panel/ImportPanel';
import { FileMenu } from './components/Panel/FileMenu';
import { TemplatePicker } from './components/TemplatePicker/TemplatePicker';
import type { DiagramTemplate } from './components/TemplatePicker/templates';
import { isWorkshopTemplateId } from './components/TemplatePicker/workshopTemplates';
import { parseDiagram } from './parser/parser';
import { ToastContainer } from './components/Toast/ToastContainer';
import { useDiagramStore } from './store/diagramStore';
import { styleForBoardOpen } from './utils/aiFlowStyle';
import { iconStyleForStorage } from './components/Canvas/iconStyles';
import { showStepNumbersForStorage, skillAuthoredForStorage } from './utils/boardFormat';
import { useGanttStore } from './components/Gantt/ganttStore';
import { generateGanttDSL } from './components/Gantt/ganttGenerator';
import { retainTypeTasksBlock } from './parser/plainGantt';
import { blankTypableFlowSource, seedTypeStepsForOpenAsText, seedTypeStepsForSkillBoard, seedTypeStepsForTemplate } from './parser/boardToPlainSteps';
import { isShippedExampleBoard } from './examples/shippedExampleWorkflow';
import { flowStepList } from './parser/flowToPlainSteps';
import { architectureWalkSequence } from './parser/architectureWalk';
import { sequenceSourceCanWalk } from './components/Sequence/sequenceWalk';
import { applyBoardSource, CONVERTED_FROM_MERMAID_GANTT, extractBoardTitle } from './utils/sourceText';
import { exportGanttChart } from './components/Gantt/exportUtils';
import type { DelayImpactResult } from './components/Gantt/delayImpactUtils';
import { useExport } from './utils/useExport';
import { useToast } from './utils/useToast';
import { csvToDSL, csvToDiagram } from './utils/csvToDiagram';
import { saveManager, type SavedDiagram, type SavedDiagramMode } from './utils/saveManager';
import type { SimpleCSVRow } from './utils/csvParser';
import { extractNodeDSL, insertNodeDSL, duplicateNodeDSL } from './utils/clipboardUtils';
import { useMobile } from './hooks/useMobile';
import { BrandLogo } from './components/BrandLogo';
import { Dashboard, type DashboardCreateRequest } from './components/Dashboard/Dashboard';
import { PresentationCanvas } from './components/Dashboard/PresentationCanvas';
import { boardManager, toWorkspaceError, type Board, type BoardMode, type PresentationItem } from './utils/boardManager';
import { upsertOpenedBoard } from './utils/boardFile';
import type { ProjectIdentity } from './utils/openRevision';
import { openSharedDiagramFromUrl, parseShareTokenFromUrl } from './lib/supabase';
import { OfflineBanner, WorkspaceErrorBanner } from './components/Workspace/WorkspaceStatus';
import { BoardSizeMeter, BoardSizeWarnBanner, useBoardSizeSnapshot } from './components/Workspace/BoardSizeMeter';
import './styles/gantt-fixes.css';

const ARCHITECTURE_DSL = `diagram: architecture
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
  contains: Auth, Orders, Payments
}

group Data {
  label: "Data & Processing"
  color: "#a855f7"
  at: 815, 75
  size: 405, 600
  contains: Postgres, Redis, Events, Worker, ObjectStore, Analytics
}

note "All ingress terminates TLS & is rate-limited at the gateway." {
  color: "#fbbf24"
  at: 280, 560
}

# Connector colour + connection-point demo:
# use color/colour plus from/to: top, right, bottom, or left.
edge Client -> CDN { label: "REST" color: "#ef4444" from: right to: left }
edge CDN -> Gateway { label: "dynamic" color: "#22c55e" from: bottom to: top }
edge Events -> Worker { label: "consume" colour: #f59e0b from: bottom to: top }`;

const FLOW_DSL = `diagram: flow
title: Order Approval
direction: LR

start Begin

Begin -> Submit
Submit -> InfoComplete
InfoComplete ->|No| Return
InfoComplete ->|Yes| AmountCheck
Return -> Submit
AmountCheck ->|< $5k| AutoApprove
AmountCheck ->|>= $5k| ManagerReview
AutoApprove -> Approved
ManagerReview -> ApprovedCheck
ApprovedCheck ->|Yes| Approved
ApprovedCheck ->|No| Rejected

end Approved
end Rejected

node Begin {
  label: Start
  at: 30, 268
}

node Submit {
  label: Submit Request
  at: 195, 262
}

node InfoComplete {
  type: decision
  label: "Info complete?"
  at: 400, 239
}

node Return {
  label: "Return to Customer"
  color: "#ef4444"
  at: 375, 80
}

node AmountCheck {
  type: decision
  label: "Amount > $5k?"
  at: 590, 239
}

node AutoApprove {
  label: Auto-Approve
  at: 770, 120
}

node ManagerReview {
  label: Manager Review
  at: 770, 420
}

node ApprovedCheck {
  type: decision
  label: "Approved?"
  at: 990, 395
}

node Approved {
  color: "#22c55e"
  at: 1095, 120
}

node Rejected {
  color: "#ef4444"
  at: 1095, 423
}

note "High-value orders route to a human for manual review." {
  color: "#fbbf24"
  at: 780, 510
}`;

const GANTT_DSL = `diagram: gantt
title: Project Timeline
start: 2026-02-23

group "Inception" {
  task Planning {
    start: 2026-02-23
    end: 2026-02-26
    assignee: Jack
    progress: 100
    color: #3b82f6
  }

  task Requirements {
    start: 2026-02-26
    end: 2026-03-02
    assignee: Sarah
    depends: Planning
    progress: 60
    color: #10b981
  }
}

group "Delivery" {
  task Design {
    start: 2026-03-02
    end: 2026-03-09
    assignee: Mike
    depends: Requirements
    progress: 20
    color: #f59e0b
  }

  task Development {
    start: 2026-03-05
    end: 2026-03-20
    assignee: Jack
    depends: Design
    progress: 0
    color: #8b5cf6
  }

  task Testing {
    start: 2026-03-15
    end: 2026-03-23
    assignee: Sarah
    depends: Development
    progress: 0
    color: #ec4899
  }
}

task Deployment {
  start: 2026-03-23
  end: 2026-03-25
  assignee: Mike
  depends: Testing
  milestone: true
  progress: 0
  color: #ef4444
}`;


const SEQUENCE_DSL = `sequenceDiagram
title Checkout — Payment Flow
participant U as Customer
participant W as Web App
participant P as Payment API
participant B as Bank

U->>W: Place order
W->>P: Create payment intent
P->>B: Authorise card
B-->>P: Authorised
P-->>W: Payment confirmed
Note over W,P: Receipt generated
W-->>U: Order confirmation

loop Every night
  P->>B: Settle captured payments
  B-->>P: Settlement report
end`;

function blankBoardDsl(mode: BoardMode): string {
  if (mode === 'architecture') {
    return `diagram: architecture
title: Untitled Architecture
direction: LR
edges: orthogonal

service FirstService {
  color: "#6366f1"
  tech: "edit this in the DSL"
}`;
  }
  if (mode === 'flow') {
    return `diagram: flow
title: Untitled Workflow
direction: LR

start Start
Start -> NextStep
NextStep -> Done
end Done`;
  }
  if (mode === 'sequence') {
    return `sequenceDiagram
title Untitled Sequence
participant A as Actor
participant B as System
A->>B: First message`;
  }
  return `diagram: gantt
title: Untitled Timeline
start: ${new Date().toISOString().slice(0, 10)}

task FirstTask {
  start: ${new Date().toISOString().slice(0, 10)}
  end: ${new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10)}
  progress: 0
  color: #6366f1
}`;
}

type PanelType = 'none' | 'properties' | 'import' | 'export';

function App() {
  const { 
    dslText, 
    setDslText, 
    diagramMode, 
    setDiagramMode, 
    parsedDiagram,
    setParsedDiagram,
    selectedNodeId,
    clipboard,
    setClipboard,
    setError,
    setSourceWarning,
    queueTypeStepsSeed,
    isReadOnlyShared,
    sharedBoardTitle,
    setReadOnlyShared,
    enterWalkThrough,
  } = useDiagramStore();
  const iconStyle = useDiagramStore(s => s.iconStyle);
  const setIconStyle = useDiagramStore(s => s.setIconStyle);
  const setStyleChosen = useDiagramStore(s => s.setStyleChosen);
  const showStepNumbers = useDiagramStore(s => s.showStepNumbers);
  const setShowStepNumbers = useDiagramStore(s => s.setShowStepNumbers);
  const setSkillAuthored = useDiagramStore(s => s.setSkillAuthored);
  const setTypeStepsFollowsCanvas = useDiagramStore(s => s.setTypeStepsFollowsCanvas);
  const setTypeStepsHoldUntilEdit = useDiagramStore(s => s.setTypeStepsHoldUntilEdit);
  
  const { addTask, updateTask, setProject, tasks, dependencies } = useGanttStore();
  
  // Keep activeTab in lockstep with diagramMode (including editor paste auto-switch and undo/redo).
  const activeTab: 'architecture' | 'flow' | 'sequence' | 'gantt' =
    diagramMode === 'flow' || diagramMode === 'sequence' || diagramMode === 'gantt'
      ? diagramMode
      : 'architecture';
  const [activePanel, setActivePanel] = useState<PanelType>('none');
  // Miro-style home: the board dashboard is the landing view; opening or
  // creating a board switches to the editor. A third view, `presentation`,
  // shows the per-board compose canvas for publication.
  const [view, setView] = useState<'dashboard' | 'editor' | 'presentation'>(() =>
    typeof window !== 'undefined' && parseShareTokenFromUrl(window.location.search) ? 'editor' : 'dashboard',
  );
  const [currentBoardId, setCurrentBoardId] = useState<string | null>(null);
  const projectRef = useRef<ProjectIdentity>({
    view: typeof window !== 'undefined' && parseShareTokenFromUrl(window.location.search) ? 'editor' : 'dashboard',
    boardId: null,
    lastOpenedAt: null,
  });
  const dashboardSelectionRef = useRef<string[]>([]);
  const [fileNotice, setFileNotice] = useState<{ tone: 'status' | 'alert'; message: string } | null>(null);
  useEffect(() => {
    projectRef.current.view = view;
    projectRef.current.boardId = currentBoardId;
  }, [view, currentBoardId]);
  const readProject = useCallback(() => ({ ...projectRef.current }), []);
  // Board being presented and the freshly-rendered image of its diagram.
  const [presentationFor, setPresentationFor] = useState<Board | null>(null);
  const [deckItems, setDeckItems] = useState<PresentationItem[]>([]);
  const [currentDiagramImage, setCurrentDiagramImage] = useState<string | null>(null);
  const [isTemplatePickerOpen, setIsTemplatePickerOpen] = useState(false);
  const [showTaskPanel, setShowTaskPanel] = useState(true);
  const [showDelayImpactPanel, setShowDelayImpactPanel] = useState(false);
  const [showEditor, setShowEditor] = useState(true);
  const walkThroughStep = useDiagramStore(s => s.walkThroughStep);
  const walkKeepSourceOpen = useDiagramStore(s => s.walkKeepSourceOpen);
  const walkFocused = view === 'editor' && diagramMode === 'flow' && walkThroughStep !== null;
  const [walkSourceOpen, setWalkSourceOpen] = useState(false);
  const [trackedWalk, setTrackedWalk] = useState(walkFocused);
  if (trackedWalk !== walkFocused) {
    setTrackedWalk(walkFocused);
    setWalkSourceOpen(walkFocused && walkKeepSourceOpen);
  }
  const editorPanelRef = useRef<HTMLDivElement>(null);
  const walkSourceClosed = walkFocused && !walkSourceOpen;
  useEffect(() => {
    if (!walkSourceClosed) return;
    const active = document.activeElement;
    if (active instanceof HTMLElement && editorPanelRef.current?.contains(active)) active.blur();
  }, [walkSourceClosed]);
  const [ganttView, setGanttView] = useState<'timeline' | 'board'>('timeline');
  const [showResourcePanel, setShowResourcePanel] = useState(false);
  const [editorWidth, setEditorWidth] = useState(250);
  const [isResizing, setIsResizing] = useState(false);
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving' | 'unsaved'>('saved');
  const [workspaceError, setWorkspaceError] = useState('');
  const [lastSaved, setLastSaved] = useState<Date | null>(() => {
    const saved = saveManager.getCurrentDiagram();
    return saved ? new Date(saved.updatedAt) : null;
  });
  const containerRef = useRef<HTMLDivElement>(null);
  const ganttCanvasRef = useRef<HTMLDivElement>(null);
  const thumbnailCaptureInFlightRef = useRef(false);
  // This flag prevents the UI-to-DSL sync effect from writing old Gantt state
  // back over fresh editor text while a DSL parse is updating the Gantt store.
  const isUpdatingFromDSL = useRef(false);
  // Expand section groups once per converted Mermaid paste, not on every
  // later parse of that same native text (a collapse should stick).
  const expandedMermaidConversion = useRef<string | null>(null);
  
  const { exportPNG, exportJPG, exportSVG, exportPDF, exportJSON, exportCSV, exportWalkMp4 } = useExport();
  const toast = useToast();

  // Parse Gantt DSL when it changes. Invalid source keeps the last good plan.
  useEffect(() => {
    if (activeTab !== 'gantt') {
      if (useDiagramStore.getState().sourceWarning) setSourceWarning(null);
      return;
    }
    const result = applyBoardSource(dslText, 'gantt');
    if (!result.ok || result.kind !== 'gantt') {
      setError(result.ok ? null : result.error);
      if (!result.ok) setSourceWarning(null);
      return;
    }
    setError(null);
    setSourceWarning(result.warnings.length > 0 ? result.warnings.join('\n') : null);
    isUpdatingFromDSL.current = true;
    setProject(result.project.tasks, result.project.dependencies ?? [], result.project.calendar);
    if (result.dslText && result.dslText !== dslText) {
      setDslText(result.dslText);
    }
    // Type tasks charts open with their groups expanded so the bars are visible.
    // Task ids are reassigned on every parse, so a collapsed group would hide
    // the chart that Build just wrote. A Mermaid paste expands once so section
    // tasks are on screen, then leaves later collapses alone.
    if (dslText.includes('# @type-tasks')) {
      const groupIds = result.project.tasks.filter(task => task.isGroup).map(task => task.id);
      useGanttStore.setState({ expandedGroups: new Set(groupIds) });
    } else if (result.warnings.includes(CONVERTED_FROM_MERMAID_GANTT)) {
      const key = result.dslText ?? dslText;
      if (expandedMermaidConversion.current !== key) {
        expandedMermaidConversion.current = key;
        const groupIds = result.project.tasks.filter(task => task.isGroup).map(task => task.id);
        useGanttStore.setState({ expandedGroups: new Set(groupIds) });
      }
    }
  }, [dslText, activeTab, setProject, setDslText, setError, setSourceWarning]);
  
  // Sync DSL when tasks or dependencies change from UI
  // This ensures DSL is always the single source of truth
  useEffect(() => {
    // Don't sync if we're in non-gantt mode or if change came from DSL parsing
    if (activeTab !== 'gantt') {
      return;
    }

    if (isUpdatingFromDSL.current) {
      isUpdatingFromDSL.current = false;
      return;
    }
    
    // Only sync if we have tasks
    if (tasks.length === 0) {
      return;
    }
    
    // Generate DSL from current tasks and dependencies
    const title = extractBoardTitle(dslText, 'gantt') || 'Gantt Chart';
    const updatedDSL = retainTypeTasksBlock(
      dslText,
      generateGanttDSL(tasks, dependencies, title, useGanttStore.getState().calendar),
    );
    
    // Update DSL text and mark as unsaved
    // This is a valid synchronization pattern - we're syncing UI state to DSL
    setDslText(updatedDSL);
    const timer = window.setTimeout(() => setSaveStatus('unsaved'), 0);
    return () => window.clearTimeout(timer);
    
    // Note: dslText is intentionally excluded to prevent infinite loops
    // extractBoardTitle is stable and setDslText/setSaveStatus are stable setters
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks, dependencies]);

  const handleTabChange = (tab: 'architecture' | 'flow' | 'sequence' | 'gantt') => {
    setReadOnlyShared(false);
    setDiagramMode(tab);

    const sampleDsl =
      tab === 'architecture' ? ARCHITECTURE_DSL :
      tab === 'flow' ? FLOW_DSL :
      tab === 'sequence' ? SEQUENCE_DSL :
      GANTT_DSL;
    setDslText(sampleDsl);
    // Parse immediately — Monaco's onChange doesn't fire for programmatic
    // value swaps, so without this the canvas keeps the previous diagram.
    // Gantt DSL is parsed by the gantt effect; sequence (Mermaid format)
    // is parsed inside SequenceCanvas.
    if (tab !== 'gantt' && tab !== 'sequence') {
      try {
        setParsedDiagram(parseDiagram(sampleDsl));
      } catch (err) {
        console.error('Sample parse error:', err);
      }
    }
  };
  
  // Handle adding task from GanttPanel
  const handleAddGanttTask = (taskData: Partial<{ name: string; startDate: Date; endDate: Date; assignee: string }>) => {
    const colors = ['#3b82f6', '#10b981', '#f59e0b', '#8b5cf6', '#ef4444', '#06b6d4'];
    const newTask = {
      id: `task-${Date.now()}`,
      name: taskData.name || 'New Task',
      startDate: taskData.startDate || new Date(),
      endDate: taskData.endDate || new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
      progress: 0,
      assignee: taskData.assignee,
      color: colors[tasks.length % colors.length],
      dependencies: [],
    };
    addTask(newTask);
    // DSL will be automatically updated by the useEffect that watches tasks
    toast.success(`Added: ${newTask.name}`);
  };
  
  // Handle delay impact apply
  const handleApplyDelayImpact = (result: DelayImpactResult) => {
    // Apply delay impact to tasks
    result.affectedTasks.forEach((affectedTask) => {
      if (affectedTask.delayDays > 0) {
        const task = tasks.find(t => t.id === affectedTask.task.id);
        if (task) {
          const newStartDate = new Date(task.startDate);
          newStartDate.setDate(newStartDate.getDate() + affectedTask.delayDays);
          const newEndDate = new Date(task.endDate);
          newEndDate.setDate(newEndDate.getDate() + affectedTask.delayDays);
          
          updateTask(task.id, {
            startDate: newStartDate,
            endDate: newEndDate,
          });
        }
      }
    });
    
    // Update DSL text
    const newDSL = updateDSLWithDelay(result);
    setDslText(newDSL);
    
    // Clear visualization
    localStorage.removeItem('delayImpactVisualization');
    
    toast.success('✅ Delay impact applied! Tasks updated.');
  };
  
  const updateDSLWithDelay = (result: DelayImpactResult): string => {
    let updatedDSL = dslText;
    
    result.affectedTasks.forEach((affectedTask) => {
      if (affectedTask.delayDays > 0) {
        const task = affectedTask.task;
        const newStartDate = new Date(task.startDate);
        newStartDate.setDate(newStartDate.getDate() + affectedTask.delayDays);
        const newEndDate = new Date(task.endDate);
        newEndDate.setDate(newEndDate.getDate() + affectedTask.delayDays);
        
        // Update start date in DSL
        const startDateRegex = new RegExp(
          `(task "${escapeRegex(task.name)}"[^}]*start: )\\d{4}-\\d{2}-\\d{2}`,
          's'
        );
        updatedDSL = updatedDSL.replace(startDateRegex, `$1${formatDate(newStartDate)}`);
        
        // Update end date in DSL
        const endDateRegex = new RegExp(
          `(task "${escapeRegex(task.name)}"[^}]*end: )\\d{4}-\\d{2}-\\d{2}`,
          's'
        );
        updatedDSL = updatedDSL.replace(endDateRegex, `$1${formatDate(newEndDate)}`);
      }
    });
    
    return updatedDSL;
  };
  
  const escapeRegex = (str: string): string => {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  };
  
  const formatDate = (date: Date): string => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  };

  const handleMouseDown = useCallback(() => {
    setIsResizing(true);
  }, []);

  const handleMouseMove = useCallback((e: MouseEvent) => {
    if (!isResizing) return;
    
    const newWidth = e.clientX;
    if (newWidth >= 300 && newWidth <= 800) {
      setEditorWidth(newWidth);
    }
  }, [isResizing]);

  const handleMouseUp = useCallback(() => {
    setIsResizing(false);
  }, []);

  useEffect(() => {
    if (isResizing) {
      document.addEventListener('mousemove', handleMouseMove);
      document.addEventListener('mouseup', handleMouseUp);
    }
    return () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isResizing, handleMouseMove, handleMouseUp]);

  const captureAndStoreBoardThumbnail = useCallback(async (boardId: string, mode: BoardMode) => {
    if (thumbnailCaptureInFlightRef.current) return;
    thumbnailCaptureInFlightRef.current = true;
    try {
      const thumbnail = await captureDiagramThumbnail(mode);
      if (thumbnail) {
        await boardManager.update(boardId, { thumbnail });
      }
    } catch (err) {
      console.warn('Dashboard thumbnail capture failed:', err);
    } finally {
      thumbnailCaptureInFlightRef.current = false;
    }
  }, []);

  const handleSave = useCallback(() => {
    setSaveStatus('saving');
    
    setTimeout(async () => {
      try {
        const title = extractBoardTitle(dslText, activeTab) || 'Untitled Diagram';
        const mode: SavedDiagramMode = (diagramMode === 'architecture' || diagramMode === 'flow') 
          ? diagramMode 
          : 'architecture';
        saveManager.saveDiagram({ title, dslText, mode });
        if (currentBoardId) {
          await boardManager.update(currentBoardId, boardPatchFromSource(dslText, activeTab));
          void captureAndStoreBoardThumbnail(currentBoardId, activeTab);
        }
        setWorkspaceError('');
        setSaveStatus('saved');
        setLastSaved(new Date());
        toast.success(`Saved: ${title}`);
      } catch (error) {
        const message = toWorkspaceError(error).message;
        setWorkspaceError(message);
        toast.error(message);
        setSaveStatus('unsaved');
      }
    }, 300);
  }, [dslText, diagramMode, currentBoardId, activeTab, captureAndStoreBoardThumbnail, toast]);

  useEffect(() => {
    const handleKeyPress = (e: KeyboardEvent) => {
      // Ctrl+S or Cmd+S for save
      if ((e.ctrlKey || e.metaKey) && e.key === 's') {
        e.preventDefault();
        handleSave();
      }
      
      // Ctrl+C for copy node
      if ((e.ctrlKey || e.metaKey) && e.key === 'c') {
        // Only copy if we have a selected node and not in text input
        const target = e.target as HTMLElement;
        if (target.tagName !== 'INPUT' && target.tagName !== 'TEXTAREA' && selectedNodeId) {
          const nodeDSL = extractNodeDSL(dslText, selectedNodeId);
          if (nodeDSL) {
            setClipboard([{ id: selectedNodeId, type: 'copied', name: selectedNodeId, properties: { dsl: nodeDSL } }]);
            toast.success(`Copied: ${selectedNodeId}`);
          }
        }
      }
      
      // Ctrl+V for paste node
      if ((e.ctrlKey || e.metaKey) && e.key === 'v') {
        const target = e.target as HTMLElement;
        if (target.tagName !== 'INPUT' && target.tagName !== 'TEXTAREA' && clipboard.length > 0) {
          const copiedNode = clipboard[0];
          const nodeDSL = copiedNode.properties?.dsl as string;
          if (nodeDSL) {
            const newNodeDSL = duplicateNodeDSL(dslText, nodeDSL, copiedNode.name);
            const updatedDSL = insertNodeDSL(dslText, newNodeDSL);
            setDslText(updatedDSL);
            toast.success('Pasted node');
          }
        }
      }
      
      // Ctrl+D for duplicate node
      if ((e.ctrlKey || e.metaKey) && e.key === 'd') {
        e.preventDefault();
        const target = e.target as HTMLElement;
        if (target.tagName !== 'INPUT' && target.tagName !== 'TEXTAREA' && selectedNodeId) {
          const nodeDSL = extractNodeDSL(dslText, selectedNodeId);
          if (nodeDSL) {
            const newNodeDSL = duplicateNodeDSL(dslText, nodeDSL, selectedNodeId);
            const updatedDSL = insertNodeDSL(dslText, newNodeDSL);
            setDslText(updatedDSL);
            toast.success(`Duplicated: ${selectedNodeId}`);
          }
        }
      }
      
      // (Removed: bare-key 'P' shortcut to toggle properties. Monaco's
      // editor uses a contenteditable div, which the INPUT/TEXTAREA guard
      // above doesn't catch — so the shortcut intercepted every 'p' typed
      // in DSL. Use the toolbar Properties button instead.)
    };

    window.addEventListener('keydown', handleKeyPress);
    return () => window.removeEventListener('keydown', handleKeyPress);
  }, [dslText, diagramMode, selectedNodeId, clipboard, setClipboard, setDslText, handleSave, toast]);

  // Auto-save setup
  useEffect(() => {
    saveManager.startAutosave(() => {
      if (useDiagramStore.getState().isReadOnlyShared) return null;
      if (!dslText || dslText.trim().length === 0) return null;
      
      const title = extractBoardTitle(dslText, activeTab) || 'Untitled Diagram';
      const mode: SavedDiagramMode = (diagramMode === 'architecture' || diagramMode === 'flow') 
        ? diagramMode 
        : 'architecture';
      return { title, dslText, mode };
    });

    return () => saveManager.stopAutosave();
  }, [dslText, diagramMode, activeTab]);

  // Load saved diagram on mount (or shared read-only diagram when ?share=<token> is present)
  useEffect(() => {
    const shareToken = typeof window !== 'undefined' ? parseShareTokenFromUrl(window.location.search) : null;
    if (shareToken) {
      let active = true;
      void openSharedDiagramFromUrl(window.location.search)
        .then(shared => {
          if (!active || !shared) return;
          setReadOnlyShared(true, shared.title);
          setCurrentBoardId(null);
          setIconStyle(shared.portable.iconStyle, false);
          setStyleChosen(shared.portable.iconStyle != null);
          setShowStepNumbers(shared.portable.showStepNumbers === true, false);
          setDslText(shared.portable.dslText, false);
          setDiagramMode(shared.portable.mode);
          if (shared.portable.mode !== 'gantt' && shared.portable.mode !== 'sequence') {
            try {
              setParsedDiagram(parseDiagram(shared.portable.dslText));
            } catch {
              setParsedDiagram(null);
            }
          } else {
            setParsedDiagram(null);
          }
          setDeckItems(shared.portable.presentation?.items ?? []);
          setView('editor');
        })
        .catch(err => {
          if (!active) return;
          toast.error(err instanceof Error ? err.message : 'Could not open shared diagram.');
        });
      return () => {
        active = false;
      };
    }

    const saved = saveManager.getCurrentDiagram();
    if (saved) {
      setDslText(saved.dslText);
      setDiagramMode(saved.mode);
    }
  // useToast() returns a new object each render; toast.error is a stable
  // useCallback. Depending on `toast` re-ran this effect → setDiagramMode loop
  // → React #185 blank #root for users with a saved diagram in localStorage.
  }, [setDslText, setDiagramMode, setParsedDiagram, setReadOnlyShared, setIconStyle, setStyleChosen, setShowStepNumbers, toast.error]);

  // ---- Board dashboard (Miro-style home) ----

  const openBoard = (board: Board, options?: { asText?: boolean; followSteps?: boolean }) => {
    // The shipped example opens on the same text path as a typed Home flow.
    // Its source stays put until the person edits, so the sealed fixture's
    // copy is what they walk first.
    const example = isShippedExampleBoard(board);
    const asText = options?.asText === true || example;
    const followSteps = options?.followSteps === true || example;
    projectRef.current = {
      view: 'editor',
      boardId: board.id,
      lastOpenedAt: board.lastOpenedAt ?? null,
    };
    setReadOnlyShared(false);
    setCurrentBoardId(board.id);
    // DT-STYLE-02: a board with a saved style keeps it; a skill-authored or
    // local-MCP flow with none opens in Card; everything else is Clean.
    setIconStyle(styleForBoardOpen(board), false);
    setStyleChosen(board.iconStyle != null);
    setShowStepNumbers(board.showStepNumbers === true, false);
    setSkillAuthored(board.skillAuthored === true);
    setTypeStepsFollowsCanvas(followSteps);
    setTypeStepsHoldUntilEdit(example);
    setDslText(board.dslText);
    setDiagramMode(board.mode);
    // Gantt parses via its own effect; sequence parses inside SequenceCanvas;
    // architecture/flow need an explicit re-parse (Monaco won't fire onChange).
    if (board.mode !== 'gantt' && board.mode !== 'sequence') {
      try {
        setParsedDiagram(parseDiagram(board.dslText));
      } catch (err) {
        console.error('Board parse error:', err);
        setParsedDiagram(null);
      }
    } else {
      setParsedDiagram(null);
    }
    setDeckItems(board.presentation?.items ?? []);
    if (asText || board.skillAuthored === true) {
      setShowEditor(true);
      setMobileView('editor');
    }
    if (asText && board.mode === 'flow') {
      // Open as text fills Type steps for a skill board and a human-typed board.
      queueTypeStepsSeed(seedTypeStepsForOpenAsText(board.mode, board.dslText) ?? '');
    } else if (board.skillAuthored === true) {
      const seed = seedTypeStepsForSkillBoard(board.mode, board.dslText, true);
      if (seed) queueTypeStepsSeed(seed);
    }
    if (!asText && board.skillAuthored !== true && board.presentation?.items.length && isWorkshopTemplateId(board.templateSourceId)) {
      projectRef.current.view = 'presentation';
      setPresentationFor(board);
      setView('presentation');
      return;
    }
    setView('editor');
  };

  const createBoard = async (request: DashboardCreateRequest) => {
    try {
      const typableBlank = request.asText === true
        && request.mode === 'flow'
        && request.dslText == null
        && !request.templateSourceId;
      const dslText = request.dslText ?? (typableBlank ? blankTypableFlowSource() : blankBoardDsl(request.mode));
      const board = await boardManager.create({
        title: request.title?.trim() || extractBoardTitle(dslText, request.mode) || `Untitled ${request.mode}`,
        description: request.description,
        mode: request.mode,
        dslText,
        templateSourceId: request.templateSourceId,
        spaceId: request.spaceId,
        presentation: request.presentation,
      });
      setWorkspaceError('');
      openBoard(board, typableBlank ? { asText: true, followSteps: true } : undefined);
      if (request.templateSourceId) {
        try {
          const seedPayload = seedTypeStepsForTemplate(request.templateSourceId, dslText);
          if (seedPayload) queueTypeStepsSeed(seedPayload);
        } catch (err) {
          toast.error(
            err instanceof Error
              ? err.message
              : 'This template has no steps to pre-fill Type steps yet.',
          );
        }
      }
      toast.success('Board created');
    } catch (error) {
      const message = toWorkspaceError(error).message;
      setWorkspaceError(message);
      toast.error(message);
    }
  };

  const backToDashboard = async () => {
    projectRef.current = { ...projectRef.current, view: 'dashboard' };
    // Flush the latest text into the board before leaving the editor.
    if (currentBoardId) {
      const thumbnail = await captureDiagramThumbnail(activeTab);
      await boardManager.update(currentBoardId, {
        ...boardPatchFromSource(dslText, activeTab),
        ...(thumbnail ? { thumbnail } : {}),
      });
    }
    setView('dashboard');
  };

  // Capture the current React Flow canvas → PNG → open the per-board
  // presentation deck with the image ready to drop. Used by both the
  // "View deck" button in the editor header and the Dashboard's
  // "Publish / present" menu entry.
  const openPresentation = async (board?: Board) => {
    let target: Board | undefined = board;
    if (!target && currentBoardId) {
      await boardManager.update(currentBoardId, boardPatchFromSource(dslText, activeTab));
      target = await boardManager.get(currentBoardId);
    }
    if (!target) {
      toast.error('Open a board first.');
      return;
    }

    // If we're already in the editor, capture the live canvas. If we got
    // here from the dashboard, there's no live canvas yet — the user can
    // click "Add current diagram" from the deck once they open the editor.
    let captured: string | null = null;
    if (view === 'editor') {
      // For ReactFlow modes (architecture / flow) capture the inner
      // `.react-flow__viewport` so we only get the diagram the user
      // actually sees, not the inflated coordinate-space wrapper that
      // ReactFlow uses internally. For other modes fall back to the
      // canvas target attribute.
      const target = getDiagramCaptureTarget(activeTab);
      if (target) {
        try {
          const { toPng } = await import('html-to-image');
          captured = await toPng(target, {
            backgroundColor: '#ffffff',
            pixelRatio: 2,
            skipFonts: true,
          });
        } catch (err) {
          toast.error(err instanceof Error ? `Capture failed: ${err.message}` : 'Capture failed.');
        }
      } else {
        toast.error('No active canvas found to capture.');
      }
    }

    setPresentationFor(target);
    setDeckItems(target.presentation?.items ?? []);
    setCurrentDiagramImage(captured);
    setView('presentation');
    if (captured) toast.success('Captured the diagram — drag and resize on the deck.');
  };

  const closePresentation = () => {
    projectRef.current = { ...projectRef.current, view: currentBoardId ? 'editor' : 'dashboard' };
    setPresentationFor(null);
    setCurrentDiagramImage(null);
    setView(currentBoardId ? 'editor' : 'dashboard');
  };

  // Live autosave: while editing a board, write changes back to it (debounced)
  // so the dashboard always holds the latest version — like Miro.
  useEffect(() => {
    if (view !== 'editor' || !currentBoardId || isReadOnlyShared) return;
    const patch = boardPatchFromSource(dslText, activeTab);
    // IndexedDB save is debounced below. Stage the same patch synchronously
    // so a reload during that delay still opens the latest source.
    boardManager.stageBoardWrite(currentBoardId, patch);
    const t = setTimeout(() => {
      void boardManager.update(currentBoardId, patch)
        .then(() => boardManager.createVersion(currentBoardId, 'Automatic save', true))
        .then(() => setWorkspaceError(''))
        .catch(error => setWorkspaceError(toWorkspaceError(error).message));
    }, 800);
    return () => clearTimeout(t);
    // Thumbnail cloning copies computed styles for every canvas element and
    // can block the editor. Capture on explicit save or leaving the board.
  }, [dslText, activeTab, currentBoardId, view, isReadOnlyShared, iconStyle, showStepNumbers]);

  const handleLoadDiagram = (diagram: SavedDiagram) => {
    setReadOnlyShared(false);
    setSkillAuthored(false);
    setTypeStepsFollowsCanvas(false);
    setTypeStepsHoldUntilEdit(false);
    // Legacy recent diagrams have no iconStyle or showStepNumbers.
    setIconStyle('clean', false);
    setStyleChosen(false);
    setShowStepNumbers(false, false);
    setDslText(diagram.dslText);
    setDiagramMode(diagram.mode);
    // Monaco's onChange doesn't fire for programmatic value swaps, so re-parse
    // here or the canvas keeps the previous diagram. Saved diagrams are only
    // architecture/flow, both handled by the generic parser.
    try {
      setParsedDiagram(parseDiagram(diagram.dslText));
    } catch (err) {
      console.error('Load parse error:', err);
    }
    setLastSaved(new Date(diagram.updatedAt));
    setSaveStatus('saved');
    toast.success(`Loaded: ${diagram.title}`);
  };

  const handleNewDiagram = () => {
    setReadOnlyShared(false);
    setSkillAuthored(false);
    setTypeStepsFollowsCanvas(false);
    setTypeStepsHoldUntilEdit(false);
    setIconStyle('clean', false);
    setStyleChosen(false);
    setShowStepNumbers(false, false);
    setDslText(ARCHITECTURE_DSL);
    setDiagramMode('architecture');
    try {
      setParsedDiagram(parseDiagram(ARCHITECTURE_DSL));
    } catch (err) {
      console.error('New diagram parse error:', err);
    }
    setSaveStatus('unsaved');
    toast.info('Created new diagram');
  };

  const handlePickTemplate = (tpl: DiagramTemplate) => {
    setReadOnlyShared(false);
    setDslText(tpl.dsl);
    setDiagramMode(tpl.mode);
    setSaveStatus('unsaved');
    // Gantt DSL is parsed by the gantt effect watching dslText; sequence
    // (Mermaid format) is parsed inside SequenceCanvas. The generic parser
    // only understands architecture/flow DSL.
    if (tpl.mode !== 'gantt' && tpl.mode !== 'sequence') {
      try {
        setParsedDiagram(parseDiagram(tpl.dsl));
      } catch (err) {
        console.error('Template parse error:', err);
      }
    }
    if (tpl.presentation?.length) {
      setDeckItems(tpl.presentation);
      if (currentBoardId) {
        void boardManager.setPresentation(currentBoardId, tpl.presentation);
      }
    }
    // DT-AI-09: picking the AI workflow template also seeds Type steps with the
    // same serializer Load steps uses. Other templates are untouched; an empty
    // or unsuitable template board shows a teachable toast and leaves any
    // existing Type steps text alone.
    try {
      const seedPayload = seedTypeStepsForTemplate(tpl.id, tpl.dsl);
      if (seedPayload) queueTypeStepsSeed(seedPayload);
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : 'This template has no steps to pre-fill Type steps yet.',
      );
    }
    toast.success(`Loaded template: ${tpl.name}`);
  };

  const handleExport = (format: 'png' | 'svg' | 'jpg' | 'pdf' | 'json' | 'csv', quality = 3) => {
    // On the Gantt tab the Flow canvas (.react-flow) doesn't exist, so the
    // image formats need to be generated from the Gantt SVG chart directly.
    // JSON/CSV work the same on every tab.
    if (activeTab === 'gantt' && (format === 'png' || format === 'svg' || format === 'jpg' || format === 'pdf')) {
      if (!ganttCanvasRef.current) {
        toast.error('Could not find chart to export');
        return;
      }
      const title = extractBoardTitle(dslText, 'gantt') || 'Gantt Chart';
      exportGanttChart(
        ganttCanvasRef.current,
        { format, includeTaskList: true, dateRange: 'current' },
        title
      )
        .then(() => toast.success(`Exported as ${format.toUpperCase()}`))
        .catch((err) => {
          console.error('Export failed:', err);
          toast.error('Export failed. Please try again.');
        });
      return;
    }

    if (format === 'png') exportPNG(quality);
    else if (format === 'svg') exportSVG();
    else if (format === 'jpg') exportJPG(quality);
    else if (format === 'pdf') exportPDF(quality);
    else if (format === 'json') exportJSON();
    else if (format === 'csv') exportCSV();
  };

  const handleExportWalk = async () => {
    try {
      const exported = await exportWalkMp4();
      if (exported) toast.success('Exported walk as MP4');
    } catch (error) {
      console.error('Export failed:', error);
      toast.error(error instanceof Error ? error.message : 'Export failed. Please try again.');
    }
  };

  const handleCSVImport = (rows: SimpleCSVRow[], filename: string) => {
    const diagram = csvToDiagram(rows, filename);
    setParsedDiagram(diagram);
    setDiagramMode('architecture');
    const dsl = csvToDSL(rows, filename);
    setDslText(dsl);
    setActivePanel('none'); // Close panel after import
  };

  const togglePanel = (panel: PanelType) => {
    setActivePanel(prev => prev === panel ? 'none' : panel);
  };

  const { isMobile } = useMobile();
  const [mobileView, setMobileView] = useState<'editor' | 'timeline' | 'tasks'>('timeline');
  const walkNowActive = walkThroughStep !== null;
  const [trackedWalkMobile, setTrackedWalkMobile] = useState(walkNowActive);
  if (trackedWalkMobile !== walkNowActive) {
    setTrackedWalkMobile(walkNowActive);
    if (isMobile && walkNowActive && activeTab !== 'gantt') {
      setMobileView('timeline');
    }
  }
  const boardSize = useBoardSizeSnapshot(
    parsedDiagram?.nodes.length ?? 0,
    parsedDiagram?.edges.length ?? 0,
    deckItems,
  );

  // DT-AI-23: same walkability gate as DSLEditor / DiagramCanvas.
  const canWalkShared = useMemo(() => {
    if (!isReadOnlyShared) return false;
    if (diagramMode === 'sequence') return sequenceSourceCanWalk(dslText);
    if (!parsedDiagram) return false;
    if (diagramMode === 'flow') {
      try {
        return flowStepList(parsedDiagram).length > 0;
      } catch {
        return false;
      }
    }
    if (diagramMode === 'architecture') {
      return architectureWalkSequence(parsedDiagram).length > 0;
    }
    return false;
  }, [isReadOnlyShared, diagramMode, parsedDiagram, dslText]);

  const handleSaveSharedAsLocalCopy = async () => {
    try {
      const title = sharedBoardTitle || extractBoardTitle(dslText, activeTab) || 'Shared diagram';
      const board = await upsertOpenedBoard(boardManager, {
        title,
        mode: activeTab,
        dslText,
        source: { kind: activeTab === 'sequence' ? 'mermaid' : 'dsl', text: dslText },
        nodes: [],
        edges: [],
        frames: [],
        comments: [],
        layout: { pins: {} },
        presentation: deckItems.length
          ? { items: deckItems, updatedAt: new Date().toISOString() }
          : undefined,
        iconStyle: iconStyleForStorage(useDiagramStore.getState().iconStyle),
        showStepNumbers: showStepNumbersForStorage(useDiagramStore.getState().showStepNumbers),
      });
      openBoard(board);
      toast.success(`Saved copy of "${board.title}" to your local workspace`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save local copy.');
    }
  };

  return (
    <div className="h-screen w-full max-w-full overflow-x-hidden flex flex-col bg-gray-50">
      <OfflineBanner />
      {isReadOnlyShared && (
        <div
          data-testid="shared-readonly-banner"
          role="status"
          className="flex items-center justify-between gap-3 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs font-medium text-amber-900"
        >
          <span>
            Viewing shared board <strong>{sharedBoardTitle || 'Shared diagram'}</strong> (read-only).
          </span>
          <div className="flex items-center gap-2">
            {canWalkShared && (
              <button
                type="button"
                data-testid="shared-walk-through"
                onClick={enterWalkThrough}
                className="rounded-md border border-amber-300 bg-white px-2.5 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-100"
              >
                Walk through
              </button>
            )}
            <button
              type="button"
              data-testid="shared-save-local-copy"
              onClick={() => void handleSaveSharedAsLocalCopy()}
              className="rounded-md bg-amber-900 px-2.5 py-1 text-xs font-semibold text-white hover:bg-amber-800"
            >
              Save a copy to my workspace
            </button>
          </div>
        </div>
      )}
      {(view === 'editor' || view === 'presentation') && <BoardSizeWarnBanner snapshot={boardSize} />}
      {workspaceError && view === 'editor' && (
        <div className="px-4 pt-3">
          <WorkspaceErrorBanner message={workspaceError} onRetry={handleSave} />
        </div>
      )}
      {/* Header */}
      {view === 'editor' && <header className="professional-header">
        {/* Logo & Title */}
        <a
          href="#"
          className="header-logo"
          onClick={(e) => { e.preventDefault(); if (view === 'editor') backToDashboard(); }}
          title="Back to your boards"
        >
          <BrandLogo size={32} />
          <span className="header-logo-text">
            DiagramTool
            <span className="header-logo-tagline">Diagrams from text</span>
          </span>
        </a>

        {view === 'editor' && (
        <button
          onClick={backToDashboard}
          className="btn btn-secondary"
          title="Back to the board dashboard"
        >
          ⌂ Boards
        </button>
        )}

        {view === 'editor' && currentBoardId && (
          <button
            onClick={() => openPresentation()}
            className="btn btn-secondary"
            title="Capture this diagram and open the per-board presentation deck"
          >
            📊 View deck
          </button>
        )}

        {view === 'editor' && (
        <>
        {/* Mode Tabs */}
        <div className="tab-group">
          <button
            onClick={() => handleTabChange('architecture')}
            className={`tab-button ${activeTab === 'architecture' ? 'active' : ''}`}
          >
            <svg width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
            </svg>
            Architecture
          </button>
          <button
            onClick={() => handleTabChange('flow')}
            className={`tab-button ${activeTab === 'flow' ? 'active' : ''}`}
          >
            <svg width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
            </svg>
            Flow
          </button>
          <button
            onClick={() => handleTabChange('sequence')}
            className={`tab-button ${activeTab === 'sequence' ? 'active' : ''}`}
          >
            <svg width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 4v16M17 4v16M7 8h10M17 14H7" />
            </svg>
            Sequence
          </button>
          <button
            onClick={() => handleTabChange('gantt')}
            className={`tab-button ${activeTab === 'gantt' ? 'active' : ''}`}
          >
            <svg width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
            </svg>
            Gantt
          </button>
        </div>
        
        {/* Status */}
        <div className="flex shrink-0 items-center gap-2">
          <span className="status-badge badge-primary" data-testid="board-mode-status">
            <span className="capitalize">{activeTab === 'sequence' ? 'Sequence' : `${diagramMode} Mode`}</span>
          </span>
          <BoardSizeMeter snapshot={boardSize} />
        </div>
        
        {/* Actions */}
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          {/* Undo/Redo Controls */}
          <UndoRedoControls />
          
          {/* Divider */}
          <div className="w-px h-6 bg-gray-300" />
          
          {/* File Menu */}
          <FileMenu
            currentDsl={dslText}
            mode={(diagramMode === 'architecture' || diagramMode === 'flow') ? diagramMode : 'architecture'}
            boardMode={activeTab}
            currentBoardId={currentBoardId}
            onLoad={handleLoadDiagram}
            onNew={handleNewDiagram}
            onOpenWorkspaceBoard={openBoard}
            notify={(type, msg) => (type === 'success' ? toast.success(msg) : toast.error(msg))}
            readProject={readProject}
            dashboardSelectionRef={dashboardSelectionRef}
            fileNotice={fileNotice}
            onFileNotice={setFileNotice}
          />
          
          {/* Save Status */}
          {lastSaved && (
            <span className="text-xs text-gray-500">
              {saveStatus === 'saving' ? 'Saving...' : 
               saveStatus === 'saved' ? `Saved ${formatTimeAgo(lastSaved)}` : 
               'Unsaved'}
            </span>
          )}
          
          <button
            onClick={() => setIsTemplatePickerOpen(true)}
            className="btn btn-secondary"
            title="Browse pre-built diagram templates"
          >
            Templates
          </button>

          <button
            onClick={() => togglePanel('import')}
            className={`btn ${activePanel === 'import' ? 'btn-primary' : 'btn-secondary'}`}
          >
            Import CSV
          </button>
          
          <button
            onClick={() => togglePanel('export')}
            className={`btn ${activePanel === 'export' ? 'btn-primary' : 'btn-secondary'}`}
          >
            Export
          </button>
          
          {/* Gantt/sequence have no node selection; this panel reads the diagram store */}
          {activeTab !== 'gantt' && activeTab !== 'sequence' && (
            <button
              onClick={() => togglePanel('properties')}
              className={`btn ${activePanel === 'properties' ? 'btn-primary' : 'btn-secondary'}`}
            >
              Properties
            </button>
          )}
        </div>
        </>
        )}
      </header>}

      {/* Board dashboard (home) */}
      {view === 'dashboard' && (
        <Dashboard
          onOpen={openBoard}
          onOpenAsText={board => openBoard(board, { asText: true })}
          onCreate={createBoard}
          onPublish={openPresentation}
          notify={(type, msg) => (type === 'success' ? toast.success(msg) : toast.error(msg))}
          readProject={readProject}
          dashboardSelectionRef={dashboardSelectionRef}
        />
      )}

      {view === 'presentation' && presentationFor && (
        <PresentationCanvas
          board={presentationFor}
          currentDiagramImage={currentDiagramImage}
          onCaptureCurrentDiagram={() => {
            // After the user clicks "Add current diagram", the screenshot is
            // already in state; nothing more to do here — keep the trigger
            // hook so the host can react later if needed.
          }}
          onItemsChange={(items) => {
            setDeckItems(items);
          }}
          onClose={closePresentation}
          notify={(type, msg) => (type === 'success' ? toast.success(msg) : toast.error(msg))}
        />
      )}

      {/* Mobile Editor / Canvas toggle for non-Gantt diagram modes */}
      {view === 'editor' && isMobile && activeTab !== 'gantt' && (
        <div className="flex shrink-0 items-center justify-center border-b border-gray-200 bg-white px-3 py-1.5">
          <div className="inline-flex rounded-md bg-gray-100 p-0.5" role="tablist" aria-label="Workspace view">
            <button
              type="button"
              role="tab"
              aria-selected={mobileView === 'editor'}
              onClick={() => setMobileView('editor')}
              className={`min-h-[36px] rounded px-3 text-xs font-semibold transition-colors ${
                mobileView === 'editor' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              Editor
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mobileView !== 'editor'}
              onClick={() => setMobileView('timeline')}
              className={`min-h-[36px] rounded px-3 text-xs font-semibold transition-colors ${
                mobileView !== 'editor' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              Canvas
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      {view === 'editor' && (
      <div
        ref={containerRef}
        className="flex-1 min-h-0 flex overflow-hidden"
      >
        {/* Editor Panel - Resizable */}
        {showEditor && (!isMobile || mobileView === 'editor') && (
          <div
            ref={editorPanelRef}
            data-testid="editor-panel"
            data-walk-source={walkFocused ? (walkSourceOpen ? 'open' : 'closed') : undefined}
            inert={walkSourceClosed}
            style={walkSourceClosed ? {
              position: 'absolute',
              left: -10000,
              width: isMobile ? '100%' : Math.max(editorWidth, 300),
              minWidth: isMobile ? 0 : 300,
              maxWidth: isMobile ? '100%' : 800,
              height: '100%',
              visibility: 'hidden',
              pointerEvents: 'none',
              display: 'flex',
              flexDirection: 'column',
            } : {
              width: isMobile ? '100%' : editorWidth,
              minWidth: isMobile ? 0 : 300,
              maxWidth: isMobile ? '100%' : 800,
              height: '100%',
              minHeight: '100%',
              display: 'flex',
              flexDirection: 'column',
            }}
            className="flex-shrink-0"
          >
            <DSLEditor />
          </div>
        )}
        
        {/* Resize Handle - Hide on mobile and while the walk source is tucked away */}
        {!isMobile && showEditor && !walkSourceClosed && (
          <div
            onMouseDown={handleMouseDown}
            className={`w-1.5 bg-gray-200 hover:bg-blue-400 cursor-col-resize flex items-center justify-center transition-colors group ${
              isResizing ? 'bg-blue-500' : ''
            }`}
            style={{ userSelect: 'none' }}
          >
            <div className="w-0.5 h-12 bg-gray-300 group-hover:bg-blue-400 rounded transition-colors" />
          </div>
        )}
        
        {/* Canvas */}
        <div className={`flex-1 min-w-0 flex-col overflow-hidden bg-white ${isMobile && showEditor && mobileView === 'editor' && activeTab !== 'gantt' ? 'hidden' : 'flex'}`}>
          {activeTab === 'gantt' && (
            <>
              {/* Mobile View Toggle */}
              {isMobile && (
                <div className="px-4 py-3 border-b border-gray-200">
                  <MobileViewToggle
                    currentView={mobileView}
                    onViewChange={setMobileView}
                  />
                </div>
              )}
              <GanttFilterBar />
              
              {/* View + panel controls */}
              <div className="flex flex-wrap items-center gap-2 p-2 bg-white border-b border-gray-200">
                {/* Timeline / Board view switch */}
                <div className="flex rounded-md bg-gray-100 p-0.5" role="group" aria-label="Gantt view mode">
                  <button
                    type="button"
                    aria-pressed={ganttView === 'timeline'}
                    onClick={() => setGanttView('timeline')}
                    className={`px-3 py-1 rounded text-[13px] font-medium transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                      ganttView === 'timeline' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                    }`}
                    title="Show tasks on a timeline"
                  >
                    <span aria-hidden="true">📊 </span>Timeline
                  </button>
                  <button
                    type="button"
                    aria-pressed={ganttView === 'board'}
                    onClick={() => setGanttView('board')}
                    className={`px-3 py-1 rounded text-[13px] font-medium transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                      ganttView === 'board' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                    }`}
                    title="Show tasks as a status board"
                  >
                    <span aria-hidden="true">🗂️ </span>Board
                  </button>
                </div>

                <div className="hidden sm:block w-px h-5 bg-gray-200" aria-hidden="true" />

                <button
                  type="button"
                  aria-pressed={showEditor}
                  onClick={() => setShowEditor(!showEditor)}
                  className={`px-3 py-1.5 rounded text-[13px] font-medium transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                    showEditor ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-800 hover:bg-gray-200'
                  }`}
                  title="Show or hide the text editor"
                >
                  <span aria-hidden="true">📝 </span>Editor
                </button>
                <button
                  type="button"
                  aria-pressed={showTaskPanel}
                  onClick={() => setShowTaskPanel(!showTaskPanel)}
                  className={`px-3 py-1.5 rounded text-[13px] font-medium transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 ${
                    showTaskPanel ? 'bg-emerald-700 text-white' : 'bg-gray-100 text-gray-800 hover:bg-gray-200'
                  }`}
                  title="Show or hide the task list"
                >
                  <span aria-hidden="true">📋 </span>Tasks
                </button>
                <button
                  type="button"
                  aria-pressed={showResourcePanel}
                  onClick={() => setShowResourcePanel(!showResourcePanel)}
                  className={`px-3 py-1.5 rounded text-[13px] font-medium transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-600 ${
                    showResourcePanel ? 'bg-purple-700 text-white' : 'bg-gray-100 text-gray-800 hover:bg-gray-200'
                  }`}
                  title="Show team workload and utilisation"
                >
                  <span aria-hidden="true">👥 </span>Workload
                </button>
                <button
                  type="button"
                  aria-pressed={showDelayImpactPanel}
                  onClick={() => setShowDelayImpactPanel(!showDelayImpactPanel)}
                  className={`px-3 py-1.5 rounded text-[13px] font-medium transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                    showDelayImpactPanel ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-800 hover:bg-gray-200'
                  }`}
                  title="Model what happens when a task slips"
                >
                  <span aria-hidden="true">⚡ </span>Delay Impact
                </button>
              </div>
            </>
          )}
          <div ref={activeTab === 'gantt' ? ganttCanvasRef : undefined} className="flex-1 overflow-auto">
            {activeTab === 'gantt' ? (
              (!isMobile || mobileView === 'timeline')
                ? (ganttView === 'board' ? <GanttBoardView /> : <GanttCanvas />)
                : null
            ) : activeTab === 'sequence' ? (
              <SequenceCanvas />
            ) : (
              <DiagramCanvas
                focusedWalk={walkFocused}
                walkSourceOpen={isMobile ? mobileView === 'editor' : walkSourceOpen}
                onToggleWalkSource={() => {
                  if (isMobile) {
                    setMobileView(v => (v === 'editor' ? 'timeline' : 'editor'));
                  } else {
                    setWalkSourceOpen(open => !open);
                  }
                }}
              />
            )}
          </div>
        </div>
        
        {/* Side Panel - shared across all tabs, including Gantt */}
        {activePanel !== 'none' && !walkFocused && !(activePanel === 'properties' && (activeTab === 'gantt' || activeTab === 'sequence')) && (
          <div className="w-80 flex-shrink-0 border-l border-gray-200 bg-white">
            {activePanel === 'properties' && <PropertiesPanel />}
            {activePanel === 'import' && <ImportPanel onImport={handleCSVImport} />}
            {activePanel === 'export' && <ExportPanel onExport={handleExport} onExportWalk={() => void handleExportWalk()} />}
          </div>
        )}
        
        {/* Gantt Panel - Show when in gantt mode and (not mobile OR in tasks view) */}
        {activeTab === 'gantt' && (!isMobile || mobileView === 'tasks') && (showTaskPanel || showResourcePanel) && (
          <div className="w-80 flex-shrink-0 border-l border-gray-200 bg-white flex flex-col relative">
            {/* Collapse Button */}
            <button
              type="button"
              aria-label="Hide panels"
              onClick={() => {
                setShowTaskPanel(false);
                setShowResourcePanel(false);
              }}
              className="absolute -left-3 top-4 z-10 w-6 h-12 bg-white border border-gray-300 rounded-l-md flex items-center justify-center hover:bg-gray-100 text-gray-600 hover:text-gray-900 shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
              title="Hide panels"
            >
              <svg aria-hidden="true" className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
              </svg>
            </button>
            
            {/* Panel Toggle */}
            <div className="flex border-b border-gray-200">
              <button
                onClick={() => {
                  setShowTaskPanel(true);
                  setShowResourcePanel(false);
                }}
                className={`flex-1 px-4 py-2 text-sm font-medium ${
                  showTaskPanel
                    ? 'text-blue-600 border-b-2 border-blue-500'
                    : 'text-gray-500 hover:text-gray-700'
                }`}
              >
                📋 Tasks
              </button>
              <button
                onClick={() => {
                  setShowResourcePanel(true);
                  setShowTaskPanel(false);
                }}
                className={`flex-1 px-4 py-2 text-sm font-medium ${
                  showResourcePanel
                    ? 'text-blue-600 border-b-2 border-blue-500'
                    : 'text-gray-500 hover:text-gray-700'
                }`}
              >
                👥 Resources
              </button>
            </div>
            
            {/* Panel Content */}
            <div className="flex-1 overflow-hidden">
              {showTaskPanel && <GanttPanel onAddTask={handleAddGanttTask} />}
              {showResourcePanel && <GanttResourcePanel />}
            </div>
          </div>
        )}
        
        {/* Delay Impact Panel */}
        {activeTab === 'gantt' && showDelayImpactPanel && (
          <div className="w-96 flex-shrink-0 border-l border-gray-200 bg-white relative">
            {/* Close Button */}
            <button
              type="button"
              aria-label="Close delay impact panel"
              onClick={() => setShowDelayImpactPanel(false)}
              className="absolute -left-3 top-4 z-10 w-6 h-12 bg-white border border-gray-300 rounded-l-md flex items-center justify-center hover:bg-gray-100 text-gray-600 hover:text-gray-900 shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
              title="Close delay impact panel"
            >
              <span aria-hidden="true">◀</span>
            </button>
            
            <DelayImpactPanel
              tasks={tasks}
              dependencies={dependencies}
              onApply={handleApplyDelayImpact}
            />
          </div>
        )}
        
        {/* Reopen the task panel when both side panels are hidden */}
        {activeTab === 'gantt' && (!isMobile || mobileView === 'tasks') && !showTaskPanel && !showResourcePanel && (
          <button
            type="button"
            onClick={() => setShowTaskPanel(true)}
            className="absolute right-0 top-20 z-10 w-8 h-24 bg-blue-600 hover:bg-blue-700 text-white rounded-l-md flex flex-col items-center justify-center gap-1 shadow-lg transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-1"
            title="Show the task list"
          >
            <svg aria-hidden="true" className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
            </svg>
            <span className="text-xs font-medium" style={{ writingMode: 'vertical-rl' }}>Tasks</span>
          </button>
        )}
      </div>
      )}

      {/* Footer - Minimal */}
      {view === 'editor' && (
      <footer className="app-footer">
        <span className="font-semibold text-gray-900">{activeTab === 'sequence' ? 'Sequence' : `${diagramMode.charAt(0).toUpperCase() + diagramMode.slice(1)} Mode`}</span>
      </footer>
      )}
      
      {/* Toast Notifications */}
      <ToastContainer toasts={toast.toasts} onRemove={toast.removeToast} />

      {/* Template Picker Modal */}
      <TemplatePicker
        open={isTemplatePickerOpen}
        onClose={() => setIsTemplatePickerOpen(false)}
        onPick={handlePickTemplate}
      />
    </div>
  );
}

function boardPatchFromSource(dslText: string, mode: BoardMode) {
  const title = extractBoardTitle(dslText, mode);
  return {
    dslText,
    mode,
    ...(title ? { title } : {}),
    iconStyle: iconStyleForStorage(useDiagramStore.getState().iconStyle),
    showStepNumbers: showStepNumbersForStorage(useDiagramStore.getState().showStepNumbers),
    ...(skillAuthoredForStorage(useDiagramStore.getState().skillAuthored) ? { skillAuthored: true as const } : {}),
  };
}

function formatTimeAgo(date: Date): string {
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);

  if (diffMins < 1) return 'just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  if (diffMins < 120) return '1h ago';
  
  return date.toLocaleTimeString();
}

function getDiagramCaptureTarget(mode: BoardMode): HTMLElement | null {
  if (mode === 'sequence') {
    return (
      document.querySelector('.sequence-canvas svg')
      ?? document.querySelector('[data-canvas-target="primary"]')
    ) as HTMLElement | null;
  }

  if (mode === 'gantt') {
    return (
      document.querySelector('[data-canvas-target="primary"] svg')
      ?? document.querySelector('[data-canvas-target="primary"]')
    ) as HTMLElement | null;
  }

  return (
    document.querySelector('.react-flow__viewport')
    ?? document.querySelector('.react-flow')
  ) as HTMLElement | null;
}

async function captureDiagramThumbnail(mode: BoardMode): Promise<string | null> {
  const target = getDiagramCaptureTarget(mode);
  if (!target) return null;

  await waitForPaint();
  const restoreChrome = hideReactFlowChrome();

  try {
    const { toPng } = await import('html-to-image');
    const dataUrl = await toPng(target, {
      backgroundColor: '#ffffff',
      pixelRatio: mode === 'gantt' ? 1 : 1.5,
      cacheBust: true,
      skipFonts: true,
      filter: node => {
        const el = node as HTMLElement;
        return !(
          el.classList?.contains('react-flow__controls')
          || el.classList?.contains('react-flow__minimap')
          || el.classList?.contains('react-flow__attribution')
        );
      },
    });
    return await downscaleDataUrl(dataUrl, 720, 450);
  } finally {
    restoreChrome();
  }
}

function hideReactFlowChrome(): () => void {
  const selectors = ['.react-flow__controls', '.react-flow__minimap', '.react-flow__attribution'];
  const previous: Array<[HTMLElement, string]> = [];

  selectors.forEach(selector => {
    document.querySelectorAll<HTMLElement>(selector).forEach(el => {
      previous.push([el, el.style.display]);
      el.style.display = 'none';
    });
  });

  return () => {
    previous.forEach(([el, display]) => {
      el.style.display = display;
    });
  };
}

function waitForPaint(): Promise<void> {
  return new Promise(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

function downscaleDataUrl(dataUrl: string, maxWidth: number, maxHeight: number): Promise<string> {
  return new Promise(resolve => {
    const image = new Image();
    image.onload = () => {
      const scale = Math.min(1, maxWidth / image.width, maxHeight / image.height);
      const width = Math.max(1, Math.round(image.width * scale));
      const height = Math.max(1, Math.round(image.height * scale));

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(dataUrl);
        return;
      }

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(image, 0, 0, width, height);
      resolve(canvas.toDataURL('image/jpeg', 0.82));
    };
    image.onerror = () => resolve(dataUrl);
    image.src = dataUrl;
  });
}

export default App;
