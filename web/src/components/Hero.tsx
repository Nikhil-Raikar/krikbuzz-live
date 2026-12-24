import { TEAMS } from '../../../shared/teams';
import { ballSymbol, oversText, runRate, type Ball, type InningsCard } from '../../../shared/cricket';

export const chipClass = (b: Ball) => (b.wicket ? 'w' : b.runs === 6 ? 'six' : b.runs === 4 ? 'four' : b.legal ? '' : 'xtra');

export function Hero({ balls, cards, projected }: { balls: Ball[]; cards: InningsCard[]; projected: number | null }) {
  const b = balls[balls.length - 1];
  const card = cards[cards.length - 1];
  const bat = TEAMS[b.battingTeam];
  const other = TEAMS[b.bowlingTeam];
  const left = 120 - b.total.legalBalls;
  const need = b.target === null ? 0 : Math.max(0, b.target - b.total.runs);
  const thisOver = balls.filter(x => x.innings === b.innings && x.over === b.over);
  const pct = Math.round(b.winProb * 100);
  const line = (name: string) => card.batters.find(x => x.name === name);
  const bowler = card.bowlers.find(x => x.name === b.bowler)!;

  return (
    <section className="hero" aria-label="Live score">
      <p className="sr-only" aria-live="polite">
        {b.overEnd || b.wicket || b.runs >= 4
          ? `${bat.name} ${b.total.runs} for ${b.total.wickets} after ${oversText(b.total.legalBalls)} overs. ${b.wicket ? 'Wicket.' : ''}` : ''}
      </p>
      <div className="teamline">
        <span className="badge" style={{ background: bat.color }}>{bat.code}</span>
        <h1>{bat.name}</h1>
        <span className="muted">vs {other.code}</span>
      </div>
      <div className="scoreline">
        <strong className="score" key={b.total.runs}>{b.total.runs}<i>/{b.total.wickets}</i></strong>
        <span className="overs">{oversText(b.total.legalBalls)}<small> / 20 ov</small></span>
        <dl className="rates">
          <div><dt>CRR</dt><dd>{runRate(b.total.runs, b.total.legalBalls).toFixed(2)}</dd></div>
          {b.target !== null
            ? <div><dt>RRR</dt><dd>{left > 0 ? runRate(need, left).toFixed(2) : '-'}</dd></div>
            : projected !== null && <div><dt>Projected</dt><dd>{projected}</dd></div>}
        </dl>
      </div>
      <p className="chase">
        {b.matchEnd ? b.result : b.target !== null ? `Need ${need} from ${left} balls` : b.inningsEnd ? 'Innings break' : 'First innings'}
      </p>
      <div className="winbar" role="img" aria-label={`Win probability: ${bat.name} ${pct}%, ${other.name} ${100 - pct}%`}>
        <span style={{ width: `${pct}%`, background: bat.color }} />
        <span style={{ width: `${100 - pct}%`, background: other.color }} />
      </div>
      <div className="winlabels" aria-hidden="true"><span>{bat.code} {pct}%</span><span className="muted">AI win meter</span><span>{100 - pct}% {other.code}</span></div>
      <div className="players">
        <ul>
          {[b.next.striker, b.next.nonStriker].map((n, i) => (
            <li key={n}><span>{n}{i === 0 && <b aria-label="on strike"> ●</b>}</span><span>{line(n)?.runs ?? 0} <small>({line(n)?.balls ?? 0})</small></span></li>
          ))}
          <li className="muted"><span>{b.bowler}</span><span>{bowler.wickets}/{bowler.runs} <small>({oversText(bowler.legalBalls)})</small></span></li>
        </ul>
        <ol className="thisover" aria-label={`Over ${b.over}`}>
          {thisOver.map(x => <li key={x.seq} className={`chip ${chipClass(x)}`}>{ballSymbol(x)}</li>)}
          {!b.overEnd && Array.from({ length: Math.max(0, 6 - b.ball) }, (_, i) => <li key={i} className="chip empty" aria-hidden="true" />)}
        </ol>
      </div>
    </section>
  );
}
