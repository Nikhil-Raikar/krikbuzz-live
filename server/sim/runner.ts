// The simulator. Exactly one instance (the leader) bowls.
import type { Ball } from '../../shared/cricket.ts';
import { openOver } from '../../shared/cricket.ts';
import { playerByName } from '../../shared/teams.ts';
import { nextDelivery, type Forced } from './engine.ts';
import { winProbability, forecastOver, bestBucket } from '../model.ts';
import { templateLine } from '../ai/commentary.ts';
import { AI_USER, type Store } from '../store.ts';

export function createRunner(store: Store, hooks: {
  publish: (e: any) => Promise<void>;
  afterBall: (b: Ball) => void;
}, matchId = 'demo') {
  let queue: Promise<unknown> = Promise.resolve();
  let newGame = false;

  async function bowlNow(force?: Forced): Promise<Ball> {
    const prev = await store.lastBall(matchId);
    const d = nextDelivery(matchId, prev, Math.random, { force, newGame });
    newGame = false;
    const ball: Ball = { ...d, winProb: winProbability(d.total, d.target), commentary: '', commentarySource: 'template', ts: Date.now() };
    ball.commentary = templateLine(ball);

    await store.insertBall(ball);
    await hooks.publish(ball); // fans first; everything else comes after

    const open = openOver(ball);
    const bat = (playerByName(ball.next.striker)!.bat + playerByName(ball.next.nonStriker)!.bat) / 2;
    const bowl = 0.78; // the incoming bowler is one of five specialists
    await store.addPrediction(matchId, open, AI_USER.id, bestBucket(forecastOver(bat, bowl, open.over)));

    if (ball.overEnd) {
      const actual = await store.scoreOver(ball);
      await hooks.publish({
        type: 'leaderboard', matchId, scored: { game: ball.game, innings: ball.innings, over: ball.over, actual },
        leaderboard: await store.leaderboard(matchId, 50),
      });
    }
    hooks.afterBall(ball);
    return ball;
  }

  return {
    /** Serialised so the timer and an admin request can never produce the same seq. */
    bowl(force?: Forced): Promise<Ball> {
      const p = queue.then(() => bowlNow(force));
      queue = p.catch(() => {});
      return p;
    },
    restart() { newGame = true; },
    idle: () => queue,
  };
}
export type Runner = ReturnType<typeof createRunner>;
