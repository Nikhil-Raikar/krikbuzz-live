import { useState } from 'react';
import { api, type Session } from '../api';

const SUGGESTIONS = ['Who is the top scorer?', 'How many runs do they need?', 'Who has the most wickets?', 'What happened in the last over?', 'What is the partnership?'];
const Recognition: any = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;

export function Ask({ matchId, striker, session, needLogin }: { matchId: string; striker: string; session: Session | null; needLogin: () => void }) {
  const [q, setQ] = useState('');
  const [log, setLog] = useState<{ q: string; a: string; refused?: boolean; source?: string }[]>([]);
  const [state, setState] = useState<'idle' | 'thinking' | 'listening'>('idle');
  const [error, setError] = useState('');

  async function ask(question: string, spoken = false) {
    if (!session) return needLogin();
    if (!question.trim()) return;
    setState('thinking'); setError('');
    try {
      const r = await api(`/matches/${matchId}/ask`, { token: session.token, body: { question } });
      setLog(l => [{ q: question, a: r.answer, refused: r.refused, source: r.source }, ...l].slice(0, 20));
      setQ('');
      if (spoken && 'speechSynthesis' in window) { speechSynthesis.cancel(); speechSynthesis.speak(new SpeechSynthesisUtterance(r.answer)); }
    } catch (e: any) { setError(e.message); }
    setState('idle');
  }

  function listen() {
    if (!session) return needLogin();
    const r = new Recognition();
    r.lang = 'en-IN';
    r.onresult = (e: any) => { const said = e.results[0][0].transcript; setQ(said); void ask(said, true); };
    r.onerror = () => setError('Could not hear you. Check microphone permission.');
    r.onend = () => setState(s => (s === 'listening' ? 'idle' : s));
    setState('listening');
    r.start();
  }

  return (
    <div className="card">
      <h3>Ask the match</h3>
      <p className="muted small">Answers are calculated from this match’s ball data. If the data can’t tell, it says so.</p>
      <div className="suggestions">{SUGGESTIONS.map(s => <button key={s} className="ghost" onClick={() => ask(s)}>{s}</button>)}</div>
      <form className="row" onSubmit={e => { e.preventDefault(); void ask(q); }}>
        <label className="sr-only" htmlFor="q">Your question</label>
        <input id="q" value={q} maxLength={200} onChange={e => setQ(e.target.value)} placeholder={`How is ${striker} doing?`} />
        {Recognition && <button type="button" className="ghost" onClick={listen} aria-label="Ask by voice">{state === 'listening' ? '🔴' : '🎙️'}</button>}
        <button disabled={state === 'thinking'}>{state === 'thinking' ? '…' : 'Ask'}</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      <ol className="answers" aria-live="polite">
        {!log.length && <li className="empty-state">Tap a question above to try it.</li>}
        {log.map((x, i) => <li key={log.length - i}><p className="q">{x.q}</p><p className={x.refused ? 'muted' : ''}>{x.a}{!x.refused && <span className="tag">{x.source === 'stats' ? 'Match stats' : `${x.source} AI + match stats`}</span>}</p></li>)}
      </ol>
    </div>
  );
}
