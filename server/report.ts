// Post-match report: every figure is computed from the deliveries of one finished game.
import { TEAMS } from '../shared/teams.ts';
import { buildCards, ballLabel, ballRuns, oversText, type Ball, type InningsCard } from '../shared/cricket.ts';
import { nextDelivery, type Rng } from './sim/engine.ts';
import { winProbability } from './model.ts';
import { templateLine } from './ai/commentary.ts';

export interface Report {
  matchId: string; game: number; endedAt: number; result: string; winner: string | null;
  scores: { team: string; runs: number; wickets: number; overs: string }[];
  playerOfMatch: { name: string; team: string; line: string };
  insights: string[]; turningPoint: string; narrative: string; source: 'ai' | 'auto';
  cards: InningsCard[];
}

export function playerOfMatch(cards: InningsCard[], winner: string | null) {
  const stats = new Map<string, { team: string; points: number; bits: string[] }>();
  const get = (name: string, team: string) => {
    let s = stats.get(name);
    if (!s) stats.set(name, (s = { team, points: 0, bits: [] }));
    return s;
  };
  for (const c of cards) {
    for (const b of c.batters) {
      if (!b.balls) continue;
      const s = get(b.name, c.battingTeam);
      s.points += b.runs + b.fours + 2 * b.sixes + (b.runs >= 30 ? 10 : 0) + Math.max(-10, (b.runs - b.balls * 1.3) / 2);
      s.bits.push(`${b.runs} off ${b.balls}`);
    }
    for (const b of c.bowlers) {
      const s = get(b.name, c.bowlingTeam);
      s.points += 24 * b.wickets + ((b.legalBalls / 6) * 8.5 - b.runs);
      if (b.wickets || b.runs / Math.max(1, b.legalBalls) < 1.2) s.bits.push(`${b.wickets}/${b.runs} in ${oversText(b.legalBalls)} overs`);
    }
  }
  const [name, s] = [...stats].sort((a, b) => b[1].points * (b[1].team === winner ? 1.2 : 1) - a[1].points * (a[1].team === winner ? 1.2 : 1))[0];
  return { name, team: s.team, line: s.bits.join(' and ') };
}

export function buildReport(balls: Ball[], endedAt: number): Report {
  const last = balls[balls.length - 1];
  const cards = buildCards(balls);
  const chased = last.total.runs >= last.target!;
  const winner = chased ? last.battingTeam : last.total.runs === last.target! - 1 ? null : last.bowlingTeam;
  const first = cards[0].battingTeam;
  const chance = (b: Ball) => (b.battingTeam === first ? b.winProb : 1 - b.winProb);
  let turn = balls[0], swing = 0;
  balls.forEach((b, i) => {
    const d = i ? Math.abs(chance(b) - chance(balls[i - 1])) : 0;
    if (d > swing) { swing = d; turn = b; }
  });
  const what = turn.wicket ? `${turn.wicket.playerOut}'s wicket, bowled by ${turn.bowler}`
    : turn.runs >= 4 ? `${turn.batter}'s ${turn.runs === 6 ? 'six' : 'four'} off ${turn.bowler}` : `the ball ${turn.bowler} bowled to ${turn.batter}`;

  const overs = cards.flatMap(c => c.overs.map(o => ({ ...o, team: c.battingTeam })));
  const big = overs.sort((a, b) => b.runs - a.runs)[0];
  let stand = { runs: 0, pair: '' }, run = 0, inns = 0;
  for (const b of balls) {
    if (b.innings !== inns) { inns = b.innings; run = 0; }
    run += ballRuns(b);
    if (run > stand.runs) stand = { runs: run, pair: `${b.batter} and ${b.nonStriker}` };
    if (b.wicket) run = 0;
  }
  const insights = [
    `Best stand: ${stand.runs} by ${stand.pair}.`,
    `Biggest over: ${big.runs} runs by ${TEAMS[big.team].name} in over ${big.over}.`,
    ...cards.map(c => {
      const pp = balls.filter(b => b.innings === c.innings && b.over <= 6).reduce((t, b) => t + ballRuns(b), 0);
      const fours = c.batters.reduce((t, b) => t + b.fours, 0), sixes = c.batters.reduce((t, b) => t + b.sixes, 0);
      return `${TEAMS[c.battingTeam].name}: ${pp} in the first six overs, ${fours} fours and ${sixes} sixes.`;
    }),
  ];
  const pom = playerOfMatch(cards, winner);
  return {
    matchId: last.matchId, game: last.game, endedAt, result: last.result!, winner,
    scores: cards.map(c => ({ team: c.battingTeam, runs: c.runs, wickets: c.wickets, overs: oversText(c.legalBalls) })),
    playerOfMatch: pom,
    turningPoint: `Over ${ballLabel(turn)}: ${what} swung the win estimate by ${Math.round(swing * 100)} points.`,
    insights,
    narrative: `${last.result}. ${pom.name} stood out with ${pom.line}.`,
    source: 'auto', cards,
  };
}

/** Play a whole past match in memory, so the history page is not empty on first boot. */
export function simulateReport(matchId: string, game: number, endedAt: number, rng: Rng = Math.random): Report {
  const balls: Ball[] = [];
  let prev = { game: game - 1, matchEnd: true, seq: 0 } as Ball;
  do {
    const d = nextDelivery(matchId, prev, rng);
    prev = { ...d, winProb: winProbability(d.total, d.target), commentary: '', commentarySource: 'template', ts: endedAt } as Ball;
    prev.commentary = templateLine(prev);
    balls.push(prev);
  } while (!prev.matchEnd);
  return buildReport(balls, endedAt);
}
