// Diagram Types

export type DiagramMode = 'architecture' | 'flow' | 'sequence' | 'c4' | 'gantt';

// C4 hierarchical levels — applies to architecture-mode nodes.
// Nodes without an explicit level are visible at every level.
export type C4Level = 'context' | 'container' | 'component' | 'code';

export interface ServiceNode {
  type: 'service';
  id: string;
  name: string;
  properties: {
    type?: 'api' | 'microservice' | 'lambda';
    tech?: string;
    port?: number;
    replicas?: number;
    level?: C4Level;
    parent?: string;
    color?: string; // accent color for presentation-style cards
    icon?: string; // emoji icon for presentation-style cards
  };
  connections: string[];
}

export interface DatabaseNode {
  type: 'database';
  id: string;
  name: string;
  properties: {
    type?: 'postgresql' | 'mongodb' | 'mysql' | 'redis';
    data?: string[];
    color?: string; // accent color override
  };
}

export interface QueueNode {
  type: 'queue';
  id: string;
  name: string;
  properties: {
    type?: 'kafka' | 'rabbitmq' | 'sqs';
    topic?: string;
    color?: string; // accent color override
    icon?: string; // short code/emoji shown in the chip
  };
}

/**
 * DT-AI-03: display-only role tag for AI-workflow flow nodes. Declared via
 * `role: human | model | tool | check` in the DSL. Purely decorative — the
 * role chip never executes tools or calls models. Unknown values are ignored
 * at parse time (no crash, no chip).
 */
export type FlowNodeRole = 'human' | 'model' | 'tool' | 'check';

export type FlowNodeKind =
  | 'process'
  | 'decision'
  | 'subprocess'
  | 'external'
  | 'data'
  | 'document'
  | 'manualinput'
  | 'terminator'
  // BPMN gateways
  | 'gatewayexclusive'
  | 'gatewayparallel'
  | 'gatewayinclusive'
  // BPMN events
  | 'eventstart'
  | 'eventend'
  | 'eventtimer'
  | 'eventmessage'
  // BPMN subprocess (collapsed = drillable; expanded = inline)
  | 'subprocesscollapsed'
  | 'subprocessexpanded'
  // DT-STYLE-02: Card-style infographic parts an AI-drawn flow can declare.
  // Other styles render them as the plain process box; Card paints each one.
  | 'columnhead'
  | 'caption'
  | 'divider'
  | 'calls'
  | 'meter'
  | 'takeaway'
  | 'citation'
  | 'plan';

export interface FlowNode {
  type: 'flow';
  id: string;
  name: string;
  properties: {
    label?: string;
    system?: string;
    duration?: string;
    assignee?: string;
    nodeType?: FlowNodeKind;
    lane?: string; // resolved lane id (set during parsing)
    color?: string; // accent override for the shape
    /**
     * Flip the input/output handles — useful in LR layouts where a "return"
     * path would otherwise double back and overlap the incoming edge. Set
     * via `reverse: true` in the DSL or by double-clicking the node.
     */
    reversed?: boolean;
    /**
     * DT-AI-03: display-only role tag (human | model | tool | check), shown
     * as a static chip on the node. Unknown values are ignored at parse time.
     */
    role?: FlowNodeRole;
    /**
     * DT-AI-15: short "why/with-what" note for a typed step, declared as
     * `note: "..."` in the DSL. Never drawn on the node face; shown on a
     * second line in the Walk through caption and round-tripped by Copy as
     * steps as `Label — note`.
     */
    note?: string;
    /**
     * DT-STYLE-02 Card infographic fields. Only the Card style paints them;
     * every other style renders the node as its plain process box.
     * calls/filled/dot: a row of small squares (LLM calls).
     * value/fill: a thin meter bar with a right-aligned value.
     * tone: good|bad for a takeaway line's circled icon.
     * plan: comma list of circle states (filled | dashed | open).
     */
    calls?: number;
    filled?: number;
    dot?: number;
    value?: string;
    fill?: number;
    tone?: 'good' | 'bad';
    plan?: string;
  };
  isStart?: boolean;
  isEnd?: boolean;
}

