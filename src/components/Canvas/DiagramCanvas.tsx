import { useMemo, useEffect, useCallback, useState, useRef } from 'react';
import { ReactFlow, Background, Controls, MiniMap, Panel, useNodesState, useEdgesState, MarkerType, ReactFlowProvider, useReactFlow, BackgroundVariant, ViewportPortal } from '@xyflow/react';
import type { Node, NodeChange, Edge as ReactFlowEdge, Viewport, Connection } from '@xyflow/react';
import '@xyflow/react/dist/style.css';

import { ServiceNode } from './ServiceNode';
import { DatabaseNode } from './DatabaseNode';
import { QueueNode } from './QueueNode';
import { CloudNode } from './CloudNode';
import { ClassNode } from './ClassNode';
import { ProcessNode } from './ProcessNode';
import { StartEndNode } from './StartEndNode';
import { DecisionNode } from './DecisionNode';
import { DataNode, DocumentNode, ManualInputNode, TerminatorNode } from './FlowShapeNodes';
import {
  GatewayExclusiveNode, GatewayParallelNode, GatewayInclusiveNode,
  EventStartNode, EventEndNode, EventTimerNode, EventMessageNode,
  SubprocessNode, SubprocessExpandedNode,
} from './BpmnShapes';
import { SwimlaneNode } from './SwimlaneOverlay';
import { GroupContainerNode } from './GroupContainer';
import { AnnotationNode } from './AnnotationNode';
import { C4LevelSwitcher } from './C4LevelSwitcher';
import { ZoomControls } from './ZoomControls';
import { ShapeLibrary } from '../Panel/ShapeLibrary';
import { ColorLegend, FlowStyleLegend } from './ColorLegend';
import { ICON_STYLES, resolveStyleEdge } from './iconStyles';
import { useDiagramStore } from '../../store/diagramStore';
import type { FlowNode, C4Level, ServiceNode as ServiceNodeType, CloudNode as CloudNodeType, ClassNode as ClassNodeType, AnnotationNode as AnnotationNodeType } from '../../store/types';
import { calculateAutoLayout, resolveGroupOverlaps } from '../../utils/autoLayout';
import { cardNodeBox, layoutCardFlow, measureCardInner } from '../../utils/cardFlowLayout';
import { estimateFlowNodeBox, layoutFlowDiagram, type LayoutBox } from '../../utils/flowLayout';
import {
  countEdgeNodeCrossings,
  inspectLabelCollisions,
  routeFlowEdges,
  type FlowRouteEdgeInput,
  type RoutedFlowEdge,
} from '../../utils/flowRouting';
import { installFlowRouteTestHook, type FlowRouteGeometrySnapshot } from '../../utils/flowRouteTestHook';
import {
  analyzeFlowReadability,
  buildFlowReadabilitySnapshotFromDiagram,
  type FlowReadabilityEdgeGeometry,
  type FlowReadabilityNodeGeometry,
  type FlowReadabilityReport,
} from '../../utils/flowReadability';
import { setReverseDSL, setReverseMermaidDSL } from '../../utils/flowDSL';
import { applyCanvasPins, setGroupPin } from '../../utils/pinUtils';
import { applyBoardSource, renameNodeInSource, visibleNodeLabel } from '../../utils/sourceText';
import { isMermaidFlow } from '../../parser/mermaidFlow';
import { parseDiagram } from '../../parser/parser';
import { flowStepList, flowStepNumbers, type FlowStep } from '../../parser/flowToPlainSteps';
import { playbackDecisionChoices, resolvePlaybackAdvance } from '../../parser/stepPlayback';
import { analyzeWorkflowLogic } from '../../parser/workflowLogicCheck';
import { analyzeBoardRepeatedPrefixes } from '../../utils/repeatedStepPrefix';
import { architectureHopCaption, architectureWalkSequence } from '../../parser/architectureWalk';
import { WalkThroughOverlay, type WalkStepExportFormat } from './WalkThroughOverlay';
import { ArchitectureStepEdge } from './ArchitectureStepEdge';
import { NO_STEP_NUMBERS, StepNumberContext } from './stepNumberContext';
import { withStepNumber } from './stepNumberSlot';
import { LoopEdge } from './LoopEdge';
import { FlowRoutedEdge } from './FlowRoutedEdge';
import { isUpstreamEdge } from './loopEdge';
import { CARD_FRAME, CARD_ACCENT, CARD_POSTER } from './cardFlowTheme';
import { CardEdge } from './CardEdge';
import { getHelperLines, type HelperLineResult } from './helperLines';
import { LayoutDirectionContext } from './layoutDirection';
import { Position } from '@xyflow/react';
import { addConnectionDSL, updateFlowEdgeDSL } from '../../utils/connectDSL';
import { useExport } from '../../utils/useExport';
import { saturdayCaptionFontFamily } from '../../walk-mp4/saturdayJpCaptions';
import { computeConnectionRouting, flowRoutingBox, sidesForConnection } from './connectionRouting';
import { usePrefersReducedMotion } from '../../utils/reducedMotion';
import { sideFromHandleId, slotFromHandleId } from './architectureHandleIds';

/** DT-AI-21 — mid readable opacity for walk-through session-path trail nodes. */
const WALK_TRAIL_NODE_OPACITY = 0.55;

/** #156 — white gap plus a thick ring so a watcher can pick out the current step. */
function watcherHalo(color: string): string {
  return `0 0 0 3px #ffffff, 0 0 0 8px ${color}`;
}

const architectureNodeTypes = {
  service: ServiceNode,
  database: DatabaseNode,
  queue: QueueNode,
  cloud: CloudNode,
  class: ClassNode,
  groupcontainer: GroupContainerNode,
  annotation: AnnotationNode,
};

const flowEdgeTypes = { loop: LoopEdge, archStep: ArchitectureStepEdge, card: CardEdge, flowRouted: FlowRoutedEdge };

const flowNodeTypes = {
  flow: withStepNumber(ProcessNode),
  start: withStepNumber(StartEndNode),
  end: withStepNumber(StartEndNode),
  decision: withStepNumber(DecisionNode),
  data: withStepNumber(DataNode),
  document: withStepNumber(DocumentNode),
  manualinput: withStepNumber(ManualInputNode),
  terminator: withStepNumber(TerminatorNode),
  gatewayexclusive: withStepNumber(GatewayExclusiveNode),
  gatewayparallel: withStepNumber(GatewayParallelNode),
  gatewayinclusive: withStepNumber(GatewayInclusiveNode),
  eventstart: withStepNumber(EventStartNode),
  eventend: withStepNumber(EventEndNode),
  eventtimer: withStepNumber(EventTimerNode),
  eventmessage: withStepNumber(EventMessageNode),
  subprocesscollapsed: withStepNumber(SubprocessNode),
  subprocessexpanded: withStepNumber(SubprocessExpandedNode),
  swimlane: SwimlaneNode,
  // Annotations are overlay nodes — registered in both architecture and flow
  // so a sticky note in either diagram type renders correctly.
  annotation: AnnotationNode,
};

// Lane layout constants — header strip matches SwimlaneNode's HEADER_W
const LANE_HEADER_W = 56;
const LANE_HEIGHT = 180;
const LANE_NODE_X_START = LANE_HEADER_W + 60;
const LANE_NODE_X_STEP = 210;

// C4 level ordering used for drill-down navigation (parent → next level).
const C4_ORDER: C4Level[] = ['context', 'container', 'component', 'code'];
const nextC4Level = (lvl: C4Level): C4Level | null => {
  const i = C4_ORDER.indexOf(lvl);
  return i >= 0 && i < C4_ORDER.length - 1 ? C4_ORDER[i + 1] : null;
};

function isEndedDragChange(change: NodeChange<Node>): change is NodeChange<Node> & {
  type: 'position';
  id: string;
  dragging: false;
  position: { x: number; y: number };
} {
  return change.type === 'position' && change.dragging === false && !!change.position;
}

interface DiagramCanvasProps {
  /** #156 — flow walk fills the board for a watcher. Source stays one click away. */
  focusedWalk?: boolean;
  walkSourceOpen?: boolean;
  onToggleWalkSource?: () => void;
}

