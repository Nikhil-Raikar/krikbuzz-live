import { useState } from 'react';
import { BUCKETS, openOver, type Ball } from '../../../shared/cricket';
import { api, type Session } from '../api';
import type { Extra, Row } from '../useMatch';

export function Predict({ matchId, balls, extra, setExtra, rows, session, needLogin }: {
  matchId: string; balls: Ball[]; extra: Extra; setExtra: (e: Extra) => void; rows: Row[] | null; session: Session | null; needLogin: () => void;
}) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const last = balls[balls.length - 1];
  const open = openOver(last);
  const mine = extra.myPrediction?.bucket;
  const ballsLeft = last && !last.overEnd ? Math.max(0, 6 - last.ball) : 6;

  async function pick(bucket: string) {
    if (!session) return needLogin();
    setBusy(true); setError('');
    try {
      const r = await api(`/matches/${matchId}/predictions`, { token: session.token, body: { innings: open.innings, over: open.over, bucket } });
      setExtra({ ...extra, myPrediction: { bucket }, ai: extra.ai && { ...extra.ai, pick: r.aiPick } });
    } catch (e: any) { setError(e.message); }
    setBusy(false);
  }

  const me = rows?.find(r => r.userId === session?.user.id);
  const ai = rows?.find(r => r.isAI);
  return (
    <>
      <div className="card">
        <h3>Call the over: runs in over {open.over}{open.innings === 2 ? ' of the chase' : ''}?</h3>
        <p className="muted small">{last && !last.overEnd ? `Locks in about ${ballsLeft} ball${ballsLeft === 1 ? '' : 's'}` : 'Locks with the next ball'} · 10 pts exact, 3 pts one band off</p>
        <div className="buckets" role="group" aria-label="Choose a runs band">
          {BUCKETS.map(b => (
            <button key={b} disabled={busy || !!mine} aria-pressed={mine === b} onClick={() => pick(b)}>
              <strong>{b}</strong><small>runs</small>
              {mine && extra.ai && <span className="odds">{Math.round(extra.ai.forecast[b] * 100)}%</span>}
            </button>
          ))}
        </div>
        <p aria-live="polite" className="small">
          {mine ? <>Locked in: <b>{mine}</b>. {extra.ai?.pick && <>🤖 AI Pundit went <b>{extra.ai.pick}</b>.</>}</> : 'Pick first, then see the AI’s odds and choice.'}
        </p>
        {error && <p className="error" role="alert">{error}</p>}
      </div>
      {me && ai && <div className="card versus"><div><small>You</small><strong>{me.points}</strong></div><span>Beat the AI</span><div><small>AI Pundit</small><strong>{ai.points}</strong></div></div>}
      <div className="card">
        <h3>Leaderboard</h3>
        {rows === null ? <div className="skeleton" /> : !rows.length ? <p className="empty-state">No scored predictions yet. Be the first on the board.</p> : (
          <table>
            <thead><tr><th scope="col">Fan</th><th scope="col">Exact</th><th scope="col">Played</th><th scope="col">Pts</th></tr></thead>
            <tbody>{rows.map(r => (
              <tr key={r.userId} className={r.userId === session?.user.id ? 'me' : ''}>
                <th scope="row">{r.rank}. {r.isAI ? '🤖 ' : ''}{r.name}</th><td>{r.correct}</td><td>{r.played}</td><td><b>{r.points}</b></td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </div>
    </>
  );
}
