import { TEAMS } from '../../../shared/teams';
import { ballRuns, oversText, type Ball, type InningsCard } from '../../../shared/cricket';

/** Win probability of the first-batting side over the whole match. */
function Worm({ balls }: { balls: Ball[] }) {
  const first = balls[0].battingTeam;
  const second = balls[0].bowlingTeam;
  const W = 320, H = 120;
  const x = (b: Ball) => ((b.innings - 1) * 120 + b.total.legalBalls) / 240 * W;
  const pts = balls.map(b => `${x(b).toFixed(1)},${((1 - (b.battingTeam === first ? b.winProb : 1 - b.winProb)) * H).toFixed(1)}`);
  return (
    <figure className="card">
      <figcaption><h3>Win worm</h3><span style={{ color: TEAMS[first].color }}>▲ {TEAMS[first].code}</span> <span style={{ color: TEAMS[second].color }}>▼ {TEAMS[second].code}</span></figcaption>
      <svg viewBox={`0 -4 ${W} ${H + 8}`} role="img" aria-label="Win probability over the match">
        <line x1="0" x2={W} y1={H / 2} y2={H / 2} className="grid" />
        <line x1={W / 2} x2={W / 2} y1="0" y2={H} className="grid" />
        <polyline points={pts.join(' ')} fill="none" stroke="var(--ink)" strokeWidth="2.5" strokeLinejoin="round" />
        {balls.filter(b => b.wicket).map(b => <circle key={b.seq} cx={x(b)} cy={(1 - (b.battingTeam === first ? b.winProb : 1 - b.winProb)) * H} r="3" fill="var(--ball)" />)}
      </svg>
      <p className="muted small">Model estimate. Red dots are wickets.</p>
    </figure>
  );
}

function WagonWheel({ balls }: { balls: Ball[] }) {
  const innings = balls[balls.length - 1].innings;
  const shots = balls.filter(b => b.innings === innings && b.angle !== null && b.runs > 0);
  return (
    <figure className="card">
      <figcaption><h3>Wagon wheel</h3><span className="key four">4s</span> <span className="key six">6s</span> <span className="key">ran</span></figcaption>
      <svg viewBox="-110 -110 220 220" className="wheel" role="img" aria-label={`${shots.length} scoring shots this innings`}>
        <circle r="105" className="turf" /><circle r="55" className="ring" /><rect x="-7" y="-22" width="14" height="44" className="pitch" />
        {shots.map(b => {
          const r = b.runs === 6 ? 105 : b.runs === 4 ? 100 : 35 + b.runs * 14;
          const a = (b.angle! * Math.PI) / 180;
          return <line key={b.seq} x1="0" y1="12" x2={(Math.cos(a) * r).toFixed(1)} y2={(Math.sin(a) * r).toFixed(1)}
            className={b.runs === 6 ? 'shot six' : b.runs === 4 ? 'shot four' : 'shot'} />;
        })}
      </svg>
    </figure>
  );
}

function Manhattan({ cards }: { cards: InningsCard[] }) {
  const c = cards[cards.length - 1];
  const max = Math.max(12, ...c.overs.map(o => o.runs));
  return (
    <figure className="card">
      <figcaption><h3>Runs per over</h3></figcaption>
      <svg viewBox="0 0 320 100" role="img" aria-label={`Runs per over: ${c.overs.map(o => o.runs).join(', ')}`}>
        {c.overs.map(o => (
          <g key={o.over}>
            <rect x={(o.over - 1) * 16 + 2} width="12" y={90 - (o.runs / max) * 82} height={(o.runs / max) * 82} rx="2" fill={o.wickets ? 'var(--ball)' : 'var(--turf)'} />
            <text x={(o.over - 1) * 16 + 8} y="99" textAnchor="middle" className="tick">{o.over}</text>
          </g>
        ))}
      </svg>
      <p className="muted small">Red overs had a wicket.</p>
    </figure>
  );
}

export function Scorecard({ balls, cards }: { balls: Ball[]; cards: InningsCard[] }) {
  if (!balls.length) return <p className="empty-state">The scorecard appears with the first ball.</p>;
  const recent = balls.slice(-12);
  const momentum = recent.reduce((t, b) => t + ballRuns(b) - (b.wicket ? 8 : 0), 0);
  return (
    <>
      <div className="card momentum">
        <h3>Momentum <span className="muted small">last {recent.length} balls</span></h3>
        <meter min={-10} max={30} low={8} high={18} optimum={30} value={momentum} aria-label="Batting momentum" />
        <p className="small">{momentum >= 18 ? 'Batters are on top 🔥' : momentum >= 8 ? 'Evenly poised' : 'Bowlers are squeezing'}</p>
      </div>
      <Worm balls={balls} />
      <Manhattan cards={cards} />
      <WagonWheel balls={balls} />
      {[...cards].reverse().map(c => (
        <div className="card" key={c.innings}>
          <h3>{TEAMS[c.battingTeam].name} <span>{c.runs}/{c.wickets} ({oversText(c.legalBalls)})</span></h3>
          <table>
            <thead><tr><th scope="col">Batter</th><th scope="col">R</th><th scope="col">B</th><th scope="col">4s</th><th scope="col">6s</th></tr></thead>
            <tbody>
              {c.batters.map(b => <tr key={b.name}><th scope="row">{b.name}<small>{b.out ?? 'not out'}</small></th><td><b>{b.runs}</b></td><td>{b.balls}</td><td>{b.fours}</td><td>{b.sixes}</td></tr>)}
              <tr><th scope="row">Extras</th><td><b>{c.extras}</b></td><td colSpan={3} /></tr>
            </tbody>
          </table>
          <table>
            <thead><tr><th scope="col">Bowler</th><th scope="col">O</th><th scope="col">R</th><th scope="col">W</th><th scope="col">Econ</th></tr></thead>
            <tbody>{c.bowlers.map(b => <tr key={b.name}><th scope="row">{b.name}</th><td>{oversText(b.legalBalls)}</td><td>{b.runs}</td><td><b>{b.wickets}</b></td><td>{b.legalBalls ? ((b.runs * 6) / b.legalBalls).toFixed(1) : '-'}</td></tr>)}</tbody>
          </table>
          {c.fallOfWickets.length > 0 && <p className="small muted">Fall: {c.fallOfWickets.map(w => `${w.wicket}-${w.score} (${w.name}, ${w.over})`).join(' · ')}</p>}
        </div>
      ))}
    </>
  );
}
