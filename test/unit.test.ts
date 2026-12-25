import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextDelivery } from '../server/sim/engine.ts';
import { winProbability, forecastOver } from '../server/model.ts';
import { templateLine, validLine } from '../server/ai/commentary.ts';
import { localAbuse } from '../server/ai/moderation.ts';
import { ruleIntent, answer, classify } from '../server/ai/ask.ts';
import { createLlm } from '../server/ai/llm.ts';
import { buildCards, openOver, pointsFor, bucketOf, ballRuns, type Ball } from '../shared/cricket.ts';

function seeded(n: number) { let s = n; return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646; }
function play(count: number, seed = 7) {
  const rng = seeded(seed), balls: Ball[] = [];
  for (let i = 0; i < count; i++) {
    const d = nextDelivery('demo', balls.at(-1) ?? null, rng);
    const b: Ball = { ...d, winProb: 0.5, commentary: '', commentarySource: 'template', ts: i };
    b.commentary = templateLine(b);
    balls.push(b);
  }
  return balls;
}

test('bucket boundaries and scoring', () => {
  assert.deepEqual([0, 5, 6, 10, 11].map(bucketOf), ['0-5', '0-5', '6-10', '6-10', '11+']);
  assert.equal(pointsFor('6-10', '6-10'), 10);
  assert.equal(pointsFor('6-10', '11+'), 3);
  assert.equal(pointsFor('0-5', '11+'), 0);
});

test('scorecard invariants hold over thousands of deliveries', () => {
  const balls = play(3000);
  balls.forEach((b, i) => assert.equal(b.seq, i + 1));
  for (let game = 1; game <= balls.at(-1)!.game; game++) {
    for (const c of buildCards(balls.filter(b => b.game === game))) {
      const own = balls.filter(b => b.game === game && b.innings === c.innings);
      assert.equal(c.runs, own.reduce((t, b) => t + ballRuns(b), 0));
      assert.equal(c.runs, own.at(-1)!.total.runs);
      assert.equal(c.legalBalls, own.filter(b => b.legal).length);
      assert.equal(c.runs, c.batters.reduce((t, b) => t + b.runs, 0) + c.extras);
      assert.ok(c.wickets <= 10 && c.legalBalls <= 120);
      for (const bw of c.bowlers) assert.ok(bw.legalBalls <= 24, 'no bowler exceeds four overs');
      // a dismissed batter never faces again
      own.forEach((b, i) => { if (b.wicket) assert.ok(own.slice(i + 1).every(x => x.batter !== b.wicket!.playerOut)); });
    }
  }
});

test('wides and no-balls do not count towards the over', () => {
  const wide = nextDelivery('demo', null, seeded(1), { force: 'wide' });
  assert.equal(wide.total.legalBalls, 0);
  assert.equal(wide.total.runs, 1);
  assert.equal(openOver(wide as Ball).over, 2, 'over 1 has started, so it is locked');
});

test('open over rolls over innings and games', () => {
  const b = { game: 3, innings: 1, over: 20, inningsEnd: false, matchEnd: false } as Ball;
  assert.deepEqual(openOver(b), { game: 3, innings: 2, over: 1 });
  assert.deepEqual(openOver({ ...b, innings: 2 }), { game: 4, innings: 1, over: 1 });
  assert.deepEqual(openOver(null), { game: 1, innings: 1, over: 1 });
});

test('win model behaves sensibly', () => {
  const at = (runs: number, wickets: number, legalBalls: number, target: number) => winProbability({ runs, wickets, legalBalls }, target);
  assert.equal(at(100, 2, 60, 100), 1);
  assert.equal(at(100, 10, 60, 180), 0);
  assert.ok(at(150, 2, 90, 180) > at(150, 8, 90, 180));
  assert.ok(Math.abs(winProbability({ runs: 0, wickets: 0, legalBalls: 0 }, null) - 0.5) < 0.1);
  const f = forecastOver(0.7, 0.7, 19);
  assert.ok(Math.abs(f['0-5'] + f['6-10'] + f['11+'] - 1) < 1e-9);
});

test('commentary guard rejects invented facts', () => {
  const dot = play(50).find(b => b.runs === 0 && !b.wicket && b.legal && !b.extraType)!;
  assert.ok(validLine(dot, 'Tight line, no run this time.'));
  assert.ok(!validLine(dot, 'SIX! What a strike.'));
  assert.ok(!validLine(dot, 'OUT! He is gone.'));
  assert.ok(!validLine(dot, 'That keeps him on 47 for the night.'));
  assert.ok(!validLine(dot, 'He moves towards a fifty.'));
  for (const b of play(600)) assert.ok(b.commentary.length > 0);
});

test('moderation filter', () => {
  for (const bad of ['you idiot', 'f u c k this', 'fuuuuck', 'what a chu+iya'.replace('+', 't'), 'sh1t umpire', 'go kys'])
    assert.ok(localAbuse(bad), bad);
  for (const fine of ['what a classic shot', 'assist from the keeper', 'Scunthorpe pitch', 'drop him, terrible shot', 'as I said', 'BOOM! 4 more'])
    assert.ok(!localAbuse(fine), fine);
});

test('ask: answers come from the data, everything else is refused', async () => {
  const balls = play(200);
  const game = balls.filter(b => b.game === 1);
  const top = buildCards(game).flatMap(c => c.batters).sort((a, b) => b.runs - a.runs)[0];
  assert.match(answer(ruleIntent('who is the top scorer?')!, game), new RegExp(`${top.name}.*${top.runs}`));
  assert.equal(ruleIntent('how many runs do they need?')!.intent, 'required');
  assert.equal(ruleIntent("what's the score")!.intent, 'score');
  assert.equal(ruleIntent('how is Ishaan Nair batting?')!.intent, 'batter_stats');
  for (const q of ['How many wickets have fallen?', 'How many sixes have been hit?', 'How many runs were scored in the last over?'])
    assert.ok(ruleIntent(q), q);
  const noLlm = createLlm([]);
  for (const q of ['how many runs has Virat Kohli scored?', 'who will win?', 'what is the weather', 'who was top scorer last match?',
    'how fast was that delivery?', 'what is his career average?'])
    assert.equal(await classify(noLlm, q), null, q);
});

test('ask: an LLM cannot smuggle in an unknown player or an unknown intent', async () => {
  const lying = (reply: string) => ({ available: () => true, status: () => [], chat: async () => reply });
  assert.equal(await classify(lying('{"intent":"score"}'), 'tell me what Dhoni did'), null);
  assert.equal(await classify(lying('{"intent":"make_up_stats"}'), 'give me something juicy'), null);
  assert.equal(await classify(lying('{"intent":"batter_stats","player":"Aarav Rathore"}'), 'how is the opener going'), null);
});

test('ask: every suggested question works without an LLM', async () => {
  const src = (await import('node:fs')).readFileSync('web/src/components/Ask.tsx', 'utf8');
  const suggestions = [...src.match(/const SUGGESTIONS = \[(.*)\];/)![1].matchAll(/'([^']+)'/g)].map(m => m[1]);
  assert.ok(suggestions.length >= 5);
  for (const q of [...suggestions, 'What happened in last over?']) assert.ok(ruleIntent(q), q);
});
