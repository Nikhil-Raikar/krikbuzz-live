import { useEffect, useMemo, useRef, useState } from 'react';
import { buildCards } from '../../../shared/cricket';
import { api, type Session } from '../api';
import { useMatch, type Status } from '../useMatch';
import { playMoment, type Moment } from '../fx';
import { registration, subscribe } from '../alerts';
import { Hero } from './Hero';
import { Feed } from './Feed';
import { Scorecard } from './Insights';
import { Predict } from './Predict';
import { Chat } from './Chat';
import { Ask } from './Ask';
import { Celebration } from './Moment';

const TABS = { Live: ['🏏', 'Live'], Scorecard: ['📊', 'Scores'], Predict: ['🎯', 'Call it'], Chat: ['📣', 'Stands'], Ask: ['🙋', 'Ask'] } as const;
type Tab = keyof typeof TABS;

export function MatchCentre({ id, session, alerts, needLogin, onStatus, launch }: {
  id: string; session: Session | null; alerts: boolean; needLogin: () => void;
  onStatus: (s: Status, viewers: number) => void; launch: (kind: string, name: string) => void;
}) {
  const [tab, setTab] = useState<Tab>('Live');
  const [show, setShow] = useState<{ seq: number; kind: Moment; who: string } | null>(null);
  const [wide, setWide] = useState(() => matchMedia('(min-width: 900px)').matches);
  const m = useMatch(id, session?.token, r => { if (r.userId !== session?.user.id) launch(r.kind, r.name); });
  const cards = useMemo(() => buildCards(m.balls), [m.balls]);
  const pushOk = useRef(false);

  useEffect(() => onStatus(m.status, m.viewers), [m.status, m.viewers]);
  useEffect(() => {
    const q = matchMedia('(min-width: 900px)');
    const on = () => setWide(q.matches);
    q.addEventListener('change', on);
    return () => q.removeEventListener('change', on);
  }, []);
  // Alerts follow the match you are watching.
  useEffect(() => {
    pushOk.current = false;
    if (alerts && session) subscribe(id, session.token).then(() => { pushOk.current = true; }).catch(() => {});
  }, [alerts, id, session?.token]);

  useEffect(() => {
    const b = m.latest;
    const kind: Moment | null = !b ? null : b.wicket ? 'wicket' : b.runs === 6 ? 'six' : b.runs === 4 ? 'four' : null;
    if (!b || !kind) return;
    const who = kind === 'wicket' ? `${b.wicket!.playerOut} is out` : b.batter;
    playMoment(`${id}:${b.seq}`, kind);
    // Fallback where push is unavailable: tell a fan whose tab is in the background.
    if (alerts && !pushOk.current && kind !== 'four' && document.hidden && window.Notification?.permission === 'granted')
      registration().then(r => r.showNotification(kind === 'wicket' ? '☝️ HOWZAT!' : '🚀 SIX!', { body: who, tag: `kb-${id}-${b.seq}`, icon: `/alert-${kind}.png`, silent: true })).catch(() => {});
    setShow({ seq: b.seq, kind, who });
    const t = setTimeout(() => setShow(null), kind === 'four' ? 1500 : 2400);
    return () => clearTimeout(t);
  }, [m.latest]);

  const react = (kind: string) => {
    if (!session) return needLogin();
    launch(kind, 'You');
    api(`/matches/${id}/react`, { token: session.token, body: { kind } }).catch(() => {});
  };

  const names = wide ? (Object.keys(TABS) as Tab[]).filter(t => t !== 'Live') : (Object.keys(TABS) as Tab[]);
  const active: Tab = wide && tab === 'Live' ? 'Chat' : tab;
  const onTabKey = (e: React.KeyboardEvent) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = names[(names.indexOf(active) + step + names.length) % names.length];
    setTab(next);
    document.getElementById(`tab-${next}`)?.focus();
  };

  if (!m.balls.length)
    return m.status === 'error' || m.status === 'offline'
      ? <div className="empty-state card" role="alert"><p>Can’t reach the ground right now. Retrying automatically.</p><button onClick={() => location.reload()}>Retry now</button></div>
      : <div aria-busy="true" aria-label="Loading match"><div className="skeleton tall" /><div className="skeleton" /><div className="skeleton" /></div>;

  const panel =
    active === 'Live' ? <Feed balls={m.balls} summaries={m.summaries} />
      : active === 'Scorecard' ? <Scorecard balls={m.balls} cards={cards} />
        : active === 'Predict' ? <Predict matchId={id} balls={m.balls} extra={m.extra} setExtra={m.setExtra} rows={m.leaderboard} session={session} needLogin={needLogin} />
          : active === 'Chat' ? <Chat matchId={id} messages={m.chat} session={session} needLogin={needLogin} onReact={react} />
            : <Ask matchId={id} striker={m.balls[m.balls.length - 1].next.striker} session={session} needLogin={needLogin} />;

  return (
    <>
      {m.catchUp && (
        <p className="notice" role="status">
          <b>While you were away:</b> {m.catchUp.balls} balls, {m.catchUp.runs} runs, {m.catchUp.wickets} wickets, {m.catchUp.fours} fours, {m.catchUp.sixes} sixes.
          <button className="link" onClick={() => m.setCatchUp(null)}>Got it</button>
        </p>
      )}
      {session?.user.role === 'admin' && <Admin id={id} token={session.token} />}
      <div className="layout">
        <div>
          <Hero balls={m.balls} cards={cards} projected={m.extra.projected} />
          {wide && <Feed balls={m.balls} summaries={m.summaries} />}
        </div>
        <div>
          <div role="tablist" aria-label="Match sections" className="tabs">
            {names.map(t => (
              <button key={t} id={`tab-${t}`} role="tab" aria-selected={active === t} aria-controls="panel" tabIndex={active === t ? 0 : -1}
                onClick={() => setTab(t)} onKeyDown={onTabKey}><span aria-hidden="true">{TABS[t][0]}</span>{TABS[t][1]}</button>
            ))}
          </div>
          <div id="panel" role="tabpanel" aria-labelledby={`tab-${active}`}>{panel}</div>
        </div>
      </div>
      {show && <Celebration key={show.seq} kind={show.kind} who={show.who} />}
    </>
  );
}

function Admin({ id, token }: { id: string; token: string }) {
  const [msg, setMsg] = useState('');
  const run = (body: object) => api(`/matches/${id}/simulate`, { token, body }).then(() => setMsg('Done'), e => setMsg(e.message));
  return (
    <details className="admin card">
      <summary>Admin: run the simulator</summary>
      {['4', '6', 'W', 'wide'].map(o => <button key={o} className="ghost" onClick={() => run({ action: 'ball', outcome: o })}>Bowl {o}</button>)}
      <button className="ghost" onClick={() => run({ action: 'pause' })}>Pause 60s</button>
      <button className="ghost" onClick={() => run({ action: 'resume' })}>Resume</button>
      <button className="ghost" onClick={() => run({ action: 'restart' })}>New match</button>
      <span role="status">{msg}</span>
    </details>
  );
}
