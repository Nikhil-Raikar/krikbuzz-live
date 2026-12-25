import { useEffect, useRef, useState } from 'react';
import { api, type Session } from '../api';
import { playMoment, setSound, soundOn, unlockAudio, type Moment } from '../fx';
import { pushSupported, subscribe, unsubscribe, whyUnsupported } from '../alerts';

export function AlertsDialog({ session, matchId, alerts, setAlerts, needLogin, onClose }: {
  session: Session | null; matchId: string; alerts: boolean; setAlerts: (on: boolean) => void; needLogin: () => void; onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [sound, setSoundState] = useState(soundOn);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { ref.current?.showModal(); }, []);

  const preview = (kind: Moment) => { unlockAudio(); setTimeout(() => playMoment(`preview:${Date.now()}`, kind), 60); };

  async function toggle() {
    if (!session) { onClose(); return needLogin(); }
    setMsg('');
    if (alerts) {
      setAlerts(false);
      await unsubscribe(matchId, session.token).catch(() => {});
      return setMsg('Notifications are off.');
    }
    if (!pushSupported()) return setMsg(whyUnsupported());
    // Ask first, straight from the tap: some browsers refuse the prompt otherwise.
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') return setMsg('Notifications are blocked. Allow them for this site in your browser settings, then try again.');
    setBusy(true);
    try { await subscribe(matchId, session.token); setMsg('Notifications are on for sixes and wickets.'); }
    catch (e: any) { setMsg(`Could not reach your browser’s push service (${e.message}). Alerts will still show while this tab is open.`); }
    setAlerts(true);
    setBusy(false);
  }

  async function test(kind: 'six' | 'wicket') {
    unlockAudio();
    setMsg('Sending…');
    try {
      const r = await api('/push/test', { token: session!.token, body: { kind } });
      setMsg(r.sent ? 'Sent. It should appear within a few seconds. If not, check that your phone or computer allows notifications from the browser.'
        : r.failed ? 'The push service rejected it. Turn notifications off and on again.' : 'This device is not subscribed yet. Turn notifications off and on again.');
    } catch (e: any) { setMsg(e.message); }
  }

  return (
    <dialog ref={ref} onClose={onClose} aria-labelledby="alerts-title">
      <div className="stack">
        <h2 id="alerts-title">Sounds and alerts</h2>
        <label className="switch"><input type="checkbox" checked={sound} onChange={e => { setSound(e.target.checked); setSoundState(e.target.checked); unlockAudio(); }} />
          Match sounds (four, six, wicket)</label>
        <div className="previews">
          <button className="ghost" onClick={() => preview('four')}>▶ Four</button>
          <button className="ghost" onClick={() => preview('six')}>▶ Six</button>
          <button className="ghost" onClick={() => preview('wicket')}>▶ Wicket</button>
        </div>
        <button onClick={toggle} disabled={busy}>{alerts ? 'Turn notifications off' : 'Turn notifications on'}</button>
        {alerts && session && (
          <div className="previews">
            <button className="ghost" onClick={() => test('six')}>Test six alert</button>
            <button className="ghost" onClick={() => test('wicket')}>Test wicket alert</button>
          </div>
        )}
        <p role="status" className="small"><b>{msg}</b></p>
        <p className="small muted">The six and wicket sounds play while Krikbuzz is open, even in another tab on most computers. With the app fully closed, your device plays its own notification tone, which websites cannot change.</p>
        <button className="link" onClick={onClose}>Close</button>
      </div>
    </dialog>
  );
}
