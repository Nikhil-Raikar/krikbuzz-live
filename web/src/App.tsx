import { useEffect, useMemo, useRef, useState } from 'react';
import { buildCards } from '../../shared/cricket';
import { api, session as stored, type Session } from './api';
import { useMatch } from './useMatch';
import { roar, unlockAudio } from './fx';
import { Hero } from './components/Hero';
import { Feed } from './components/Feed';
import { Scorecard } from './components/Insights';
import { Predict } from './components/Predict';
import { Chat } from './components/Chat';
import { Ask } from './components/Ask';
import { AuthDialog } from './components/Auth';

const TABS = ['Live', 'Scorecard', 'Predict', 'Chat', 'Ask'] as const;
type Tab = (typeof TABS)[number];

const b64 = (s: string) => Uint8Array.from(atob((s + '='.repeat((4 - (s.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

export function App() {
  const [session, setSession] = useState<Session | null>(stored.load);
  const [login, setLogin] = useState(false);
  const [tab, setTab] = useState<Tab>('Live');
  const [sound, setSound] = useState(false);
  const [alerts, setAlerts] = useState(false);
  const [notice, setNotice] = useState('');
  const [flash, setFlash] = useState<{ seq: number; kind: 'four' | 'six' | 'wicket' } | null>(null);
  const [wide, setWide] = useState(() => matchMedia('(min-width: 900px)').matches);
  const m = useMatch('demo', session?.token);
  const cards = useMemo(() => buildCards(m.balls), [m.balls]);
  const soundRef = useRef(sound);
  soundRef.current = sound;

  useEffect(() => {
    const q = matchMedia('(min-width: 900px)');
    const on = () => setWide(q.matches);
    q.addEventListener('change', on);
    return () => q.removeEventListener('change', on);
  }, []);
  useEffect(() => {
    const b = m.latest;
    const kind = !b ? null : b.wicket ? 'wicket' : b.runs === 6 ? 'six' : b.runs === 4 ? 'four' : null;
    if (!kind) return;
    setFlash({ seq: b!.seq, kind });
    if (soundRef.current) roar(kind);
    const t = setTimeout(() => setFlash(null), 1600);
    return () => clearTimeout(t);
  }, [m.latest]);
  // A stored token may have expired.
  useEffect(() => {
    if (session) api('/auth/me', { token: session.token }).catch(e => { if (e.status === 401) save(null); });
  }, []);

  const save = (s: Session | null) => { stored.save(s); setSession(s); };
  const needLogin = () => setLogin(true);

  async function toggleAlerts() {
    if (!session) return needLogin();
    try {
      if (!('PushManager' in window)) throw new Error('This browser does not support push alerts. On iPhone, add the app to your home screen first.');
      const reg = await navigator.serviceWorker.ready;
      const current = await reg.pushManager.getSubscription();
      if (alerts && current) {
        await api('/matches/demo/push', { method: 'DELETE', token: session.token, body: { endpoint: current.endpoint } });
        await current.unsubscribe();
        setAlerts(false);
        return setNotice('Wicket alerts off');
      }
      if ((await Notification.requestPermission()) !== 'granted') throw new Error('Notifications are blocked in your browser settings');
      const { key } = await api('/push/key');
      const sub = current ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(key) }));
      await api('/matches/demo/push', { token: session.token, body: { subscription: sub.toJSON() } });
      setAlerts(true);
      setNotice('Wicket alerts on');
    } catch (e: any) { setNotice(e.message); }
  }

  const onTabKey = (e: React.KeyboardEvent, tabs: readonly Tab[], active: Tab) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = tabs[(tabs.indexOf(active) + step + tabs.length) % tabs.length];
    setTab(next);
    document.getElementById(`tab-${next}`)?.focus();
  };

  const tabs = wide ? TABS.filter(t => t !== 'Live') : TABS;
  const active = wide && tab === 'Live' ? 'Scorecard' : tab;
  const panel = (t: Tab) =>
    t === 'Live' ? <Feed balls={m.balls} summaries={m.summaries} />
      : t === 'Scorecard' ? <Scorecard balls={m.balls} cards={cards} />
        : t === 'Predict' ? <Predict balls={m.balls} extra={m.extra} setExtra={m.setExtra} rows={m.leaderboard} session={session} needLogin={needLogin} />
          : t === 'Chat' ? <Chat messages={m.chat} session={session} needLogin={needLogin} burst={m.burst} />
            : <Ask session={session} needLogin={needLogin} />;

  return (
    <>
      <a href="#main" className="skip">Skip to content</a>
      <header className="top">
        <span className="brand">KRIK<b>BUZZ</b></span>
        <span className={`status ${m.status}`} role="status">
          {m.status === 'live' ? `LIVE · ${m.viewers} in` : m.status === 'loading' ? 'Connecting…' : m.status === 'reconnecting' ? 'Reconnecting…' : m.status === 'offline' ? 'Offline · saved score' : 'Retrying…'}
        </span>
        <button className="icon" aria-pressed={sound} aria-label="Crowd sound" onClick={() => { unlockAudio(); setSound(!sound); }}>{sound ? '🔊' : '🔇'}</button>
        <button className="icon" aria-pressed={alerts} aria-label="Wicket alerts" onClick={toggleAlerts}>{alerts ? '🔔' : '🔕'}</button>
        {session
          ? <button className="ghost small" onClick={() => { save(null); m.setExtra({ ...m.extra, myPrediction: null }); }} title={session.user.email}>Log out</button>
          : <button className="small" onClick={needLogin}>Log in</button>}
      </header>
      {notice && <p className="notice" role="status">{notice} <button className="link" onClick={() => setNotice('')}>Dismiss</button></p>}
      {m.catchUp && (
        <p className="notice" role="status">
          <b>While you were away:</b> {m.catchUp.balls} balls, {m.catchUp.runs} runs, {m.catchUp.wickets} wickets, {m.catchUp.fours}×4, {m.catchUp.sixes}×6
          <button className="link" onClick={() => m.setCatchUp(null)}>Got it</button>
        </p>
      )}
      {session?.user.role === 'admin' && <Admin token={session.token} />}
      <main id="main">
        {!m.balls.length ? (
          m.status === 'error' || m.status === 'offline'
            ? <div className="empty-state card" role="alert"><p>Can’t reach the ground right now. Retrying automatically.</p><button onClick={() => location.reload()}>Retry now</button></div>
            : <div aria-busy="true" aria-label="Loading match"><div className="skeleton tall" /><div className="skeleton" /><div className="skeleton" /></div>
        ) : (
          <div className="layout">
            <div className="left">
              <Hero balls={m.balls} cards={cards} projected={m.extra.projected} />
              {wide && <Feed balls={m.balls} summaries={m.summaries} />}
            </div>
            <div className="right">
              <div role="tablist" aria-label="Match sections" className="tabs">
                {tabs.map(t => (
                  <button key={t} id={`tab-${t}`} role="tab" aria-selected={active === t} aria-controls="panel" tabIndex={active === t ? 0 : -1}
                    onClick={() => setTab(t)} onKeyDown={e => onTabKey(e, tabs, active)}>{t}</button>
                ))}
              </div>
              <div id="panel" role="tabpanel" aria-labelledby={`tab-${active}`}>{panel(active)}</div>
            </div>
          </div>
        )}
      </main>
      {flash && <div key={flash.seq} className={`flash ${flash.kind}`} aria-hidden="true"><span>{flash.kind === 'wicket' ? 'WICKET!' : flash.kind === 'six' ? 'SIX!' : 'FOUR!'}</span></div>}
      {login && !session && <AuthDialog onClose={() => setLogin(false)} onDone={s => { save(s); setLogin(false); }} />}
    </>
  );
}

function Admin({ token }: { token: string }) {
  const [msg, setMsg] = useState('');
  const run = (body: object) => api('/matches/demo/simulate', { token, body }).then(() => setMsg('Done'), e => setMsg(e.message));
  return (
    <details className="admin card">
      <summary>Admin · simulator</summary>
      {['4', '6', 'W', 'wide'].map(o => <button key={o} className="ghost" onClick={() => run({ action: 'ball', outcome: o })}>Bowl {o}</button>)}
      <button className="ghost" onClick={() => run({ action: 'pause' })}>Pause 60s</button>
      <button className="ghost" onClick={() => run({ action: 'resume' })}>Resume</button>
      <button className="ghost" onClick={() => run({ action: 'restart' })}>New match</button>
      <span role="status">{msg}</span>
    </details>
  );
}
