import { useEffect, useState } from 'react';
import { TEAMS } from '../../../shared/teams';
import { oversText, type InningsCard } from '../../../shared/cricket';
import { api } from '../api';
import { Jersey } from './Jersey';
import { when, type Result } from './Dashboard';

interface Full extends Result { insights: string[]; turningPoint: string; narrative: string; source: string; cards: InningsCard[] }

function Card({ c, all }: { c: InningsCard; all: boolean }) {
  const bats = all ? c.batters.filter(b => b.balls || b.out) : [...c.batters].sort((a, b) => b.runs - a.runs).slice(0, 3);
  const bowls = all ? c.bowlers : [...c.bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs).slice(0, 2);
  return (
    <div className="card">
      <h3><span><Jersey code={c.battingTeam} size={26} /> {TEAMS[c.battingTeam].name}</span><span>{c.runs}/{c.wickets} ({oversText(c.legalBalls)})</span></h3>
      <table>
        <thead><tr><th scope="col">Batter</th><th scope="col">Runs</th><th scope="col">Balls</th><th scope="col">4s</th><th scope="col">6s</th></tr></thead>
        <tbody>{bats.map(b => <tr key={b.name}><th scope="row">{b.name}<small>{b.out ?? 'not out'}</small></th><td><b>{b.runs}</b></td><td>{b.balls}</td><td>{b.fours}</td><td>{b.sixes}</td></tr>)}</tbody>
      </table>
      <table>
        <thead><tr><th scope="col">Bowler</th><th scope="col">Overs</th><th scope="col">Runs</th><th scope="col">Wickets</th></tr></thead>
        <tbody>{bowls.map(b => <tr key={b.name}><th scope="row">{b.name}</th><td>{oversText(b.legalBalls)}</td><td>{b.runs}</td><td><b>{b.wickets}</b></td></tr>)}</tbody>
      </table>
    </div>
  );
}

export function Report({ matchId, game }: { matchId: string; game: string }) {
  const [r, setR] = useState<Full | null>(null);
  const [error, setError] = useState('');
  const [all, setAll] = useState(false);
  useEffect(() => { api(`/history/${matchId}/${game}`).then(x => setR(x.report), e => setError(e.message)); }, [matchId, game]);

  if (error) return <div className="card empty-state" role="alert"><p>{error}</p><a href="#/">Back to matches</a></div>;
  if (!r) return <div aria-busy="true"><div className="skeleton tall" /><div className="skeleton" /></div>;
  return (
    <article className="report">
      <header className="trophy">
        <span aria-hidden="true">🏆</span>
        <h1>{r.result}</h1>
        <p>{r.scores.map(s => `${TEAMS[s.team].code} ${s.runs}/${s.wickets}`).join(' vs ')}, {when(r.endedAt)}</p>
      </header>
      <div className="card pom">
        <Jersey code={r.playerOfMatch.team} size={72} />
        <div><p>🏅 Player of the match</p><h2>{r.playerOfMatch.name}</h2><p><b>{r.playerOfMatch.line}</b></p></div>
      </div>
      <div className="card">
        <h3>Match story {r.source === 'ai' && <span className="tag">AI</span>}</h3>
        <p>{r.narrative}</p>
        <p><b>⚡ Turning point.</b> {r.turningPoint}</p>
        <ul className="insights">{r.insights.map(i => <li key={i}>{i}</li>)}</ul>
      </div>
      <h2>{all ? 'Full scorecard' : 'Scorecard in short'}</h2>
      {r.cards.map(c => <Card key={c.innings} c={c} all={all} />)}
      <button className="wide" onClick={() => setAll(!all)}>{all ? 'Show short scorecard' : 'Show full scorecard'}</button>
    </article>
  );
}
