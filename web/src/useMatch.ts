import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import type { Ball } from '../../shared/cricket';

export interface ChatMsg { id: string; userId: string; name: string; text: string; ts: number }
export interface Summary { game: number; innings: number; title: string; highlights: string[]; narrative: string; source: string; result: string | null }
export interface Row { rank: number; userId: string; name: string; points: number; correct: number; played: number; isAI: boolean }
export interface CatchUp { balls: number; runs: number; wickets: number; fours: number; sixes: number }
export interface Reaction { kind: string; userId: string; name: string }
export type Status = 'loading' | 'live' | 'reconnecting' | 'offline' | 'error';
export interface Extra {
  myPrediction: { bucket: string } | null;
  ai: { forecast: Record<string, number>; pick: string | null } | null;
  projected: number | null;
}

/** Snapshot over REST, then a socket that always resumes from the last seq it saw. */
export function useMatch(id: string, token: string | undefined, onReaction: (r: Reaction) => void) {
  const reactionRef = useRef(onReaction);
  reactionRef.current = onReaction;
  const [balls, setBalls] = useState<Ball[]>([]);
  const [status, setStatus] = useState<Status>('loading');
  const [chat, setChat] = useState<ChatMsg[]>([]);
  const [summaries, setSummaries] = useState<Summary[]>([]);
  const [leaderboard, setLeaderboard] = useState<Row[] | null>(null);
  const [extra, setExtra] = useState<Extra>({ myPrediction: null, ai: null, projected: null });
  const [viewers, setViewers] = useState(0);
  const [latest, setLatest] = useState<Ball | null>(null);
  const [catchUp, setCatchUp] = useState<CatchUp | null>(null);
  const seq = useRef(0);
  const tokenRef = useRef(token);
  tokenRef.current = token;

  const refresh = useCallback(async () => {
    const s = await api(`/matches/${id}`, { token: tokenRef.current });
    setExtra({ myPrediction: s.myPrediction, ai: s.ai, projected: s.projected });
    setSummaries(s.summaries);
    setChat(prev => merge(s.chat, prev));
    return s;
  }, [id]);
  const loadBoard = useCallback(() => api(`/matches/${id}/leaderboard`).then(r => setLeaderboard(r.leaderboard)).catch(() => {}), [id]);

  useEffect(() => {
    let ws: WebSocket | null = null;
    let stopped = false;
    let attempt = 0;
    let timer: number | undefined;
    let gap: Ball[] | null = null; // balls replayed after a reconnect

    const append = (b: Ball) => {
      if (b.seq <= seq.current) return;
      seq.current = b.seq;
      setBalls(prev => (prev.length && prev[0].game !== b.game ? [b] : [...prev, b]));
    };

    const connect = () => {
      if (stopped) return;
      const since = seq.current;
      ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?matchId=${id}&since=${since}`);
      // If the server's history was reset (say a redeploy on ephemeral disk), start over instead of waiting for old seqs.
      if (attempt > 0) refresh().then(s => { if (s.seq < since) { seq.current = s.seq; setBalls(s.balls); ws?.close(); } }).catch(() => {});
      ws.onmessage = ev => {
        const m = JSON.parse(ev.data);
        if (m.type === 'ball') {
          append(m);
          if (gap) gap.push(m); else setLatest(m);
        } else if (m.type === 'synced') {
          if (gap && gap.length >= 2) {
            setCatchUp({
              balls: gap.length, runs: gap.reduce((t, b) => t + b.runs + b.extras, 0),
              wickets: gap.filter(b => b.wicket).length, fours: gap.filter(b => b.runs === 4).length,
              sixes: gap.filter(b => b.runs === 6).length,
            });
            refresh().catch(() => {});
          }
          gap = null;
          attempt = 0;
          setStatus('live');
        } else if (m.type === 'commentary') {
          setBalls(prev => prev.map(b => (b.seq === m.seq ? { ...b, commentary: m.text, commentarySource: 'ai' } : b)));
        } else if (m.type === 'chat') setChat(prev => merge(prev, [m.message]));
        else if (m.type === 'leaderboard') setLeaderboard(m.leaderboard);
        else if (m.type === 'summary') setSummaries(prev => [m.summary, ...prev].slice(0, 2));
        else if (m.type === 'hello') setViewers(m.viewers);
        else if (m.type === 'reaction') reactionRef.current(m);
      };
      ws.onclose = () => {
        if (stopped) return;
        setStatus(navigator.onLine ? 'reconnecting' : 'offline');
        gap = [];
        // Backoff with jitter so a server restart does not bring every fan back in the same instant.
        const wait = Math.min(10_000, 500 * 2 ** attempt++) * (0.5 + Math.random());
        timer = window.setTimeout(connect, wait);
      };
    };

    const start = async () => {
      try {
        const s = await refresh();
        seq.current = s.seq;
        setBalls(s.balls);
        setViewers(s.viewers);
        loadBoard();
        connect();
      } catch {
        if (stopped) return;
        // Show the last scorecard this device saw.
        try { const saved: Ball[] = JSON.parse(localStorage.getItem(`kb.balls.${id}`) ?? '[]'); setBalls(prev => (prev.length ? prev : saved)); } catch { /* none */ }
        setStatus(navigator.onLine ? 'error' : 'offline');
        timer = window.setTimeout(start, 4000);
      }
    };
    void start();

    const online = () => { attempt = 0; if (ws && ws.readyState === WebSocket.CLOSED) { clearTimeout(timer); connect(); } };
    const offline = () => ws?.close();
    addEventListener('online', online);
    addEventListener('offline', offline);
    return () => {
      stopped = true;
      clearTimeout(timer);
      ws?.close();
      removeEventListener('online', online);
      removeEventListener('offline', offline);
    };
  }, [id, refresh, loadBoard]);

  useEffect(() => {
    if (balls.length) try { localStorage.setItem(`kb.balls.${id}`, JSON.stringify(balls)); } catch { /* storage full or blocked */ }
  }, [balls, id]);

  // The open over changes with every over (and on login), so re-read prediction state then.
  const last = balls[balls.length - 1];
  const overKey = last ? `${last.game}.${last.innings}.${last.over}.${last.overEnd}` : '';
  useEffect(() => {
    if (!overKey) return;
    const t = setTimeout(() => refresh().catch(() => {}), Math.random() * 1000); // spread the herd
    return () => clearTimeout(t);
  }, [overKey, token, refresh]);

  return { balls, status, chat, summaries, leaderboard, extra, setExtra, viewers, latest, catchUp, setCatchUp };
}

function merge(a: ChatMsg[], b: ChatMsg[]) {
  const map = new Map([...a, ...b].map(m => [m.id, m]));
  return [...map.values()].sort((x, y) => x.ts - y.ts).slice(-80);
}
