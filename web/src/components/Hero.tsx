import { TEAMS } from '../../../shared/teams';
import { matchById } from '../../../shared/matches';
import { ballSymbol, oversText, runRate, type Ball, type InningsCard } from '../../../shared/cricket';
import { Jersey } from './Jersey';

export const chipClass = (b: Ball) => (b.wicket ? 'w' : b.runs === 6 ? 'six' : b.runs === 4 ? 'four' : b.legal ? '' : 'xtra');

/** Number tiles like a hand-operated ground scoreboard; a tile flips when its digit changes. */
const Tiles = ({ value, small }: { value: number | string; small?: boolean }) => (
  <span className={small ? 'tiles small' : 'tiles'} aria-hidden="true">
    {String(value).split('').map((d, i, all) => <span key={`${all.length - i}-${d}`} className={d === '.' ? 'dot' : 'tile'}>{d}</span>)}
  </span>
);

export function Hero({ balls, cards, projected }: { balls: Ball[]; cards: InningsCard[]; projected: number | null }) {
  const b = balls[balls.length - 1];
  const card = cards[cards.length - 1];
  const match = matchById(b.matchId)!;
  const bat = TEAMS[b.battingTeam];
  const other = TEAMS[b.bowlingTeam];
  const left = 120 - b.total.legalBalls;
  const need = b.target === null ? 0 : Math.max(0, b.target - b.total.runs);
  const thisOver = balls.filter(x => x.innings === b.innings && x.over === b.over);
  const pct = Math.round(b.winProb * 100);
  const line = (name: string) => card.batters.find(x => x.name === name);
  const bowler = card.bowlers.find(x => x.name === b.bowler)!;

  return (
    <section className="board" aria-label="Live score">
      <p className="sr-only">{`${bat.name} ${b.total.runs} for ${b.total.wickets} after ${oversText(b.total.legalBalls)} overs`}</p>
      <p className="sr-only" aria-live="polite">{b.wicket ? `Wicket. ${b.wicket.playerOut} is out.` : b.runs >= 4 ? `${b.runs} runs by ${b.batter}.` : ''}</p>
      <header className="versusline">
        <Jersey code={b.battingTeam} />
        <div><h1>{bat.name}</h1><p>batting against {other.name}</p></div>
        <Jersey code={b.bowlingTeam} size={34} />
      </header>
      <div className="bigscore">
        <Tiles value={b.total.runs} /><span className="slash" aria-hidden="true">/</span><Tiles value={b.total.wickets} />
        <span className="overbox"><Tiles value={oversText(b.total.legalBalls)} small /><small>overs of 20</small></span>
      </div>
      <p className="chase">
        {b.matchEnd ? `🏆 ${b.result}` : b.target !== null ? `🎯 ${need} needed from ${left} balls, at ${left > 0 ? runRate(need, left).toFixed(2) : '0'} an over`
          : b.inningsEnd ? '☕ Innings break' : projected !== null ? `📈 On course for ${projected}` : ''}
        <span>Run rate {runRate(b.total.runs, b.total.legalBalls).toFixed(2)}</span>
      </p>
      <ol className="thisover" aria-label={`Over ${b.over}`}>
        {thisOver.map(x => <li key={x.seq} className={`chip ${chipClass(x)}`}>{ballSymbol(x)}</li>)}
        {!b.overEnd && Array.from({ length: Math.max(0, 6 - b.ball) }, (_, i) => <li key={i} className="chip empty" aria-hidden="true" />)}
      </ol>
      <ul className="crease">
        {[b.next.striker, b.next.nonStriker].map((n, i) => (
          <li key={n}><span>{i === 0 ? '🏏 ' : ''}{n}</span><span><b>{line(n)?.runs ?? 0}</b> off {line(n)?.balls ?? 0}</span></li>
        ))}
        <li className="bowling"><span>🔴 {b.bowler}</span><span><b>{bowler.wickets}/{bowler.runs}</b> in {oversText(bowler.legalBalls)}</span></li>
      </ul>
      <div className="tug" role="img" aria-label={`Win chance: ${bat.name} ${pct}%, ${other.name} ${100 - pct}%`}>
        <span style={{ width: `${pct}%`, background: bat.color }} /><span style={{ width: `${100 - pct}%`, background: other.color }} />
        <i style={{ left: `${pct}%` }} aria-hidden="true" />
      </div>
      <p className="tuglabels" aria-hidden="true"><span>{bat.code} {pct}%</span><span>Who’s winning?</span><span>{100 - pct}% {other.code}</span></p>
      <p className="venue">{match.title}, {match.venue}</p>
    </section>
  );
}
