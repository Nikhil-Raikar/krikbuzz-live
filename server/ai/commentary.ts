import { ballLabel, ballRuns, type Ball } from '../../shared/cricket.ts';
import { isGrounded } from './guard.ts';
import { parseJson, type Llm } from './llm.ts';

const pick = (b: Ball, items: string[]) => items[b.seq % items.length];
const last = (n: string) => n.split(' ').slice(-1)[0];

/** Instant line built from the ball data. Shown until (or instead of) the AI line. */
export function templateLine(b: Ball): string {
  const who = `${last(b.bowler)} to ${last(b.batter)}`;
  if (b.wicket) {
    const how = b.wicket.kind === 'caught' ? `caught by ${last(b.wicket.fielder!)}`
      : b.wicket.kind === 'run out' ? `run out by ${last(b.wicket.fielder!)}` : b.wicket.kind;
    return `${who}, OUT! ${b.wicket.playerOut} is ${how}.`;
  }
  if (b.extraType === 'wide') return `${who}, wide. The umpire stretches both arms.`;
  if (b.extraType === 'noball') return `${who}, no ball${b.runs ? ` and ${b.runs} off the bat` : ''}. Overstepped!`;
  if (b.extraType) return `${who}, they steal a ${b.extraType === 'bye' ? 'bye' : 'leg bye'}.`;
  if (b.runs === 6) return `${who}, ${pick(b, ['SIX! Into the night sky.', 'SIX! Cleared the rope with ease.', 'SIX! That is out of here.'])}`;
  if (b.runs === 4) return `${who}, ${pick(b, ['FOUR! Threaded through the gap.', 'FOUR! Races away to the fence.', 'FOUR! Cracked and nobody moves.'])}`;
  if (b.runs === 0) return `${who}, ${pick(b, ['dot ball, tight line.', 'no run, straight to the fielder.', 'beaten! No run.'])}`;
  return `${who}, ${b.runs} run${b.runs > 1 ? 's' : ''}, ${pick(b, ['worked into the gap.', 'good running.', 'nudged away.'])}`;
}

const facts = (b: Ball) => ({
  id: `${b.matchId}:${b.seq}`, over: ballLabel(b), bowler: b.bowler, batter: b.batter, runsOffBat: b.runs, extras: b.extras,
  extraType: b.extraType, wicket: b.wicket,
});

export function validLine(b: Ball, line: string): boolean {
  if (line.length < 8 || line.length > 160 || /\n/.test(line)) return false;
  const t = line.toLowerCase();
  if (!b.wicket && /\b(out!|wicket|bowled him|caught|dismiss|departs|gone!|lbw|stumped)/.test(t)) return false;
  if (b.runs !== 6 && /\b(six|maximum)\b/.test(t)) return false;
  if (b.runs !== 4 && /\b(four|boundary)\b/.test(t) && !(b.runs === 6 && /boundary/.test(t))) return false;
  const [o, n] = ballLabel(b).split('.').map(Number);
  const allowed = [b.runs, b.extras, ballRuns(b), Number(ballLabel(b)), o, n];
  const names = [b.batter, b.bowler, b.wicket?.playerOut, b.wicket?.fielder].filter(Boolean) as string[];
  return isGrounded(line, allowed, names);
}

const SYSTEM = `You are a lively cricket commentator. For each delivery write ONE line, under 18 words.
Use only the facts given. Never mention scores, totals, records, history or any number that is not in that delivery's facts.
Reply with JSON only: [{"id": string, "line": string}]`;

/**
 * Batches deliveries into one LLM call. Never awaited by the simulator, so it cannot delay the feed.
 */
export function commentator(llm: Llm, opts: {
  batchMs: number; shouldRun: (b: Ball) => boolean;
  onLine: (b: Ball, text: string) => Promise<void>;
}) {
  let queue: Ball[] = [];
  let timer: NodeJS.Timeout | null = null;
  const schedule = () => {
    if (queue.length) timer ??= setTimeout(() => void flush().catch(e => console.warn('commentary', e.message)), opts.batchMs);
  };
  async function flush() {
    timer = null;
    const batch = queue.splice(0, 8);
    queue = queue.slice(-8); // drop a backlog; those balls keep their template line
    schedule();
    if (!batch.length) return;
    const reply = parseJson<{ id: string; line: string }[]>(
      await llm.chat(SYSTEM, JSON.stringify(batch.map(facts)), { purpose: 'commentary', timeoutMs: 10_000, maxTokens: 1500 }));
    if (!Array.isArray(reply)) return;
    for (const b of batch) {
      const line = reply.find(r => r?.id === `${b.matchId}:${b.seq}`)?.line?.trim();
      if (line && validLine(b, line)) await opts.onLine(b, line);
    }
  }
  return {
    add(b: Ball) {
      if (!llm.available() || !opts.shouldRun(b)) return;
      queue.push(b);
      schedule();
    },
    stop() { if (timer) clearTimeout(timer); timer = null; queue = []; },
  };
}
