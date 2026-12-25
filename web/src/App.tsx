import { useCallback, useEffect, useState } from 'react';
import { matchById } from '../../shared/matches';
import { api, session as stored, type Session } from './api';
import type { Status } from './useMatch';
import { unlockAudio } from './fx';
import { listenForPush } from './alerts';
import { MatchCentre } from './components/MatchCentre';
import { Dashboard } from './components/Dashboard';
import { Report } from './components/Report';
import { AuthDialog } from './components/Auth';
import { AlertsDialog } from './components/Alerts';
import { FloatingLayer, useFloating } from './components/Reactions';

const readAlerts = () => { try { return localStorage.getItem('kb.alerts') === 'on'; } catch { return false; } };

export function App() {
  const [session, setSession] = useState<Session | null>(stored.load);
  const [login, setLogin] = useState(false);
  const [settings, setSettings] = useState(false);
  const [alerts, setAlertsState] = useState(readAlerts);
  const [hash, setHash] = useState(location.hash);
  const [toast, setToast] = useState('');
  const [live, setLive] = useState<{ status: Status; viewers: number }>({ status: 'loading', viewers: 0 });
  const floating = useFloating();

  useEffect(() => {
    const onHash = () => { setHash(location.hash); scrollTo(0, 0); };
    addEventListener('hashchange', onHash);
    // Browsers keep audio locked until the first tap.
    const unlock = () => unlockAudio();
    addEventListener('pointerdown', unlock, { once: true });
    addEventListener('keydown', unlock, { once: true });
    const off = listenForPush(a => { setToast(`${a.title}. ${a.body}`); setTimeout(() => setToast(''), 4000); });
    return () => { removeEventListener('hashchange', onHash); off(); };
  }, []);
  // A stored token may have expired.
  useEffect(() => {
    if (session) api('/auth/me', { token: session.token }).catch(e => { if (e.status === 401) save(null); });
  }, []);

  const save = (s: Session | null) => { stored.save(s); setSession(s); location.hash = ''; };
  const setAlerts = (on: boolean) => { setAlertsState(on); try { localStorage.setItem('kb.alerts', on ? 'on' : 'off'); } catch { /* private mode */ } };
  const needLogin = () => setLogin(true);
  const onStatus = useCallback((status: Status, viewers: number) => setLive({ status, viewers }), []);

  // Guests get the live derby. Fans who log in choose from the dashboard.
  const [, page, arg, game] = hash.split('/');
  const view = !session ? { name: 'match' as const, id: 'demo' }
    : page === 'match' && matchById(arg)?.status === 'live' ? { name: 'match' as const, id: arg }
      : page === 'history' && matchById(arg) ? { name: 'report' as const, id: arg }
        : { name: 'home' as const, id: 'demo' };

  return (
    <>
      <a href="#main" className="skip" onClick={e => { e.preventDefault(); document.getElementById('main')?.focus(); }}>Skip to content</a>
      <header className="top">
        {session && view.name !== 'home' && <a href="#/" className="back" aria-label="All matches">‹</a>}
        <a href="#/" className="brand"><span aria-hidden="true" className="logo" />Krikbuzz</a>
        {view.name === 'match' && (
          <span className={`status ${live.status}`} role="status">
            {live.status === 'live' ? `LIVE, ${live.viewers} in` : live.status === 'loading' ? 'Connecting…' : live.status === 'offline' ? 'Offline, saved score' : 'Reconnecting…'}
          </span>
        )}
        <button className="icon push" aria-label="Sounds and alerts" onClick={() => setSettings(true)}>{alerts ? '🔔' : '🔕'}</button>
        {session ? <button className="small ghost" onClick={() => save(null)} title={session.user.email}>Log out</button>
          : <button className="small" onClick={needLogin}>Log in</button>}
      </header>
      <main id="main" tabIndex={-1}>
        {!session && (
          <p className="guest">You’re watching as a guest. <button className="link" onClick={needLogin}>Log in</button> to pick any match, predict, chat and see past results.</p>
        )}
        {view.name === 'match' ? <MatchCentre key={view.id} id={view.id} session={session} alerts={alerts} needLogin={needLogin} onStatus={onStatus} launch={floating.launch} />
          : view.name === 'report' ? <Report key={`${arg}.${game}`} matchId={arg} game={game} />
            : <Dashboard session={session!} />}
      </main>
      <FloatingLayer items={floating.items} />
      {toast && <p className="toast" role="status">{toast}</p>}
      {settings && <AlertsDialog session={session} matchId={view.id} alerts={alerts} setAlerts={setAlerts} needLogin={needLogin} onClose={() => setSettings(false)} />}
      {login && !session && <AuthDialog onClose={() => setLogin(false)} onDone={s => { save(s); setLogin(false); }} />}
    </>
  );
}
