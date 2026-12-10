import { useEffect, useId, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Share2, Play, Pause, Shuffle, ZoomIn, ZoomOut, Scan, Pin, PinOff, GitFork, PanelsTopLeft, Download, AlertTriangle, RotateCcw } from 'lucide-react';
import {
  GRAPH_PRESETS,
  arrangeAsTree,
  arrangeGraph,
  defaultGraphOptions,
  edgeGeometry,
  edgeVisualState,
  graphArrowPoints,
  graphBounds,
  parseGraphInput,
  serializeGraphSvg,
  stepForceLayout,
  syncLayoutNodes,
  toWhiteboardElements,
  type GraphMode,
  type LayoutNode,
} from '../shared/graph.js';
import type { BoardElement } from '../shared/whiteboard.js';
import { download, errorMessage, useDraft } from './lib';
import { useTheme } from './theme';
import type { AppContext } from './types';
import './graph-editor.css';

type GraphDraft = {
  input: string;
  mode: GraphMode;
  firstLineHeader: boolean;
  zeroIndexed: boolean;
  showLabels: boolean;
  sourceId: string;
  sinkId: string;
  edgeLength: number;
  nodeRadius: number;
  gravity: boolean;
  nodeBg: string;
  nodeColor: string;
  edgeColor: string;
};

type View = { x: number; y: number; zoom: number };

const initialDraft: GraphDraft = {
  input: GRAPH_PRESETS.undirected.input,
  mode: 'undirected',
  firstLineHeader: false,
  zeroIndexed: false,
  showLabels: true,
  sourceId: '1',
  sinkId: '6',
  edgeLength: defaultGraphOptions.edgeLength,
  nodeRadius: defaultGraphOptions.nodeRadius,
  gravity: true,
  nodeBg: 'auto',
  nodeColor: 'auto',
  edgeColor: 'auto',
};

const defaultView: View = { x: 0, y: 0, zoom: 1 };

