// Rejects LLM text that states anything the source facts do not contain.
import { TEAMS } from '../../shared/teams.ts';

const WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
  thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const BANNED = /\b(hundred|thousand|century|half[- ]century|hat[- ]?trick|record|career|season|first time|milestone|dozen|double|triple|consecutive|in a row)\b/i;

export const numbersIn = (text: string): number[] => {
  const t = text.toLowerCase();
  const digits = (t.match(/\d+(\.\d+)?/g) ?? []).map(Number);
  // "one" is mostly an article-like word ("that one"), so only count it before "run".
  const words = (t.match(/\b[a-z]+\b/g) ?? []).filter(w => w in WORDS && w !== 'one').map(w => WORDS[w]);
  if (/\bone run\b/.test(t)) words.push(1);
  return [...digits, ...words];
};

/** Every number must be allowed, and no player outside `names` may be mentioned. */
export function isGrounded(text: string, allowed: number[], names: string[]): boolean {
  if (BANNED.test(text)) return false;
  if (numbersIn(text).some(n => !allowed.includes(n))) return false;
  const lower = text.toLowerCase();
  const allowedParts = new Set(names.flatMap(n => n.toLowerCase().split(' ')));
  return Object.values(TEAMS).flatMap(t => t.players)
    .flatMap(p => p.name.toLowerCase().split(' '))
    .every(part => allowedParts.has(part) || !new RegExp(`\\b${part}\\b`).test(lower));
}
