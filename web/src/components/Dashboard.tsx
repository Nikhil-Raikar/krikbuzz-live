import { useEffect, useState } from 'react';
import { TEAMS } from '../../../shared/teams';
import { oversText } from '../../../shared/cricket';
import { api, type Session } from '../api';
import { Jersey } from './Jersey';

export interface MatchRow {
  id: string; title: string; venue: string; status: string; viewers: number; teams: { code: string; name: string }[];
  score: null | { battingTeam: string; runs: number; wickets: number; legalBalls: number; target: number | null; winProb: number; result: string | null };
}
export interface Result {
  matchId: string; game: number; endedAt: number; result: string; winner: string | null;
  scores: { team: string; runs: number; wickets: number; overs: string }[];
  playerOfMatch: { name: string; team: string; line: string };
}

export const when = (ts: number) => new Date(ts).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

export function Dashboard({ session }: { session: Session }) {
  const [matches, setMatches] = useState<MatchRow[] | null>(null);
  const [points, setPoints] = useState<Record<string, number>>({});
  const [results, setResults] = useState<Result[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let tick = 0;
    const load = () => {
      api('/matches', { token: session.token }).then(r => { setMatches(r.matches); setPoints(r.myPoints); setError(''); }, e => setError(e.message));
      if (tick++ % 5 === 0) api('/history').then(r => setResults(r.results), () => {});
    };
    load();
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [session.token]);

  const total = Object.values(points).reduce((a, b) => a + b, 0);
  return (
    <div className="dashboard">
      <header className="welcome">
        <h1>Hey {session.user.name}, pick your match</h1>
        <p>{total ? `🏅 You have ${total} prediction points.` : '🎯 Call an over in any match to start scoring points.'}</p>
      </header>
      {error && <p className="notice" role="alert">{error}. Trying again.</p>}

      <h2>Live now</h2>
      {!matches ? <div className="skeleton tall" aria-busy="true" /> : (
        <ul className="tickets">
          {matches.map(m => {
            const s = m.score;
            const live = m.status === 'live';
            const inner = (
              <>
                <span className="stub">{live ? <b className="onair">LIVE</b> : <b>SOON</b>}<small>{live ? `${m.viewers} watching` : 'Toss awaited'}</small></span>
                <span className="body">
                  <strong>{m.title}</strong>
                  {m.teams.map(t => (
                    <span className="side" key={t.code}>
                      <Jersey code={t.code} size={34} /><span>{t.name}</span>
                      <b>{s && s.battingTeam === t.code ? `${s.runs}/${s.wickets}` : ''}</b>
                    </span>
                  ))}
                  <small>{!s ? m.venue : s.result ?? (s.target !== null ? `${TEAMS[s.battingTeam].code} need ${s.target - s.runs} from ${120 - s.legalBalls} balls` : `${oversText(s.legalBalls)} overs, first innings`)}</small>
                </span>
              </>
            );
            return <li key={m.id}>{live ? <a className="ticket" href={`#/match/${m.id}`}>{inner}</a> : <div className="ticket soon">{inner}</div>}</li>;
          })}
        </ul>
      )}

      <h2>Past matches</h2>
      {!results ? <div className="skeleton" aria-busy="true" /> : !results.length ? <p className="empty-state card">Results land here as soon as a match finishes.</p> : (
        <ul className="results">
          {results.map(r => (
            <li key={`${r.matchId}.${r.game}`}>
              <a className="card result" href={`#/history/${r.matchId}/${r.game}`}>
                <span className="scores">{r.scores.map(s => <span key={s.team}><Jersey code={s.team} size={26} /><b>{s.runs}/{s.wickets}</b> <small>({s.overs})</small></span>)}</span>
                <strong>{r.result}</strong>
                <small>🏅 {r.playerOfMatch.name}, {r.playerOfMatch.line}</small>
                <small className="muted">{when(r.endedAt)}</small>
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
