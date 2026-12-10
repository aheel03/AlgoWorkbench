import type { BoardElement } from './whiteboard.js';

export type GraphMode = 'undirected' | 'directed' | 'flow';

export type GraphOptions = {
  mode: GraphMode;
  firstLineHeader: boolean;
  zeroIndexed: boolean;
  showLabels: boolean;
  sourceId: string;
  sinkId: string;
  nodeRadius: number;
  edgeLength: number;
};

export type GraphNode = { id: string };

export type GraphEdge = {
  id: string;
  source: string;
  target: string;
  weight: string;
  flow: number | null;
  capacity: number | null;
  flowInvalid?: boolean;
  line: number;
  pairIndex: number;
  pairCount: number;
  isSelfLoop: boolean;
};

export type ParseIssue = { line: number | null; message: string };

export type FlowSummary = {
  valid: boolean;
  netFlow: number | null;
  unbalancedNodes: string[];
};

export type ParsedGraph = {
  nodes: GraphNode[];
  edges: GraphEdge[];
  issues: ParseIssue[];
  declaredCount: number | null;
  declaredEdges: number | null;
  flowSummary: FlowSummary | null;
};

export type LayoutNode = {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  pinned: boolean;
  anchorX?: number;
  anchorY?: number;
};

export const MAX_GRAPH_NODES: number;
export const MAX_GRAPH_EDGES: number;
export const defaultGraphOptions: GraphOptions;
export const GRAPH_PRESETS: Record<'undirected' | 'weighted' | 'directed' | 'flow' | 'tree', {
  mode: GraphMode;
  firstLineHeader: boolean;
  zeroIndexed: boolean;
  sourceId: string;
  sinkId: string;
  input: string;
}>;

export function parseGraphInput(text: string, options?: Partial<GraphOptions>): ParsedGraph;
export function syncLayoutNodes(previousMap: Map<string, LayoutNode> | null | undefined, nodes: GraphNode[]): Map<string, LayoutNode>;
export function stepForceLayout(
  layoutMap: Map<string, LayoutNode>,
  edges: GraphEdge[],
  params?: {
    edgeLength?: number;
    nodeRadius?: number;
    gravity?: number;
    repulsion?: number;
    spring?: number;
    damping?: number;
    dt?: number;
    activeDragId?: string | null;
  },
): { energy: number; settled: boolean };
export function arrangeGraph(parsed: ParsedGraph, layout: Map<string, LayoutNode>, options?: Partial<GraphOptions>): Map<string, LayoutNode>;
export function arrangeAsTree(parsed: ParsedGraph, layoutMap: Map<string, LayoutNode>, options?: Partial<GraphOptions>): Map<string, LayoutNode>;
export function edgeGeometry(
  edge: GraphEdge,
  sourcePos: { x: number; y: number },
  targetPos: { x: number; y: number },
  nodeRadius?: number,
): {
  path: string;
  labelPos: { x: number; y: number };
  endPos: { x: number; y: number };
  endAngle: number;
};
export function graphArrowPoints(tip: { x: number; y: number }, angle: number, size?: number): string;
export function edgeVisualState(edge: GraphEdge, mode: GraphMode): 'normal' | 'active' | 'saturated' | 'zero' | 'invalid';
export function graphBounds(nodes: GraphNode[], layoutMap: Map<string, LayoutNode>, padding?: number): { x: number; y: number; width: number; height: number };
export function serializeGraphSvg(
  parsed: ParsedGraph,
  layoutMap: Map<string, LayoutNode>,
  options?: Partial<GraphOptions>,
  palette?: Record<string, string>,
): string;
export function toWhiteboardElements(parsed: ParsedGraph, layoutMap: Map<string, LayoutNode>, options?: Partial<GraphOptions>): BoardElement[];