export type CloudProvider = 'aws' | 'azure' | 'gcp' | 'k8s';

export interface CloudNode {
  type: 'cloud';
  id: string;
  name: string;
  properties: {
    provider?: CloudProvider;
    kind?: string; // e.g. 'lambda', 'rds', 'vm', 'pod'
    tech?: string;
    region?: string;
    level?: C4Level;
    parent?: string;
    color?: string; // accent color override
    icon?: string; // short code/emoji shown in the chip
  };
  connections: string[];
}

// UML class node: title bar, attributes, methods.
export interface ClassNode {
  type: 'class';
  id: string;
  name: string;
  properties: {
    stereotype?: string; // e.g. <<interface>>, <<abstract>>
    attributes?: string[];
    methods?: string[];
    level?: C4Level;
    parent?: string;
    color?: string; // accent color override
  };
  connections: string[];
}

// Annotation node — sticky-note callout that floats over the canvas to call
// out a risk, a decision, or a piece of extra context. It carries no edges and
// isn't part of the autolayout graph; users position it with x:/y: in the DSL
// or by dragging on the canvas.
export interface AnnotationNode {
  type: 'annotation';
  id: string;
  name: string; // short label shown in the property panel / a11y
  properties: {
    text: string; // body of the sticky note
    color?: string; // accent colour override (defaults to amber)
    x?: number; // optional initial x position (overrides autolayout)
    y?: number;
  };
}

export type DiagramNode = ServiceNode | DatabaseNode | QueueNode | CloudNode | ClassNode | FlowNode | AnnotationNode;

// Swimlane: a horizontal band that visually groups flow nodes by actor/role.
export interface Lane {
  id: string;
  name: string;
  contains: string[]; // flow node ids
  color?: string;
}

export interface Edge {
  id: string;
  from: string;
  to: string;
  label?: string;
  color?: string;
  sourceSide?: ConnectionSide;
  targetSide?: ConnectionSide;
  /** DT-ARCH-02. Optional request-path number. Omitted when unset. May repeat. */
  step?: number;
}

export type ConnectionSide = 'top' | 'right' | 'bottom' | 'left';

export interface Group {
  id: string;
  name: string;
  contains: string[];
  label?: string; // optional display label; defaults to `name`
  color?: string; // optional dashed-border color; defaults to slate
  // Pinned geometry from `at:`/`size:` — when present the container is drawn
  // at these coords instead of being computed from member positions.
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}

// Connecting-line style for architecture/flow edges.
//   curved      = smooth bezier  (React Flow 'default')
//   orthogonal  = rounded 90°    (React Flow 'smoothstep')
//   step        = sharp 90°      (React Flow 'step')
//   straight    = straight line  (React Flow 'straight')
export type EdgeStyle = 'curved' | 'orthogonal' | 'step' | 'straight';

// Layout flow direction: 'TB' (top → bottom, default) or 'LR' (left → right).
// Set in DSL with `direction: vertical | horizontal` (or the aliases tb / lr).
export type LayoutDirection = 'TB' | 'LR';

export interface ParsedDiagram {
  mode: DiagramMode;
  title: string;
  nodes: DiagramNode[];
  edges: Edge[];
  groups: Group[];
  lanes?: Lane[];
  startNode?: string;
  endNode?: string;
  direction?: LayoutDirection;
  edgeStyle?: EdgeStyle;
  // Pinned node positions from `at: x, y`, keyed by node id. Honoured by the
  // renderer in place of auto-layout for those nodes.
  pins?: Record<string, { x: number; y: number }>;
}

// Clipboard types for copy/paste
export interface ClipboardNode {
  id: string;
  type: string;
  name: string;
  properties: Record<string, unknown>;
}
