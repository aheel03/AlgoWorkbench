import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Play, Pause, SkipBack, SkipForward, StepBack, StepForward, RotateCcw, Info } from 'lucide-react';
import { ALGORITHMS, getAlgorithm, runAlgorithm, type VizScene, type VizTrace } from '../shared/visualizer.js';
import { useDraft } from './lib';
import type { AppContext } from './types';
import './visualizer.css';

type Draft = { algo: string; inputs: Record<string, string>; starts: Record<string, string>; directed: boolean };
const initialDraft: Draft = { algo: 'dfs', inputs: {}, starts: {}, directed: false };
const SPEEDS = [0.5, 1, 2, 4];
const NODE_RADIUS = 19;

function SceneView({ scene, width, height }: { scene: VizScene; width: number; height: number }) {
  const byId = new Map(scene.nodes.map(node => [node.id, node]));
  return <g transform={`translate(${(width - scene.width) / 2} ${(height - scene.height) / 2})`}>
    {scene.edges.map(edge => {
      const a = byId.get(edge.from), b = byId.get(edge.to);
      if (!a || !b) return null;
      const dx = b.x - a.x, dy = b.y - a.y;
      const length = Math.max(1, Math.hypot(dx, dy));
      const ux = dx / length, uy = dy / length;
      const px = -uy * edge.curve * 7, py = ux * edge.curve * 7;
      const x1 = a.x + px + ux * NODE_RADIUS, y1 = a.y + py + uy * NODE_RADIUS;
      const x2 = b.x + px - ux * NODE_RADIUS, y2 = b.y + py - uy * NODE_RADIUS;
      const arrow = edge.directed ? `${x2},${y2} ${x2 - ux * 11 + -uy * 5},${y2 - uy * 11 + ux * 5} ${x2 - ux * 11 - -uy * 5},${y2 - uy * 11 - ux * 5}` : '';
      return <g key={edge.id} className={`vz-edge status-${edge.status}`} data-vz-edge={edge.id}>
        <line x1={x1} y1={y1} x2={x2} y2={y2} />
        {edge.directed && <polygon points={arrow} />}
        {edge.label && <g className="vz-edge-label"><rect x={(a.x + b.x) / 2 + px - 14} y={(a.y + b.y) / 2 + py - 10} width={28} height={20} rx={3} /><text x={(a.x + b.x) / 2 + px} y={(a.y + b.y) / 2 + py + 4} textAnchor="middle">{edge.label}</text></g>}
      </g>;
    })}
    {scene.nodes.map(node => <g key={node.id} className={`vz-node status-${node.status}`} data-vz-node={node.id} data-status={node.status} transform={`translate(${node.x} ${node.y})`}>
      {(node.status === 'found' || node.status === 'centroid') && <circle className="vz-ring" r={NODE_RADIUS + 5} />}
      <circle r={NODE_RADIUS} />
      <text textAnchor="middle" dy="0.35em" className={node.label.length > 3 ? 'small' : ''}>{node.label}</text>
      {node.tag && <g className="vz-tag"><rect x={-(node.tag.length * 3.4 + 5)} y={-NODE_RADIUS - 22} width={node.tag.length * 6.8 + 10} height={17} rx={3} /><text textAnchor="middle" y={-NODE_RADIUS - 9}>{node.tag}</text></g>}
    </g>)}
    {!scene.nodes.length && <text className="vz-empty" x={scene.width / 2} y={scene.height / 2} textAnchor="middle">The tree is empty</text>}
  </g>;
}

