// Innings summary: highlights are computed from data; the LLM only narrates them, and its text is checked.
import { TEAMS } from '../../shared/teams.ts';
import { buildCards, oversText, type Ball } from '../../shared/cricket.ts';
import { isGrounded, numbersIn } from './guard.ts';
import type { Llm } from './llm.ts';

export interface Summary {
  game: number; innings: number; title: string; highlights: string[]; narrative: string; source: 'ai' | 'template'; result: string | null;
}

export function highlightsOf(balls: Ball[], innings: 1 | 2) {
  const c = buildCards(balls).find(x => x.innings === innings)!;
  const bat = [...c.batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
  const bowl = [...c.bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
  const over = [...c.overs].sort((a, b) => b.runs - a.runs)[0];
  return {
    card: c, names: [bat.name, bowl.name, over.bowler],
    title: `${TEAMS[c.battingTeam].name} ${c.runs}/${c.wickets} (${oversText(c.legalBalls)} ov)`,
    highlights: [
      `${bat.name} top-scored with ${bat.runs} from ${bat.balls} balls.`,
      `${bowl.name} took ${bowl.wickets}/${bowl.runs}.`,
      `Biggest over: ${over.runs} runs in over ${over.over}, bowled by ${over.bowler}.`,
    ],
  };
}

export async function summarise(llm: Llm, balls: Ball[]): Promise<Summary> {
  const last = balls[balls.length - 1];
  const h = highlightsOf(balls, last.innings);
  const base = `${h.title}.${last.result ? ` ${last.result}.` : ''}`;
  const facts = [base, ...h.highlights].join(' ');
  const text = await llm.chat(
    'Write a 2 sentence cricket innings summary. Use only the facts given; add no other numbers, names or claims. Plain text.',
    facts, { purpose: 'summary', timeoutMs: 10_000, maxTokens: 1000 });
  const ok = !!text && text.length < 400 && isGrounded(text, numbersIn(facts), h.names);
  return {
    game: last.game, innings: last.innings, title: h.title, highlights: h.highlights,
    narrative: ok ? text! : base, source: ok ? 'ai' : 'template', result: last.result,
  };
}
