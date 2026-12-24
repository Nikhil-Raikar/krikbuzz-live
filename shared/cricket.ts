// Pure cricket rules shared by the server and the web client, so both always agree.
export const MAX_OVERS = 20;
export const BUCKETS = ['0-5', '6-10', '11+'] as const;
export type Bucket = (typeof BUCKETS)[number];
export type ExtraType = 'wide' | 'noball' | 'bye' | 'legbye';

export interface Wicket { kind: 'bowled' | 'caught' | 'lbw' | 'run out' | 'stumped'; playerOut: string; fielder?: string }

export interface Ball {
  type: 'ball';
  matchId: string;
  seq: number;
  game: number;          // the demo loops; each new match is a new game, seq keeps rising
  innings: 1 | 2;
  over: number;          // 1-based over number
  ball: number;          // legal balls bowled in this over, after this delivery
  legal: boolean;
  battingTeam: string;
  bowlingTeam: string;
  batter: string;
  nonStriker: string;
  bowler: string;
  runs: number;          // off the bat
  extras: number;
  extraType: ExtraType | null;
  wicket: Wicket | null;
  angle: number | null;  // shot direction in degrees, for the wagon wheel
  next: { striker: string; nonStriker: string };
  overEnd: boolean;
  inningsEnd: boolean;
  matchEnd: boolean;
  result: string | null;
  target: number | null;
  total: { runs: number; wickets: number; legalBalls: number };
  winProb: number;       // model estimate for the batting team, 0..1
  commentary: string;
  commentarySource: 'template' | 'ai';
  ts: number;
}

export const bucketOf = (runs: number): Bucket => (runs <= 5 ? '0-5' : runs <= 10 ? '6-10' : '11+');

/** 10 for the right bucket, 3 for the neighbouring one, otherwise 0. */
export function pointsFor(predicted: Bucket, actual: Bucket): number {
  const d = Math.abs(BUCKETS.indexOf(predicted) - BUCKETS.indexOf(actual));
  return d === 0 ? 10 : d === 1 ? 3 : 0;
}

export const oversText = (legalBalls: number) => `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
export const runRate = (runs: number, legalBalls: number) =>
  legalBalls ? Math.round((runs * 600) / legalBalls) / 100 : 0;
export const ballLabel = (b: Ball) => `${b.over - 1}.${b.ball}`;
export const ballRuns = (b: Ball) => b.runs + b.extras;

export function ballSymbol(b: Ball): string {
  if (b.wicket) return 'W';
  if (b.extraType === 'wide') return 'wd';
  if (b.extraType === 'noball') return b.runs ? `nb+${b.runs}` : 'nb';
  if (b.extraType === 'bye') return `${b.extras}b`;
  if (b.extraType === 'legbye') return `${b.extras}lb`;
  return b.runs ? String(b.runs) : '•';
}

/** The over fans may currently predict: the next one that has not started. */
export function openOver(last: Ball | null | undefined): { game: number; innings: 1 | 2; over: number } {
  if (!last) return { game: 1, innings: 1, over: 1 };
  if (last.matchEnd || (last.innings === 2 && !last.inningsEnd && last.over >= MAX_OVERS))
    return { game: last.game + 1, innings: 1, over: 1 };
  if (last.inningsEnd || last.over >= MAX_OVERS) return { game: last.game, innings: 2, over: 1 };
  return { game: last.game, innings: last.innings, over: last.over + 1 };
}

export interface BatterLine { name: string; runs: number; balls: number; fours: number; sixes: number; out: string | null }
export interface BowlerLine { name: string; legalBalls: number; runs: number; wickets: number }
export interface InningsCard {
  innings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  extras: number;
  batters: BatterLine[];
  bowlers: BowlerLine[];
  fallOfWickets: { name: string; score: number; wicket: number; over: string }[];
  partnership: { runs: number; balls: number };
  overs: { over: number; runs: number; wickets: number; bowler: string }[];
}

/** Rebuild the scorecard from the deliveries of ONE game. */
export function buildCards(balls: Ball[]): InningsCard[] {
  const cards: InningsCard[] = [];
  for (const b of balls) {
    let c = cards.find(x => x.innings === b.innings);
    if (!c) {
      c = {
        innings: b.innings, battingTeam: b.battingTeam, bowlingTeam: b.bowlingTeam, runs: 0, wickets: 0,
        legalBalls: 0, extras: 0, batters: [], bowlers: [], fallOfWickets: [], partnership: { runs: 0, balls: 0 }, overs: [],
      };
      cards.push(c);
    }
    const batter = (name: string) => {
      let l = c!.batters.find(x => x.name === name);
      if (!l) c!.batters.push((l = { name, runs: 0, balls: 0, fours: 0, sixes: 0, out: null }));
      return l;
    };
    const s = batter(b.batter);
    batter(b.nonStriker);
    let bw = c.bowlers.find(x => x.name === b.bowler);
    if (!bw) c.bowlers.push((bw = { name: b.bowler, legalBalls: 0, runs: 0, wickets: 0 }));
    let ov = c.overs.find(x => x.over === b.over);
    if (!ov) c.overs.push((ov = { over: b.over, runs: 0, wickets: 0, bowler: b.bowler }));

    const total = ballRuns(b);
    c.runs += total;
    c.extras += b.extras;
    ov.runs += total;
    if (b.legal) { c.legalBalls++; bw.legalBalls++; }
    s.runs += b.runs;
    if (b.extraType !== 'wide') s.balls++;
    if (b.runs === 4) s.fours++;
    if (b.runs === 6) s.sixes++;
    bw.runs += b.runs + (b.extraType === 'wide' || b.extraType === 'noball' ? b.extras : 0);
    c.partnership.runs += total;
    if (b.extraType !== 'wide') c.partnership.balls++;

    if (b.wicket) {
      c.wickets++;
      ov.wickets++;
      if (b.wicket.kind !== 'run out') bw.wickets++;
      const w = b.wicket;
      batter(w.playerOut).out =
        w.kind === 'caught' ? `c ${w.fielder} b ${b.bowler}`
          : w.kind === 'run out' ? `run out (${w.fielder})`
            : w.kind === 'stumped' ? `st ${w.fielder} b ${b.bowler}`
              : w.kind === 'lbw' ? `lbw b ${b.bowler}` : `b ${b.bowler}`;
      c.fallOfWickets.push({ name: w.playerOut, score: c.runs, wicket: c.wickets, over: ballLabel(b) });
      c.partnership = { runs: 0, balls: 0 };
    }
  }
  return cards;
}
