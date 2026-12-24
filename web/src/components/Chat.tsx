import { useEffect, useRef, useState } from 'react';
import { api, type Session } from '../api';
import type { ChatMsg } from '../useMatch';

const REACTIONS = { fire: '🔥', clap: '👏', shock: '😱', sad: '😭' } as const;

export function Chat({ messages, session, needLogin, burst }: {
  messages: ChatMsg[]; session: Session | null; needLogin: () => void; burst: { n: number; counts: Record<string, number> };
}) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const el = list.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 120) el.scrollTop = el.scrollHeight;
  }, [messages]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!session) return needLogin();
    if (!text.trim()) return;
    setError('');
    try {
      await api('/matches/demo/chat', { token: session.token, body: { text } });
      setText('');
    } catch (err: any) { setError(err.message); }
  }
  const react = (kind: string) => session ? void api('/matches/demo/react', { token: session.token, body: { kind } }).catch(() => {}) : needLogin();

  return (
    <div className="card chat">
      <h3>Fan chat</h3>
      <ol ref={list} aria-live="polite" aria-label="Messages" tabIndex={0}>
        {!messages.length && <li className="empty-state">Quiet in the stands. Say something!</li>}
        {messages.map(m => <li key={m.id} className={m.userId === session?.user.id ? 'me' : ''}><b>{m.name}</b> {m.text}</li>)}
      </ol>
      <div className="reactions">
        {Object.entries(REACTIONS).map(([k, v]) => (
          <button key={k} className="ghost" onClick={() => react(k)} aria-label={`React ${k}`}>
            {v}{burst.counts[k] ? <span key={burst.n} className="float">+{burst.counts[k]}</span> : null}
          </button>
        ))}
      </div>
      <form onSubmit={send} className="row">
        <label className="sr-only" htmlFor="msg">Message</label>
        <input id="msg" value={text} maxLength={280} onChange={e => setText(e.target.value)} placeholder={session ? 'Cheer your team…' : 'Log in to chat'} />
        <button>Send</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
