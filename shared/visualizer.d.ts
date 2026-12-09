export const MAX_VIZ_NODES: number;
export const MAX_VIZ_EDGES: number;
export const MAX_VIZ_STEPS: number;
export const MAX_BST_OPERATIONS: number;
export const MAX_BST_NODES: number;

export type VizNodeStatus = 'idle' | 'frontier' | 'current' | 'done' | 'compare' | 'found' | 'removed' | 'comp' | 'centroid';
export type VizEdgeStatus = 'idle' | 'tree' | 'active' | 'back' | 'skip' | 'removed';

export type VizSceneNode = { id: string; label: string; x: number; y: number; status: VizNodeStatus; tag: string };
export type VizSceneEdge = { id: string; from: string; to: string; status: VizEdgeStatus; label: string; directed: boolean; curve: number };
export type VizScene = { width: number; height: number; nodes: VizSceneNode[]; edges: VizSceneEdge[] };
export type VizAux = { title: string; items: string[]; mark?: number; hint?: string };
export type VizStep = { line: number; message: string; scene: VizScene; aux: VizAux[] };
export type VizLegendItem = { kind: 'node' | 'edge'; status: string; label: string };

export type VizTrace = {
  id: string;
  title: string;
  code: string[];
  legend: VizLegendItem[];
  steps: VizStep[];
  width: number;
  height: number;
};

export type AlgorithmInfo = {
  id: string;
  label: string;
  group: string;
  kind: 'graph' | 'bst' | 'tree';
  directedOption?: boolean;
  weighted?: boolean;
  startLabel: string | null;
  summary: string;
  time: string;
  space: string;
  format: string;
  example: string;
  code: string[];
  legend: VizLegendItem[];
};

export type RunOptions = { start?: string; directed?: boolean };
export type RunResult = { ok: true; trace: VizTrace } | { ok: false; error: string };

export const ALGORITHMS: AlgorithmInfo[];
export function getAlgorithm(id: string): AlgorithmInfo | null;
export function compareIds(a: string, b: string): number;
export function parseEdgeList(text: string, options?: { directed?: boolean; weighted?: boolean }): unknown;
export function parseTreeInput(text: string): unknown;
export function runAlgorithm(id: string, input: string, options?: RunOptions): RunResult;
