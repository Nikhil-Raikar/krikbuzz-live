# Walkthrough notes

## How does a reconnecting fan get missed balls?
1. Every ball has a per-match integer `seq`; the table's primary key is `(match_id, seq)`.
2. The client remembers the last `seq` and reconnects with `?since=`, using backoff with jitter.
3. `server/hub.ts` adds the socket to the room **first** and buffers live balls, then replays (from a 600-ball memory
   ring, else the database), then flushes the buffer. A per-socket `last` seq drops duplicates, so order holds and
   nothing falls between replay and live.
4. Redis pub/sub can drop messages. If the hub sees a jump in `seq`, it fills the hole from the database first.
5. A client too slow to drain its socket is disconnected and catches up the same way.

## How do you stop the AI inventing stats?
- **Ask:** the model never writes an answer. It only picks an intent from a fixed list (simple questions do not reach
  it at all); code computes every number from stored balls. Unknown names and out-of-scope questions are refused.
  The weak point is picking the wrong intent, which gives a true fact that answers the wrong question.
- **Commentary and summaries:** the model sees only that data. `server/ai/guard.ts` rejects numbers not in it,
  other players' names, and false "six" or "out" claims; the template is used instead. This is a filter, not a proof:
  a purely descriptive claim with no number or name could still slip through.

## What breaks first at 100,000 fans?
1. **Chat fan-out.** Cost is messages x viewers. At 500 messages a second that is 50 million sends a second.
   Fix: batch per 500 ms, sample, or split into rooms.
2. **Sockets per process.** One Node process serialises and writes every ball to every socket on one core.
   Add hub instances behind a load balancer (Redis pub/sub already works); separate the API and simulator from hubs.
3. **Bandwidth.** A ball is under 1 KB, so each ball to 100k fans is up to 100 MB, about 40 MB/s at one per 2.5 s.
   Send a smaller ball message and static assets through a CDN.
4. **Reconnect and over-change storms.** Replay comes from memory and the shared snapshot is cached, but login hashing
   (scrypt) and per-user prediction lookups still hit the server and database. Add caching, and queue prediction writes.
5. **Leaderboard and scoring.** The `GROUP BY` over all predictions grows without bound. Keep running totals, or
   a Redis sorted set.

Measured so far: one local machine, up to 2,000 sockets. Nothing here has been tested near 100,000.

## Measured locally (load tester and server on one machine, no network delay)
| Clients | Missed balls | Gaps or reordering | p99 delivery |
| --- | --- | --- | --- |
| 50 | 0 | 0 | 3 ms |
| 500 | 0 | 0 | 20 ms |
| 2,000 | 0 | 0 | about 0.7 to 1.1 s across runs |

Re-run against your deployed link: `npm run loadtest -- https://your-app 50 30`.
