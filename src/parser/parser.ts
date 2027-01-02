import { Lexer, TokenType } from './lexer';
import type { Token } from './lexer';
import type { DiagramNode, Edge, Group, Lane, ParsedDiagram, DiagramMode, FlowNode, CloudProvider, C4Level, ClassNode, AnnotationNode, LayoutDirection, EdgeStyle, ConnectionSide, FlowNodeRole } from '../store/types';
import { isMermaidFlow, mermaidFlowToDSL } from './mermaidFlow';
import { isSafeCssHexColor } from '../utils/importSanitizer';

const BLOCKED_PIN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export class Parser {
  private tokens: Token[];
  private pos: number = 0;
  private nodes: DiagramNode[] = [];
  private edges: Edge[] = [];
  private groups: Group[] = [];
  private lanes: Lane[] = [];
  private title: string = 'Untitled Diagram';
  private mode: DiagramMode = 'architecture';
  private direction: LayoutDirection = 'TB';
  private edgeStyle: EdgeStyle | undefined; // undefined until the DSL declares `edges:`
  private startNode: string | undefined;
  private endNode: string | undefined;
  private flowNodes: Map<string, FlowNode> = new Map();
  // Pinned node positions from `at: x, y` blocks, keyed by node id.
  private pins: Record<string, { x: number; y: number }> = Object.create(null);

  private setPin(id: string, x: number, y: number): void {
    if (!id || BLOCKED_PIN_KEYS.has(id)) return;
    this.pins[id] = { x, y };
  }

  private safeColor(raw: unknown): string | undefined {
    const value = String(raw ?? '').trim();
    return isSafeCssHexColor(value) ? value : undefined;
  }

  // Read `N , N` or `N N` (used by `at:` and `size:`). Returns null on NaN.
  private readNumberPair(): { a: number; b: number } | null {
    const xs = this.advance();
    const a = Number(xs.value);
    if (this.peek().type === TokenType.COMMA) this.advance();
    const ys = this.advance();
    const b = Number(ys.value);
    if (Number.isNaN(a) || Number.isNaN(b)) return null;
    return { a, b };
  }

  constructor(text: string) {
    const lexer = new Lexer(text);
    this.tokens = lexer.tokenize();
  }

  private peek(): Token {
    return this.tokens[this.pos] ?? this.tokens[this.tokens.length - 1];
  }

  private advance(): Token {
    return this.tokens[this.pos++] ?? this.tokens[this.tokens.length - 1];
  }

  private expect(type: TokenType): Token {
    const token = this.advance();
    if (token.type !== type) {
      const hint =
        type === TokenType.RBRACE
          ? 'Add "}" to close the open block.'
          : type === TokenType.LBRACE
            ? 'Add "{" to open the block (for example, node Step { label: "Step" }).'
            : type === TokenType.COLON
              ? 'Add ":" after the property name (for example, label: "Step").'
              : `Add ${type} to complete the statement.`;
      throw new Error(
        token.type === TokenType.EOF
          ? `Unexpected end of input (expected ${type}) at line ${token.line}. ${hint}`
          : `Expected ${type} but got ${token.type} at line ${token.line}, column ${token.column}. ${hint}`
      );
    }
    return token;
  }

  // Accept a name in a definition position (after `service`, `lane`, `class`, etc.).
  // A user-defined name may collide with a reserved keyword like `System` or `Cloud`,
  // so allow either token type. A quoted string is a multi-word name (`"Chat app"`).
  private expectName(): Token {
    const token = this.advance();
    if (
      token.type !== TokenType.IDENTIFIER &&
      token.type !== TokenType.KEYWORD &&
      token.type !== TokenType.STRING
    ) {
      throw new Error(
        token.type === TokenType.EOF
          ? `Unexpected end of input (expected name) at line ${token.line}. Add a name before "{".`
          : `Expected name but got ${token.type} at line ${token.line}, column ${token.column}. Add a name before "{".`
      );
    }
    return token;
  }

  private skipNewlines(): void {
    while (this.peek().type === TokenType.NEWLINE) {
      this.advance();
    }
  }

  private parseConnectionSide(value: string | number): ConnectionSide | undefined {
    const side = String(value).toLowerCase();
    if (side === 'top' || side === 'right' || side === 'bottom' || side === 'left') return side;
    return undefined;
  }

  private peekAt(offset: number): Token {
    return this.tokens[this.pos + offset] ?? this.tokens[this.tokens.length - 1];
  }

  private isNameToken(token: Token): boolean {
    return token.type === TokenType.IDENTIFIER || token.type === TokenType.KEYWORD;
  }

  // A quoted multi-word name (`"Chat app"`) is an architecture endpoint too.
  private isArchitectureEndpoint(token: Token): boolean {
    return this.isNameToken(token) || token.type === TokenType.STRING;
  }

  private looksLikeArchitectureArrow(): boolean {
    let offset = 1;
    while (this.peekAt(offset).type === TokenType.NEWLINE) offset += 1;
    return this.peekAt(offset).type === TokenType.ARROW;
  }

  // `Client -> CDN` or `Client -> CDN { label: "REST" }` — same edge as `edge`.
  private parseArchitectureArrowLine(): void {
    const fromName = String(this.expectName().value);
    this.skipNewlines();
    if (this.peek().type !== TokenType.ARROW) {
      throw new Error(
        `Expected -> after ${fromName} at line ${this.peek().line}, column ${this.peek().column}`,
      );
    }
    this.advance();
    this.skipNewlines();
    if (!this.isArchitectureEndpoint(this.peek())) {
      throw new Error(
        `Architecture edge is missing a target after -> at line ${this.peek().line}, column ${this.peek().column}. Use connects: or A -> B.`,
      );
    }
    const toName = String(this.expectName().value);
    this.upsertArchitectureEdge(fromName, toName, this.readOptionalArchitectureEdgeSettings());
  }

  private parseStepNumber(value: string | number): number | undefined {
    const step = typeof value === 'number' ? value : Number(String(value).trim());
    if (!Number.isInteger(step) || step < 1) return undefined;
    return step;
  }

  private readOptionalArchitectureEdgeSettings(): {
    label?: string;
    color?: string;
    sourceSide?: ConnectionSide;
    targetSide?: ConnectionSide;
    step?: number;
  } {
    const settings: {
      label?: string;
      color?: string;
      sourceSide?: ConnectionSide;
      targetSide?: ConnectionSide;
      step?: number;
    } = {};
    if (this.peek().type !== TokenType.LBRACE) return settings;

    this.advance();
    this.skipNewlines();
    while (this.peek().type !== TokenType.RBRACE && this.peek().type !== TokenType.EOF) {
      this.skipNewlines();
      if (this.peek().type === TokenType.RBRACE) break;
      const keyTok = this.peek();
      if (keyTok.type === TokenType.KEYWORD || keyTok.type === TokenType.IDENTIFIER) {
        this.advance();
        this.expect(TokenType.COLON);
        const v = this.advance();
        const key = String(keyTok.value).toLowerCase();
        if (key === 'label') settings.label = String(v.value);
        else if (key === 'color' || key === 'colour') {
          const color = this.safeColor(v.value);
          if (color) settings.color = color;
        }
        else if (key === 'from' || key === 'source' || key === 'sourceside' || key === 'sourceport') {
          settings.sourceSide = this.parseConnectionSide(v.value);
        } else if (key === 'to' || key === 'target' || key === 'targetside' || key === 'targetport') {
          settings.targetSide = this.parseConnectionSide(v.value);
        } else if (key === 'step') {
          const step = this.parseStepNumber(v.value);
          if (step !== undefined) settings.step = step;
        }
      } else {
        this.advance();
      }
    }
    if (this.peek().type === TokenType.RBRACE) this.advance();
    return settings;
  }

  private upsertArchitectureEdge(
    fromName: string,
    toName: string,
    settings: {
      label?: string;
      color?: string;
      sourceSide?: ConnectionSide;
      targetSide?: ConnectionSide;
      step?: number;
    } = {},
  ): void {
    const fromId = fromName.toLowerCase().replace(/[^a-z0-9]/g, '_');
    const toId = toName.toLowerCase().replace(/[^a-z0-9]/g, '_');
    const existing = this.edges.find(e => e.from === fromId && e.to === toId);
    if (existing) {
      if (settings.label !== undefined) existing.label = settings.label;
      if (settings.color !== undefined) existing.color = settings.color;
      if (settings.sourceSide !== undefined) existing.sourceSide = settings.sourceSide;
      if (settings.targetSide !== undefined) existing.targetSide = settings.targetSide;
      if (settings.step !== undefined) existing.step = settings.step;
      return;
    }
    this.edges.push({
      id: `${fromId}_to_${toId}_${this.edges.length}`,
      from: fromId,
      to: toId,
      label: settings.label,
      color: settings.color,
      sourceSide: settings.sourceSide,
      targetSide: settings.targetSide,
      ...(settings.step !== undefined ? { step: settings.step } : {}),
    });
  }

  parse(): ParsedDiagram {
    this.skipNewlines();

    while (this.peek().type !== TokenType.EOF) {
      const token = this.peek();

      if (token.type === TokenType.KEYWORD) {
        if (this.looksLikeArchitectureArrow()) {
          if (this.mode === 'architecture') {
            this.parseArchitectureArrowLine();
            this.skipNewlines();
            continue;
          }
          if (this.mode === 'flow') {
            this.parseFlowConnection();
            this.skipNewlines();
            continue;
          }
        }
        switch ((token.value as string).toLowerCase()) {
          case 'diagram':
            this.parseDiagramDeclaration();
            break;
          case 'title':
            this.parseTitle();
            break;
          case 'direction':
            this.parseDirection();
            break;
          case 'edges':
            this.parseEdgeStyle();
            break;
          case 'service':
            this.parseService();
            break;
          case 'database':
            this.parseDatabase();
            break;
          case 'queue':
            this.parseQueue();
            break;
          case 'cloud':
            this.parseCloud();
            break;
          case 'class':
            this.parseClass();
            break;
          case 'note':
            this.parseAnnotation();
            break;
          case 'edge':
            this.parseArchitectureEdge();
            break;
          case 'group':
            this.parseGroup();
            break;
          case 'lane':
            this.parseLane();
            break;
          case 'start':
            this.parseFlowStart();
            break;
          case 'end':
            this.parseFlowEnd();
            break;
          case 'node':
            this.parseFlowNodeMetadata();
            break;
          default:
            // A reserved word used as a node name (`Cloud -> Gateway`) is an
            // architecture arrow, not a new `cloud` declaration.
            if (this.mode === 'architecture' && this.looksLikeArchitectureArrow()) {
              this.parseArchitectureArrowLine();
            } else if (this.mode === 'flow') {
              this.parseFlowConnection();
            } else {
              this.advance();
            }
        }
      } else if (this.mode === 'architecture' && this.isArchitectureEndpoint(token) && this.looksLikeArchitectureArrow()) {
        // Bare `Client -> CDN` — do not silently drop architecture edges.
        this.parseArchitectureArrowLine();
      } else if (this.mode === 'flow' && token.type === TokenType.IDENTIFIER) {
        // Flow mode: parse connections like "A -> B -> C"
        this.parseFlowConnection();
      } else if (this.mode === 'flow' && token.type === TokenType.ARROW) {
        throw new Error(
          `Unexpected -> at line ${token.line}, column ${token.column}. Flow connections must start with a step name before -> (for example, Start -> NextStep).`,
        );
      } else if (this.mode === 'flow' && token.type === TokenType.RBRACE) {
        throw new Error(
          `Unexpected "}" at line ${token.line}, column ${token.column} with no matching "{". Remove "}" or add "node StepName {" above it.`,
        );
      } else if (this.mode === 'architecture' && token.type === TokenType.ARROW) {
        throw new Error(
          `Unexpected -> at line ${token.line}, column ${token.column}. Architecture edges use connects: or A -> B.`,
        );
      } else {
        this.advance();
      }

      this.skipNewlines();
    }

    // Mark decision nodes in flow mode
    if (this.mode === 'flow') {
      this.identifyDecisionNodes();
      this.assignLaneMembership();
    }

    // Convert flowNodes map to array if in flow mode. Annotations live on
    // `this.nodes` (alongside the architecture kinds) regardless of mode, so
    // merge them in here — otherwise `note "..." { ... }` blocks would be
    // silently dropped from flow diagrams.
    const allNodes = this.mode === 'flow'
      ? [
          ...Array.from(this.flowNodes.values()),
          ...this.nodes.filter(n => n.type === 'annotation'),
        ]
      : this.nodes;

    return {
      mode: this.mode,
      title: this.title,
      nodes: allNodes,
      edges: this.edges,
      groups: this.groups,
      lanes: this.lanes.length > 0 ? this.lanes : undefined,
      startNode: this.startNode,
      endNode: this.endNode,
      direction: this.direction,
      edgeStyle: this.edgeStyle,
      pins: Object.keys(this.pins).length > 0 ? this.pins : undefined,
    };
  }

  // Parse `edges: curved | orthogonal | step | straight` (aliases:
  // bezier→curved, smoothstep→orthogonal, line→straight).
  // Anything unrecognised falls back to curved.
  private parseEdgeStyle(): void {
    this.advance(); // consume 'edges'
    this.expect(TokenType.COLON);
    const valueToken = this.advance();
    if (
      valueToken.type !== TokenType.IDENTIFIER &&
      valueToken.type !== TokenType.STRING &&
      valueToken.type !== TokenType.KEYWORD
    ) {
      return;
    }
    const raw = String(valueToken.value).toLowerCase().replace(/[\s_-]/g, '');
    if (raw === 'orthogonal' || raw === 'smoothstep' || raw === 'rounded') {
      this.edgeStyle = 'orthogonal';
    } else if (raw === 'step' || raw === 'sharp' || raw === '90' || raw === 'rightangle') {
      this.edgeStyle = 'step';
    } else if (raw === 'straight' || raw === 'line' || raw === 'direct') {
      this.edgeStyle = 'straight';
    } else {
      this.edgeStyle = 'curved';
    }
  }

  // Map each lane's `contains` ids onto the corresponding flow node's lane property.
  private assignLaneMembership(): void {
    this.lanes.forEach(lane => {
      lane.contains.forEach(nodeId => {
        const node = this.flowNodes.get(nodeId);
        if (node) {
          node.properties = node.properties || {};
          node.properties.lane = lane.id;
        }
      });
    });
  }

  private identifyDecisionNodes(): void {
    // Find nodes that have outgoing edges with labels (conditional paths)
    const nodesWithLabeledEdges = new Set<string>();
    
    this.edges.forEach(edge => {
      if (edge.label && edge.label.trim().length > 0) {
        nodesWithLabeledEdges.add(edge.from);
      }
    });
    
    // Mark these nodes as decision nodes — but DON'T overwrite an explicit
    // nodeType that the user already declared (e.g. `type: gatewayexclusive`).
    nodesWithLabeledEdges.forEach(nodeId => {
      const node = this.flowNodes.get(nodeId);
      if (node) {
        node.properties = node.properties || {};
        if (!node.properties.nodeType) {
          node.properties.nodeType = 'decision';
        }
      }
    });
  }

  private parseDiagramDeclaration(): void {
    const declLine = this.peek().line;
    this.advance(); // consume 'diagram'
    this.expect(TokenType.COLON);
    const modeToken = this.peek();
    if (modeToken.type === TokenType.NEWLINE || modeToken.type === TokenType.EOF) {
      throw new Error(
        `Missing diagram mode after "diagram:" at line ${declLine}. Use "diagram: flow", "diagram: architecture", or "diagram: gantt".`,
      );
    }
    this.advance();
    if (modeToken.type === TokenType.IDENTIFIER || modeToken.type === TokenType.STRING || modeToken.type === TokenType.KEYWORD) {
      const rawMode = String(modeToken.value).trim().toLowerCase();
      if (rawMode !== 'architecture' && rawMode !== 'flow' && rawMode !== 'gantt' && rawMode !== 'sequence') {
        throw new Error(
          `Unknown diagram mode "${modeToken.value}" at line ${modeToken.line}. Use "diagram: flow", "diagram: architecture", or "diagram: gantt".`,
        );
      }
      this.mode = rawMode as DiagramMode;
    } else {
      throw new Error(
        `Invalid diagram mode at line ${modeToken.line}. Use "diagram: flow", "diagram: architecture", or "diagram: gantt".`,
      );
    }
  }

  // Parse `direction: vertical | horizontal | tb | lr | top-bottom | left-right`.
  // Unknown values fall back to TB so a typo can't break rendering.
  private parseDirection(): void {
    this.advance(); // consume 'direction'
    this.expect(TokenType.COLON);
    const valueToken = this.advance();
    if (valueToken.type !== TokenType.IDENTIFIER && valueToken.type !== TokenType.STRING && valueToken.type !== TokenType.KEYWORD) {
      return;
    }
    const raw = String(valueToken.value).toLowerCase().replace(/[\s_-]/g, '');
    if (raw === 'horizontal' || raw === 'lr' || raw === 'leftright' || raw === 'lefttoright') {
      this.direction = 'LR';
    } else {
      this.direction = 'TB';
    }
  }

  private parseTitle(): void {
    this.advance(); // consume 'title'
    this.expect(TokenType.COLON);
    
    // Read all tokens until newline to get full title
    const titleParts: string[] = [];
    while (this.peek().type !== TokenType.NEWLINE && this.peek().type !== TokenType.EOF) {
      const token = this.advance();
      // Accept identifiers, strings, and keywords (for words like "diagram" in titles)
      if (token.type === TokenType.IDENTIFIER || 
          token.type === TokenType.STRING || 
          token.type === TokenType.KEYWORD) {
        titleParts.push(token.value as string);
      }
    }
    this.title = titleParts.join(' ') || 'Untitled Diagram';
  }

  private parseService(): void {
    this.advance(); // consume 'service'
    const nameToken = this.expectName();
    const name = nameToken.value as string;
    const id = name.toLowerCase().replace(/[^a-z0-9]/g, '_');

    const node: DiagramNode = {
      type: 'service',
      id,
      name,
      properties: {},
      connections: [],
    };

    this.expect(TokenType.LBRACE);
    this.skipNewlines();

    while (this.peek().type !== TokenType.RBRACE && this.peek().type !== TokenType.EOF) {
      this.skipNewlines();
      if (this.peek().type === TokenType.RBRACE) break;

      const propToken = this.peek();
      if (propToken.type === TokenType.KEYWORD) {
        this.advance(); // consume property keyword
        this.expect(TokenType.COLON);
        
        switch ((propToken.value as string).toLowerCase()) {
          case 'type': {
            const typeToken = this.advance();
            node.properties.type = typeToken.value as 'api' | 'microservice' | 'lambda';
            break;
          }
          case 'tech': {
            const techToken = this.advance();
            node.properties.tech = techToken.value as string;
            break;
          }
          case 'port': {
            const portToken = this.advance();
            node.properties.port = portToken.value as number;
            break;
          }
          case 'replicas': {
            const replicasToken = this.advance();
            node.properties.replicas = replicasToken.value as number;
            break;
          }
          case 'level': {
            const v = this.advance();
            node.properties.level = (v.value as string).toLowerCase() as C4Level;
            break;
          }
          case 'parent': {
            const v = this.advance();
            node.properties.parent = (v.value as string).toLowerCase().replace(/[^a-z0-9]/g, '_');
            break;
          }
          case 'color': {
            const v = this.advance();
            const color = this.safeColor(v.value);
            if (color) node.properties.color = color;
            break;
          }
          case 'at': {
            const p = this.readNumberPair();
            if (p) this.setPin(id, p.a, p.b);
            break;
          }
          case 'icon': {
            const v = this.advance();
            node.properties.icon = String(v.value);
            break;
          }
          case 'connects': {
            // Don't consume token - parseConnectionList will read identifiers
            const connections = this.parseConnectionList();
            node.connections = connections;
            // Create edges
            connections.forEach((target) => {
              const targetId = target.toLowerCase().replace(/[^a-z0-9]/g, '_');
              this.edges.push({
                id: `${id}_to_${targetId}`,
                from: id,
                to: targetId,
              });
            });
            break;
          }
        }
      } else {
        this.advance();
      }
    }

    this.expect(TokenType.RBRACE);
    this.nodes.push(node);
  }

  private parseDatabase(): void {
    this.advance(); // consume 'database'
    const nameToken = this.expectName();
    const name = nameToken.value as string;
    const id = name.toLowerCase().replace(/[^a-z0-9]/g, '_');

    const node: DiagramNode = {
      type: 'database',
      id,
      name,
      properties: {},
    };

    this.expect(TokenType.LBRACE);
    this.skipNewlines();

    while (this.peek().type !== TokenType.RBRACE && this.peek().type !== TokenType.EOF) {
      this.skipNewlines();
      if (this.peek().type === TokenType.RBRACE) break;

      const propToken = this.peek();
      if (propToken.type === TokenType.KEYWORD) {
        this.advance();
        this.expect(TokenType.COLON);

        const key = (propToken.value as string).toLowerCase();
        if (key === 'connects') {
          // parseConnectionList reads its own identifiers — no value token here
          this.parseConnectionList().forEach((target) => {
            const targetId = target.toLowerCase().replace(/[^a-z0-9]/g, '_');
            this.edges.push({ id: `${id}_to_${targetId}`, from: id, to: targetId });
          });
          continue;
        }
        if (key === 'at') {
          const p = this.readNumberPair();
          if (p) this.setPin(id, p.a, p.b);
          continue;
        }

        const valueToken = this.advance();

        switch (key) {
          case 'type':
            node.properties.type = valueToken.value as 'postgresql' | 'mongodb' | 'mysql' | 'redis';
            break;
          case 'data':
            if (valueToken.type === TokenType.STRING) {
              node.properties.data = (valueToken.value as string).split(',').map(s => s.trim());
            }
            break;
          case 'color': {
            const color = this.safeColor(valueToken.value);
            if (color) node.properties.color = color;
            break;
          }
        }
      } else {
        this.advance();
      }
    }

    this.expect(TokenType.RBRACE);
    this.nodes.push(node);
  }

  private parseQueue(): void {
    this.advance(); // consume 'queue'
    const nameToken = this.expectName();
    const name = nameToken.value as string;
    const id = name.toLowerCase().replace(/[^a-z0-9]/g, '_');

    const node: DiagramNode = {
      type: 'queue',
      id,
      name,
      properties: {},
    };

    this.expect(TokenType.LBRACE);
    this.skipNewlines();

    while (this.peek().type !== TokenType.RBRACE && this.peek().type !== TokenType.EOF) {
      this.skipNewlines();
      if (this.peek().type === TokenType.RBRACE) break;

      const propToken = this.peek();
      if (propToken.type === TokenType.KEYWORD) {
        this.advance();
        this.expect(TokenType.COLON);

        const key = (propToken.value as string).toLowerCase();
        if (key === 'connects') {
          // parseConnectionList reads its own identifiers — no value token here
          this.parseConnectionList().forEach((target) => {
            const targetId = target.toLowerCase().replace(/[^a-z0-9]/g, '_');
            this.edges.push({ id: `${id}_to_${targetId}`, from: id, to: targetId });
          });
          continue;
        }
        if (key === 'at') {
          const p = this.readNumberPair();
          if (p) this.setPin(id, p.a, p.b);
          continue;
        }

        const valueToken = this.advance();

        switch (key) {
          case 'type':
            node.properties.type = valueToken.value as 'kafka' | 'rabbitmq' | 'sqs';
            break;
          case 'topic':
            node.properties.topic = valueToken.value as string;
            break;
          case 'color': {
            const color = this.safeColor(valueToken.value);
            if (color) node.properties.color = color;
            break;
          }
          case 'icon':
            node.properties.icon = String(valueToken.value);
            break;
        }
      } else {
        this.advance();
      }
    }

    this.expect(TokenType.RBRACE);
    this.nodes.push(node);
  }

  private parseCloud(): void {
    this.advance(); // consume 'cloud'
    const nameToken = this.expectName();
    const name = nameToken.value as string;
    const id = name.toLowerCase().replace(/[^a-z0-9]/g, '_');

    const node: DiagramNode = {
      type: 'cloud',
      id,
      name,
      properties: {},
      connections: [],
    };

    this.expect(TokenType.LBRACE);
    this.skipNewlines();

    while (this.peek().type !== TokenType.RBRACE && this.peek().type !== TokenType.EOF) {
      this.skipNewlines();
      if (this.peek().type === TokenType.RBRACE) break;

      const propToken = this.peek();
      if (propToken.type === TokenType.KEYWORD) {
        this.advance();
        this.expect(TokenType.COLON);

        switch ((propToken.value as string).toLowerCase()) {
          case 'provider': {
            const v = this.advance();
            node.properties.provider = (v.value as string).toLowerCase() as CloudProvider;
            break;
          }
          case 'kind': {
            const v = this.advance();
            node.properties.kind = (v.value as string).toLowerCase();
            break;
          }
          case 'tech': {
            const v = this.advance();
            node.properties.tech = v.value as string;
            break;
          }
          case 'region': {
            const v = this.advance();
            node.properties.region = v.value as string;
            break;
          }
          case 'level': {
            const v = this.advance();
            node.properties.level = (v.value as string).toLowerCase() as C4Level;
            break;
          }
          case 'parent': {
            const v = this.advance();
            node.properties.parent = (v.value as string).toLowerCase().replace(/[^a-z0-9]/g, '_');
            break;
          }
          case 'color': {
            const v = this.advance();
            const color = this.safeColor(v.value);
            if (color) node.properties.color = color;
            break;
          }
          case 'at': {
            const p = this.readNumberPair();
            if (p) this.setPin(id, p.a, p.b);
            break;
          }
          case 'icon': {
            const v = this.advance();
            node.properties.icon = String(v.value);
            break;
          }
          case 'connects': {
            const connections = this.parseConnectionList();
            node.connections = connections;
            connections.forEach((target) => {
              const targetId = target.toLowerCase().replace(/[^a-z0-9]/g, '_');
              this.edges.push({
                id: `${id}_to_${targetId}`,
                from: id,
                to: targetId,
              });
            });
            break;
          }
          default:
            this.advance();
        }
      } else {
        this.advance();
      }
    }

    this.expect(TokenType.RBRACE);
    this.nodes.push(node);
  }

  private parseClass(): void {
    this.advance(); // consume 'class'
    const nameToken = this.expectName();
    const name = nameToken.value as string;
    const id = name.toLowerCase().replace(/[^a-z0-9]/g, '_');

    const node: ClassNode = {
      type: 'class',
      id,
      name,
      properties: {},
      connections: [],
    };

    this.expect(TokenType.LBRACE);
    this.skipNewlines();

    while (this.peek().type !== TokenType.RBRACE && this.peek().type !== TokenType.EOF) {
      this.skipNewlines();
      if (this.peek().type === TokenType.RBRACE) break;

      const propToken = this.peek();
      if (propToken.type === TokenType.KEYWORD) {
        this.advance();
        this.expect(TokenType.COLON);

        switch ((propToken.value as string).toLowerCase()) {
          case 'stereotype': {
            // Read rest-of-line as stereotype text.
            const parts: string[] = [];
            while (
              this.peek().type !== TokenType.NEWLINE &&
              this.peek().type !== TokenType.RBRACE &&
              this.peek().type !== TokenType.EOF
            ) {
              const t = this.advance();
              if (
                t.type === TokenType.IDENTIFIER ||
                t.type === TokenType.STRING ||
                t.type === TokenType.KEYWORD
              ) {
                parts.push(String(t.value));
              }
            }
            node.properties.stereotype = parts.join(' ').trim();
            break;
          }
          case 'attributes': {
            // attributes: name:string, age:int
            // Comma-separated entries. Tokens between commas are joined.
            const items = this.readCommaSeparatedLine();
            node.properties.attributes = items;
            break;
          }
          case 'methods': {
            const items = this.readCommaSeparatedLine();
            node.properties.methods = items;
            break;
          }
          case 'level': {
            const v = this.advance();
            node.properties.level = (v.value as string).toLowerCase() as C4Level;
            break;
          }
          case 'parent': {
            const v = this.advance();
            node.properties.parent = (v.value as string).toLowerCase().replace(/[^a-z0-9]/g, '_');
            break;
          }
          case 'color': {
            const v = this.advance();
            const color = this.safeColor(v.value);
            if (color) node.properties.color = color;
            break;
          }
          case 'at': {
            const p = this.readNumberPair();
            if (p) this.setPin(id, p.a, p.b);
            break;
          }
          case 'connects': {
            const connections = this.parseConnectionList();
            node.connections = connections;
            connections.forEach((target) => {
              const targetId = target.toLowerCase().replace(/[^a-z0-9]/g, '_');
              this.edges.push({
                id: `${id}_to_${targetId}`,
                from: id,
                to: targetId,
              });
            });
            break;
          }
          default:
            this.advance();
        }
      } else {
        this.advance();
      }
    }

    this.expect(TokenType.RBRACE);
    this.nodes.push(node);
  }

  // Parse `note "text body" { color: #fbbf24, at: 240, 560 }` — an
  // annotation sticky note. Accepts either a quoted body or a single-line
  // identifier-based body for backwards compatibility.
  private parseAnnotation(): void {
    this.advance(); // consume 'note'

    let text = '';
    // Body is the next non-empty token: either a STRING (preferred) or a
    // single bare identifier / keyword if the user forgot to quote.
    const body = this.peek();
    if (body.type === TokenType.STRING) {
      text = String(this.advance().value);
    } else if (body.type === TokenType.IDENTIFIER || body.type === TokenType.KEYWORD) {
      text = String(this.advance().value);
      // keep reading bare tokens until we hit `{` so unquoted bodies work too
      while (
        this.peek().type !== TokenType.LBRACE &&
        this.peek().type !== TokenType.NEWLINE &&
        this.peek().type !== TokenType.EOF
      ) {
        text += ' ' + String(this.advance().value);
      }
      text = text.trim();
    } else if (body.type === TokenType.LBRACE) {
      // anonymous note — body supplied by the property block, not the header
    }

    // Anchor id off the body text so re-typing a note reuses the same id
    const idBase = (text || 'note').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'note';
    let id = idBase;
    let suffix = 1;
    while (this.nodes.some(n => n.id === id)) {
      id = `${idBase}_${suffix++}`;
    }

    const annotation: AnnotationNode = {
      type: 'annotation',
      id,
      name: idBase,
      properties: { text },
    };

    // Optional `{ ... }` block with color / position overrides.
    if (this.peek().type === TokenType.LBRACE) {
      this.expect(TokenType.LBRACE);
      this.skipNewlines();
      while (this.peek().type !== TokenType.RBRACE && this.peek().type !== TokenType.EOF) {
        this.skipNewlines();
        if (this.peek().type === TokenType.RBRACE) break;

        const propToken = this.peek();
        if (propToken.type === TokenType.KEYWORD) {
          this.advance();
          this.expect(TokenType.COLON);
          const key = String(propToken.value).toLowerCase();
          if (key === 'color') {
            const v = this.advance();
            const color = this.safeColor(v.value);
            if (color) annotation.properties.color = color;
          } else if (key === 'at') {
            // at: 240, 560   or   at: 240 560
            const xs = this.advance();
            const x = Number(xs.value);
            if (this.peek().type === TokenType.COMMA) { this.advance(); }
            const ys = this.advance();
            const y = Number(ys.value);
            if (!Number.isNaN(x)) annotation.properties.x = x;
            if (!Number.isNaN(y)) annotation.properties.y = y;
          } else if (key === 'text') {
            const v = this.advance();
            annotation.properties.text = String(v.value);
          } else {
            this.advance();
          }
        } else {
          this.advance();
        }
      }
      this.expect(TokenType.RBRACE);
    }

    this.nodes.push(annotation);
  }

  // Parse `edge Client -> CDN { label: "REST" color: "#2563eb" from: right to: left }`
  // — a labelled/configured connection between two already-declared architecture
  // nodes. Re-declaring a `connects:` edge adds/replaces its display settings;
  // the edge itself is not duplicated.
  //
  // Also accepts the bare form `edge Client -> CDN` (no block) — in that case
  // we just add a label-less edge if one doesn't already exist.
  private parseArchitectureEdge(): void {
    this.advance(); // consume 'edge'

    const fromName = String(this.expectName().value);
    this.skipNewlines();
    if (this.peek().type !== TokenType.ARROW) {
      throw new Error(
        `Expected -> after edge ${fromName} at line ${this.peek().line}, column ${this.peek().column}`,
      );
    }
    this.advance();
    this.skipNewlines();
    if (!this.isArchitectureEndpoint(this.peek())) {
      throw new Error(
        `Architecture edge is missing a target after -> at line ${this.peek().line}, column ${this.peek().column}`,
      );
    }
    const toName = String(this.expectName().value);
    this.upsertArchitectureEdge(fromName, toName, this.readOptionalArchitectureEdgeSettings());
  }

  // Read tokens until the next newline/rbrace/eof and split on commas. Each item
  // becomes one entry. Used by `attributes:` and `methods:` on class nodes.
  private readCommaSeparatedLine(): string[] {
    const buffer: string[] = [];
    let current: string[] = [];
    while (
      this.peek().type !== TokenType.NEWLINE &&
      this.peek().type !== TokenType.RBRACE &&
      this.peek().type !== TokenType.EOF
    ) {
      const t = this.advance();
      if (t.type === TokenType.COMMA) {
        if (current.length) buffer.push(current.join(' ').trim());
        current = [];
      } else if (
        t.type === TokenType.IDENTIFIER ||
        t.type === TokenType.STRING ||
        t.type === TokenType.KEYWORD ||
        t.type === TokenType.NUMBER ||
        t.type === TokenType.COLON
      ) {
        current.push(String(t.value));
      }
    }
    if (current.length) buffer.push(current.join(' ').trim());
    return buffer.filter(s => s.length > 0);
  }

  // Lane title: one word (`lane Human`), several words (`lane AI agent`),
  // or a quoted string (`lane "AI agent"`). Stops before `{`.
  private readLaneName(): string {
    const token = this.peek();
    if (token.type === TokenType.STRING) {
      this.advance();
      const name = String(token.value).trim();
      if (!name) {
        throw new Error(`Expected lane name at line ${token.line}, column ${token.column}`);
      }
      return name;
    }
    if (!this.isNameToken(token)) {
      throw new Error(
        token.type === TokenType.EOF
          ? 'Unexpected end of input (expected lane name)'
          : `Expected lane name but got ${token.type} at line ${token.line}, column ${token.column}`,
      );
    }
    const parts: string[] = [];
    while (this.isNameToken(this.peek())) {
      parts.push(String(this.advance().value));
    }
    return parts.join(' ');
  }

  private parseLane(): void {
    this.advance(); // consume 'lane'
    this.skipNewlines();
    const name = this.readLaneName();
    const id = name.toLowerCase().replace(/[^a-z0-9]/g, '_');
    this.skipNewlines();

    const lane: Lane = {
      id,
      name,
      contains: [],
    };

    this.expect(TokenType.LBRACE);
    this.skipNewlines();

    while (this.peek().type !== TokenType.RBRACE && this.peek().type !== TokenType.EOF) {
      this.skipNewlines();
      if (this.peek().type === TokenType.RBRACE) break;

      const propToken = this.peek();
      if (propToken.type === TokenType.KEYWORD) {
        this.advance();
        this.expect(TokenType.COLON);

        switch ((propToken.value as string).toLowerCase()) {
          case 'contains': {
            lane.contains = this.parseConnectionList().map(c =>
              c.toLowerCase().replace(/[^a-z0-9]/g, '_')
            );
            break;
          }
          case 'color': {
            const v = this.advance();
            const color = this.safeColor(v.value);
            if (color) lane.color = color;
            break;
          }
          default:
            this.advance();
        }
      } else {
        this.advance();
      }
    }

    this.expect(TokenType.RBRACE);
    this.lanes.push(lane);
  }

  private parseGroup(): void {
    this.advance(); // consume 'group'
    const nameToken = this.expectName();
    const name = nameToken.value as string;
    const id = name.toLowerCase().replace(/[^a-z0-9]/g, '_');

    const group: Group = {
      id,
      name,
      contains: [],
    };

    this.expect(TokenType.LBRACE);
    this.skipNewlines();

    while (this.peek().type !== TokenType.RBRACE && this.peek().type !== TokenType.EOF) {
      this.skipNewlines();
      if (this.peek().type === TokenType.RBRACE) break;

      const propToken = this.peek();
      // Compare property keywords case-insensitively — the lexer preserves
      // original casing on token.value, but the user may write `Label:`
      // or `Color:`.
      const propKey =
        propToken.type === TokenType.KEYWORD
          ? String(propToken.value).toLowerCase()
          : '';
      if (propKey === 'contains') {
        this.advance();
        this.expect(TokenType.COLON);
        group.contains = this.parseConnectionList().map(c =>
          c.toLowerCase().replace(/[^a-z0-9]/g, '_')
        );
      } else if (propKey === 'label') {
        // `label:` overrides the default display name
        this.advance();
        this.expect(TokenType.COLON);
        const parts: string[] = [];
        while (
          this.peek().type !== TokenType.NEWLINE &&
          this.peek().type !== TokenType.RBRACE &&
          this.peek().type !== TokenType.EOF
        ) {
          const t = this.advance();
          if (
            t.type === TokenType.IDENTIFIER ||
            t.type === TokenType.STRING ||
            t.type === TokenType.KEYWORD ||
            t.type === TokenType.NUMBER
          ) {
            parts.push(String(t.value));
          }
        }
        if (parts.length > 0) group.label = parts.join(' ');
      } else if (propKey === 'at') {
        this.advance();
        this.expect(TokenType.COLON);
        const p = this.readNumberPair();
        if (p) { group.x = p.a; group.y = p.b; }
      } else if (propKey === 'size') {
        this.advance();
        this.expect(TokenType.COLON);
        const p = this.readNumberPair();
        if (p) { group.width = p.a; group.height = p.b; }
      } else if (propKey === 'color') {
        this.advance();
        this.expect(TokenType.COLON);
        const t = this.advance();
        if (t.type === TokenType.IDENTIFIER || t.type === TokenType.STRING) {
          const color = this.safeColor(t.value);
          if (color) group.color = color;
        }
      } else {
        this.advance();
      }
    }

    this.expect(TokenType.RBRACE);
    this.groups.push(group);
  }

  private parseConnectionList(): string[] {
    const connections: string[] = [];
    
    // Collect all identifiers and commas until we hit a closing brace or keyword
    while (true) {
      const token = this.peek();
      
      // Stop on these tokens
      if (token.type === TokenType.RBRACE || 
          token.type === TokenType.EOF) {
        break;
      }
      
      // Skip newlines but continue parsing
      if (token.type === TokenType.NEWLINE) {
        this.advance();
        // After newline, check if we have a keyword (means end of list)
        const next = this.peek();
        if (next.type === TokenType.KEYWORD || next.type === TokenType.RBRACE) {
          break;
        }
        continue;
      }
      
      if (token.type === TokenType.COMMA) {
        this.advance();
        continue;
      }
      
      if (token.type === TokenType.IDENTIFIER) {
        connections.push(token.value as string);
        this.advance();
      } else if (token.type === TokenType.KEYWORD) {
        // Keyword means we've moved to a new property
        break;
      } else {
        // Unknown token, skip it
        this.advance();
      }
    }

    return connections;
  }

  // Flow Mode Parsing
  
  private parseFlowStart(): void {
    const startTok = this.advance(); // consume 'start'
    const nodeToken = this.peek();
    if (
      (nodeToken.type !== TokenType.IDENTIFIER && nodeToken.type !== TokenType.KEYWORD && nodeToken.type !== TokenType.STRING) ||
      nodeToken.line !== startTok.line
    ) {
      throw new Error(
        `Missing step name after "start" at line ${startTok.line}. Use "start StepName" (for example, start Begin).`,
      );
    }
    this.startNode = String(nodeToken.value);
    this.advance();
    
    // Create start node
    const id = this.startNode.toLowerCase().replace(/[^a-z0-9]/g, '_');
    if (!this.flowNodes.has(id)) {
      this.flowNodes.set(id, {
        type: 'flow',
        id,
        name: this.startNode,
        properties: {},
        isStart: true,
      });
    }
  }

  private parseFlowEnd(): void {
    const endTok = this.advance(); // consume 'end'
    const nodeToken = this.peek();
    if (
      (nodeToken.type !== TokenType.IDENTIFIER && nodeToken.type !== TokenType.KEYWORD && nodeToken.type !== TokenType.STRING) ||
      nodeToken.line !== endTok.line
    ) {
      throw new Error(
        `Missing step name after "end" at line ${endTok.line}. Use "end StepName" (for example, end Done).`,
      );
    }
    this.endNode = String(nodeToken.value);
    this.advance();
    
    // Create end node
    const id = this.endNode.toLowerCase().replace(/[^a-z0-9]/g, '_');
    if (!this.flowNodes.has(id)) {
      this.flowNodes.set(id, {
        type: 'flow',
        id,
        name: this.endNode,
        properties: {},
        isEnd: true,
      });
    }
  }

  private parseFlowConnection(): void {
    // Parse flow connections: A -> B -> C or A ->|Label| B
    // Optional `{ from: right, to: left }` on the line records manual sides.
    const startTok = this.peek();
    const line = startTok.line;
    const nodeNames: string[] = [];
    let currentLabel: string | undefined;
    let edgeSettings: { sourceSide?: ConnectionSide; targetSide?: ConnectionSide; label?: string } = {};
    let sawArrow = false;
    let expectingNode = true;
    let lastArrowLine = line;
    
    while (this.peek().type !== TokenType.NEWLINE && 
           this.peek().type !== TokenType.EOF &&
           this.peek().type !== TokenType.RBRACE) {
      const token = this.peek();

      if (token.type === TokenType.LBRACE) {
        if (!sawArrow) {
          const subject = nodeNames[0] || String(startTok.value);
          throw new Error(
            `Missing "node" keyword before "${subject} {" at line ${token.line}. Use "node ${subject} { label: \\"${subject}\\" }" to declare a node, or "${subject} -> NextStep" to connect steps.`,
          );
        }
        if (expectingNode) {
          throw new Error(
            `Flow connection is missing a target step after "->" at line ${lastArrowLine}. Add a target step name before "{" (for example, ${nodeNames[nodeNames.length - 1] || 'Start'} -> NextStep).`,
          );
        }
        edgeSettings = this.readOptionalArchitectureEdgeSettings();
        break;
      }

      if (token.type === TokenType.COLON && !sawArrow) {
        const subject = nodeNames[0] || String(startTok.value);
        throw new Error(
          `Unexpected "${subject}:" at line ${token.line} outside a node block. Wrap properties in "node StepName { ${subject}: ... }" or connect steps with "StepA -> StepB".`,
        );
      }
      
      if (token.type === TokenType.IDENTIFIER || token.type === TokenType.KEYWORD) {
        if (!expectingNode) {
          const prev = nodeNames[nodeNames.length - 1] || String(startTok.value);
          throw new Error(
            `Missing "->" before "${token.value}" at line ${token.line}. Connect flow steps with "->" (for example, ${prev} -> ${token.value}).`,
          );
        }
        nodeNames.push(token.value as string);
        expectingNode = false;
        this.advance();
        
        // Register node
        const id = (token.value as string).toLowerCase().replace(/[^a-z0-9]/g, '_');
        if (!this.flowNodes.has(id)) {
          this.flowNodes.set(id, {
            type: 'flow',
            id,
            name: token.value as string,
            properties: {},
          });
        }
      } else if (token.type === TokenType.ARROW) {
        if (expectingNode) {
          throw new Error(
            `Missing step name before "->" at line ${token.line}. Write a flow connection like "${nodeNames[nodeNames.length - 1] || 'Start'} -> NextStep".`,
          );
        }
        sawArrow = true;
        expectingNode = true;
        lastArrowLine = token.line;
        this.advance();
      } else if (token.type === TokenType.PIPE) {
        if (!sawArrow || !expectingNode) {
          throw new Error(
            `Unexpected "|" at line ${token.line}. Put branch labels after "->" like "${nodeNames[nodeNames.length - 1] || 'StepA'} ->|Yes| StepB".`,
          );
        }
        // Label follows: |Label| — accept multi-word labels until the closing pipe.
        const pipeTok = this.advance();
        const labelParts: string[] = [];
        while (
          this.peek().type !== TokenType.PIPE &&
          this.peek().type !== TokenType.NEWLINE &&
          this.peek().type !== TokenType.EOF &&
          this.peek().type !== TokenType.RBRACE
        ) {
          const lt = this.advance();
          if (
            lt.type === TokenType.IDENTIFIER ||
            lt.type === TokenType.STRING ||
            lt.type === TokenType.KEYWORD ||
            lt.type === TokenType.NUMBER
          ) {
            labelParts.push(String(lt.value));
          }
        }
        if (this.peek().type !== TokenType.PIPE) {
          const rawLabel = labelParts.join(' ') || 'Yes';
          throw new Error(
            `Unclosed branch label "|${rawLabel}" at line ${pipeTok.line}. Close the label with "|" before the target step (for example, ${nodeNames[nodeNames.length - 1] || 'StepA'} ->|${rawLabel}| NextStep).`,
          );
        }
        this.advance(); // consume closing pipe
        if (labelParts.length > 0) currentLabel = labelParts.join(' ');
      } else if (token.type === TokenType.STRING) {
        // Could be a label
        currentLabel = token.value as string;
        this.advance();
      } else {
        this.advance();
      }
    }

    if (!sawArrow) {
      const subject = nodeNames[0] || String(startTok.value);
      throw new Error(
        `Flow line ${line} ("${subject}") is missing "->". Connect steps with "${subject} -> NextStep", or declare a node with "node ${subject} { label: \\"${subject}\\" }".`,
      );
    }

    if (expectingNode) {
      throw new Error(
        `Flow connection is missing a target step after "->" at line ${lastArrowLine}. Add a target step name (for example, ${nodeNames[nodeNames.length - 1] || 'Start'} -> NextStep).`,
      );
    }
    
    // Create edges between consecutive nodes. Brace sides apply to the last
    // hop — that is the edge a drag-connect writes as its own line.
    for (let i = 0; i < nodeNames.length - 1; i++) {
      const from = nodeNames[i].toLowerCase().replace(/[^a-z0-9]/g, '_');
      const to = nodeNames[i + 1].toLowerCase().replace(/[^a-z0-9]/g, '_');
      const isLast = i === nodeNames.length - 2;
      
      this.edges.push({
        id: `${from}_to_${to}_${this.edges.length}`,
        from,
        to,
        label: currentLabel ?? (isLast ? edgeSettings.label : undefined),
        sourceSide: isLast ? edgeSettings.sourceSide : undefined,
        targetSide: isLast ? edgeSettings.targetSide : undefined,
      });
      
      // Reset label after first edge
      currentLabel = undefined;
    }
    
    // Skip to end of line
    while (this.peek().type === TokenType.NEWLINE) {
      this.advance();
    }
  }

  private parseFlowNodeMetadata(): void {
    const nodeTok = this.advance(); // consume 'node'
    const nameToken = this.peek();
    if (
      (nameToken.type !== TokenType.IDENTIFIER && nameToken.type !== TokenType.KEYWORD && nameToken.type !== TokenType.STRING) ||
      nameToken.line !== nodeTok.line
    ) {
      throw new Error(
        `Missing step name after "node" at line ${nodeTok.line}. Use "node StepName { label: \\"Step\\" }".`,
      );
    }
    
    const name = String(nameToken.value);
    const id = name.toLowerCase().replace(/[^a-z0-9]/g, '_');
    this.advance();
    
    this.expect(TokenType.LBRACE);
    this.skipNewlines();
    
    const nodeData: Partial<FlowNode> = {
      type: 'flow',
      id,
      name,
      properties: {},
    };
    
    while (this.peek().type !== TokenType.RBRACE && this.peek().type !== TokenType.EOF) {
      this.skipNewlines();
      if (this.peek().type === TokenType.RBRACE) break;
      
      const propToken = this.peek();
      if (this.looksLikeArchitectureArrow()) {
        throw new Error(
          `Unclosed "node ${name} {" block (started at line ${nodeTok.line}) before "${propToken.value} ->" at line ${propToken.line}. Add "}" to close "node ${name}" first.`,
        );
      }
      // DT-STYLE-02: non-keyword property keys (`calls:`, `tone:`, `plan:`, …)
      // are accepted when a colon follows. Bare identifiers keep the old
      // skip-one-token behaviour so sloppy blocks still parse.
      const identKey = propToken.type === TokenType.IDENTIFIER && this.peekAt(1).type === TokenType.COLON;
      if (propToken.type === TokenType.KEYWORD || identKey) {
        const lowerKey = String(propToken.value).toLowerCase();
        if ((lowerKey === 'node' || lowerKey === 'lane' || lowerKey === 'start' || lowerKey === 'end') && this.peekAt(1).type !== TokenType.COLON) {
          throw new Error(
            `Unclosed "node ${name} {" block (started at line ${nodeTok.line}) before "${propToken.value}" at line ${propToken.line}. Add "}" to close "node ${name}" first.`,
          );
        }
        this.advance();
        this.expect(TokenType.COLON);

        // Gather the full rest-of-line value (supports multi-word strings)
        const valueParts: string[] = [];
        while (
          this.peek().type !== TokenType.NEWLINE &&
          this.peek().type !== TokenType.RBRACE &&
          this.peek().type !== TokenType.EOF
        ) {
          const t = this.advance();
          if (
            t.type === TokenType.IDENTIFIER ||
            t.type === TokenType.STRING ||
            t.type === TokenType.KEYWORD ||
            t.type === TokenType.NUMBER
          ) {
            valueParts.push(String(t.value));
          }
        }
        const fullValue = valueParts.join(' ').trim();
        const firstValue = valueParts[0] ? String(valueParts[0]) : '';

        switch ((propToken.value as string).toLowerCase()) {
          case 'label':
            nodeData.properties!.label = fullValue;
            break;
          case 'system':
            nodeData.properties!.system = fullValue;
            break;
          case 'duration':
            nodeData.properties!.duration = fullValue;
            break;
          case 'assignee':
            nodeData.properties!.assignee = fullValue;
            break;
          case 'type': {
            const raw = firstValue.toLowerCase().replace(/[-_]/g, '');
            nodeData.properties!.nodeType = raw as FlowNode['properties']['nodeType'];
            break;
          }
          case 'color': {
            const color = this.safeColor(fullValue);
            if (color) nodeData.properties!.color = color;
            break;
          }
          case 'reverse':
          case 'reversed':
            // Flip input/output direction. Accepts `reverse: true|false` or
            // bare `reverse:` (defaults to true). Mirrors the double-click
            // toggle on the canvas.
            nodeData.properties!.reversed = firstValue === '' ? true : firstValue.toLowerCase() !== 'false';
            break;
          case 'at': {
            // valueParts holds the two coordinate numbers (comma skipped).
            const x = Number(valueParts[0]);
            const y = Number(valueParts[1]);
            if (!Number.isNaN(x) && !Number.isNaN(y)) this.setPin(id, x, y);
            break;
          }
          case 'role': {
            // DT-AI-03: display-only role chip. Only the four documented roles
            // are accepted; anything else is silently ignored (no crash, no
            // chip) so a typo can't break rendering — same fallback philosophy
            // as `direction:` and `edges:`.
            const raw = firstValue.toLowerCase().trim();
            const known: FlowNodeRole[] = ['human', 'model', 'tool', 'check'];
            if (known.includes(raw as FlowNodeRole)) {
              nodeData.properties!.role = raw as FlowNodeRole;
            }
            break;
          }
          case 'note':
            // DT-AI-15: short "why" note for a typed step. Purely a caption —
            // never drawn on the node face; shown in Walk through and emitted
            // by Copy as steps as `Label — note`.
            nodeData.properties!.note = fullValue;
            break;
          case 'calls': {
            // DT-STYLE-02 Card: number of small squares in a calls strip.
            const n = this.parseStepNumber(firstValue);
            if (n !== undefined) nodeData.properties!.calls = n;
            break;
          }
          case 'filled': {
            const n = this.parseStepNumber(firstValue);
            if (n !== undefined) nodeData.properties!.filled = n;
            break;
          }
          case 'dot': {
            const n = this.parseStepNumber(firstValue);
            if (n !== undefined) nodeData.properties!.dot = n;
            break;
          }
          case 'value':
            // Right-aligned meter value, e.g. `value: 38.51k`.
            nodeData.properties!.value = fullValue;
            break;
          case 'fill': {
            // Meter bar share as a whole percentage, e.g. `fill: 45`.
            const n = this.parseStepNumber(firstValue);
            if (n !== undefined) nodeData.properties!.fill = n;
            break;
          }
          case 'tone': {
            // Takeaway line: good (green check) or bad (pink cross).
            const raw = firstValue.toLowerCase().trim();
            if (raw === 'good' || raw === 'bad') nodeData.properties!.tone = raw;
            break;
          }
          case 'plan':
            // Saved-plan circles: comma list of filled | dashed | open.
            nodeData.properties!.plan = valueParts.join(',').trim();
            break;
        }
      } else {
        this.advance();
      }
    }
    
    this.expect(TokenType.RBRACE);
    
    // Update or create node
    const existing = this.flowNodes.get(id);
    if (existing) {
      this.flowNodes.set(id, {
        ...existing,
        ...nodeData,
        properties: {
          ...existing.properties,
          ...nodeData.properties,
        },
      } as FlowNode);
    } else {
      this.flowNodes.set(id, nodeData as FlowNode);
    }
  }
}

export function parseDiagram(text: string): ParsedDiagram {
  // Mermaid `flowchart`/`graph` syntax is transpiled to the native flow DSL
  // so it flows through the same parser and renderer.
  const source = isMermaidFlow(text) ? mermaidFlowToDSL(text) : text;
  const parser = new Parser(source);
  return parser.parse();
}
