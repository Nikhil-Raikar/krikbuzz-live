import { TEAMS, attackOf, playerByName, type Player } from '../../shared/teams.ts';
import { matchById, MATCHES } from '../../shared/matches.ts';
import { MAX_OVERS, type Ball, type ExtraType, type Wicket } from '../../shared/cricket.ts';

export type Rng = () => number;
export type Forced = '0' | '1' | '2' | '3' | '4' | '6' | 'W' | 'wide' | 'noball';

export const P_WIDE = 0.035;
export const P_NOBALL = 0.008;

/** Outcome probabilities for one legal delivery: [0,1,2,3,4,6,W]. */
export function outcomeProbs(batSkill: number, bowlSkill: number, legalBalls: number): number[] {
  const over = Math.floor(legalBalls / 6);
  const phase = over < 6 ? 'power' : over < 15 ? 'middle' : 'death';
  const edge = batSkill - bowlSkill; // -0.8 .. 0.8
  const w = [0.33, 0.37, 0.07, 0.005, 0.11, 0.055, 0.05];
  if (phase === 'power') { w[4] *= 1.35; w[1] *= 0.85; }
  if (phase === 'death') { w[5] *= 1.9; w[4] *= 1.15; w[6] *= 1.4; w[0] *= 0.75; }
  w[4] *= 1 + edge * 0.9;
  w[5] *= Math.max(0.15, 1 + edge * 1.4);
  w[0] *= 1 - edge * 0.5;
  w[6] *= Math.max(0.3, 1 - edge * 1.0);
  const sum = w.reduce((a, b) => a + b, 0);
  return w.map(x => x / sum);
}

const pick = <T>(rng: Rng, items: T[]) => items[Math.floor(rng() * items.length)];

/** Produce the next delivery from the previous one. Pure apart from rng. */
export function nextDelivery(matchId: string, prev: Ball | null, rng: Rng = Math.random, opts: { newGame?: boolean; force?: Forced } = {}):
  Omit<Ball, 'winProb' | 'commentary' | 'commentarySource' | 'ts'> {
  const newGame = !prev || prev.matchEnd || !!opts.newGame;
  const newInnings = newGame || prev!.inningsEnd;
  const game = !prev ? 1 : newGame ? prev.game + 1 : prev.game;
  const innings: 1 | 2 = newGame ? 1 : newInnings ? 2 : prev!.innings;
  // Teams take turns batting first.
  const [home, away] = (matchById(matchId) ?? MATCHES[0]).teams;
  const first = game % 2 === 1 ? home : away;
  const second = first === home ? away : home;
  const battingTeam = innings === 1 ? first : second;
  const bowlingTeam = innings === 1 ? second : first;
  const order = TEAMS[battingTeam].players;

  const before = newInnings ? { runs: 0, wickets: 0, legalBalls: 0 } : prev!.total;
  const target = innings === 1 ? null : newInnings ? prev!.total.runs + 1 : prev!.target;
  const over = Math.floor(before.legalBalls / 6) + 1;
  const striker = newInnings ? order[0].name : prev!.next.striker;
  const nonStriker = newInnings ? order[1].name : prev!.next.nonStriker;
  const attack = attackOf(bowlingTeam);
  const bowler: Player = attack[(over - 1) % attack.length];

  let runs = 0, extras = 0, legal = true;
  let extraType: ExtraType | null = null;
  let wicket: Wicket | null = null;

  const r = rng();
  if (opts.force === 'wide' || (!opts.force && r < P_WIDE)) {
    extraType = 'wide'; extras = 1; legal = false;
  } else if (opts.force === 'noball' || (!opts.force && r < P_WIDE + P_NOBALL)) {
    extraType = 'noball'; extras = 1; legal = false;
    runs = pick(rng, [0, 1, 1, 4, 6]);
  } else {
    let outcome: string = opts.force ?? '';
    if (!outcome) {
      const probs = outcomeProbs(playerByName(striker)!.bat, bowler.bowl, before.legalBalls);
      const labels = ['0', '1', '2', '3', '4', '6', 'W'];
      let x = rng(), i = 0;
      while (i < probs.length - 1 && x >= probs[i]) x -= probs[i++];
      outcome = labels[i];
    }
    if (outcome === 'W') {
      const kind = pick<Wicket['kind']>(rng, ['caught', 'caught', 'caught', 'bowled', 'bowled', 'lbw', 'run out', 'stumped']);
      const fielders = TEAMS[bowlingTeam].players.filter(p => p.name !== bowler.name);
      const fielder = kind === 'caught' || kind === 'run out' ? pick(rng, fielders).name
        : kind === 'stumped' ? fielders[0].name : undefined;
      wicket = { kind, playerOut: striker, ...(fielder ? { fielder } : {}) };
    } else {
      runs = Number(outcome);
      // Occasionally the runs come as byes or leg byes.
      if (!opts.force && runs === 1 && rng() < 0.05) { extraType = rng() < 0.5 ? 'bye' : 'legbye'; extras = 1; runs = 0; }
    }
  }

  const total = {
    runs: before.runs + runs + extras,
    wickets: before.wickets + (wicket ? 1 : 0),
    legalBalls: before.legalBalls + (legal ? 1 : 0),
  };
  const ball = legal ? ((total.legalBalls - 1) % 6) + 1 : before.legalBalls % 6;

  const chased = target !== null && total.runs >= target;
  const inningsEnd = total.wickets >= 10 || total.legalBalls >= MAX_OVERS * 6 || chased;
  const matchEnd = inningsEnd && innings === 2;
  const overEnd = inningsEnd || (legal && total.legalBalls % 6 === 0);

  // Strike rotation: odd runs actually run, then the change of ends after an over.
  let s = striker, n = nonStriker;
  const ran = extraType === 'bye' || extraType === 'legbye' ? extras : runs;
  if (ran % 2 === 1) [s, n] = [n, s];
  if (wicket) {
    const incoming = order[total.wickets + 1]?.name ?? s;
    if (s === wicket.playerOut) s = incoming; else n = incoming;
  }
  if (legal && total.legalBalls % 6 === 0) [s, n] = [n, s];

  let result: string | null = null;
  if (matchEnd) {
    if (chased) result = `${TEAMS[battingTeam].name} won by ${10 - total.wickets} wickets`;
    else if (total.runs === target! - 1) result = 'Match tied';
    else {
      const margin = target! - 1 - total.runs;
      result = `${TEAMS[bowlingTeam].name} won by ${margin} run${margin === 1 ? '' : 's'}`;
    }
  }

  const scored = runs > 0 || extraType === 'bye' || extraType === 'legbye';
  return {
    type: 'ball', matchId, seq: (prev?.seq ?? 0) + 1, game, innings, over, ball, legal,
    battingTeam, bowlingTeam, batter: striker, nonStriker, bowler: bowler.name,
    runs, extras, extraType, wicket, angle: scored ? Math.floor(rng() * 360) : null,
    next: { striker: s, nonStriker: n }, overEnd, inningsEnd, matchEnd, result, target, total,
  };
}