export function GraphEditor({ ctx, active, onSendToWhiteboard }: {
  ctx: AppContext;
  active: boolean;
  onSendToWhiteboard: (payload: { title: string; elements: BoardElement[] }) => void;
}) {
  const { theme } = useTheme();
  const [draft, setDraft] = useDraft<GraphDraft>(`awb-graph-${ctx.owner}`, initialDraft);
  const [view, setView] = useState<View>(defaultView);
  const [presetKey, setPresetKey] = useState('');
  const [exportError, setExportError] = useState<string | null>(null);
  const [, setFrame] = useState(0);

  const surface = useRef<SVGSVGElement>(null);
  const world = useRef<SVGGElement>(null);
  const layoutRef = useRef<Map<string, LayoutNode>>(new Map());
  const dragRef = useRef<{ kind: 'node'; id: string; pointerId: number; startX: number; startY: number; offsetX: number; offsetY: number; moved: boolean } | { kind: 'pan'; pointerId: number; startX: number; startY: number; view: View } | null>(null);
  const rafRef = useRef(0);
  const lastLayout = useRef('');
  const gridId = useId().replace(/:/g, '');

  const [presetRevision, setPresetRevision] = useState(0);
  const parsed = useMemo(() => parseGraphInput(draft.input, {
    mode: draft.mode,
    firstLineHeader: draft.firstLineHeader,
    zeroIndexed: draft.zeroIndexed,
    sourceId: draft.sourceId,
    sinkId: draft.sinkId,
  }), [draft.input, draft.mode, draft.firstLineHeader, draft.zeroIndexed, draft.sourceId, draft.sinkId, presetRevision]);

  const physicsRef = useRef({ active, gravity: draft.gravity, edgeLength: draft.edgeLength, nodeRadius: draft.nodeRadius, edges: parsed.edges });
  physicsRef.current = { active, gravity: draft.gravity, edgeLength: draft.edgeLength, nodeRadius: draft.nodeRadius, edges: parsed.edges };

  function wakePhysics() {
    const { active: isActive, gravity } = physicsRef.current;
    if (!isActive || !gravity || rafRef.current) return;
    let lastTime = performance.now();
    const tick = (now: number) => {
      rafRef.current = 0;
      const current = physicsRef.current;
      if (!current.active || !current.gravity) return;
      const dt = Math.max(0.25, Math.min(1.8, (now - lastTime) / 16.667));
      lastTime = now;
      const activeDragId = dragRef.current?.kind === 'node' ? dragRef.current.id : null;
      const result = stepForceLayout(layoutRef.current, current.edges, {
        edgeLength: current.edgeLength,
        nodeRadius: current.nodeRadius,
        dt,
        activeDragId,
      });
      setFrame(f => (f + 1) % 1000000);
      if (!result.settled || activeDragId) {
        rafRef.current = requestAnimationFrame(tick);
      }
    };
    rafRef.current = requestAnimationFrame(tick);
  }

  function fit() {
    const rect = surface.current?.getBoundingClientRect();
    if (!rect || !parsed.nodes.length) {
      setView({ x: (rect?.width || 600) / 2, y: (rect?.height || 440) / 2, zoom: 1 });
      return;
    }
    const bounds = graphBounds(parsed.nodes, layoutRef.current, draft.nodeRadius + 48);
    const nextZoom = Math.min(1.6, rect.width / bounds.width, rect.height / bounds.height);
    setView({
      zoom: nextZoom,
      x: (rect.width - bounds.width * nextZoom) / 2 - bounds.x * nextZoom,
      y: (rect.height - bounds.height * nextZoom) / 2 - bounds.y * nextZoom,
    });
  }

  // Weight, label and color edits preserve the layout and the current viewport.
  const topology = useMemo(() => JSON.stringify([
    parsed.nodes.map(n => n.id), parsed.edges.map(e => [e.source, e.target]),
    draft.mode, draft.mode === 'flow' ? draft.sourceId : '', draft.nodeRadius, draft.edgeLength,
  ]), [parsed, draft.mode, draft.sourceId, draft.nodeRadius, draft.edgeLength]);

  function autoArrange() {
    arrangeGraph(parsed, layoutRef.current, draft);
    setFrame(f => f + 1);
    fit();
    wakePhysics();
  }

  useEffect(() => {
    if (!active || lastLayout.current === topology) return;
    const initial = !lastLayout.current;
    lastLayout.current = topology;
    layoutRef.current = syncLayoutNodes(layoutRef.current, parsed.nodes);
    if (draft.gravity || initial) autoArrange();
    else setFrame(f => f + 1);
  }, [active, topology, parsed]);

  useEffect(() => {
    if (!active || !draft.gravity) {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
      return;
    }
    wakePhysics();
    return () => {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
    };
  }, [active, draft.gravity, draft.edgeLength, draft.nodeRadius, parsed.edges]);

  function zoom(factor: number, anchor?: { x: number; y: number }) {
    const rect = surface.current?.getBoundingClientRect();
    if (!rect) return;
    const point = anchor || { x: rect.width / 2, y: rect.height / 2 };
    setView(current => {
      const next = Math.max(Math.min(0.02, current.zoom), Math.min(3, current.zoom * factor));
      const ratio = next / current.zoom;
      return {
        zoom: next,
        x: point.x - (point.x - current.x) * ratio,
        y: point.y - (point.y - current.y) * ratio,
      };
    });
  }

  useEffect(() => {
    if (!active) return;
    const canvas = surface.current;
    if (!canvas) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = canvas.getBoundingClientRect();
      if (event.ctrlKey || event.metaKey) {
        zoom(Math.exp(-event.deltaY * 0.008), { x: event.clientX - rect.left, y: event.clientY - rect.top });
      } else {
        setView(current => ({ ...current, x: current.x - event.deltaX, y: current.y - event.deltaY }));
      }
    };
    canvas.addEventListener('wheel', wheel, { passive: false });
    return () => canvas.removeEventListener('wheel', wheel);
  }, [active]);

  function toWorld(clientX: number, clientY: number) {
    return new DOMPoint(clientX, clientY).matrixTransform(world.current!.getScreenCTM()!.inverse());
  }

  function pointerDown(event: ReactPointerEvent<SVGSVGElement>) {
    if (dragRef.current || event.button > 1) return;
    event.preventDefault();
    surface.current?.focus({ preventScroll: true });
    const pt = toWorld(event.clientX, event.clientY);
    const hitNode = [...parsed.nodes].reverse().find(node => {
      const pos = layoutRef.current.get(node.id);
      return pos && Math.hypot(pt.x - pos.x, pt.y - pos.y) <= draft.nodeRadius + 4 / view.zoom;
    });
    if (hitNode && event.button === 0) {
      const pos = layoutRef.current.get(hitNode.id)!;
      dragRef.current = { kind: 'node', id: hitNode.id, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, offsetX: pos.x - pt.x, offsetY: pos.y - pt.y, moved: false };
      wakePhysics();
    } else {
      dragRef.current = { kind: 'pan', pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, view };
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    setFrame(f => f + 1);
  }

  function pointerMove(event: ReactPointerEvent<SVGSVGElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (drag.kind === 'pan') {
      setView({
        ...drag.view,
        x: drag.view.x + (event.clientX - drag.startX),
        y: drag.view.y + (event.clientY - drag.startY),
      });
      return;
    }
    const pt = toWorld(event.clientX, event.clientY);
    const pos = layoutRef.current.get(drag.id);
    if (!pos) return;
    if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 4) return;
    pos.x = pt.x + drag.offsetX;
    pos.y = pt.y + drag.offsetY;
    pos.vx = 0;
    pos.vy = 0;
    drag.moved = true;
    wakePhysics();
    setFrame(f => f + 1);
  }

  function pointerUp(event: ReactPointerEvent<SVGSVGElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (drag.kind === 'node') {
      const pos = layoutRef.current.get(drag.id);
      if (pos) {
        if (!drag.moved) pos.pinned = !pos.pinned;
        else { pos.anchorX = pos.x; pos.anchorY = pos.y; }
        pos.vx = 0;
        pos.vy = 0;
      }
    }
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    wakePhysics();
    setFrame(f => f + 1);
  }

  function shake() {
    for (const node of layoutRef.current.values()) {
      if (node.pinned) continue;
      node.vx += (Math.random() - 0.5) * 24;
      node.vy += (Math.random() - 0.5) * 24;
    }
    if (!draft.gravity) {
      for (let i = 0; i < 40; i++) stepForceLayout(layoutRef.current, parsed.edges, { edgeLength: draft.edgeLength, nodeRadius: draft.nodeRadius });
    }
    wakePhysics();
    setFrame(f => f + 1);
  }

  function fixAll() {
    for (const node of layoutRef.current.values()) {
      node.pinned = true;
      node.vx = 0;
      node.vy = 0;
    }
    setFrame(f => f + 1);
  }

  function unpinAll() {
    for (const node of layoutRef.current.values()) node.pinned = false;
    wakePhysics();
    setFrame(f => f + 1);
  }

  function handleArrangeAsTree() {
    arrangeAsTree(parsed, layoutRef.current, draft);
    setDraft(current => ({ ...current, gravity: false }));
    setFrame(f => f + 1);
    fit();
  }

  function applyPreset(key: keyof typeof GRAPH_PRESETS) {
    const preset = GRAPH_PRESETS[key];
    setPresetKey('');
    setPresetRevision(v => v + 1);
    lastLayout.current = '';
    layoutRef.current.clear();
    setDraft(current => ({
      ...current,
      input: preset.input,
      mode: preset.mode,
      firstLineHeader: preset.firstLineHeader,
      zeroIndexed: preset.zeroIndexed,
      sourceId: preset.sourceId,
      sinkId: preset.sinkId,
    }));

  }

  function themePalette() {
    const base = theme === 'light'
      ? {
          background: '#ffffff',
          nodeFill: '#ffffff',
          nodeStroke: '#2563eb',
          nodeText: '#192434',
          edgeStroke: '#64748b',
          saturatedStroke: '#26713c',
          invalidStroke: '#b1263d',
          zeroStroke: '#94a3b8',
          sourceStroke: '#26713c',
          sinkStroke: '#7251a1',
          unbalancedStroke: '#865217',
          labelBg: '#f8fafc',
          labelText: '#192434',
        }
      : {
          background: '#111923',
          nodeFill: '#171a21',
          nodeStroke: '#3b82f6',
          nodeText: '#e8e9ed',
          edgeStroke: '#8291a8',
          saturatedStroke: '#b2ee78',
          invalidStroke: '#f39191',
          zeroStroke: '#596375',
          sourceStroke: '#b2ee78',
          sinkStroke: '#b7a0ed',
          unbalancedStroke: '#e3b77f',
          labelBg: '#13171e',
          labelText: '#e8e9ed',
        };
    return {
      ...base,
      ...(draft.nodeBg && draft.nodeBg !== 'auto' ? { nodeFill: draft.nodeBg } : {}),
      ...(draft.nodeColor && draft.nodeColor !== 'auto' ? { nodeStroke: draft.nodeColor, nodeText: draft.nodeColor } : {}),
      ...(draft.edgeColor && draft.edgeColor !== 'auto' ? { edgeStroke: draft.edgeColor } : {}),
    };
  }

  async function exportGraph(format: string) {
    setExportError(null);
    const svg = serializeGraphSvg(parsed, layoutRef.current, draft, themePalette());
    if (format === 'svg') {
      download(`graph-${draft.mode}.svg`, svg, 'image/svg+xml');
      return;
    }
    let url = '';
    try {
      const bounds = graphBounds(parsed.nodes, layoutRef.current, draft.nodeRadius + 48);
      const scale = Math.min(2, 4096 / bounds.width, 4096 / bounds.height);
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(bounds.width * scale);
      canvas.height = Math.ceil(bounds.height * scale);
      const image = new Image();
      url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () => reject(new Error('Could not render the graph image. Try SVG export.'));
        image.src = url;
      });
      canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('Could not export PNG. Try SVG export.');
      const pngUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = pngUrl;
      link.download = `graph-${draft.mode}.png`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(pngUrl), 1000);
    } catch (e) {
      setExportError(errorMessage(e));
    } finally {
      if (url) URL.revokeObjectURL(url);
    }
  }

  function sendToWhiteboard() {
    if (!parsed.nodes.length) return;
    const elements = toWhiteboardElements(parsed, layoutRef.current, draft);
    onSendToWhiteboard({ title: `Graph (${draft.mode})`, elements });
  }

  const directed = draft.mode === 'directed' || draft.mode === 'flow';
  const pinnedCount = [...layoutRef.current.values()].filter(n => n.pinned).length;
  const palette = themePalette();
  const unbalancedSet = new Set(parsed.flowSummary?.unbalancedNodes || []);
  const hasCustomColors = (draft.nodeBg && draft.nodeBg !== 'auto') || (draft.nodeColor && draft.nodeColor !== 'auto') || (draft.edgeColor && draft.edgeColor !== 'auto');

  return <div className="page-content graph-editor-page" hidden={!active}>
    <div className="page-heading">
      <div><div className="eyebrow"><span className="tiny-square" /> GRAPH EDITOR</div></div>
      <span className="tag">{parsed.nodes.length} NODES · {parsed.edges.length} EDGES</span>
    </div>

    <div className="ge-toolbar">
      <div className="ge-toolbar-left">
        <div className="segmented ge-mode-switch" role="group" aria-label="Graph type">
          {(['undirected', 'directed', 'flow'] as const).map(mode => (
            <button
              key={mode}
              type="button"
              className={draft.mode === mode ? 'selected' : ''}
              onClick={() => setDraft(current => ({ ...current, mode }))}
            >
              {mode === 'undirected' ? 'Undirected' : mode === 'directed' ? 'Directed' : 'Flow'}
            </button>
          ))}
        </div>
        <select
          className="ge-preset-select"
          aria-label="Load graph preset"
          value={presetKey}
          onChange={e => { if (e.target.value) applyPreset(e.target.value as keyof typeof GRAPH_PRESETS); }}
        >
          <option value="" disabled>Load preset…</option>
          <option value="undirected">Undirected graph</option>
          <option value="weighted">Weighted graph</option>
          <option value="directed">Directed + cycle</option>
          <option value="flow">Flow network</option>
          <option value="tree">Tree (N M header)</option>
        </select>
      </div>
      <div className="actions">
        <select
          className="ge-export-select"
          aria-label="Export graph"
          value=""
          disabled={!parsed.nodes.length}
          onChange={e => { if (e.target.value) void exportGraph(e.target.value); }}
        >
          <option value="" disabled>Export graph</option>
          <option value="svg">SVG image</option>
          <option value="png">PNG image</option>
        </select>
        <button className="button secondary" type="button" disabled={!parsed.nodes.length} onClick={sendToWhiteboard}>
          <PanelsTopLeft size={15} /> Open in Whiteboard
        </button>
      </div>
    </div>

    <div className="ge-grid">
      <section className="panel ge-sidebar-panel">
        <div className="panel-header">
          <h2><Share2 size={16} /> Graph data</h2>
          <span className="micro-label">{draft.mode.toUpperCase()}</span>
        </div>
        <div className="ge-input-wrap">
          <textarea
            className="ge-textarea"
            aria-label="Graph edge list"
            spellCheck={false}
            value={draft.input}
            onChange={e => setDraft(current => ({ ...current, input: e.target.value }))}
            placeholder={draft.mode === 'flow' ? '1 2 4/10\n2 3 8' : '1 2\n2 3 5\n4'}
          />
        </div>
        <div className="ge-format-hint">
          <span>Format</span>
          <code>{draft.mode === 'flow' ? 'u v flow/cap  or  u v cap' : 'u  |  u v  |  u v weight'}</code>
        </div>
        <div className="ge-controls">
          <div className="ge-check-row">
            <label className="ge-check">
              <input
                type="checkbox"
                checked={draft.firstLineHeader}
                onChange={e => setDraft(current => ({ ...current, firstLineHeader: e.target.checked }))}
              />
              First line is N M
            </label>
            {draft.firstLineHeader && (
              <label className="ge-check">
                <input
                  type="checkbox"
                  checked={draft.zeroIndexed}
                  onChange={e => setDraft(current => ({ ...current, zeroIndexed: e.target.checked }))}
                />
                0-indexed
              </label>
            )}
            <label className="ge-check">
              <input
                type="checkbox"
                checked={draft.showLabels}
                onChange={e => setDraft(current => ({ ...current, showLabels: e.target.checked }))}
              />
              Show labels
            </label>
          </div>
          {draft.mode === 'flow' && (
            <div className="ge-flow-endpoints">
              <label>
                Source (S)
                <input
                  aria-label="Flow source node"
                  maxLength={32}
                  value={draft.sourceId}
                  onChange={e => setDraft(current => ({ ...current, sourceId: e.target.value.trim() }))}
                />
              </label>
              <label>
                Sink (T)
                <input
                  aria-label="Flow sink node"
                  maxLength={32}
                  value={draft.sinkId}
                  onChange={e => setDraft(current => ({ ...current, sinkId: e.target.value.trim() }))}
                />
              </label>
            </div>
          )}
          <div className="ge-sliders">
            <label>
              Edge length ({draft.edgeLength}px)
              <input
                type="range"
                aria-label="Ideal edge length"
                min={70}
                max={240}
                step={5}
                value={draft.edgeLength}
                onChange={e => {
                  setDraft(current => ({ ...current, edgeLength: Number(e.target.value) }));
                  wakePhysics();
                }}
              />
            </label>
            <label>
              Node size ({draft.nodeRadius}px)
              <input
                type="range"
                aria-label="Node radius"
                min={14}
                max={34}
                step={1}
                value={draft.nodeRadius}
                onChange={e => setDraft(current => ({ ...current, nodeRadius: Number(e.target.value) }))}
              />
            </label>
          </div>
          <div className="ge-config-section">
            <div className="ge-config-head">
              <span className="micro-label">CONFIG</span>
              <button
                type="button"
                className="text-button ge-reset-colors"
                disabled={!hasCustomColors}
                onClick={() => setDraft(current => ({ ...current, nodeBg: 'auto', nodeColor: 'auto', edgeColor: 'auto' }))}
              >
                <RotateCcw size={12} /> Revert to default
              </button>
            </div>
            <div className="ge-color-grid">
              <label>
                <span>Node bg <small className="muted">{draft.nodeBg === 'auto' ? '(default)' : draft.nodeBg}</small></span>
                <input
                  type="color"
                  aria-label="Node background color"
                  value={palette.nodeFill}
                  onChange={e => setDraft(current => ({ ...current, nodeBg: e.target.value }))}
                />
              </label>
              <label>
                <span>Node color <small className="muted">{draft.nodeColor === 'auto' ? '(default)' : draft.nodeColor}</small></span>
                <input
                  type="color"
                  aria-label="Node color"
                  value={palette.nodeStroke}
                  onChange={e => setDraft(current => ({ ...current, nodeColor: e.target.value }))}
                />
              </label>
              <label>
                <span>Edge color <small className="muted">{draft.edgeColor === 'auto' ? '(default)' : draft.edgeColor}</small></span>
                <input
                  type="color"
                  aria-label="Edge color"
                  value={palette.edgeStroke}
                  onChange={e => setDraft(current => ({ ...current, edgeColor: e.target.value }))}
                />
              </label>
            </div>
            <div className="ge-config-actions">
              <button type="button" className="button secondary" onClick={fixAll} disabled={!parsed.nodes.length}>
                <Pin size={13} /> Fix all nodes
              </button>
              <button type="button" className="button secondary" onClick={unpinAll} disabled={!pinnedCount}>
                <PinOff size={13} /> Unfix all nodes
              </button>
              <button type="button" className="button secondary" onClick={handleArrangeAsTree} disabled={!parsed.nodes.length}>
                <GitFork size={13} /> Arrange as tree
              </button>
            </div>
          </div>
        </div>
        {!!parsed.issues.length && (
          <div className="ge-issues" role="status">
            {parsed.issues.map((issue, idx) => (
              <div key={`${issue.line ?? 'n'}-${idx}`}>
                <AlertTriangle size={12} style={{ verticalAlign: '-1px', marginRight: 6 }} />
                {issue.line !== null ? `Line ${issue.line}: ${issue.message}` : issue.message}
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="panel ge-canvas-panel">
        <div className="panel-header ge-canvas-header">
          <h2>Interactive layout</h2>
          <div className="ge-canvas-actions">
            <button
              type="button"
              className={`button secondary ge-gravity-btn ${draft.gravity ? 'active' : ''}`}
              aria-pressed={draft.gravity}
              onClick={() => {
                setDraft(current => ({ ...current, gravity: !current.gravity }));
              }}
            >
              {draft.gravity ? <Pause size={14} /> : <Play size={14} />}
              {draft.gravity ? 'Gravity ON' : 'Gravity OFF'}
            </button>
            <button type="button" className="button secondary" onClick={autoArrange} disabled={!parsed.nodes.length}>Auto arrange</button>
            <button type="button" className="button secondary" onClick={shake} disabled={!parsed.nodes.length}>
              <Shuffle size={14} /> Shake
            </button>
            {pinnedCount > 0 && (
              <button type="button" className="button subtle" onClick={unpinAll}>
                <PinOff size={14} /> Unpin ({pinnedCount})
              </button>
            )}
          </div>
        </div>

        <div className="ge-canvas-wrap">
          <svg
            ref={surface}
            className={`ge-canvas ${dragRef.current?.kind === 'pan' ? 'panning' : dragRef.current?.kind === 'node' ? 'dragging-node' : ''}`}
            role="application"
            aria-label="Graph editor canvas"
            tabIndex={0}
            onPointerDown={pointerDown}
            onPointerMove={pointerMove}
            onPointerUp={pointerUp}
            onPointerCancel={() => { dragRef.current = null; }}
          >
            <defs>
              <pattern id={gridId} width={24 * view.zoom} height={24 * view.zoom} patternUnits="userSpaceOnUse" x={view.x} y={view.y}>
                <circle cx={1} cy={1} r={1} fill="var(--ge-grid)" />
              </pattern>
            </defs>
            <rect width="100%" height="100%" fill={`url(#${gridId})`} pointerEvents="none" />
            <g ref={world} transform={`translate(${view.x},${view.y}) scale(${view.zoom})`}>
              {parsed.edges.map(edge => {
                const s = layoutRef.current.get(edge.source);
                const t = layoutRef.current.get(edge.target);
                if (!s || !t) return null;
                const geom = edgeGeometry(edge, s, t, draft.nodeRadius);
                const state = edgeVisualState(edge, draft.mode);
                const stroke = state === 'invalid' ? palette.invalidStroke : state === 'saturated' ? palette.saturatedStroke : state === 'zero' ? palette.zeroStroke : palette.edgeStroke;
                const strokeWidth = state === 'saturated' || state === 'invalid' ? 2.6 : 2;
                const pillWidth = Math.max(30, edge.weight.length * 8.5 + 14);
                return (
                  <g key={edge.id} data-edge-id={edge.id} data-edge-state={state}>
                    <path
                      d={geom.path}
                      fill="none"
                      stroke={stroke}
                      strokeWidth={strokeWidth}
                      strokeDasharray={state === 'zero' ? '5 4' : undefined}
                      strokeLinecap="round"
                    />
                    {directed && (
                      <polyline
                        points={graphArrowPoints(geom.endPos, geom.endAngle, 10)}
                        fill="none"
                        stroke={stroke}
                        strokeWidth={strokeWidth}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    )}
                    {draft.showLabels && edge.weight && (
                      <g pointerEvents="none">
                        <rect
                          x={geom.labelPos.x - pillWidth / 2}
                          y={geom.labelPos.y - 10}
                          width={pillWidth}
                          height={20}
                          rx={4}
                          fill={palette.labelBg}
                          stroke={stroke}
                          strokeWidth={1}
                        />
                        <text
                          x={geom.labelPos.x}
                          y={geom.labelPos.y + 4}
                          textAnchor="middle"
                          fontFamily="monospace"
                          fontSize={11}
                          fill={palette.labelText}
                        >
                          {edge.weight}
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}

              {parsed.nodes.map(node => {
                const pos = layoutRef.current.get(node.id);
                if (!pos) return null;
                const isSource = draft.mode === 'flow' && node.id === draft.sourceId;
                const isSink = draft.mode === 'flow' && node.id === draft.sinkId;
                const isUnbalanced = draft.mode === 'flow' && unbalancedSet.has(node.id);
                const stroke = isSource ? palette.sourceStroke : isSink ? palette.sinkStroke : isUnbalanced ? palette.unbalancedStroke : palette.nodeStroke;
                const labelColor = isSource ? palette.sourceStroke : isSink ? palette.sinkStroke : isUnbalanced ? palette.unbalancedStroke : palette.nodeText;
                const fontSize = node.id.length > 3 ? 11 : 14;
                return (
                  <g
                    key={node.id}
                    className={`ge-node ${pos.pinned ? 'pinned' : ''} ${isUnbalanced ? 'unbalanced' : ''}`}
                    data-node-id={node.id}
                    data-unbalanced={isUnbalanced ? 'true' : undefined}
                    transform={`translate(${pos.x},${pos.y})`}
                  >
                    <circle
                      r={draft.nodeRadius}
                      fill={palette.nodeFill}
                      stroke={stroke}
                      strokeWidth={isSource || isSink || isUnbalanced ? 2.8 : 2.2}
                    />
                    <text
                      y={fontSize * 0.35}
                      textAnchor="middle"
                      fontFamily="monospace"
                      fontWeight={600}
                      fontSize={fontSize}
                      fill={labelColor}
                      pointerEvents="none"
                    >
                      {node.id}
                    </text>
                  </g>
                );
              })}
            </g>
          </svg>

          {!parsed.nodes.length && (
            <div className="ge-empty">
              <Share2 size={24} />
              <strong>Enter edges to draw</strong>
              <span>Type lines like <code>1 2</code>, <code>1 2 5</code>, or <code>1 2 3/10</code> in Flow mode.</span>
            </div>
          )}

          <div className="wb-zoom">
            <button type="button" className="wb-tool" aria-label="Zoom out graph" onClick={() => zoom(1 / 1.2)}><ZoomOut size={17} /></button>
            <span>{Math.round(view.zoom * 100)}%</span>
            <button type="button" className="wb-tool" aria-label="Zoom in graph" onClick={() => zoom(1.2)}><ZoomIn size={17} /></button>
            <button type="button" className="wb-tool" aria-label="Fit graph" title="Fit graph" onClick={fit}><Scan size={17} /></button>
          </div>
        </div>

        {draft.mode === 'flow' && (
          <div className="ge-legend">
            <span className="ge-legend-item"><span className="ge-swatch source" /> Source ({draft.sourceId || '—'})</span>
            <span className="ge-legend-item"><span className="ge-swatch sink" /> Sink ({draft.sinkId || '—'})</span>
            <span className="ge-legend-item"><span className="ge-swatch saturated" /> Saturated (flow = cap)</span>
            <span className="ge-legend-item"><span className="ge-swatch zero" /> Zero flow</span>
            <span className="ge-legend-item"><span className="ge-swatch invalid" /> Invalid / overflow</span>
            <span className="ge-legend-item"><span className="ge-swatch unbalanced" /> Unbalanced node</span>
            {parsed.edges.length > 0 && parsed.flowSummary && (
              <span className={`tag ge-flow-status ${parsed.flowSummary.valid ? '' : 'warning'}`}>
                {parsed.flowSummary.valid
                  ? `VALID FLOW${parsed.flowSummary.netFlow !== null ? ` · VALUE ${parsed.flowSummary.netFlow}` : ''}`
                  : `INVALID FLOW · ${parsed.issues.length} ${parsed.issues.length === 1 ? 'ISSUE' : 'ISSUES'}`}
              </span>
            )}
          </div>
        )}

        <div className="ge-footer">
          <span>Draft saved locally · {parsed.nodes.length} nodes, {parsed.edges.length} edges</span>
          <span>Drag node to move · Click node to fix/unfix · Drag background to pan · Ctrl + scroll to zoom</span>
        </div>
      </section>
    </div>

    {exportError && <div className="error-box" role="alert"><Download size={14} /> {exportError}</div>}
  </div>;
}
