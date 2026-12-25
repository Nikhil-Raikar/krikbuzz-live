# Krikbuzz Live

**Live demo:** https://krikbuzz-live-kl3y.onrender.com/

A real-time cricket match centre with a self-running demo match (`demo`), AI features and a mobile-first PWA.
Teams and players are fictional.

## Run it

```bash
npm ci
cp .env.example .env        # set ADMIN_*, and an LLM key for AI text
npm run build && npm start  # http://localhost:3000
```

Dev mode: `npm run dev` and, in a second terminal, `npm run dev:web`.
Two instances with Postgres and Redis: `docker compose up --build`.
Tests: `npm test` (set `TEST_DATABASE_URL` to run the contract tests on an empty Postgres database).

## Deploy

Any host that runs a Dockerfile with WebSockets. `render.yaml` is a starting blueprint.
Check your plan's idle-sleep and database-expiry limits: a sleeping server stops the demo match.
Without `DATABASE_URL` data lives in a local SQLite file, which many hosts wipe on redeploy.

## Screens

- **Guest:** the live Coastal Derby (match id `demo`).
- **Logged in:** a dashboard of live matches and past results. Pick a match to open its match centre.
- **Past match:** result, player of the match, turning point, insights and a short or full scorecard.

Three matches run at once (`demo`, `south`, `north`). On first boot two finished matches per fixture are simulated
so history is not empty (`SEED_HISTORY=false` to skip).

## Sounds and notifications

- Four, six and wicket sounds are synthesised in the browser. Put your own `four.mp3`, `six.mp3` or `wicket.mp3`
  in `web/public/sounds/` to replace them.
- Web Push covers sixes and wickets for the match you last opened. If an app tab is open it plays the sound and the
  system notification is silent. If the app is closed, the device plays its own tone: websites cannot change it.
- Push needs https (or localhost), notification permission, and on iOS an app added to the home screen.
  The bell menu has test buttons.

## Features

- **Required:** auth with fan/admin roles, sequenced ball feed, replaying WebSocket, over predictions and leaderboard,
  moderated and rate-limited chat, AI commentary, Ask the match, responsive accessible UI.
- **Good to have:** Redis pub/sub with simulator leader election, innings summary with 3 highlights.
- **Bonus:** wicket push notifications, offline PWA scorecard, voice Ask (where the browser supports speech recognition).
- **Extras:** meeting-style floating reactions, match history with player of the match, Beat the AI, AI win meter and win worm, projected score, momentum, wagon wheel, runs per over,
  "While you were away" catch-up, synthesised crowd roar and haptics, crowd reactions, admin simulator panel.

## API

| Method and path | Auth | Notes |
| --- | --- | --- |
| GET `/api/health` | none | `{ "status": "ok" }` |
| POST `/api/auth/signup`, `/login` | none | `{ token, user }`; signup always creates a fan |
| GET `/api/auth/me` | Bearer | current user |
| GET `/api/matches`, `/api/matches/:id` | optional | list; snapshot with balls, open over, forecast, chat |
| GET `/api/history`, `/api/history/:id/:game` | none | past results; full match report |
| POST `/api/push/test` | Bearer | `{kind: six or wicket}` to your own devices |
| GET `/api/matches/:id/balls?since=seq` | none | `{ balls }` after seq |
| POST `/api/matches/:id/predictions` | Bearer | `{innings, over, bucket}`; 409 if locked or duplicate |
| GET `/api/matches/:id/leaderboard` | none | |
| POST `/api/matches/:id/chat` | Bearer | 422 abusive, 429 over 5 per 10 s |
| POST `/api/matches/:id/ask` | Bearer | `{ answer, refused, intent, asOfSeq }` |
| POST `/api/matches/:id/react` | Bearer | `{kind: clap, fire, party, bat, shock or sad}` |
| POST `/api/matches/:id/simulate` | admin | `{action: ball, pause, resume or restart, outcome?}` |
| GET `/api/push/key`, POST/DELETE `/api/matches/:id/push` | Bearer for subscribe | Web Push |

WebSocket `/ws?matchId=demo&since=<seq>`: with `since`, replays every later ball in order, sends `synced`, then live.
Without it, live only. Message types: `hello`, `ball`, `synced`, `commentary`, `chat`, `leaderboard`, `summary`, `reaction`, `result`.

## How it fits together

```
React PWA ──REST──▶ Express API ──▶ Postgres / SQLite
    ▲                    │
    └──WebSocket── Hub ◀─┴── bus (memory or Redis) ◀── Simulator (one leader)
                                                          └─▶ async: AI commentary, summary, push
```

- `shared/cricket.ts` holds the scoring rules used by both server and client, so their scorecards cannot disagree.
- `server/model.ts` computes win probability and over forecasts by dynamic programming over the simulator's own
  outcome probabilities. It is a model of this simulator, not of real cricket, and it uses no LLM.
- AI Pundit is that model playing the prediction game, under the same locking rules as fans.

## Decisions and interpretations

- Overs are numbered 1 to 20. Only the next unstarted over is open; its first delivery (wides included) locks it.
- "3 for the next one" is read as 3 points for the neighbouring band.
- The demo loops: each match is a new `game`, and `seq` never resets.
- Every ball has an instant template line. With an LLM key, an AI line replaces it a few seconds later and is tagged "AI".
  Balls stay on the template line when the LLM is over budget, fails the fact check, or nobody is watching.
- With Groq, Ask, moderation and commentary each use their own model and budget. `npm run check:ai` tests all three,
  and `GET /api/admin/ai` (admin) shows calls and the last error per model. The model words Ask answers, but a
  rewrite that changes any number or name is discarded.
- On the free Groq plan AI commentary lasts well under an hour of watching a day; later balls keep template lines.
- Free LLM tiers allow far fewer calls than one per ball, so deliveries are batched and capped. Check your provider's
  current limits, or use a paid key and raise `LLM_DAILY_LIMIT`.

## Known limits

- Login is only required by the interface for choosing matches and history; those read APIs are public.

- `since=0` returns the whole history, which grows by roughly 35,000 balls per match per day (about 100,000 with three matches). Add pruning or paging for long runs.
- Access tokens last 7 days and are kept in `localStorage`; there is no refresh or revocation.
- Push alerts cover every six and wicket and go out from the simulator instance; at scale they need a queue.
- iOS delivers web push only to apps added to the home screen.
