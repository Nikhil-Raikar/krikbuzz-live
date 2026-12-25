import { useEffect, useRef, useState } from 'react';
import { api, type Session } from '../api';
import type { ChatMsg } from '../useMatch';
import { REACTIONS } from './Reactions';

const colour = (id: string) => `hsl(${[...id].reduce((t, c) => t + c.charCodeAt(0) * 7, 0) % 360} 70% 78%)`;

export function Chat({ matchId, messages, session, needLogin, onReact }: {
  matchId: string; messages: ChatMsg[]; session: Session | null; needLogin: () => void; onReact: (kind: string) => void;
}) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [checked, setChecked] = useState('');
  const list = useRef<HTMLOListElement>(null);
  const seen = useRef(0);
  useEffect(() => {
    const el = list.current;
    if (el && (!seen.current || el.scrollHeight - el.scrollTop - el.clientHeight < 140)) el.scrollTop = el.scrollHeight;
    seen.current = messages.length;
  }, [messages]);

  async function send(value: string) {
    if (!session) return needLogin();
    if (!value.trim()) return;
    setError(''); setChecked('');
    try {
      const r = await api(`/matches/${matchId}/chat`, { token: session.token, body: { text: value } });
      setText('');
      setChecked(r.moderatedBy === 'ai' ? 'Checked by AI moderation' : 'Checked by word filter (AI unavailable)');
    } catch (err: any) { setError(err.message); }
  }

  return (
    <div className="card chat">
      <h3>The stands</h3>
      <ol ref={list} aria-live="polite" aria-label="Messages" tabIndex={0}>
        {!messages.length && <li className="empty-state">The stands are quiet. Start the chant!</li>}
        {messages.map(m => (
          <li key={m.id} className={m.userId === session?.user.id ? 'me' : ''}>
            <span className="avatar" style={{ background: colour(m.userId) }} aria-hidden="true">{m.name[0]?.toUpperCase()}</span>
            <p><b>{m.name}</b>{m.text}</p>
          </li>
        ))}
      </ol>
      <div className="reactions" role="group" aria-label="Send a reaction to everyone watching">
        {Object.entries(REACTIONS).map(([k, v]) => <button key={k} onClick={() => onReact(k)} aria-label={`React ${k}`}>{v}</button>)}
      </div>
      <div className="chants">
        {['What a shot! 🔥', 'Come on boys! 💪', 'Bowl him out! 🎳'].map(c => <button key={c} className="ghost" onClick={() => send(c)}>{c}</button>)}
      </div>
      <form onSubmit={e => { e.preventDefault(); void send(text); }} className="row">
        <label className="sr-only" htmlFor="msg">Message</label>
        <input id="msg" value={text} maxLength={280} onChange={e => setText(e.target.value)} placeholder={session ? 'Shout something…' : 'Log in to chat'} />
        <button>Send</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      {checked && !error && <p className="small muted" role="status">{checked}</p>}
    </div>
  );
}