export function Visualizer({ ctx, active }: { ctx: AppContext; active: boolean }) {
  const [draft, setDraft] = useDraft<Draft>(`awb-visualizer-${ctx.owner}`, initialDraft);
  const info = getAlgorithm(draft.algo) ?? ALGORITHMS[0];
  const input = draft.inputs[info.id] ?? info.example;
  const start = draft.starts[info.id] ?? '';
  const directed = Boolean(info.directedOption && draft.directed);
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const lastGood = useRef<{ id: string; trace: VizTrace } | null>(null);

  const result = useMemo(() => {
    try { return runAlgorithm(info.id, input, { start, directed }); }
    catch { return { ok: false as const, error: 'Something unexpected went wrong while building this visualization.' }; }
  }, [info.id, input, start, directed]);
  if (result.ok) lastGood.current = { id: info.id, trace: result.trace };
  const trace = result.ok ? result.trace : lastGood.current?.id === info.id ? lastGood.current.trace : null;
  const error = result.ok ? '' : result.error;

  useEffect(() => { if (result.ok) { setStep(0); setPlaying(false); } }, [result]);
  const last = trace ? trace.steps.length - 1 : 0;
  const index = Math.min(step, last);
  const current = trace?.steps[index];

  useEffect(() => {
    if (!playing || !active || !trace) return;
    if (index >= last) { setPlaying(false); return; }
    const timer = setTimeout(() => setStep(index + 1), 1100 / speed);
    return () => clearTimeout(timer);
  }, [playing, active, trace, index, last, speed]);
  useEffect(() => { if (!active) setPlaying(false); }, [active]);

  const update = (patch: Partial<Draft>) => setDraft(previous => ({ ...previous, ...patch }));
  const setInput = (value: string) => update({ inputs: { ...draft.inputs, [info.id]: value } });
  const goto = (next: number) => { setPlaying(false); setStep(Math.max(0, Math.min(last, next))); };
  const togglePlay = () => {
    if (!trace) return;
    if (playing) { setPlaying(false); return; }
    if (index >= last) setStep(0);
    setPlaying(true);
  };
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'ArrowRight') { event.preventDefault(); goto(index + 1); }
    else if (event.key === 'ArrowLeft') { event.preventDefault(); goto(index - 1); }
    else if (event.key === 'Home') { event.preventDefault(); goto(0); }
    else if (event.key === 'End') { event.preventDefault(); goto(last); }
    else if (event.key === ' ' && target.tagName !== 'BUTTON') { event.preventDefault(); togglePlay(); }
  }

  const groups = [...new Set(ALGORITHMS.map(algorithm => algorithm.group))];
  return <div className="page-content visualizer-page" hidden={!active} onKeyDown={onKeyDown}>
    <div className="page-heading">
      <div><div className="eyebrow"><span className="tiny-square" /> ALGORITHM VISUALIZER</div></div>
      <span className="tag">{trace ? `STEP ${index + 1} / ${trace.steps.length}` : 'NO TRACE'}</span>
    </div>
    <div className="vz-grid">
      <div className="vz-side">
        <section className="panel" aria-label="Choose an algorithm">
          <div className="panel-header"><h2>Algorithm</h2></div>
          <div className="vz-algos">
            {groups.map(group => <div key={group}>
              <div className="vz-group">{group}</div>
              {ALGORITHMS.filter(algorithm => algorithm.group === group).map(algorithm => <button key={algorithm.id} type="button" className={`vz-algo ${algorithm.id === info.id ? 'selected' : ''}`} aria-pressed={algorithm.id === info.id} onClick={() => update({ algo: algorithm.id })}>{algorithm.label}</button>)}
            </div>)}
          </div>
        </section>
        <section className="panel" aria-label="Input">
          <div className="panel-header"><h2>Input</h2><button type="button" className="button subtle vz-reset" onClick={() => { const { [info.id]: _removed, ...rest } = draft.inputs; update({ inputs: rest }); }} disabled={draft.inputs[info.id] === undefined}><RotateCcw size={13} /> Reset example</button></div>
          <textarea className="vz-textarea" aria-label="Algorithm input" spellCheck={false} value={input} onChange={event => setInput(event.target.value)} rows={9} />
          <div className="vz-format"><Info size={13} /><span>{info.format}</span></div>
          {(info.startLabel || info.directedOption) && <div className="vz-options">
            {info.startLabel && <label>{info.startLabel}<input aria-label={info.startLabel} value={start} placeholder="first node" maxLength={6} onChange={event => update({ starts: { ...draft.starts, [info.id]: event.target.value.trim() } })} /></label>}
            {info.directedOption && <label className="vz-check"><input type="checkbox" checked={directed} onChange={event => update({ directed: event.target.checked })} /> Directed edges</label>}
          </div>}
          {error && <div className="vz-error" role="alert">{error}{trace ? ' Showing the last valid input.' : ''}</div>}
        </section>
        <section className="panel" aria-label="About this algorithm">
          <div className="panel-header"><h2>About</h2><span className="tag">{info.time}</span></div>
          <div className="vz-about"><p>{info.summary}</p><p className="vz-complexity"><span>Time <strong>{info.time}</strong></span><span>Space <strong>{info.space}</strong></span></p></div>
        </section>
      </div>
      <div className="vz-main">
        <section className="panel vz-stage" aria-label="Visualization">
          <div className="panel-header"><h2>{info.label}</h2><div className="vz-legend" aria-label="Legend">{trace?.legend.map(item => <span key={`${item.kind}-${item.status}`} className={`vz-key ${item.kind}`}><i className={`vz-swatch ${item.kind} status-${item.status}`} />{item.label}</span>)}</div></div>
          <div className="vz-canvas-wrap">
            {trace && current ? <svg className="vz-canvas" viewBox={`0 0 ${trace.width} ${trace.height}`} role="img" aria-label={`${info.label}, step ${index + 1} of ${trace.steps.length}`}>
              <SceneView scene={current.scene} width={trace.width} height={trace.height} />
            </svg> : <div className="vz-placeholder">Fix the input to see the visualization.</div>}
          </div>
          <div className="vz-controls">
            <div className="vz-buttons" role="group" aria-label="Playback">
              <button type="button" className="vz-btn" aria-label="First step" onClick={() => goto(0)} disabled={!trace || index === 0}><SkipBack size={16} /></button>
              <button type="button" className="vz-btn" aria-label="Previous step" onClick={() => goto(index - 1)} disabled={!trace || index === 0}><StepBack size={16} /></button>
              <button type="button" className="button primary vz-play" aria-label={playing ? 'Pause' : 'Play'} onClick={togglePlay} disabled={!trace}>{playing ? <Pause size={16} /> : <Play size={16} />}{playing ? 'Pause' : index >= last && trace ? 'Replay' : 'Play'}</button>
              <button type="button" className="vz-btn" aria-label="Next step" onClick={() => goto(index + 1)} disabled={!trace || index >= last}><StepForward size={16} /></button>
              <button type="button" className="vz-btn" aria-label="Last step" onClick={() => goto(last)} disabled={!trace || index >= last}><SkipForward size={16} /></button>
            </div>
            <input className="vz-scrub" type="range" aria-label="Step position" min={0} max={last} value={index} disabled={!trace || last === 0} onChange={event => goto(Number(event.target.value))} />
            <label className="vz-speed">Speed<select aria-label="Playback speed" value={speed} onChange={event => setSpeed(Number(event.target.value))}>{SPEEDS.map(s => <option key={s} value={s}>{s}×</option>)}</select></label>
          </div>
          <p className="vz-message" role="status" aria-live="polite">{current?.message ?? 'Enter a valid input to begin.'}</p>
          <div className="vz-shortcuts"><kbd>←</kbd> <kbd>→</kbd> step · <kbd>Space</kbd> play/pause · <kbd>Home</kbd> <kbd>End</kbd> jump</div>
        </section>
        <div className="vz-lower">
          <section className="panel" aria-label="Pseudo-code">
            <div className="panel-header"><h2>Pseudo-code</h2></div>
            <ol className="vz-code">{info.code.map((line, i) => <li key={i} className={current?.line === i ? 'active' : ''} aria-current={current?.line === i ? 'step' : undefined}><code>{line || ' '}</code></li>)}</ol>
          </section>
          <section className="panel" aria-label="State">
            <div className="panel-header"><h2>State</h2></div>
            <div className="vz-aux">{current?.aux.map(block => <div key={block.title}>
              <h3>{block.title}{block.hint && <small>{block.hint}</small>}</h3>
              <div className="vz-chips">{block.items.length ? block.items.map((item, i) => <span key={`${item}-${i}`} className={`vz-chip ${block.mark === i ? 'marked' : ''}`}>{item}</span>) : <span className="vz-none">empty</span>}</div>
            </div>)}</div>
          </section>
        </div>
      </div>
    </div>
  </div>;
}