function DiagramCanvasInternal({ focusedWalk = false, walkSourceOpen = false, onToggleWalkSource }: DiagramCanvasProps) {
  const { parsedDiagram: storeParsedDiagram, diagramMode, setZoomLevel, setSelectedNode, dslText, setDslText, setParsedDiagram, setError, selectedNodeId, isReadOnlyShared } = useDiagramStore();
  const compareOverlay = useDiagramStore(s => s.compareOverlay);
  const compareActive = diagramMode === 'flow' && compareOverlay !== null;
  const parsedDiagram = compareActive ? compareOverlay.overlayDiagram : storeParsedDiagram;
  const typeStepsFollowsCanvas = useDiagramStore(s => s.typeStepsFollowsCanvas);
  // DT-157: bumped on every undo/redo restore; lets the layout effect tell a
  // restore apart from a plain source change (restore onto an empty board).
  const historyRestoreNonce = useDiagramStore(s => s.historyRestoreNonce);
  const iconStyle = useDiagramStore(s => s.iconStyle);
  const showStepNumbers = useDiagramStore(s => s.showStepNumbers);
  const showRepeatedPrefixes = useDiagramStore(s => s.showRepeatedPrefixes);
  const readabilityHighlight = useDiagramStore(s => s.readabilityHighlight);
  const setReadabilityReport = useDiagramStore(s => s.setReadabilityReport);
  const setReadabilityHighlight = useDiagramStore(s => s.setReadabilityHighlight);
  const readbackHighlight = useDiagramStore(s => s.readbackHighlight);
  const setReadbackHighlight = useDiagramStore(s => s.setReadbackHighlight);
  const logicHighlight = useDiagramStore(s => s.logicHighlight);
  const setLogicHighlight = useDiagramStore(s => s.setLogicHighlight);
  const flowTokens = ICON_STYLES[iconStyle];
  const iconStyleOnCanvas = diagramMode === 'flow' || diagramMode === 'architecture';
  // DT-STYLE-02: Card draws a thick warm mat around a near-white warm panel.
  const cardFrame = iconStyleOnCanvas && iconStyle === 'card';
  const [renameDraft, setRenameDraft] = useState<string | null>(null);
  const { getZoom, fitView, setViewport, getViewport } = useReactFlow();
  const canvasContainerRef = useRef<HTMLDivElement | null>(null);
  const lastReadabilitySigRef = useRef<string>('');
  const [c4Level, setC4Level] = useState<C4Level | 'all'>('all');
  // When the user clicks a parent node, we filter to its direct children.
  // drillParent stores the parent id; null means no drill is active.
  const [drillParent, setDrillParent] = useState<string | null>(null);
  const [drillParentName, setDrillParentName] = useState<string>('');

  // Architecture nodes can declare a C4 level; collect the unique set so the
  // switcher only offers levels actually present.
  const availableC4Levels = useMemo<C4Level[]>(() => {
    if (!parsedDiagram || diagramMode === 'flow') return [];
    const set = new Set<C4Level>();
    parsedDiagram.nodes.forEach(n => {
      if (n.type === 'service' || n.type === 'cloud' || n.type === 'class') {
        const lvl = (n as ServiceNodeType | CloudNodeType | ClassNodeType).properties?.level;
        if (lvl) set.add(lvl);
      }
    });
    return Array.from(set);
  }, [parsedDiagram, diagramMode]);

  const nodeTypes = diagramMode === 'flow' ? flowNodeTypes : architectureNodeTypes;
  const stepNumbers = useMemo(() => {
    if (!showStepNumbers || diagramMode !== 'flow' || !parsedDiagram) return NO_STEP_NUMBERS;
    return flowStepNumbers(parsedDiagram);
  }, [showStepNumbers, diagramMode, parsedDiagram]);

  // Layout direction: pulled from DSL `direction:` keyword. Default vertical.
  const layoutDirection = parsedDiagram?.direction ?? 'TB';
  const isLR = layoutDirection === 'LR';
  // Stable props applied to every React Flow node — drives default edge
  // curvature anchors. Memoized so `initialNodes` doesn't re-derive on every
  // render (which would loop with the setNodes effect below).
  const directionalNodeProps = useMemo(
    () => (isLR
      ? { sourcePosition: Position.Right, targetPosition: Position.Left }
      : { sourcePosition: Position.Bottom, targetPosition: Position.Top }),
    [isLR],
  );

  // Persist a group resize (from NodeResizer) into the DSL.
  const onGroupResize = useCallback((groupId: string, x: number, y: number, w: number, h: number) => {
    if (!parsedDiagram) return;
    const group = parsedDiagram.groups?.find(g => g.id === groupId);
    if (!group) return;
    const next = setGroupPin(dslText, group.name, x, y, w, h);
    if (next === dslText) return;
    setDslText(next);
    try {
      setParsedDiagram(parseDiagram(next));
    } catch (err) {
      console.error('Resize parse error:', err);
    }
  }, [parsedDiagram, dslText, setDslText, setParsedDiagram]);

  const repeatedPrefixes = useMemo(
    () => analyzeBoardRepeatedPrefixes(parsedDiagram),
    [parsedDiagram],
  );
  const hideRepeatedPrefixesOnCanvas = repeatedPrefixes.detected && !showRepeatedPrefixes;

  const initialNodes = useMemo((): Node[] => {
    if (!parsedDiagram) {
      console.log('❌ No parsed diagram');
      return [];
    }

    console.log('✅ Parsed diagram:', parsedDiagram);
    console.log('📊 Mode:', diagramMode);
    console.log('📦 Nodes:', parsedDiagram.nodes.length);
    console.log('🔗 Edges:', parsedDiagram.edges.length);

    if (diagramMode === 'flow') {
      const lanes = parsedDiagram.lanes ?? [];
      const hasLanes = lanes.length > 0;

      // Annotation sticky notes float on top of the canvas and never participate
      // in the autolayout pass. We render them after the graph so the user can
      // drag them to taste without disturbing the layout below.
      const annotationNodes: Node[] = parsedDiagram.nodes
        .filter((n): n is AnnotationNodeType => n.type === 'annotation')
        .map((a, i) => ({
          id: a.id,
          type: 'annotation',
          position: { x: a.properties.x ?? 40, y: a.properties.y ?? 80 + i * 90 },
          data: {
            label: a.name,
            text: a.properties.text,
            color: a.properties.color,
          },
        }));

      const flowNodeFor = (node: typeof parsedDiagram.nodes[0]): { type: string; data: Record<string, unknown> } => {
        let nodeType = 'flow';
        const flowNode = node as FlowNode;
        const kind = flowNode.properties?.nodeType;
        if (flowNode.isStart && !kind) nodeType = 'start';
        else if (flowNode.isEnd && !kind) nodeType = 'end';
        else if (kind === 'decision') nodeType = 'decision';
        else if (kind === 'data') nodeType = 'data';
        else if (kind === 'document') nodeType = 'document';
        else if (kind === 'manualinput') nodeType = 'manualinput';
        else if (kind === 'terminator') nodeType = 'terminator';
        else if (kind === 'gatewayexclusive') nodeType = 'gatewayexclusive';
        else if (kind === 'gatewayparallel') nodeType = 'gatewayparallel';
        else if (kind === 'gatewayinclusive') nodeType = 'gatewayinclusive';
        else if (kind === 'eventstart') nodeType = 'eventstart';
        else if (kind === 'eventend') nodeType = 'eventend';
        else if (kind === 'eventtimer') nodeType = 'eventtimer';
        else if (kind === 'eventmessage') nodeType = 'eventmessage';
        else if (kind === 'subprocesscollapsed') nodeType = 'subprocesscollapsed';
        else if (kind === 'subprocessexpanded') nodeType = 'subprocessexpanded';

        const rawLabel = String(flowNode.properties?.label ?? node.name ?? node.id);
        const canvasLabel = hideRepeatedPrefixesOnCanvas
          ? (repeatedPrefixes.hiddenLabelByNodeId.get(node.id) ?? rawLabel)
          : rawLabel;

        return {
          type: nodeType,
          data: {
            label: canvasLabel,
            ...node.properties,
            ...(hideRepeatedPrefixesOnCanvas ? { label: canvasLabel } : {}),
            isStart: flowNode.isStart || false,
            isEnd: flowNode.isEnd || false,
          },
        };
      };

      if (hasLanes) {
        // Lane-based layout: each lane is a horizontal strip; nodes within a
        // lane are placed left-to-right by appearance order.
        const laneIndex = new Map<string, number>();
        lanes.forEach((l, i) => laneIndex.set(l.id, i));

        const perLaneCounter = new Map<string, number>();
        const orphanCounter = { v: 0 };
        const totalLanes = lanes.length;

        // Compute total width by max lane occupancy
        const occupancy = new Map<string, number>();
        parsedDiagram.nodes.forEach(n => {
          if (n.type === 'annotation') return;
          const flowN = n as FlowNode;
          const lid = flowN.properties?.lane;
          if (lid && laneIndex.has(lid)) {
            occupancy.set(lid, (occupancy.get(lid) ?? 0) + 1);
          }
        });
        const maxLaneCount = Math.max(1, ...Array.from(occupancy.values()));
        const totalWidth = LANE_HEADER_W + 80 + maxLaneCount * LANE_NODE_X_STEP;

        // Lane band nodes (zIndex behind real nodes). Lanes without an
        // explicit color cycle through the brand palette so every band
        // reads as a distinct role (Figma swimlane style).
        const LANE_FALLBACKS = ['#3b82f6', '#8b5cf6', '#f59e0b', '#10b981', '#06b6d4', '#ec4899'];
        const laneBandNodes: Node[] = lanes.map((lane, i) => ({
          id: `__lane_${lane.id}`,
          type: 'swimlane',
          position: { x: 0, y: i * LANE_HEIGHT + 40 },
          data: {
            label: lane.name,
            color: lane.color || LANE_FALLBACKS[i % LANE_FALLBACKS.length],
            isFirst: i === 0,
            isLast: i === lanes.length - 1,
            width: totalWidth,
            height: LANE_HEIGHT,
          },
          draggable: false,
          selectable: false,
          zIndex: -1,
          style: { zIndex: -1 },
        }));

        const flowReactNodes: Node[] = parsedDiagram.nodes
          .filter(n => n.type !== 'annotation')
          .map(node => {
            const { type, data } = flowNodeFor(node);
            const flowN = node as FlowNode;
            const lid = flowN.properties?.lane;
            let row = 0;
            let col = 0;

            if (lid && laneIndex.has(lid)) {
              row = laneIndex.get(lid)!;
              col = perLaneCounter.get(lid) ?? 0;
              perLaneCounter.set(lid, col + 1);
            } else {
              // Place orphans in a virtual row below all lanes
              row = totalLanes;
              col = orphanCounter.v++;
            }

            const lanePin = parsedDiagram.pins?.[node.id];
            return {
              id: node.id,
              type,
              position: lanePin ?? {
                x: LANE_NODE_X_START + col * LANE_NODE_X_STEP,
                y: row * LANE_HEIGHT + 40 + (LANE_HEIGHT / 2 - 35),
              },
              data,
              // Lanes are intrinsically left→right, so always anchor edges
              // horizontally regardless of the global direction setting.
              sourcePosition: Position.Right,
              targetPosition: Position.Left,
            };
          });

        return [...laneBandNodes, ...flowReactNodes, ...annotationNodes];
      }

      // No lanes: Card keeps its dedicated ranked poster layout (DT-STYLE-03);
      // every other Flow style runs the deterministic size-aware layered layout
      // (DT-AI-LAYOUT-02) so branches sit side by side, nodes size to their
      // labels, and no two nodes overlap. Human `at:` pins always win.
      const graphNodes = parsedDiagram.nodes.filter(n => n.type !== 'annotation');
      const cardLayout = iconStyle === 'card'
        ? layoutCardFlow(
            graphNodes.map(node => ({ id: node.id, type: flowNodeFor(node).type })),
            parsedDiagram.edges.map(edge => ({ from: edge.from, to: edge.to })),
            layoutDirection,
          )
        : null;
      const layeredLayout = iconStyle === 'card'
        ? null
        : layoutFlowDiagram(
            graphNodes.map(node => {
              const { type, data } = flowNodeFor(node);
              return {
                id: node.id,
                type,
                label: String(data.label ?? node.name ?? node.id),
                system: typeof data.system === 'string' ? data.system : undefined,
                duration: typeof data.duration === 'string' ? data.duration : undefined,
                role: typeof data.role === 'string' ? data.role : undefined,
              };
            }),
            parsedDiagram.edges.map(edge => ({ from: edge.from, to: edge.to, label: edge.label })),
            { direction: layoutDirection, pins: parsedDiagram.pins },
          );

      const flowReactNodes = graphNodes.map((node) => {
        const { type, data } = flowNodeFor(node);
        const pin = parsedDiagram.pins?.[node.id];
        const cardPos = cardLayout?.get(node.id);
        const layeredPos = layeredLayout?.positions.get(node.id);
        const estimated = layeredLayout?.estimated.get(node.id);
        const position = pin
          ? { x: pin.x, y: pin.y }
          : cardPos
            ? { x: cardPos.x, y: cardPos.y }
            : layeredPos ?? { x: 400, y: 80 };
        const nodeData = estimated
          ? {
              ...data,
              layoutBox: {
                width: estimated.width,
                height: estimated.height,
                innerTextWidth: estimated.innerTextWidth,
              },
            }
          : data;
        return {
          id: node.id,
          type,
          position,
          data: nodeData,
          ...directionalNodeProps,
        };
      });
      return [...flowReactNodes, ...annotationNodes];
    } else {
      // Architecture mode - apply C4 level filter and (optional) drill-down filter,
      // then auto-layout the visible subset.
      const visibleNodes = parsedDiagram.nodes.filter((node) => {
        // Annotations are overlays — they're never hidden by drill-down or C4 filtering.
        if (node.type === 'annotation') return true;
        // Drill-down: when a parent is selected, show only its direct children.
        if (drillParent) {
          if (node.type === 'service' || node.type === 'cloud' || node.type === 'class') {
            const parent = (node as ServiceNodeType | CloudNodeType | ClassNodeType).properties?.parent;
            return parent === drillParent;
          }
          // database/queue: only include if connected to a visible child (resolved below)
          return false;
        }
        if (c4Level === 'all') return true;
        if (node.type === 'service' || node.type === 'cloud' || node.type === 'class') {
          const lvl = (node as ServiceNodeType | CloudNodeType | ClassNodeType).properties?.level;
          // Untyped nodes are visible at every level (act as scaffolding)
          if (!lvl) return true;
          return lvl === c4Level;
        }
        return true; // database/queue: always visible
      });
      const visibleIds = new Set(visibleNodes.map(n => n.id));
      const visibleEdges = parsedDiagram.edges.filter(e => visibleIds.has(e.from) && visibleIds.has(e.to));

      // Autolayout only runs on graph nodes — annotations sit outside the
      // graph and either honour their DSL `at:` coordinates or keep their
      // current canvas position.
      const graphNodesForLayout = visibleNodes.filter(n => n.type !== 'annotation');
      let positions = calculateAutoLayout(graphNodesForLayout, visibleEdges, layoutDirection);

      // Pinned `at:` coordinates override auto-layout for those nodes.
      const pins = parsedDiagram.pins;
      if (pins) {
        for (const [id, p] of Object.entries(pins)) positions.set(id, p);
      }

      // If sub-system grouping containers exist, push overlapping groups apart
      // so their bounding boxes don't cross — but only when nothing is pinned
      // (pins are authoritative, so we never shift them).
      const groupsForLayout = parsedDiagram.groups ?? [];
      if (groupsForLayout.length >= 2 && !pins) {
        positions = resolveGroupOverlaps(
          positions,
          groupsForLayout,
          visibleIds,
          layoutDirection,
        );
      }

      // Find an empty corner of the canvas for annotations that don't declare
      // explicit coordinates — this keeps them out of the way of the layout
      // and lets the user drag them to taste.
      const ANNOTATION_DEFAULT_X = 60;
      const ANNOTATION_DEFAULT_Y_STEP = 90;
      let annotationCursor = 60;

      const archNodes: Node[] = visibleNodes.map((node) => {
        if (node.type === 'annotation') {
          const a = node as AnnotationNodeType;
          const x = a.properties.x ?? ANNOTATION_DEFAULT_X;
          const y = a.properties.y ?? annotationCursor;
          annotationCursor += ANNOTATION_DEFAULT_Y_STEP;
          return {
            id: node.id,
            type: 'annotation',
            position: { x, y },
            data: {
              label: node.name,
              text: a.properties.text,
              color: a.properties.color,
            },
          };
        }
        // Pinned `at:` coordinates win over auto-layout.
        const pos = parsedDiagram.pins?.[node.id] ?? positions.get(node.id) ?? { x: 100, y: 100 };
        const archCanvasLabel = hideRepeatedPrefixesOnCanvas
          ? (repeatedPrefixes.hiddenLabelByNodeId.get(node.id) ?? node.name)
          : node.name;

        return {
          id: node.id,
          type: node.type,
          position: pos,
          data: {
            label: archCanvasLabel,
            ...node.properties,
          },
          ...directionalNodeProps,
        };
      });

      // Sub-system grouping containers: dashed rectangles drawn behind any
      // declared `group` blocks. Bounding box is computed from the actual
      // post-layout positions of the contained nodes, then padded.
      const groupNodes: Node[] = [];
      const groups = parsedDiagram.groups ?? [];
      if (groups.length > 0) {
        // Approximate rendered node footprint — used to expand each member's
        // anchor point into a rectangle for the bounding-box union.
        const NODE_W = 200;
        const NODE_H = 100;
        const PADDING = 30;
        const HEADER = 28; // extra top space so the label badge has room

        groups.forEach((g) => {
          const memberIds = g.contains.filter((id) => visibleIds.has(id));
          if (memberIds.length === 0) return;

          // Pinned geometry (`at:` + `size:`) wins; otherwise compute the
          // bounding box from member positions and pad it.
          let gx: number, gy: number, gw: number, gh: number;
          if (g.x != null && g.y != null && g.width != null && g.height != null) {
            gx = g.x; gy = g.y; gw = g.width; gh = g.height;
          } else {
            let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
            memberIds.forEach((id) => {
              const p = positions.get(id);
              if (!p) return;
              minX = Math.min(minX, p.x);
              minY = Math.min(minY, p.y);
              maxX = Math.max(maxX, p.x + NODE_W);
              maxY = Math.max(maxY, p.y + NODE_H);
            });
            if (!isFinite(minX)) return;
            gx = minX - PADDING;
            gy = minY - PADDING - HEADER;
            gw = maxX - minX + PADDING * 2;
            gh = maxY - minY + PADDING * 2 + HEADER;
          }

          groupNodes.push({
            id: `__group_${g.id}`,
            type: 'groupcontainer',
            position: { x: gx, y: gy },
            data: {
              label: g.label ?? g.name,
              width: gw,
              height: gh,
              color: g.color,
              groupId: g.id,
              onResize: onGroupResize,
              // Pre-bake the member id list so the drag-follow handler
              // (handleNodesChange below) can move them all in one batch.
              memberIds: g.contains.filter((id) => visibleIds.has(id)),
            },
            // Draggable + selectable so users can manually reposition a
            // sub-system region after auto-layout. zIndex stays negative so
            // the dashed rect paints behind the actual component nodes.
            draggable: true,
            selectable: true,
            zIndex: -1,
            style: { zIndex: -1 },
          });
        });
      }

      // Render groups first so they sit behind the actual component nodes.
      return [...groupNodes, ...archNodes];
    }
  }, [parsedDiagram, diagramMode, c4Level, drillParent, layoutDirection, directionalNodeProps, onGroupResize, iconStyle, hideRepeatedPrefixesOnCanvas, repeatedPrefixes]);

  const architectureRouting = useMemo(
    () => computeConnectionRouting(
      (parsedDiagram?.edges ?? []).map(edge => {
        // A return already drawn in the gutter must not take a slot on the
        // forward side. That slot was pushing `tool` off S Driver's bottom point,
        // and on regular Flow boards keeps forward bottom/top handles centered.
        if (!parsedDiagram || diagramMode !== 'flow') return edge;
        if (iconStyle === 'card' && parsedDiagram.pins) return edge;
        if (edge.sourceSide && edge.targetSide) return edge;
        const flowAxis: 'TB' | 'LR' = (parsedDiagram.lanes?.length ?? 0) > 0 || isLR ? 'LR' : 'TB';
        const from = initialNodes.find(node => node.id === edge.from)?.position;
        const to = initialNodes.find(node => node.id === edge.to)?.position;
        if (!isUpstreamEdge(from, to, flowAxis)) return edge;
        const side = flowAxis === 'LR' ? 'top' as const : 'left' as const;
        return { ...edge, sourceSide: side, targetSide: side };
      }),
      diagramMode === 'flow'
        ? initialNodes.map(node => {
            const layoutBox = (node.data as { layoutBox?: { width: number; height: number } } | undefined)?.layoutBox;
            if (iconStyle !== 'card' && layoutBox) {
              return { ...node, width: layoutBox.width, height: layoutBox.height };
            }
            const box = iconStyle === 'card' && !parsedDiagram?.pins
              ? cardNodeBox(node.type)
              : flowRoutingBox(node.type);
            return box ? { ...node, width: box.w, height: box.h } : node;
          })
        : initialNodes,
      // DT-STYLE-02: Card shares one slot sequence per side so the sample's
      // result / next step arrow pair draws as two parallel arrows.
      { sharedSideSlots: diagramMode === 'flow' && iconStyle === 'card' },
    ),
    [diagramMode, parsedDiagram, initialNodes, iconStyle, isLR],
  );

  const routedNodes = useMemo((): Node[] => {
    if (architectureRouting.nodeSlots.size === 0) {
      return initialNodes;
    }

    return initialNodes.map((node) => {
      const connectionHandles = architectureRouting.nodeSlots.get(node.id);
      if (!connectionHandles) return node;
      return {
        ...node,
        data: {
          ...node.data,
          connectionHandles,
        },
      };
    });
  }, [initialNodes, architectureRouting]);

  const flowRouteGeometry = useMemo((): {
    snapshot: FlowRouteGeometrySnapshot;
    byId: Map<string, RoutedFlowEdge>;
  } => {
    const empty: FlowRouteGeometrySnapshot = {
      nodes: [],
      edges: [],
      edgeNodeCrossings: 0,
      labelCollisions: 0,
      labelCollisionDetail: { total: 0, labelVsNode: 0, labelVsLabel: 0 },
      returnChannels: [],
    };
    if (diagramMode !== 'flow' || !parsedDiagram || iconStyle === 'card') {
      return { snapshot: empty, byId: new Map() };
    }
    const flowAxis: 'TB' | 'LR' = (parsedDiagram.lanes?.length ?? 0) > 0 || isLR ? 'LR' : 'TB';
    const annotationIds = new Set(
      parsedDiagram.nodes.filter(n => n.type === 'annotation').map(n => n.id),
    );
    const nodeBoxes: LayoutBox[] = [];
    const extraLabelObstacles: LayoutBox[] = [];

    for (const node of initialNodes) {
      if (node.type === 'annotation' || node.type === 'swimlane' || node.type === 'groupcontainer') {
        continue;
      }
      const data = (node.data ?? {}) as {
        label?: string;
        system?: string;
        duration?: string;
        role?: string;
        layoutBox?: { width: number; height: number };
      };
      const est = estimateFlowNodeBox({
        type: node.type ?? 'flow',
        label: String(data.label ?? node.id),
        system: data.system,
        duration: data.duration,
        role: data.role,
      });
      const width = data.layoutBox?.width ?? est.width;
      const height = data.layoutBox?.height ?? est.height;
      nodeBoxes.push({
        id: node.id,
        x: node.position.x,
        y: node.position.y,
        width,
        height,
      });
      if (est.extraBottom > 0) {
        extraLabelObstacles.push({
          x: node.position.x - est.extraSide,
          y: node.position.y + height + 2,
          width: width + est.extraSide * 2,
          height: est.extraBottom,
        });
      }
    }

    const edgeStyle = parsedDiagram.edgeStyle ?? 'orthogonal';
    const borderRadius = edgeStyle === 'step' ? 0 : 10;
    const routeInputs: FlowRouteEdgeInput[] = parsedDiagram.edges
      .filter(e => !annotationIds.has(e.from) && !annotationIds.has(e.to))
      .map(edge => {
        const route = architectureRouting.edgeRoutes.get(edge.id);
        const sourceSide = sideFromHandleId(route?.sourceHandle);
        const targetSide = sideFromHandleId(route?.targetHandle);
        const sourceSlot = slotFromHandleId(route?.sourceHandle);
        const targetSlot = slotFromHandleId(route?.targetHandle);
        const srcSlots = architectureRouting.nodeSlots.get(edge.from);
        const tgtSlots = architectureRouting.nodeSlots.get(edge.to);
        const sourceSlotCount = sourceSide
          ? Math.max(1, srcSlots?.source?.[sourceSide] ?? 0, srcSlots?.target?.[sourceSide] ?? 0)
          : 1;
        const targetSlotCount = targetSide
          ? Math.max(1, tgtSlots?.source?.[targetSide] ?? 0, tgtSlots?.target?.[targetSide] ?? 0)
          : 1;
        return {
          id: edge.id,
          from: edge.from,
          to: edge.to,
          label: edge.label,
          sourceSide,
          targetSide,
          sourceSlot,
          sourceSlotCount,
          targetSlot,
          targetSlotCount,
        };
      });

    const routedEdges = routeFlowEdges(routeInputs, nodeBoxes, {
      direction: flowAxis,
      borderRadius,
      extraLabelObstacles,
    });
    const byId = new Map(routedEdges.map(edge => [edge.id, edge]));
    const edgeNodeCrossings = countEdgeNodeCrossings(routedEdges, nodeBoxes);
    const labelCollisionDetail = inspectLabelCollisions(routedEdges, nodeBoxes);
    const returnChannels = routedEdges
      .filter(edge => edge.isReturn && typeof edge.returnChannel === 'number')
      .map(edge => ({ id: edge.id, channel: edge.returnChannel! }));

    return {
      snapshot: {
        nodes: nodeBoxes,
        edges: routedEdges,
        edgeNodeCrossings,
        labelCollisions: labelCollisionDetail.total,
        labelCollisionDetail,
        returnChannels,
      },
      byId,
    };
  }, [diagramMode, parsedDiagram, iconStyle, isLR, initialNodes, architectureRouting]);

  const flowRouteSnapshotRef = useRef<FlowRouteGeometrySnapshot>(flowRouteGeometry.snapshot);
  useEffect(() => {
    flowRouteSnapshotRef.current = flowRouteGeometry.snapshot;
  }, [flowRouteGeometry]);

  useEffect(() => {
    return installFlowRouteTestHook(() => flowRouteSnapshotRef.current);
  }, []);

  const initialEdges = useMemo((): ReactFlowEdge[] => {
    if (!parsedDiagram) return [];
    // DT-AI-25: lanes are left→right even when the board direction is TB.
    const flowAxis: 'TB' | 'LR' = (parsedDiagram.lanes?.length ?? 0) > 0 || isLR ? 'LR' : 'TB';
    const nodePos = new Map(initialNodes.map(node => [node.id, node.position]));

    const getEdgeColor = (mode: string) => {
      // Neutral grey connectors (per the Diagram Kit reference) so the
      // coloured nodes, cylinders and groups carry the meaning.
      if (mode === 'flow') return '#64748b';
      return '#94a3b8';
    };

    const edgeColor = getEdgeColor(diagramMode);

    // Filter edges by C4 level / drill-down so they don't dangle when nodes are hidden.
    let edges = parsedDiagram.edges;
    // Annotation nodes are sticky notes — they don't participate in edges at all,
    // so any edge that happens to mention an annotation id is dropped.
    const annotationIds = new Set(
      parsedDiagram.nodes.filter(n => n.type === 'annotation').map(n => n.id)
    );
    if (annotationIds.size > 0) {
      edges = edges.filter(e => !annotationIds.has(e.from) && !annotationIds.has(e.to));
    }
    if (diagramMode !== 'flow' && (c4Level !== 'all' || drillParent)) {
      const visibleIds = new Set(
        parsedDiagram.nodes
          .filter(n => {
            if (n.type === 'annotation') return true;
            if (drillParent) {
              if (n.type === 'service' || n.type === 'cloud' || n.type === 'class') {
                return (n as ServiceNodeType | CloudNodeType | ClassNodeType).properties?.parent === drillParent;
              }
              return false;
            }
            if (n.type === 'service' || n.type === 'cloud' || n.type === 'class') {
              const lvl = (n as ServiceNodeType | CloudNodeType | ClassNodeType).properties?.level;
              return !lvl || lvl === c4Level;
            }
            return true;
          })
          .map(n => n.id)
      );
      edges = edges.filter(e => visibleIds.has(e.from) && visibleIds.has(e.to));
    }

    // Translate the DSL edge-style keyword into React Flow's built-in edge
    // types. Flow mode defaults to rounded orthogonal connectors (the
    // standard flowchart look); architecture honours the keyword.
    const edgeStyle = parsedDiagram.edgeStyle ?? (diagramMode === 'flow' ? 'orthogonal' : 'curved');
    const rfEdgeType: string | undefined =
      edgeStyle === 'orthogonal' ? 'smoothstep' :
      edgeStyle === 'step' ? 'step' :
      edgeStyle === 'straight' ? 'straight' :
      undefined; // 'curved' uses React Flow's default bezier

// In flow mode, branch edges take on a semantic colour from their label:
  // positive paths (yes / </approve) go green, negative (no / ≥/reject) red,
  // everything else stays neutral — matching the reference workflow.
  const branchColor = (label?: string): string | null => {
    if (diagramMode !== 'flow' || !label) return null;
    const l = label.toLowerCase();
    if (/\b(yes|approve|approved|accept|ok|success|pass|valid|low)\b/.test(l) || l.includes('<')) return '#16a34a';
    if (/\b(no|reject|rejected|deny|denied|fail|failed|invalid|high)\b/.test(l) || l.includes('≥') || l.includes('>=') || l.includes('>')) return '#dc2626';
    return null;
  };

    return edges.map((edge) => {
      const branch = branchColor(edge.label);
      const stroke = edge.color ?? branch ?? edgeColor;
      const route = architectureRouting.edgeRoutes.get(edge.id);
      const sourceSide = sideFromHandleId(route?.sourceHandle);
      const targetSide = sideFromHandleId(route?.targetHandle);
      const flowAttach = diagramMode === 'flow' && sourceSide && targetSide
        ? `flow-source-side-${sourceSide} flow-target-side-${targetSide}`
        : undefined;
      const archRoute = rfEdgeType === 'smoothstep' ? 'smoothstep'
        : rfEdgeType === 'step' ? 'step'
        : rfEdgeType === 'straight' ? 'straight'
        : 'bezier';
      const showArchStep = diagramMode === 'architecture' && edge.step !== undefined;
      return {
        id: edge.id,
        source: edge.from,
        target: edge.to,
        sourceHandle: route?.sourceHandle,
        targetHandle: route?.targetHandle,
        className: flowAttach,
        label: edge.label,
        animated: false,
        type: showArchStep ? 'archStep' : rfEdgeType,
        data: showArchStep ? { step: edge.step, route: archRoute } : undefined,
        ...(rfEdgeType === 'smoothstep' ? { pathOptions: { borderRadius: 14 } } : {}),
        style: {
          stroke,
          strokeWidth: diagramMode === 'flow' ? 1.8 : 2,
        },
        labelClassName: 'flow-edge-label',
        labelStyle: {
          fill: branch ?? '#1E293B',
          fontWeight: 700,
          fontSize: 11,
          fontFamily: "'JetBrains Mono', monospace",
        },
        labelBgStyle: {
          fill: branch ? `color-mix(in srgb, ${branch} 12%, white)` : '#FDFDFD',
          fillOpacity: 0.97,
          stroke,
          strokeOpacity: 0.4,
          strokeWidth: 1,
        },
        labelBgPadding: [6, 8] as [number, number],
        labelBgBorderRadius: 6,
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color: stroke,
        },
      };
    }).map(edge => {
      if (diagramMode === 'flow') {
        if (iconStyle === 'clean') return edge;
        const tokens = flowTokens;
        const base = edge as {
          id: string;
          style?: { stroke?: string };
          label?: string;
        };
        const dslStroke = parsedDiagram.edges.find(item => item.id === base.id)?.color;
        // DT-STYLE-02: Card keeps an explicit DSL colour, remaps the semantic
        // branch colours onto the card palette (sage yes, coral no), and only
        // then falls back to the style edge colour.
        const branch = branchColor(edge.label);
        const branchMapped = iconStyle === 'card' && branch && !dslStroke
          ? (branch === '#16a34a' ? CARD_ACCENT.yes : CARD_ACCENT.no)
          : null;
        const stroke = dslStroke || branchMapped || tokens.edge.color;
        return {
          ...edge,
          type: tokens.edge.route === 'step' ? 'step' : tokens.edge.route === 'smoothstep' ? 'smoothstep' : edge.type,
          style: {
            stroke,
            strokeWidth: tokens.edge.width,
            ...(tokens.edge.dash ? { strokeDasharray: tokens.edge.dash } : {}),
          },
          labelStyle: {
            fill: branchMapped ?? tokens.edge.labelColor,
            fontWeight: 700,
            fontSize: iconStyle === 'card' ? 13 : 11,
            fontFamily: "'JetBrains Mono', monospace",
          },
          labelBgStyle: {
            fill: tokens.edge.labelBg,
            fillOpacity: 0.97,
            ...(iconStyle === 'card' ? {} : { stroke, strokeOpacity: 0.35, strokeWidth: 1 }),
          },
          labelBgPadding: [6, 8] as [number, number],
          labelBgBorderRadius: iconStyle === 'card' ? 6 : 999,
          markerEnd: {
            type: tokens.edge.marker === 'open' ? MarkerType.Arrow : MarkerType.ArrowClosed,
            color: stroke,
          },
        };
      }
      if (diagramMode !== 'architecture' || iconStyle === 'clean') return edge;
      const dslStroke = parsedDiagram.edges.find(item => item.id === edge.id)?.color;
      const painted = resolveStyleEdge(iconStyle, dslStroke);
      const keepStep = edge.type === 'archStep';
      const routed = painted.route === 'step' ? 'step' : painted.route === 'smoothstep' ? 'smoothstep' : undefined;
      return {
        ...edge,
        type: keepStep ? 'archStep' : (routed ?? edge.type),
        data: keepStep
          ? { ...(edge.data as object), route: routed ?? (edge.data as { route?: string } | undefined)?.route }
          : edge.data,
        style: {
          stroke: painted.color,
          strokeWidth: painted.width,
          ...(painted.dash ? { strokeDasharray: painted.dash } : {}),
        },
        labelStyle: {
          fill: painted.labelColor,
          fontWeight: 700,
          fontSize: 11,
          fontFamily: "'JetBrains Mono', monospace",
        },
        labelBgStyle: {
          fill: painted.labelBg,
          fillOpacity: 0.97,
          stroke: painted.color,
          strokeOpacity: 0.35,
          strokeWidth: 1,
        },
        labelBgPadding: [6, 8] as [number, number],
        labelBgBorderRadius: 6,
        markerEnd: {
          type: painted.marker === 'open' ? MarkerType.Arrow : MarkerType.ArrowClosed,
          color: painted.color,
        },
      };
    }).map(edge => {
      if (diagramMode !== 'flow') return edge;
      // DT-STYLE-02: on a Card board, a short straight return between two
      // vertically aligned nodes (the sample's "adds a step" arrow) stays a
      // direct edge instead of swinging onto the return channel. A
      // bidirectional pair (the sample's result / next step arrows) draws as
      // two parallel straight arrows for the same reason.
      if (iconStyle === 'card' && flowAxis === 'TB') {
        const source = parsedDiagram.edges.find(item => item.id === edge.id);
        const hasTwin = source !== undefined && parsedDiagram.edges.some(
          item => item.from === source.to && item.to === source.from && item.id !== source.id,
        );
        const sourceNode = initialNodes.find(item => item.id === edge.source);
        const targetNode = initialNodes.find(item => item.id === edge.target);
        const fittedCard = iconStyle === 'card' && !parsedDiagram.pins;
        const sourceBox = fittedCard ? cardNodeBox(sourceNode?.type) : flowRoutingBox(sourceNode?.type);
        const targetBox = fittedCard ? cardNodeBox(targetNode?.type) : flowRoutingBox(targetNode?.type);
        const sourcePos = nodePos.get(edge.source);
        const targetPos = nodePos.get(edge.target);
        if (!hasTwin && sourcePos && targetPos) {
          const sourceCx = sourcePos.x + (sourceBox?.w ?? 170) / 2;
          const targetCx = targetPos.x + (targetBox?.w ?? 170) / 2;
          const rise = sourcePos.y - targetPos.y;
          if (Math.abs(sourceCx - targetCx) < 48 && rise < 280) return edge;
        }
        if (hasTwin) return edge;
      }
      if (!isUpstreamEdge(nodePos.get(edge.source), nodePos.get(edge.target), flowAxis)) {
        if (iconStyle === 'card') return edge;
        const routed = flowRouteGeometry.byId.get(edge.id);
        if (!routed || routed.points.length < 2) return edge;
        const useOrthogonal = edge.type === 'smoothstep' || edge.type === 'step' || edge.type === undefined;
        if (!useOrthogonal) return edge;
        const kindClass = edge.type === 'step' ? 'react-flow__edge-step' : 'react-flow__edge-smoothstep';
        return {
          ...edge,
          type: 'flowRouted',
          className: [edge.className, kindClass].filter(Boolean).join(' '),
          data: {
            ...(edge.data as object | undefined),
            routedPath: routed.path,
            routedEndpoints: {
              start: routed.points[0],
              end: routed.points[routed.points.length - 1],
            },
            labelX: routed.labelPosition?.x,
            labelY: routed.labelPosition?.y,
            borderRadius: edge.type === 'step' ? 0 : 10,
          },
        };
      }
      const routedLoop = iconStyle !== 'card' ? flowRouteGeometry.byId.get(edge.id) : undefined;
      return {
        ...edge,
        type: 'loop',
        data: {
          loop: true,
          axis: flowAxis,
          ...(iconStyle === 'card' ? { verticalLabel: true } : {}),
          ...(routedLoop && routedLoop.points.length >= 2
            ? {
                routedPath: routedLoop.path,
                routedEndpoints: {
                  start: routedLoop.points[0],
                  end: routedLoop.points[routedLoop.points.length - 1],
                },
                channel: routedLoop.returnChannel,
                labelX: routedLoop.labelPosition?.x,
                labelY: routedLoop.labelPosition?.y,
              }
            : {}),
        },
      };
    }).map(edge => {
      if (iconStyle !== 'card' || diagramMode !== 'flow') return edge;
      const route = edge.type === 'loop' ? 'loop' : edge.type === 'straight' ? 'straight' : 'smoothstep';
      return {
        ...edge,
        type: 'card',
        labelShowBg: false,
        data: { ...(edge.data as object), route },
      };
    });
  }, [parsedDiagram, diagramMode, c4Level, drillParent, architectureRouting, flowRouteGeometry, iconStyle, flowTokens, initialNodes, isLR]);

  const [nodes, setNodes, onNodesChange] = useNodesState(routedNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(initialEdges);
  const draggingNodeIds = useRef(new Set<string>());

  // Alignment guides shown while dragging a node.
  const [helperLines, setHelperLines] = useState<HelperLineResult>({});

  // DT-AI-14: read-only walk-through. Step order comes straight from the
  // Copy as steps serializer (flowStepList is the same ordered list that
  // flowToPlainSteps renders), so the two never disagree. Purely view state —
  // nodes, edges, positions, DSL and undo history are untouched.
  const walkThroughStep = useDiagramStore(s => s.walkThroughStep);
  const walkThroughStack = useDiagramStore(s => s.walkThroughStack);
  const walkPlaying = useDiagramStore(s => s.walkPlaying);
  const walkPausedAtDecision = useDiagramStore(s => s.walkPausedAtDecision);
  const walkFollowingBranch = useDiagramStore(s => s.walkFollowingBranch);
  const walkCaptionOverride = useDiagramStore(s => s.walkCaptionOverride);
  const enterPlayback = useDiagramStore(s => s.enterPlayback);
  const setWalkPlaying = useDiagramStore(s => s.setWalkPlaying);
  const setWalkPausedAtDecision = useDiagramStore(s => s.setWalkPausedAtDecision);
  const chooseWalkBranch = useDiagramStore(s => s.chooseWalkBranch);
  const setWalkThroughStep = useDiagramStore(s => s.setWalkThroughStep);
  const pushWalkThroughStep = useDiagramStore(s => s.pushWalkThroughStep);
  const popWalkThroughStep = useDiagramStore(s => s.popWalkThroughStep);
  const exitWalkThrough = useDiagramStore(s => s.exitWalkThrough);
  const { exportPNG, exportSVG, exportPDF, exportWalkMp4 } = useExport();
  const reducedMotion = usePrefersReducedMotion();
  const exportCurrentStep = (format: WalkStepExportFormat) => {
    if (format === 'png') void exportPNG();
    else if (format === 'svg') void exportSVG();
    else void exportPDF();
  };

  const walkSteps = useMemo((): FlowStep[] => {
    if (diagramMode !== 'flow' || !parsedDiagram) return [];
    try {
      return flowStepList(parsedDiagram);
    } catch {
      return [];
    }
  }, [diagramMode, parsedDiagram]);

  const walkActive = walkThroughStep !== null && walkSteps.length > 0;
  const walkIndex = walkActive ? Math.min(walkThroughStep!, walkSteps.length - 1) : 0;
  const currentWalkStep = walkActive ? walkSteps[walkIndex] : null;
  const walkCurrentId = currentWalkStep?.id ?? null;
  const currentWalkNode = currentWalkStep && parsedDiagram
    ? parsedDiagram.nodes.find(n => n.id === currentWalkStep.id)
    : null;
  const walkLabel = currentWalkNode && currentWalkNode.type === 'flow'
    ? (currentWalkNode.properties.label || currentWalkNode.name || currentWalkNode.id).trim() || currentWalkNode.id
    : currentWalkStep?.line ?? '';
  const walkRole = currentWalkNode && currentWalkNode.type === 'flow'
    ? currentWalkNode.properties.role
    : undefined;
  const walkNote = currentWalkNode && currentWalkNode.type === 'flow'
    ? currentWalkNode.properties.note?.trim() || undefined
    : undefined;

  // DT-MOTION-01 + DT-MOTION-02: auto-advance one step at a time while Play is active,
  // auto-pausing at decision steps so the reader picks which branch to follow.
  useEffect(() => {
    if (!walkActive || !walkPlaying || walkCaptionOverride !== null) return;
    const next = resolvePlaybackAdvance(parsedDiagram, walkSteps, walkIndex, walkFollowingBranch);
    if (next.action === 'pause-decision') {
      setWalkPausedAtDecision(true);
      return;
    }
    if (next.action === 'stop' || next.nextIndex === undefined) {
      setWalkPlaying(false);
      return;
    }
    const targetIndex = next.nextIndex;
    const timer = window.setTimeout(() => {
      pushWalkThroughStep(targetIndex);
    }, 1100);
    return () => window.clearTimeout(timer);
  }, [walkActive, walkPlaying, walkIndex, walkSteps, walkFollowingBranch, parsedDiagram, walkCaptionOverride, pushWalkThroughStep, setWalkPlaying, setWalkPausedAtDecision]);

  const playbackMarkerNode = walkActive && walkCurrentId && !walkCaptionOverride
    ? nodes.find(n => n.id === walkCurrentId) ?? null
    : null;

  // DT-AI-18 — fork / arrived-by caption lines, read-only views of edges that
  // are already on the board. Nothing is written back to the store or DSL.
  const flowLabelOf = (id: string): string => {
    const n = parsedDiagram?.nodes.find(n => n.id === id);
    return n && n.type === 'flow'
      ? (n.properties.label || n.name || n.id).trim() || n.id
      : n?.name ?? id;
  };
  const walkOutgoing = walkCurrentId && parsedDiagram
    ? parsedDiagram.edges.filter(e => e.from === walkCurrentId)
    : [];
  // DT-AI-26: a parallel fork's caption reads "in parallel" (the diamond label
  // may differ on a hand-drawn board). A join has one outgoing edge and keeps
  // its own label.
  const walkCaption = currentWalkNode?.type === 'flow'
    && currentWalkNode.properties.nodeType === 'gatewayparallel'
    && walkOutgoing.length >= 2
    ? 'in parallel'
    : walkLabel;
  const walkIncoming = walkCurrentId && parsedDiagram
    ? parsedDiagram.edges.filter(e => e.to === walkCurrentId)
    : [];

  // Fork line: a step with 2+ outgoing edges lists them as `<label> → <target>`,
  // in board edge order, capped at 3 with a `+N more` tail.
  const MAX_FORK_PATHS = 3;
  let walkPaths: string | undefined;
  if (walkOutgoing.length >= 2) {
    const parts = walkOutgoing.slice(0, MAX_FORK_PATHS).map(e => {
      const label = e.label?.trim();
      const target = flowLabelOf(e.to);
      return label ? `${label} → ${target}` : `→ ${target}`;
    });
    if (walkOutgoing.length > MAX_FORK_PATHS) {
      parts.push(`+${walkOutgoing.length - MAX_FORK_PATHS} more`);
    }
    walkPaths = parts.join(' · ');
  }

  // Arrived-by line: shown only when the single incoming edge is labelled and
  // comes from a step that itself has 2+ outgoing edges.
  let walkArrivedBy: string | undefined;
  if (walkIncoming.length === 1) {
    const edge = walkIncoming[0];
    const label = edge.label?.trim();
    const sourceOutgoing = parsedDiagram
      ? parsedDiagram.edges.filter(e => e.from === edge.from).length
      : 0;
    if (label && sourceOutgoing >= 2) {
      walkArrivedBy = `If “${flowLabelOf(edge.from)}”: ${label}`;
    }
  }

  // DT-AI-19 + DT-MOTION-02 — choose controls: one button per outgoing edge in
  // board edge order carrying the exact typed edge label + target label.
  const walkChoices = useMemo(
    () => playbackDecisionChoices(parsedDiagram, walkSteps, walkCurrentId),
    [parsedDiagram, walkSteps, walkCurrentId],
  );

  // DT-AI-20 — path highlights, derived read-only from the session state. The
  // session path is the start step, every index pushed onto the stack (Next /
  // Choose), then the current step; Prev pops, so the path follows the route
  // actually taken. A hop is a board edge only when one exists from the hop's
  // source to its target — so fork arms the walk never took stay untouched.
  const walkSessionPath = useMemo((): number[] => {
    if (!walkActive) return [];
    return [0, ...walkThroughStack, walkIndex];
  }, [walkActive, walkThroughStack, walkIndex]);

  const walkHopEdgeId = useCallback((fromIdx: number, toIdx: number): string | null => {
    const from = walkSteps[fromIdx]?.id;
    const to = walkSteps[toIdx]?.id;
    if (!from || !to || !parsedDiagram) return null;
    return parsedDiagram.edges.find(e => e.from === from && e.to === to)?.id ?? null;
  }, [walkSteps, parsedDiagram]);

  // Trail: every hop before the last one, softly highlighted for the session.
  const walkTrailEdgeIds = useMemo((): Set<string> => {
    const ids = new Set<string>();
    if (!walkActive) return ids;
    for (let i = 0; i < walkSessionPath.length - 2; i++) {
      const id = walkHopEdgeId(walkSessionPath[i], walkSessionPath[i + 1]);
      if (id) ids.add(id);
    }
    return ids;
  }, [walkActive, walkSessionPath, walkHopEdgeId]);

  // Active: the arrived-by edge of the current step (the session's last hop).
  const walkActiveEdgeId = useMemo((): string | null => {
    if (!walkActive || walkSessionPath.length < 2) return null;
    return walkHopEdgeId(
      walkSessionPath[walkSessionPath.length - 2],
      walkSessionPath[walkSessionPath.length - 1],
    );
  }, [walkActive, walkSessionPath, walkHopEdgeId]);

  // DT-AI-21 — trail nodes: unique node ids visited on the session path so
  // far (same stack/hops that feed walk-through-edge-trail), excluding the
  // current step. Mid opacity keeps walked labels readable while untaken
  // arms stay heavily dimmed.
  const walkTrailNodeIds = useMemo((): Set<string> => {
    const ids = new Set<string>();
    if (!walkActive) return ids;
    for (const stepIdx of walkSessionPath) {
      const id = walkSteps[stepIdx]?.id;
      if (id && id !== walkCurrentId) ids.add(id);
    }
    return ids;
  }, [walkActive, walkSessionPath, walkSteps, walkCurrentId]);

  // DT-AI-22 — Copy path text: one numbered line per session-path hop in walk
  // order (start · stack · current, consecutive duplicates collapsed), using
  // the caption's label rule. When a hop arrives via a labelled edge from a
  // fork (2+ outgoing edges on the source), the branch label is appended as
  // ` (label)`; untaken arms never appear.
  const walkCopyPathText = useMemo((): string | undefined => {
    if (!walkActive || !parsedDiagram) return undefined;
    const kept: number[] = [];
    let prevIdx = -1;
    for (const idx of walkSessionPath) {
      if (idx === prevIdx) continue;
      kept.push(idx);
      prevIdx = idx;
    }
    if (kept.length === 0) return undefined;
    // Same label rule as the caption's flowLabelOf (parsedDiagram is in deps).
    const labelOf = (id: string): string => {
      const n = parsedDiagram?.nodes.find(x => x.id === id);
      return n && n.type === 'flow' ? (n.properties.label || n.name || n.id).trim() || n.id : n?.name ?? id;
    };
    const sourceOutgoing = new Map<string, number>();
    for (const e of parsedDiagram.edges) sourceOutgoing.set(e.from, (sourceOutgoing.get(e.from) ?? 0) + 1);
    const lines: string[] = [];
    for (let i = 0; i < kept.length; i++) {
      const node = walkSteps[kept[i]];
      if (!node) return undefined;
      let text = labelOf(node.id);
      if (i > 0) {
        const edge = parsedDiagram.edges.find(e => e.from === walkSteps[kept[i - 1]].id && e.to === node.id);
        const label = edge?.label?.trim();
        if (edge && label && (sourceOutgoing.get(edge.from) ?? 0) >= 2) text = `${text} (${label})`;
      }
      lines.push(`${i + 1}. ${text}`);
    }
    return lines.join('\n');
  }, [walkActive, parsedDiagram, walkSessionPath, walkSteps]);

  // DT-ARCH-02 — numbered edges, one hop at a time. Flow walkSteps stay empty
  // here, so the Flow computations above are unchanged.
  const archHops = useMemo(() => {
    if (diagramMode !== 'architecture' || !parsedDiagram) return [];
    return architectureWalkSequence(parsedDiagram);
  }, [diagramMode, parsedDiagram]);
  const archWalkActive = diagramMode === 'architecture' && walkThroughStep !== null && archHops.length > 0;
  const archIndex = archWalkActive ? Math.min(walkThroughStep ?? 0, archHops.length - 1) : 0;
  const currentArchHop = archWalkActive ? archHops[archIndex] : null;
  const archNameOf = (id: string) => parsedDiagram?.nodes.find(node => node.id === id)?.name ?? id;
  const archCaption = currentArchHop ? architectureHopCaption(currentArchHop, archNameOf) : '';
  const archCopyPathText = useMemo((): string | undefined => {
    if (!archWalkActive || !parsedDiagram) return undefined;
    const kept: number[] = [];
    let prev = -1;
    for (const idx of [0, ...walkThroughStack, archIndex]) {
      if (idx === prev || idx < 0 || idx >= archHops.length) continue;
      kept.push(idx);
      prev = idx;
    }
    if (kept.length === 0) return undefined;
    const nameOf = (id: string) => parsedDiagram.nodes.find(node => node.id === id)?.name ?? id;
    return kept.map(idx => architectureHopCaption(archHops[idx], nameOf)).join('\n');
  }, [archWalkActive, parsedDiagram, walkThroughStack, archIndex, archHops]);

  // Guard: board emptied or mode switched while active → leave walk-through;
  // board shrank → clamp to the last step instead of showing a blank caption.
  // Architecture uses numbered hops; every other mode keeps the Flow list.
  useEffect(() => {
    if (walkThroughStep === null) return;
    const total = diagramMode === 'architecture' ? archHops.length : walkSteps.length;
    if (total === 0) exitWalkThrough();
    else if (walkThroughStep >= total) setWalkThroughStep(total - 1);
  }, [walkThroughStep, walkSteps, archHops, diagramMode, exitWalkThrough, setWalkThroughStep]);

  useEffect(() => {
    if (!cardFrame) return;
    const id = window.requestAnimationFrame(() => {
      setViewport({ x: 0, y: 0, zoom: 1 });
    });
    return () => window.cancelAnimationFrame(id);
  }, [cardFrame, parsedDiagram, setViewport]);

  // Mobile Editor -> Canvas tab switch reveals a container that mounted hidden (0x0),
  // where initial fitView produced a tiny corner zoom. Re-fit once when transitioning
  // from hidden (0) to visible (> 0) without disturbing walk-through focus or user pan/zoom.
  const walkCameraActiveRef = useRef(false);
  useEffect(() => {
    walkCameraActiveRef.current = walkActive || archWalkActive;
  }, [walkActive, archWalkActive]);
  useEffect(() => {
    const el = canvasContainerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let wasHidden = el.clientWidth === 0 || el.clientHeight === 0;
    let raf1 = 0;
    let raf2 = 0;
    const observer = new ResizeObserver(entries => {
      const rect = entries[0]?.contentRect;
      const hidden = !rect || rect.width === 0 || rect.height === 0;
      if (hidden) {
        wasHidden = true;
        return;
      }
      if (!wasHidden) return;
      wasHidden = false;
      if (walkCameraActiveRef.current) return;
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
      raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(() => {
          if (walkCameraActiveRef.current) return;
          if (cardFrame) {
            setViewport({ x: 0, y: 0, zoom: 1 });
          } else {
            void fitView({ padding: 0.2, duration: 0, maxZoom: 1.5 });
          }
        });
      });
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
    };
  }, [cardFrame, fitView, setViewport]);

  // A new blank flow from Home: keep the typed steps in frame. Cap the zoom so
  // a short flow is not enlarged to the canvas maximum before nodes are measured.
  useEffect(() => {
    if (!typeStepsFollowsCanvas || diagramMode !== 'flow') return;
    if (!parsedDiagram || parsedDiagram.nodes.length === 0) return;
    const id = window.requestAnimationFrame(() => {
      fitView({ padding: 0.25, duration: 0, maxZoom: 1 });
    });
    return () => window.cancelAnimationFrame(id);
  }, [typeStepsFollowsCanvas, parsedDiagram, diagramMode, fitView]);

  // Keep the current step in view (pan/fit) on large boards; snap instantly under reduced motion.
  useEffect(() => {
    if (!walkCurrentId) return;
    fitView({
      nodes: [{ id: walkCurrentId }],
      padding: 0.8,
      maxZoom: 1,
      duration: walkCaptionOverride || reducedMotion ? 0 : 300,
    });
  }, [walkCurrentId, fitView, walkCaptionOverride, reducedMotion]);

  useEffect(() => {
    if (!currentArchHop) return;
    fitView({
      nodes: [{ id: currentArchHop.from }, { id: currentArchHop.to }],
      padding: 0.8,
      maxZoom: 1,
      duration: reducedMotion ? 0 : 300,
    });
  }, [currentArchHop, fitView, reducedMotion]);

  const logicNodeGaps = useMemo(() => {
    if (diagramMode !== 'flow' || compareActive || !parsedDiagram) return null;
    const gaps = analyzeWorkflowLogic({ diagram: parsedDiagram, dslText }).nodeGapKind;
    return Object.keys(gaps).length > 0 ? gaps : null;
  }, [diagramMode, compareActive, parsedDiagram, dslText]);

  // View-only dimming (DT-AI-21): three opacity tiers while walk-through is
  // on — current = 1, session-path trail = mid readable, everything else =
  // heavy dim. Never written back to state.
  const displayNodes = useMemo((): Node[] => {
    if (archWalkActive && currentArchHop) {
      const hot = new Set([currentArchHop.from, currentArchHop.to]);
      return nodes.map(n => {
        const isCurrent = hot.has(n.id);
        return {
          ...n,
          style: {
            ...n.style,
            opacity: isCurrent ? 1 : 0.15,
            ...(isCurrent ? {
              boxShadow: `0 0 0 3px ${flowTokens.walk.highlight}`,
              borderRadius: iconStyle === 'clean' ? 10 : flowTokens.shape.radius,
            } : {}),
          },
        };
      });
    }
    if (!walkActive) {
      if (compareActive && compareOverlay) {
        const radius = iconStyle === 'clean' ? 10 : flowTokens.shape.radius;
        const halos: Record<string, string> = {
          added: '0 0 0 3px #059669, 0 0 0 6px rgba(5, 150, 105, 0.22)',
          removed: '0 0 0 3px #dc2626, 0 0 0 6px rgba(220, 38, 38, 0.2)',
          modified: '0 0 0 3px #d97706, 0 0 0 6px rgba(217, 119, 6, 0.24)',
        };
        return nodes.map(n => {
          const status = compareOverlay.nodeStatus[n.id] ?? 'unchanged';
          const className = [n.className, status !== 'unchanged' ? `compare-node-${status}` : ''].filter(Boolean).join(' ');
          return {
            ...n,
            className: className || undefined,
            zIndex: status !== 'unchanged' ? 20 : n.zIndex,
            domAttributes: { ...n.domAttributes, 'data-compare-status': status } as Node['domAttributes'],
            style: {
              ...n.style,
              opacity: status === 'unchanged' ? 0.45 : status === 'removed' ? 0.78 : 1,
              ...(halos[status] ? { boxShadow: halos[status], borderRadius: radius } : {}),
            },
          };
        });
      }
      const markLogicGaps = (list: Node[], withOutline: boolean): Node[] => {
        if (!logicNodeGaps || diagramMode !== 'flow') return list;
        const radius = iconStyle === 'clean' ? 10 : flowTokens.shape.radius;
        return list.map(n => {
          const gapKind = logicNodeGaps[n.id];
          if (!gapKind) return n;
          const attrVal = gapKind === 'unreachable-step' ? 'unreachable' : gapKind;
          const kindClass = gapKind === 'unreachable-step' ? '' : `logic-gap-${gapKind}`;
          const outlineColor = gapKind === 'missing-branch' ? '#d97706' : '#e11d48';
          return {
            ...n,
            className: [n.className, 'logic-gap-node', kindClass].filter(Boolean).join(' '),
            domAttributes: { ...n.domAttributes, 'data-logic-gap': attrVal } as Node['domAttributes'],
            style: withOutline
              ? { ...n.style, outline: `2px dashed ${outlineColor}`, outlineOffset: 3, borderRadius: radius }
              : n.style,
          };
        });
      };
      if (readabilityHighlight && diagramMode === 'flow') {
        const hotNodes = new Set(readabilityHighlight.nodeIds);
        return markLogicGaps(nodes.map(n => {
          const isHot = hotNodes.has(n.id);
          const className = [n.className, isHot ? 'readability-highlight-node' : ''].filter(Boolean).join(' ');
          return {
            ...n,
            className: className || undefined,
            zIndex: isHot ? 20 : n.zIndex,
            domAttributes: isHot
              ? ({
                  ...n.domAttributes,
                  'data-readability-highlight': 'true',
                } as Node['domAttributes'])
              : n.domAttributes,
            style: {
              ...n.style,
              opacity: isHot ? 1 : 0.35,
              ...(isHot
                ? {
                    boxShadow: '0 0 0 3px #d97706, 0 0 0 6px rgba(217, 119, 6, 0.25)',
                    borderRadius: iconStyle === 'clean' ? 10 : flowTokens.shape.radius,
                    zIndex: 20,
                  }
                : {}),
            },
          };
        }), false);
      }
      if (readbackHighlight && diagramMode === 'flow') {
        const hotNodes = new Set(readbackHighlight.nodeIds);
        return markLogicGaps(nodes.map(n => {
          const isHot = hotNodes.has(n.id);
          const className = [n.className, isHot ? 'readback-highlight-node' : ''].filter(Boolean).join(' ');
          return {
            ...n,
            className: className || undefined,
            zIndex: isHot ? 20 : n.zIndex,
            domAttributes: isHot
              ? ({
                  ...n.domAttributes,
                  'data-readback-highlight': 'true',
                } as Node['domAttributes'])
              : n.domAttributes,
            style: {
              ...n.style,
              opacity: isHot ? 1 : 0.4,
              ...(isHot
                ? {
                    boxShadow: '0 0 0 3px #4f46e5, 0 0 0 6px rgba(79, 70, 229, 0.24)',
                    borderRadius: iconStyle === 'clean' ? 10 : flowTokens.shape.radius,
                    zIndex: 20,
                  }
                : {}),
            },
          };
        }), false);
      }
      if (logicHighlight && diagramMode === 'flow') {
        const hotNodes = new Set(logicHighlight.nodeIds);
        if (nodes.some(n => hotNodes.has(n.id))) {
          const radius = iconStyle === 'clean' ? 10 : flowTokens.shape.radius;
          return markLogicGaps(nodes.map(n => {
            const isHot = hotNodes.has(n.id);
            const className = [n.className, isHot ? 'logic-highlight-node' : ''].filter(Boolean).join(' ');
            return {
              ...n,
              className: className || undefined,
              zIndex: isHot ? 20 : n.zIndex,
              domAttributes: isHot
                ? ({ ...n.domAttributes, 'data-logic-highlight': 'true' } as Node['domAttributes'])
                : n.domAttributes,
              style: {
                ...n.style,
                opacity: isHot ? 1 : 0.4,
                ...(isHot
                  ? {
                      boxShadow: '0 0 0 3px #e11d48, 0 0 0 6px rgba(225, 29, 72, 0.24)',
                      borderRadius: radius,
                      zIndex: 20,
                    }
                  : {}),
              },
            };
          }), false);
        }
      }
      return markLogicGaps(nodes, true);
    }
    return nodes.map(n => {
      const isCurrent = n.id === walkCurrentId;
      const isTrail = walkTrailNodeIds.has(n.id);
      const walkClass = isCurrent
        ? 'walk-through-node-current'
        : isTrail
          ? 'walk-through-node-trail'
          : '';
      const className = [n.className, walkClass].filter(Boolean).join(' ');
      return {
        ...n,
        className: className || undefined,
        zIndex: isCurrent ? 20 : n.zIndex,
        domAttributes: isCurrent
          ? {
              ...n.domAttributes,
              'aria-current': 'step',
              'data-walk-current': 'true',
            } as Node['domAttributes']
          : n.domAttributes,
        style: {
          ...n.style,
          opacity: isCurrent ? 1 : isTrail ? WALK_TRAIL_NODE_OPACITY : 0.15,
          ...(isCurrent ? {
            boxShadow: watcherHalo(flowTokens.walk.highlight),
            borderRadius: 10,
            zIndex: 20,
          } : {}),
        },
      };
    });
  }, [nodes, walkActive, walkCurrentId, walkTrailNodeIds, flowTokens, archWalkActive, currentArchHop, iconStyle, readabilityHighlight, readbackHighlight, logicHighlight, logicNodeGaps, compareActive, compareOverlay, diagramMode]);

  // View-only dimming: everything except the current step fades. Edges on the
  // path the human took are emphasized — the arrived-by edge of the current
  // step is active (indigo, matching the choose buttons), earlier hops keep a
  // softer trail. Never written back to state.
  const displayEdges = useMemo((): ReactFlowEdge[] => {
    if (archWalkActive && currentArchHop) {
      return edges.map(e => {
        if (e.id === currentArchHop.edgeId) {
          return {
            ...e,
            className: 'walk-through-edge-active',
            style: { ...e.style, strokeWidth: 3, stroke: flowTokens.walk.highlight },
            zIndex: 5,
          };
        }
        return {
          ...e,
          style: { ...e.style, opacity: 0.12 },
          labelStyle: { ...e.labelStyle, opacity: 0.12 },
          labelBgStyle: { ...e.labelBgStyle, opacity: 0.12 },
        };
      });
    }
    if (!walkActive) {
      if (compareActive && compareOverlay) {
        const edgeThemes = {
          added: { stroke: '#059669', fill: '#065f46', bg: '#ecfdf5', width: 3, dash: undefined, opacity: 1, z: 10 },
          removed: { stroke: '#dc2626', fill: '#991b1b', bg: '#fef2f2', width: 2.6, dash: '6 4', opacity: 0.9, z: 9 },
          modified: { stroke: '#d97706', fill: '#92400e', bg: '#fef3c7', width: 3, dash: undefined, opacity: 1, z: 10 },
        } as const;
        return edges.map(e => {
          const status = compareOverlay.edgeStatus[e.id] ?? 'unchanged';
          const theme = status !== 'unchanged' ? edgeThemes[status] : null;
          if (!theme) {
            return {
              ...e,
              style: { ...e.style, opacity: 0.28 },
              labelStyle: { ...e.labelStyle, opacity: 0.28 },
              labelBgStyle: { ...e.labelBgStyle, opacity: 0.28 },
            };
          }
          const className = [e.className, `compare-edge-${status}`].filter(Boolean).join(' ');
          return {
            ...e,
            className: className || undefined,
            style: { ...e.style, stroke: theme.stroke, strokeWidth: theme.width, strokeDasharray: theme.dash, opacity: theme.opacity },
            labelStyle: { ...e.labelStyle, fill: theme.fill, fontWeight: 800, opacity: theme.opacity },
            labelBgStyle: { ...e.labelBgStyle, fill: theme.bg, stroke: theme.stroke, strokeWidth: 1.5, opacity: theme.opacity },
            zIndex: theme.z,
          };
        });
      }
      if (readabilityHighlight && diagramMode === 'flow') {
        const hotEdges = new Set(readabilityHighlight.edgeIds);
        return edges.map(e => {
          const isHot = hotEdges.has(e.id);
          const className = [e.className, isHot ? 'readability-highlight-edge' : ''].filter(Boolean).join(' ');
          if (isHot) {
            return {
              ...e,
              className: className || undefined,
              style: { ...e.style, stroke: '#d97706', strokeWidth: 3.2, opacity: 1 },
              labelStyle: { ...e.labelStyle, fill: '#b45309', fontWeight: 800, opacity: 1 },
              labelBgStyle: { ...e.labelBgStyle, fill: '#fef3c7', stroke: '#d97706', strokeWidth: 1.5, opacity: 1 },
              zIndex: 10,
            };
          }
          return {
            ...e,
            style: { ...e.style, opacity: 0.22 },
            labelStyle: { ...e.labelStyle, opacity: 0.22 },
            labelBgStyle: { ...e.labelBgStyle, opacity: 0.22 },
          };
        });
      }
      return edges;
    }
    return edges.map(e => {
      if (e.id === walkActiveEdgeId) {
        return {
          ...e,
          className: 'walk-through-edge-active',
          style: { ...e.style, strokeWidth: 3, stroke: flowTokens.walk.highlight },
          zIndex: 5,
        };
      }
      if (walkTrailEdgeIds.has(e.id)) {
        return {
          ...e,
          className: 'walk-through-edge-trail',
          style: { ...e.style, strokeWidth: 2.4, stroke: flowTokens.walk.trail },
          zIndex: 4,
        };
      }
      return {
        ...e,
        style: { ...e.style, opacity: 0.12 },
        labelStyle: { ...e.labelStyle, opacity: 0.12 },
        labelBgStyle: { ...e.labelBgStyle, opacity: 0.12 },
      };
    });
  }, [edges, walkActive, walkActiveEdgeId, walkTrailEdgeIds, flowTokens, archWalkActive, currentArchHop, readabilityHighlight, compareActive, compareOverlay, diagramMode]);

  // DT-AI-READABLE-08: measure rendered Flow boxes, SVG edge paths, and rendered
  // edge labels from the live DOM (falling back to pure layout geometry in jsdom).
  useEffect(() => {
    if (compareActive) return;
    if (diagramMode !== 'flow' || !parsedDiagram) {
      if (lastReadabilitySigRef.current !== '') {
        lastReadabilitySigRef.current = '';
        setReadabilityReport(null);
      }
      return;
    }

    const publish = (report: FlowReadabilityReport) => {
      const sig = `${report.summary}|${report.problems.map(p => `${p.id}:${p.message}`).join(';')}`;
      if (sig === lastReadabilitySigRef.current) return;
      lastReadabilitySigRef.current = sig;
      setReadabilityReport(report);
      const currentHighlight = useDiagramStore.getState().readabilityHighlight;
      if (currentHighlight && !report.problems.some(p => p.id === currentHighlight.problemId)) {
        setReadabilityHighlight(null);
      }
    };

    const measure = () => {
      if (draggingNodeIds.current.size > 0) return;
      const container = canvasContainerRef.current;
      const rfEl = container?.querySelector('.react-flow') ?? null;
      const rfRect = rfEl?.getBoundingClientRect();
      const vpEl = rfEl?.querySelector<HTMLElement>('.react-flow__viewport') ?? null;
      let vp = getViewport();
      if (vpEl && typeof DOMMatrixReadOnly !== 'undefined') {
        const tf = window.getComputedStyle(vpEl).transform;
        if (tf && tf !== 'none') {
          try {
            const m = new DOMMatrixReadOnly(tf);
            if (Number.isFinite(m.a) && m.a > 0) {
              vp = { x: m.e, y: m.f, zoom: m.a };
            }
          } catch {
            // Fall back to React Flow's getViewport().
          }
        }
      }

      // In jsdom (or before initial paint), fall back to pure layout geometry.
      if (!rfEl || !rfRect || rfRect.width <= 0 || rfRect.height <= 0 || !vp || vp.zoom <= 0) {
        const fallback = buildFlowReadabilitySnapshotFromDiagram(parsedDiagram, iconStyle);
        if (fallback) publish(analyzeFlowReadability(fallback));
        return;
      }

      const toFlowRect = (rect: DOMRect): LayoutBox => ({
        x: (rect.left - rfRect.left - vp.x) / vp.zoom,
        y: (rect.top - rfRect.top - vp.y) / vp.zoom,
        width: rect.width / vp.zoom,
        height: rect.height / vp.zoom,
      });

      const hasOpaqueBackground = (el: Element): boolean => {
        if (el instanceof SVGElement) return false;
        const bg = window.getComputedStyle(el).backgroundColor?.trim().toLowerCase() ?? '';
        if (!bg || bg === 'transparent') return false;
        const rgba = bg.match(/^rgba\([^,]+,[^,]+,[^,]+,\s*([0-9.]+)\s*\)$/);
        if (rgba && Number(rgba[1]) <= 0.05) return false;
        return true;
      };

      const flowNodeMap = new Map<string, FlowNode>();
      for (const node of parsedDiagram.nodes) {
        if (node.type === 'flow') flowNodeMap.set(node.id, node);
      }
      const rfNodeTypeById = new Map(nodes.map(n => [n.id, n.type ?? 'flow']));
      const diamondKinds = new Set(['decision', 'gatewayexclusive', 'gatewayparallel', 'gatewayinclusive']);

      const measuredNodes: FlowReadabilityNodeGeometry[] = [];
      const domNodes = rfEl.querySelectorAll<HTMLElement>('.react-flow__node[data-id]');
      domNodes.forEach(el => {
        const id = el.dataset.id;
        if (!id || id.startsWith('__')) return;
        const flowMeta = flowNodeMap.get(id);
        if (!flowMeta) return;
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        const kind = rfNodeTypeById.get(id) ?? flowMeta.properties.nodeType ?? 'flow';
        const label = (flowMeta.properties.label || flowMeta.name || id).trim() || id;
        measuredNodes.push({
          id,
          label,
          box: toFlowRect(rect),
          shape: diamondKinds.has(kind) ? 'diamond' : 'rect',
        });
      });

      if (measuredNodes.length === 0) {
        const fallback = buildFlowReadabilitySnapshotFromDiagram(parsedDiagram, iconStyle);
        if (fallback) publish(analyzeFlowReadability(fallback));
        return;
      }

      const labelByNodeId = new Map(measuredNodes.map(n => [n.id, n.label]));

      // Collect rendered edge labels keyed by edge ID.
      const labelBoxByEdgeId = new Map<string, { box: LayoutBox; opaqueBg: boolean }>();
      const labelEls = rfEl.querySelectorAll<Element>(
        '.react-flow__edgelabel-renderer [data-edge-id], [data-testid="loop-edge-vertical-label"][data-edge-id]',
      );
      labelEls.forEach(el => {
        const edgeId = el.getAttribute('data-edge-id');
        if (!edgeId) return;
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        labelBoxByEdgeId.set(edgeId, {
          box: toFlowRect(rect),
          opaqueBg: hasOpaqueBackground(el),
        });
      });

      // Collect rendered edge SVG paths and sample points in Flow coordinates.
      const edgeMetaById = new Map(parsedDiagram.edges.map(e => [e.id, e]));
      const measuredEdges: FlowReadabilityEdgeGeometry[] = [];
      const domEdges = rfEl.querySelectorAll<SVGGElement>('g.react-flow__edge[data-id]');
      domEdges.forEach(g => {
        const id = g.getAttribute('data-id');
        if (!id) return;
        const meta = edgeMetaById.get(id);
        if (!meta) return;
        const pathEl = g.querySelector<SVGPathElement>('path.react-flow__edge-path');
        const points: Array<{ x: number; y: number }> = [];
        if (pathEl && typeof pathEl.getTotalLength === 'function') {
          try {
            const totalLen = pathEl.getTotalLength();
            if (Number.isFinite(totalLen) && totalLen > 0) {
              const steps = Math.max(10, Math.min(72, Math.ceil(totalLen / 14)));
              for (let s = 0; s <= steps; s++) {
                const pt = pathEl.getPointAtLength((totalLen * s) / steps);
                points.push({ x: pt.x, y: pt.y });
              }
            }
          } catch {
            // SVG path not laid out yet.
          }
        }
        // Fallback label lookup for default React Flow SVG edge text wrappers.
        let labelInfo = labelBoxByEdgeId.get(id);
        if (!labelInfo) {
          const textWrapper = g.querySelector<Element>('.react-flow__edge-textwrapper');
          if (textWrapper) {
            const rect = textWrapper.getBoundingClientRect();
            if (rect.width > 0 && rect.height > 0) {
              const bgRect = textWrapper.querySelector<SVGElement>('.react-flow__edge-textbg');
              const bgFill = bgRect ? window.getComputedStyle(bgRect).fill : '';
              labelInfo = {
                box: toFlowRect(rect),
                opaqueBg: Boolean(bgRect && bgFill && bgFill !== 'none' && bgFill !== 'transparent'),
              };
            }
          }
        }
        measuredEdges.push({
          id,
          from: meta.from,
          to: meta.to,
          fromLabel: labelByNodeId.get(meta.from) ?? meta.from,
          toLabel: labelByNodeId.get(meta.to) ?? meta.to,
          label: meta.label?.trim() || undefined,
          points,
          labelBox: labelInfo?.box,
          labelOpaqueBg: labelInfo?.opaqueBg,
        });
      });

      publish(analyzeFlowReadability({ nodes: measuredNodes, edges: measuredEdges }));
    };

    const rafId = window.requestAnimationFrame(measure);
    const settleId = window.setTimeout(measure, 120);
    const lateSettleId = window.setTimeout(measure, 320);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(settleId);
      window.clearTimeout(lateSettleId);
    };
  }, [compareActive, diagramMode, parsedDiagram, nodes, edges, iconStyle, getViewport, setReadabilityReport, setReadabilityHighlight]);


  const persistCanvasPositions = useCallback((
    positions: Map<string, { x: number; y: number }>,
    group?: { name: string; x: number; y: number; w: number; h: number },
  ) => {
    if (!parsedDiagram) return;
    const next = applyCanvasPins(dslText, parsedDiagram.nodes, positions, {
      mode: diagramMode === 'flow' ? 'flow' : 'architecture',
      mermaidFlow: isMermaidFlow(dslText),
      group,
    });
    if (next === dslText) return;
    setDslText(next);
    try {
      setParsedDiagram(parseDiagram(next));
    } catch (err) {
      console.error('Pin parse error:', err);
    }
  }, [parsedDiagram, dslText, diagramMode, setDslText, setParsedDiagram]);

  // Drag-follow for group containers: when a `__group_*` node moves, apply
  // the same delta to its member nodes in the same change batch so the
  // dashed rectangle and the components inside it travel together.
  const handleNodesChange = useCallback(
    (changes: Parameters<typeof onNodesChange>[0]) => {
      // Alignment guides: a single dragged node snaps to other nodes'
      // edges/centers; the guide lines render via ViewportPortal below.
      if (
        changes.length === 1 &&
        changes[0].type === 'position' &&
        changes[0].position &&
        changes[0].dragging &&
        !changes[0].id.startsWith('__')
      ) {
        const c = changes[0];
        const guides = getHelperLines(c.id, c.position!, nodes);
        if (guides.snapX !== undefined) c.position!.x = guides.snapX;
        if (guides.snapY !== undefined) c.position!.y = guides.snapY;
        setHelperLines(guides);
      } else {
        setHelperLines(prev => (prev.horizontal !== undefined || prev.vertical !== undefined ? {} : prev));
      }

      const extra: typeof changes = [];
      for (const c of changes) {
        if (
          c.type === 'position' &&
          c.position &&
          typeof c.id === 'string' &&
          c.id.startsWith('__group_')
        ) {
          const groupNode = nodes.find(n => n.id === c.id);
          if (!groupNode) continue;
          const memberIds = (groupNode.data as { memberIds?: string[] })?.memberIds;
          if (!memberIds || memberIds.length === 0) continue;

          const dx = c.position.x - groupNode.position.x;
          const dy = c.position.y - groupNode.position.y;
          if (dx === 0 && dy === 0) continue;

          for (const mid of memberIds) {
            const m = nodes.find(n => n.id === mid);
            if (!m) continue;
            extra.push({
              type: 'position',
              id: mid,
              position: { x: m.position.x + dx, y: m.position.y + dy },
              dragging: c.dragging,
            });
          }
        }
      }

      const applied = extra.length > 0 ? [...changes, ...extra] : changes;
      for (const c of applied) {
        if (c.type === 'position' && typeof c.id === 'string') {
          if (c.dragging) draggingNodeIds.current.add(c.id);
          else draggingNodeIds.current.delete(c.id);
        }
      }

      onNodesChange(applied);

      const ended = applied.filter(isEndedDragChange);
      if (ended.length === 0 || !parsedDiagram) return;

      const positions = new Map<string, { x: number; y: number }>();
      for (const n of nodes) positions.set(n.id, n.position);
      for (const c of applied) {
        if (c.type === 'position' && c.position && typeof c.id === 'string') {
          positions.set(c.id, c.position);
        }
      }

      if (diagramMode === 'flow') {
        const dragged = new Map<string, { x: number; y: number }>();
        for (const c of ended) {
          if (!c.id.startsWith('__') && c.position) dragged.set(c.id, c.position);
        }
        if (dragged.size > 0) persistCanvasPositions(dragged);
        return;
      }

      const groupChange = ended.find(c => c.id.startsWith('__group_'));
      let group: { name: string; x: number; y: number; w: number; h: number } | undefined;
      if (groupChange?.position) {
        const gid = groupChange.id.slice('__group_'.length);
        const groupMeta = parsedDiagram.groups?.find(g => g.id === gid);
        const rf = nodes.find(n => n.id === groupChange.id);
        if (groupMeta) {
          const w = Number((rf?.data as { width?: number })?.width) || 200;
          const h = Number((rf?.data as { height?: number })?.height) || 120;
          group = { name: groupMeta.name, x: groupChange.position.x, y: groupChange.position.y, w, h };
        }
      }
      persistCanvasPositions(positions, group);
    },
    [nodes, onNodesChange, parsedDiagram, diagramMode, persistCanvasPositions],
  );

  // Rebuild RF nodes from the parsed source — but not while a drag is in
  // flight, and not on unrelated re-renders. `routedNodes` is a new array
  // every time its memo recomputes, which used to snap dragged nodes back
  // before pin writeback could run.
  const compareSyncKey = compareOverlay
    ? `${compareOverlay.summaryHeadline}:${compareOverlay.overlayDiagram.nodes.map(n => n.id).join(',')}:${compareOverlay.overlayDiagram.edges.map(e => `${e.id}:${e.from}:${e.to}:${e.label ?? ''}`).join(',')}`
    : '';
  const layoutSyncKey = `${diagramMode}\0${dslText}\0${c4Level}\0${drillParent ?? ''}\0${layoutDirection}\0${iconStyle}\0${hideRepeatedPrefixesOnCanvas ? '1' : '0'}\0${compareSyncKey}`;
  const lastRestoreNonce = useRef(historyRestoreNonce);
  useEffect(() => {
    const isRestore = historyRestoreNonce !== lastRestoreNonce.current;
    lastRestoreNonce.current = historyRestoreNonce;
    if (draggingNodeIds.current.size > 0) return;
    if (routedNodes.length > 0) {
      setNodes(routedNodes);
      setEdges(initialEdges);
      return;
    }
    // DT-157: undo/redo can restore a valid empty board (e.g. undo past the
    // first typed edit). The guard above keeps the last graph across parse
    // failures and transient empty parses, so the clear for a restore —
    // where parsedDiagram already holds the restored board — is explicit.
    if (isRestore && parsedDiagram && parsedDiagram.nodes.length === 0) {
      setNodes([]);
      setEdges([]);
    }
    // routedNodes / initialEdges are produced in the same render as this key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layoutSyncKey, historyRestoreNonce, setNodes, setEdges]);

  // Reset the C4 level filter and drill-down whenever a new diagram is loaded.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setC4Level('all');
      setDrillParent(null);
      setDrillParentName('');
    }, 0);
    return () => window.clearTimeout(timer);
  }, [parsedDiagram]);

  // Double-click a flow node to flip its input/output direction. Useful for
  // "return" paths in an LR diagram where the default left→right flow would
  // double back across the canvas and overlap the incoming edge.
  // The toggle is written back to the DSL (source of truth) and re-parsed.
  // For Mermaid-format flowcharts the toggle rides along as a `%% reverse <id>`
  // comment so it survives the Mermaid→native transpilation round-trip.
  const commitRename = useCallback((nodeId: string, nextName: string) => {
    if (!parsedDiagram) return;
    const meta = parsedDiagram.nodes.find(n => n.id === nodeId);
    if (!meta) return;
    const next = renameNodeInSource(dslText, meta, nextName);
    setRenameDraft(null);
    if (next === dslText) return;
    setDslText(next);
    const result = applyBoardSource(next, diagramMode === 'flow' ? 'flow' : 'architecture');
    if (result.ok) {
      setError(null);
      if (result.kind === 'diagram') setParsedDiagram(result.parsed);
    } else {
      setError(result.error);
    }
  }, [parsedDiagram, dslText, diagramMode, setDslText, setParsedDiagram, setError, setSelectedNode]);

  const onNodeDoubleClick = useCallback((_e: unknown, node: Node) => {
    if (compareActive) return;
    if (diagramMode !== 'flow' && parsedDiagram) {
      const meta = parsedDiagram.nodes.find(n => n.id === node.id);
      if (meta && meta.type !== 'annotation') {
        setRenameDraft(visibleNodeLabel(meta));
        setSelectedNode(node.id);
        return;
      }
    }
    if (diagramMode !== 'flow' || !parsedDiagram) return;
    const clicked = parsedDiagram.nodes.find(n => n.id === node.id);
    if (!clicked || clicked.type !== 'flow') return;

    const next = !clicked.properties.reversed;
    // Prefer the Mermaid-aware setter so a Mermaid-format flowchart doesn't
    // have its reverse flag swallowed by the transpiler. Fall back to the
    // native setter if the input is mixed/ambiguous.
    const updated = setReverseMermaidDSL(dslText, clicked.name, next) ??
                    setReverseDSL(dslText, clicked.name, next);
    if (!updated) return;
    setDslText(updated);
    try {
      setParsedDiagram(parseDiagram(updated));
    } catch (err) {
      console.error('Reverse toggle parse error:', err);
    }
  }, [compareActive, diagramMode, parsedDiagram, dslText, setDslText, setParsedDiagram, setSelectedNode]);

  // Click a parent node to drill into its children at the next C4 level.
  // No-op when there are no children with parent = clicked node id.
  const onNodeClick = useCallback((_e: unknown, node: Node) => {
    if (diagramMode === 'flow' || !parsedDiagram) return;
    const clicked = parsedDiagram.nodes.find(n => n.id === node.id);
    if (!clicked) return;
    if (clicked.type !== 'service' && clicked.type !== 'cloud' && clicked.type !== 'class') return;

    // Find the level of the clicked node's children (all expected at the same next level).
    const children = parsedDiagram.nodes.filter(n => {
      if (n.type !== 'service' && n.type !== 'cloud' && n.type !== 'class') return false;
      return (n as ServiceNodeType | CloudNodeType | ClassNodeType).properties?.parent === clicked.id;
    });
    if (children.length === 0) return; // leaf — no drill possible

    // Determine target level: prefer the children's declared level; otherwise next from clicked.
    let target: C4Level | null = null;
    for (const c of children) {
      const lvl = (c as ServiceNodeType | CloudNodeType | ClassNodeType).properties?.level;
      if (lvl) { target = lvl; break; }
    }
    if (!target) {
      const clickedLvl = (clicked as ServiceNodeType | CloudNodeType | ClassNodeType).properties?.level;
      if (clickedLvl) target = nextC4Level(clickedLvl);
    }
    if (!target) return;

    setC4Level(target);
    setDrillParent(clicked.id);
    setDrillParentName(clicked.name);
  }, [parsedDiagram, diagramMode]);

  // Switching the C4 level via the pill bar exits drill-down.
  const handleLevelChange = useCallback((lvl: C4Level | 'all') => {
    setC4Level(lvl);
    setDrillParent(null);
    setDrillParentName('');
  }, []);

  // Track zoom level changes
  const handleMoveEnd = useCallback((_event: unknown, viewport: Viewport) => {
    const zoomPercent = Math.round(viewport.zoom * 100);
    setZoomLevel(zoomPercent);
  }, [setZoomLevel]);

  // Update zoom level on initial load
  useEffect(() => {
    const timer = setTimeout(() => {
      const zoom = Math.round(getZoom() * 100);
      setZoomLevel(zoom);
    }, 100);
    return () => clearTimeout(timer);
  }, [getZoom, setZoomLevel]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'F2') return;
      const { selectedNodeId: selectedId, parsedDiagram: diagram } = useDiagramStore.getState();
      if (!selectedId || !diagram) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      const meta = diagram.nodes.find(n => n.id === selectedId);
      if (!meta || meta.type === 'annotation') return;
      event.preventDefault();
      setRenameDraft(visibleNodeLabel(meta));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Handle node selection for copy/paste
  const onSelectionChange = useCallback(({ nodes: selectedNodes }: { nodes: Node[] }) => {
    if (selectedNodes.length === 1) {
      setSelectedNode(selectedNodes[0].id);
    } else {
      setSelectedNode(null);
    }
  }, [setSelectedNode]);

  // Drag-to-connect: dragging from one node's handle to another writes the
  // connection back into the DSL (the source of truth) and re-parses.
  const onConnect = useCallback((conn: Connection) => {
    if (!parsedDiagram || !conn.source || !conn.target) return;
    if (conn.source === conn.target) return;
    if (conn.source.startsWith('__') || conn.target.startsWith('__')) return; // lanes/groups
    const src = parsedDiagram.nodes.find(n => n.id === conn.source);
    const tgt = parsedDiagram.nodes.find(n => n.id === conn.target);
    if (!src || !tgt) return;
    // Annotation nodes are sticky notes — they don't accept or emit connections.
    if (src.type === 'annotation' || tgt.type === 'annotation') return;

    const sourceNode = nodes.find(n => n.id === conn.source);
    const targetNode = nodes.find(n => n.id === conn.target);
    const sides = diagramMode === 'flow' && sourceNode && targetNode
      ? sidesForConnection(conn.sourceHandle, conn.targetHandle, sourceNode, targetNode)
      : undefined;
    const next = addConnectionDSL(
      dslText,
      diagramMode === 'flow' ? 'flow' : 'architecture',
      src.name,
      tgt.name,
      sides,
    );
    if (!next) return; // duplicate or source block not found
    setDslText(next);
    try {
      setParsedDiagram(parseDiagram(next));
    } catch (err) {
      console.error('Connect parse error:', err);
    }
  }, [parsedDiagram, dslText, diagramMode, nodes, setDslText, setParsedDiagram]);

  // Drag an edge end onto another handle. Flow stores the grabbed sides on the
  // existing arrow line so the attachment survives the reparse.
  const onReconnect = useCallback((oldEdge: ReactFlowEdge, conn: Connection) => {
    if (diagramMode !== 'flow' || !parsedDiagram || !conn.source || !conn.target) return;
    if (conn.source === conn.target) return;
    if (conn.source.startsWith('__') || conn.target.startsWith('__')) return;
    const existing = parsedDiagram.edges.find(e => e.id === oldEdge.id);
    const oldFrom = parsedDiagram.nodes.find(n => n.id === existing?.from);
    const oldTo = parsedDiagram.nodes.find(n => n.id === existing?.to);
    const src = parsedDiagram.nodes.find(n => n.id === conn.source);
    const tgt = parsedDiagram.nodes.find(n => n.id === conn.target);
    if (!existing || !oldFrom || !oldTo || !src || !tgt) return;
    if (src.type === 'annotation' || tgt.type === 'annotation') return;
    const sourceNode = nodes.find(n => n.id === conn.source);
    const targetNode = nodes.find(n => n.id === conn.target);
    if (!sourceNode || !targetNode) return;
    const sides = sidesForConnection(conn.sourceHandle, conn.targetHandle, sourceNode, targetNode);
    const next = updateFlowEdgeDSL(dslText, oldFrom.name, oldTo.name, {
      fromName: src.name,
      toName: tgt.name,
      sourceSide: sides.sourceSide,
      targetSide: sides.targetSide,
    });
    if (!next) return;
    setDslText(next);
    try {
      setParsedDiagram(parseDiagram(next));
    } catch (err) {
      console.error('Reconnect parse error:', err);
    }
  }, [diagramMode, parsedDiagram, dslText, nodes, setDslText, setParsedDiagram]);

  const onNodeDragStart = useCallback((_e: unknown, node: Node) => {
    draggingNodeIds.current.add(node.id);
  }, []);

  // Backup persist for the rare case the change-stream misses dragging:false.
  // handleNodesChange is the primary writeback and no-ops if pins already match.
  const onNodeDragStop = useCallback((_e: unknown, node: Node) => {
    draggingNodeIds.current.delete(node.id);
    if (!parsedDiagram) return;
    const positions = new Map<string, { x: number; y: number }>();
    for (const n of nodes) positions.set(n.id, n.position);
    positions.set(node.id, node.position);

    if (node.id.startsWith('__group_')) {
      const gid = node.id.slice('__group_'.length);
      const group = parsedDiagram.groups?.find(g => g.id === gid);
      if (!group) return;
      const w = Number((node.data as { width?: number }).width) || 200;
      const h = Number((node.data as { height?: number }).height) || 120;
      persistCanvasPositions(positions, { name: group.name, x: node.position.x, y: node.position.y, w, h });
      return;
    }

    const meta = parsedDiagram.nodes.find(n => n.id === node.id);
    if (!meta || meta.type === 'annotation') return;
    if (diagramMode === 'flow') {
      persistCanvasPositions(new Map([[node.id, node.position]]));
      return;
    }
    persistCanvasPositions(positions);
  }, [parsedDiagram, diagramMode, nodes, persistCanvasPositions]);

  // An unpinned Card flow hugs the diagram. A pinned Card board (the sample
  // poster) keeps the authored frame.
  const fittedCardInner = useMemo(() => {
    if (!cardFrame || parsedDiagram?.pins || (parsedDiagram?.lanes?.length ?? 0) > 0) return null;
    const graph = initialNodes.filter(node => node.type !== 'annotation' && node.type !== 'swimlane');
    if (graph.length === 0) return null;
    return measureCardInner(graph);
  }, [cardFrame, parsedDiagram, initialNodes]);
  const cardFrameWidth = fittedCardInner
    ? fittedCardInner.width + CARD_FRAME.padding * 2
    : CARD_POSTER.width;
  const cardFrameHeight = fittedCardInner
    ? fittedCardInner.height + CARD_FRAME.padding * 2
    : CARD_POSTER.height;

  if (!parsedDiagram) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-canvas-white">
        <div className="text-center text-slate-400">
          <div className="text-4xl mb-4">📊</div>
          <div className="text-lg">Start typing in the editor — your diagram draws itself</div>
        </div>
      </div>
    );
  }

  return (
    <LayoutDirectionContext.Provider value={layoutDirection}>
    <div
      ref={canvasContainerRef}
      className={cardFrame
        ? 'relative overflow-hidden'
        : 'w-full h-full overflow-hidden bg-white relative'}
      data-canvas-target="primary"
      data-repeated-prefix-hidden={hideRepeatedPrefixesOnCanvas ? 'true' : 'false'}
      data-testid={focusedWalk && walkActive ? 'focused-walk' : undefined}
      data-icon-style={iconStyleOnCanvas ? iconStyle : undefined}
      data-card-frame={cardFrame ? '' : undefined}
      style={cardFrame
        ? {
            width: cardFrameWidth,
            height: cardFrameHeight,
            boxSizing: 'border-box',
            background: CARD_FRAME.mat,
            padding: CARD_FRAME.padding,
            borderRadius: CARD_FRAME.frameRadius,
          }
        : iconStyleOnCanvas && iconStyle === 'blueprint' ? { background: flowTokens.pane } : undefined}
    >
      {renameDraft !== null && selectedNodeId && (
        <div className="absolute top-4 left-1/2 z-20 -translate-x-1/2 rounded-lg border border-indigo-200 bg-white px-3 py-2 shadow-md">
          <input
            autoFocus
            aria-label="Rename node"
            data-testid="canvas-rename-input"
            value={renameDraft}
            onChange={e => setRenameDraft(e.target.value)}
            onBlur={() => commitRename(selectedNodeId, renameDraft)}
            onKeyDown={e => {
              if (e.key === 'Enter') commitRename(selectedNodeId, (e.target as HTMLInputElement).value);
              if (e.key === 'Escape') setRenameDraft(null);
            }}
            className="w-56 rounded-md border border-slate-200 px-2 py-1 text-sm focus:border-indigo-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          />
        </div>
      )}
      <StepNumberContext.Provider value={stepNumbers}>
      <ReactFlow
        style={cardFrame
          ? {
              background: CARD_FRAME.panel,
              borderRadius: CARD_FRAME.panelRadius,
              ...(fittedCardInner ? { width: fittedCardInner.width, height: fittedCardInner.height } : {}),
            }
          : iconStyleOnCanvas && iconStyle === 'blueprint' ? { background: flowTokens.pane } : undefined}
        nodes={displayNodes}
        edges={displayEdges}
        // DT-AI-14 / DT-SAVE-01 / DT-COMPARE-14: walk-through, shared view,
        // and Compare overlay are read-only — no dragging, connecting or selection.
        nodesDraggable={!walkActive && !isReadOnlyShared && !compareActive}
        nodesConnectable={!walkActive && !isReadOnlyShared && !compareActive}
        elementsSelectable={!walkActive && !isReadOnlyShared && !compareActive}
        onNodesChange={handleNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onReconnect={diagramMode === 'flow' ? onReconnect : undefined}
        onMoveEnd={handleMoveEnd}
        onSelectionChange={onSelectionChange}
        onNodeClick={onNodeClick}
        onPaneClick={() => {
          const state = useDiagramStore.getState();
          if (state.readabilityHighlight) {
            setReadabilityHighlight(null);
          }
          if (state.readbackHighlight) {
            setReadbackHighlight(null);
          }
          if (state.logicHighlight) {
            setLogicHighlight(null);
          }
        }}
        onNodeDoubleClick={onNodeDoubleClick}
        onNodeDragStart={onNodeDragStart}
        onNodeDragStop={onNodeDragStop}
        nodeTypes={nodeTypes}
        edgeTypes={flowEdgeTypes}
        snapToGrid
        snapGrid={[10, 10]}
        nodeDragThreshold={0}
        connectionRadius={28}
        connectionLineStyle={{ stroke: '#6366f1', strokeWidth: 2, strokeDasharray: '6 4' }}
        panActivationKeyCode={null}
        fitViewOptions={{ padding: 0.2 }}
        onInit={instance => {
          if (cardFrame) instance.setViewport({ x: 0, y: 0, zoom: 1 });
          else instance.fitView({ padding: 0.2 });
        }}
        proOptions={cardFrame ? { hideAttribution: true } : undefined}
        defaultViewport={cardFrame ? { x: 0, y: 0, zoom: 1 } : { x: 0, y: 0, zoom: 0.8 }}
        attributionPosition="bottom-left"
        minZoom={0.1}
        maxZoom={4}
      >
        {iconStyleOnCanvas && flowTokens.grid ? (
          <Background color={flowTokens.grid.color} gap={flowTokens.grid.gap} variant={BackgroundVariant.Lines} />
        ) : cardFrame ? null : (
          <Background color="#CBD5E1" gap={25} variant={BackgroundVariant.Dots} />
        )}
        {(helperLines.horizontal !== undefined || helperLines.vertical !== undefined) && (
          <ViewportPortal>
            {helperLines.vertical !== undefined && (
              <div
                style={{
                  position: 'absolute',
                  left: helperLines.vertical,
                  top: -50000,
                  width: 1,
                  height: 100000,
                  background: '#f43f5e',
                  pointerEvents: 'none',
                  zIndex: 1000,
                }}
              />
            )}
            {helperLines.horizontal !== undefined && (
              <div
                style={{
                  position: 'absolute',
                  top: helperLines.horizontal,
                  left: -50000,
                  height: 1,
                  width: 100000,
                  background: '#f43f5e',
                  pointerEvents: 'none',
                  zIndex: 1000,
                }}
              />
            )}
          </ViewportPortal>
        )}
        {playbackMarkerNode && (() => {
          const w = (playbackMarkerNode.measured?.width ?? Number(playbackMarkerNode.style?.width)) || 180;
          const x = playbackMarkerNode.position.x + w / 2;
          const y = playbackMarkerNode.position.y - 16;
          return (
            <ViewportPortal>
              <div
                data-testid="flow-playback-marker"
                data-step-node-id={walkCurrentId ?? undefined}
                data-step-index={walkIndex}
                data-playing={walkPlaying ? 'true' : 'false'}
                data-decision-pause={walkPausedAtDecision ? 'true' : undefined}
                data-reduced-motion={reducedMotion ? 'true' : 'false'}
                aria-hidden="true"
                className={`flow-playback-marker walk-export-hide flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold text-white shadow-md ring-2 ring-white ${
                  walkPausedAtDecision ? 'bg-amber-600' : 'bg-indigo-600'
                }`}
                style={{ transform: `translate(${x}px, ${y}px) translate(-50%, -50%)` }}
              >
                <span className="inline-block h-1.5 w-1.5 rounded-full bg-white" />
                <span>{walkPausedAtDecision ? `Step ${walkIndex + 1} · Choose` : `Step ${walkIndex + 1}`}</span>
              </div>
            </ViewportPortal>
          );
        })()}
        <Controls className="bg-white border border-slate-200 rounded shadow-md" />
        {walkActive && currentWalkStep && (
          <WalkThroughOverlay
            step={walkIndex + 1}
            total={walkSteps.length}
            label={walkCaption}
            role={walkRole}
            note={walkNote}
            arrivedBy={walkArrivedBy}
            paths={walkPaths}
            choices={walkChoices}
            pausedAtDecision={walkPausedAtDecision}
            onChoose={index => {
              const choice = walkChoices?.[index];
              if (choice && choice.index >= 0) {
                chooseWalkBranch(choice.index, walkPausedAtDecision || walkPlaying);
              }
            }}
            pathText={walkCopyPathText}
            captionText={walkCaptionOverride ?? undefined}
            captionFontFamily={walkCaptionOverride ? saturdayCaptionFontFamily() : undefined}
            playing={walkPlaying}
            onTogglePlay={() => {
              if (walkPlaying) {
                setWalkPlaying(false);
                return;
              }
              const next = resolvePlaybackAdvance(parsedDiagram, walkSteps, walkIndex, walkFollowingBranch);
              if (next.action === 'pause-decision') {
                setWalkPausedAtDecision(true);
              } else if (next.action === 'stop') {
                enterPlayback();
              } else {
                setWalkPlaying(true);
              }
            }}
            onPrev={() => {
              if (walkPlaying) setWalkPlaying(false);
              popWalkThroughStep();
            }}
            onNext={() => {
              if (walkPlaying) setWalkPlaying(false);
              if (walkPausedAtDecision) setWalkPausedAtDecision(false);
              pushWalkThroughStep(Math.min(walkSteps.length - 1, walkIndex + 1));
            }}
            onExit={exitWalkThrough}
            onExportStep={exportCurrentStep}
            onExportWalk={() => exportWalkMp4()}
            focused={focusedWalk}
            sourceOpen={walkSourceOpen}
            onToggleSource={focusedWalk ? onToggleWalkSource : undefined}
          />
        )}
        {archWalkActive && currentArchHop && (
          <WalkThroughOverlay
            step={archIndex + 1}
            total={archHops.length}
            label={archCaption}
            captionText={archCaption}
            pathText={archCopyPathText}
            onPrev={popWalkThroughStep}
            onNext={() => pushWalkThroughStep(Math.min(archHops.length - 1, archIndex + 1))}
            onExit={exitWalkThrough}
          />
        )}
        <Panel position="bottom-left" className="walk-export-hide !m-4 !ml-16">
          <div className="bg-white/95 backdrop-blur-md rounded-lg shadow-md border border-slate-200 p-2">
            <ZoomControls />
          </div>
        </Panel>
        {!focusedWalk && <MiniMap
          className="hidden sm:block bg-white border border-slate-200 rounded shadow-md"
          nodeColor={(node) => {
            switch (node.type) {
              case 'service':
                return '#A855F7';
              case 'database':
                return '#EC4899';
              case 'queue':
                return '#10B981';
              case 'cloud':
                return '#FB923C';
              case 'class':
                return '#0F766E';
              case 'data':
              case 'document':
              case 'manualinput':
                return '#3B82F6';
              case 'terminator':
                return '#64748B';
              case 'start':
              case 'eventstart':
                return '#10B981';
              case 'end':
              case 'eventend':
                return '#EF4444';
              case 'decision':
              case 'gatewayexclusive':
              case 'gatewayparallel':
              case 'gatewayinclusive':
                return '#F59E0B';
              case 'eventtimer':
              case 'eventmessage':
                return '#10B981';
              case 'swimlane':
                return 'transparent';
              default:
                return '#8B5CF6';
            }
          }}
          maskColor="rgba(15, 23, 42, 0.08)"
        />}
      </ReactFlow>
      </StepNumberContext.Provider>

      {/* DT-AI-20 / DT-AI-21 — path-highlight markers keyed to walk-path
          edge and trail-node ids. Visible emphasis is on the canvas elements
          themselves; these zero-size keyed markers make active/trail edges
          and trail nodes addressable. Present only while walk-through is on. */}
      {walkActive && (
        <svg aria-hidden className="pointer-events-none absolute left-0 top-0 h-0 w-0 overflow-hidden">
          {walkActiveEdgeId && (
            <g data-testid="walk-through-edge-active" data-edge-id={walkActiveEdgeId} />
          )}
          {Array.from(walkTrailEdgeIds).map(id => (
            <g key={id} data-testid="walk-through-edge-trail" data-edge-id={id} />
          ))}
          {Array.from(walkTrailNodeIds).map(id => (
            <g key={id} data-testid="walk-through-node-trail" data-node-id={id} />
          ))}
        </svg>
      )}
      {archWalkActive && currentArchHop && (
        <svg aria-hidden className="pointer-events-none absolute left-0 top-0 h-0 w-0 overflow-hidden">
          <g data-testid="walk-through-edge-active" data-edge-id={currentArchHop.edgeId} />
          <g data-testid="walk-through-node-current" data-node-id={currentArchHop.from} />
          <g data-testid="walk-through-node-current" data-node-id={currentArchHop.to} />
        </svg>
      )}

      {/* Shape library palette */}
      {!isReadOnlyShared && !focusedWalk && !compareActive && <ShapeLibrary />}

      {/* C4 Level Switcher (architecture mode, only when levels are present) */}
      {diagramMode !== 'flow' && (
        <C4LevelSwitcher
          current={c4Level}
          available={availableC4Levels}
          onChange={handleLevelChange}
        />
      )}

      {/* Color-coded role legend at the top of the canvas. Mirrors the
          chip strip from the Diagram Kit reference — process / service /
          data / decision. Architecture mode only. Hidden on Card boards
          (DT-STYLE-02): the poster is self-labelled and the pills would
          cover its titles. */}
      {diagramMode !== 'flow' && !archWalkActive && <ColorLegend />}
      {diagramMode === 'flow' && !compareActive && !walkActive && iconStyle !== 'card' && <FlowStyleLegend />}
      {compareActive && compareOverlay && (
        <div
          data-testid="compare-canvas-legend"
          role="status"
          aria-live="polite"
          className="pointer-events-none absolute left-1/2 top-3 z-20 flex -translate-x-1/2 flex-wrap items-center gap-2 rounded-full border border-slate-200 bg-white/95 px-3 py-1.5 text-xs shadow-md backdrop-blur-sm"
        >
          <span className="font-semibold text-slate-800">Compare overlay</span>
          <span className="rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-800">
            + Added
          </span>
          <span className="rounded-full border border-red-300 bg-red-50 px-2 py-0.5 font-semibold text-red-800">
            − Removed
          </span>
          <span className="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 font-semibold text-amber-900">
            ~ Modified
          </span>
          <span className="font-medium text-slate-600">{compareOverlay.summaryHeadline}</span>
        </div>
      )}

      {/* Drill-down breadcrumb (architecture mode, only when drilled in) */}
      {diagramMode !== 'flow' && drillParent && (
        <div className="absolute top-16 right-4 z-10 bg-white/95 backdrop-blur-md rounded-lg shadow-md border border-slate-200 px-3 py-2 flex items-center gap-2">
          <button
            onClick={() => { setDrillParent(null); setDrillParentName(''); setC4Level('all'); }}
            className="text-xs font-semibold text-slate-500 hover:text-slate-900 transition-colors"
            title="Exit drill-down"
          >
            ← All
          </button>
          <span className="text-slate-300">/</span>
          <span className="text-xs font-semibold text-slate-900">{drillParentName}</span>
        </div>
      )}
    </div>
    </LayoutDirectionContext.Provider>
  );
}

export function DiagramCanvas(props: DiagramCanvasProps = {}) {
  return (
    <ReactFlowProvider>
      <DiagramCanvasInternal {...props} />
    </ReactFlowProvider>
  );
}
