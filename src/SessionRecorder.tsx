import { useEffect, useRef, useState } from 'react';
import { Circle, Square } from 'lucide-react';
import { ErrorBox, Modal } from './components';
import { api, errorMessage } from './lib';
import type { AppContext } from './types';
import { buttonActions, MAX_SESSION_EVENTS, navigationKeys, sessionPages, shortcutKeys } from '../shared/session-log.js';
import './session-logs.css';

type Recording = { id: string; startedAt: number; endedAt: number | null; events: [number, string, string][] };

export function SessionRecorder({ ctx, page, onPublished }: { ctx: AppContext; page: string; onPublished: () => void }) {
  const storageKey = `awb-session-log-${ctx.owner}`;
  const [initial] = useState<Recording | null>(() => {
    try { return JSON.parse(sessionStorage.getItem(storageKey) ?? 'null'); }
    catch { return null; }
  });
  const recording = useRef(initial);
  const [phase, setPhase] = useState(initial ? initial.endedAt === null ? 'recording' : 'stopped' : 'idle');
  const [dialog, setDialog] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const currentPage = useRef(page);
  currentPage.current = page;

  function persist() {
    try {
      if (recording.current) sessionStorage.setItem(storageKey, JSON.stringify(recording.current));
      else sessionStorage.removeItem(storageKey);
    } catch { /* Recording is still available in this page. */ }
  }

  function append(action: string) {
    const log = recording.current;
    if (!log || log.endedAt !== null || !sessionPages.includes(currentPage.current)) return;
    const elapsed = Math.max(log.events.at(-1)?.[0] ?? 0, Date.now() - log.startedAt);
    log.events.push([elapsed, currentPage.current, action]);
    if (log.events.length === MAX_SESSION_EVENTS) {
      log.endedAt = log.startedAt + elapsed;
      persist();
      setPhase('stopped');
      setDialog(true);
    }
  }

  useEffect(() => {
    if (phase !== 'recording') return;
    function click(event: MouseEvent) {
      if (!(event.target instanceof Element) || event.target.closest('[data-session-control]')) return;
      const control = event.target.closest('button, [role="button"], [role="tab"], a[href], input, textarea, select, label, summary');
      if (!control) return;
      const label = [control.getAttribute('data-session-action'), control.getAttribute('aria-label'),
        control.getAttribute('title'), control.textContent?.trim()]
        .find(value => value && buttonActions.includes(value));
      if (control.matches('a[href]')) { append(label ? `Link: ${label}` : 'Link opened'); return; }
      if (control.matches('input, textarea, select, label')) { append(label ? `Control: ${label}` : 'Control clicked'); return; }
      append(label ?? 'Button pressed');
    }
    function keydown(event: KeyboardEvent) {
      const target = event.target;
      const element = target instanceof Element ? target : null;
      if (element?.closest('input[type="password"]') || event.isComposing) return;
      const editable = element?.closest('input, textarea, select, [contenteditable], [role="textbox"]');
      const key = event.key === ' ' ? 'Space' : event.key;
      const shortcutKey = key.length === 1 ? key.toUpperCase() : key;
      if (!event.altKey && event.ctrlKey !== event.metaKey && shortcutKeys.includes(shortcutKey)) {
        append(`Key: ${event.metaKey ? 'Meta' : 'Ctrl'}+${event.shiftKey ? 'Shift+' : ''}${shortcutKey}`);
      } else {
        append(!editable && navigationKeys.includes(key) ? `Key: ${key}` : 'Key pressed');
      }
    }
    document.addEventListener('click', click, true);
    document.addEventListener('keydown', keydown, true);
    window.addEventListener('pagehide', persist);
    const timer = window.setInterval(persist, 1000);
    return () => {
      document.removeEventListener('click', click, true);
      document.removeEventListener('keydown', keydown, true);
      window.removeEventListener('pagehide', persist);
      window.clearInterval(timer);
      persist();
    };
  }, [phase, storageKey]);

  useEffect(() => { if (phase === 'recording') append('Page opened'); }, [page, phase]);

  function start() {
    recording.current = { id: crypto.randomUUID(), startedAt: Date.now(), endedAt: null, events: [] };
    persist();
    setDialog(false);
    setPhase('recording');
  }

  function stop() {
    const log = recording.current;
    if (!log || log.endedAt !== null) return;
    log.endedAt = Math.max(Date.now(), log.startedAt + (log.events.at(-1)?.[0] ?? 0));
    persist();
    setPhase('stopped');
    setDialog(true);
  }

  function clear() {
    recording.current = null;
    persist();
    setDialog(false);
    setError(null);
    setPhase('idle');
  }

  async function publish() {
    const log = recording.current;
    if (!log || log.endedAt === null || saving) return;
    setSaving(true);
    setError(null);
    try {
      await api(ctx, `/session-logs/${log.id}`, {
        method: 'PUT',
        body: JSON.stringify({ started_at: new Date(log.startedAt).toISOString(), ended_at: new Date(log.endedAt).toISOString(), events: log.events }),
      });
      clear();
      onPublished();
      ctx.notify('Session log published to your profile.');
    } catch (error) { setError(errorMessage(error)); }
    finally { setSaving(false); }
  }

  const label = phase === 'recording' ? 'Stop recording' : phase === 'stopped' ? 'Publish session log' : 'Start session';
  return <>
    <button type="button" data-session-control className={`button secondary session-control ${phase === 'recording' ? 'recording' : ''}`}
      aria-label={label} title={label} onClick={phase === 'recording' ? stop : () => setDialog(true)}>
      {phase === 'recording' ? <Square size={14} /> : <Circle size={14} />}
      <span>{label}</span>
    </button>
    {dialog && <Modal title={label} onClose={() => { if (!saving) setDialog(false); }}>
      {phase === 'idle' ? <>
        <p>Record page visits, button actions, and keypress events in this tab. Typed characters, field values, and clipboard contents are excluded.</p>
        <p className="muted">Recording stops at 5,000 events or when you press Stop recording. After you publish, anyone can download the JSON log from your public profile.</p>
        <div className="actions modal-actions"><button className="button primary" onClick={start}>Start recording</button></div>
      </> : <>
        <p>{recording.current?.events.length ?? 0} events recorded. Publishing makes this log downloadable from your public profile.</p>
        <ErrorBox message={error} />
        <div className="actions modal-actions">
          <button className="button secondary" disabled={saving} onClick={clear}>Discard log</button>
          <button className="button primary" disabled={saving} onClick={() => void publish()}>{saving ? 'Publishing…' : 'Publish log'}</button>
        </div>
      </>}
    </Modal>}
  </>;
}
