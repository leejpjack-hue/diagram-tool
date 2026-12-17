export type C4Level = 'context' | 'container' | 'component' | 'code';

export interface ServiceNodeData {
  label: string;
  type?: 'api' | 'microservice' | 'lambda';
  tech?: string;
  port?: number;
  replicas?: number;
  level?: C4Level;
  parent?: string;
  color?: string; // accent color for presentation-style cards
  icon?: string; // emoji icon for presentation-style cards
}

export interface DatabaseNodeData {
  label: string;
  type?: 'postgresql' | 'mongodb' | 'mysql' | 'redis';
  data?: string[];
  color?: string; // accent color override
}

export interface QueueNodeData {
  label: string;
  type?: 'kafka' | 'rabbitmq' | 'sqs';
  topic?: string;
  color?: string; // accent color override
  icon?: string; // short code/emoji shown in the chip
}

export interface FlowNodeData {
  label: string;
  system?: string;
  duration?: string;
  assignee?: string;
  nodeType?:
    | 'process' | 'decision' | 'subprocess' | 'external'
    | 'data' | 'document' | 'manualinput' | 'terminator'
    | 'gatewayexclusive' | 'gatewayparallel' | 'gatewayinclusive'
    | 'eventstart' | 'eventend' | 'eventtimer' | 'eventmessage'
    | 'subprocesscollapsed' | 'subprocessexpanded'
    | 'columnhead' | 'caption' | 'divider' | 'calls' | 'meter' | 'takeaway' | 'citation' | 'plan';
  isStart?: boolean;
  isEnd?: boolean;
  lane?: string;
  color?: string; // accent override for the shape
  reversed?: boolean; // flip target/source handles — set by double-click or `reverse: true`
  /** DT-AI-03: display-only role chip (human | model | tool | check); unknown values never reach here. */
  role?: 'human' | 'model' | 'tool' | 'check';
  /** DT-STYLE-02 Card infographic fields — only the Card style paints them. */
  calls?: number;
  filled?: number;
  dot?: number;
  value?: string;
  fill?: number;
  tone?: 'good' | 'bad';
  plan?: string;
  /** DT-AI-LAYOUT-02: read-only computed box hint from flow auto-layout (never written to DSL). */
  layoutBox?: {
    width: number;
    height: number;
    innerTextWidth?: number;
  };
}

export interface CloudNodeData {
  label: string;
  provider?: 'aws' | 'azure' | 'gcp' | 'k8s';
  kind?: string;
  tech?: string;
  region?: string;
  level?: C4Level;
  parent?: string;
  color?: string; // accent color override
  icon?: string; // short code/emoji shown in the chip
}

export interface ClassNodeData {
  label: string;
  stereotype?: string;
  attributes?: string[];
  methods?: string[];
  level?: C4Level;
  parent?: string;
  color?: string; // accent color override
}
