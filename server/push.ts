import * as webpush from 'web-push';
import type { Db } from './db.ts';
import { HttpError } from './errors.ts';

// Only real browser push services: stops the server being used to call arbitrary URLs.
const HOSTS = /(^|\.)(googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com|push\.apple\.com)$/;

export interface Alert { kind: 'six' | 'wicket' | 'four'; matchId: string; seq: number; title: string; body: string }

export async function createPush(db: Db) {
  await db.query('INSERT INTO kv (k,v) VALUES ($1,$2) ON CONFLICT (k) DO NOTHING', ['vapid', JSON.stringify(webpush.generateVAPIDKeys())]);
  const keys = JSON.parse((await db.query('SELECT v FROM kv WHERE k=$1', ['vapid']))[0].v);
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:admin@example.com', keys.publicKey, keys.privateKey);
  async function send(subs: any[], payload: Alert) {
    let sent = 0, failed = 0;
    for (let i = 0; i < subs.length; i += 50) {
      await Promise.all(subs.slice(i, i + 50).map((s: any) =>
        webpush.sendNotification(JSON.parse(s.data), JSON.stringify(payload), { TTL: 60, timeout: 5000, urgency: 'high' })
          .then(() => { sent++; })
          .catch(async (e: any) => {
            failed++;
            console.warn(`push failed: ${e.statusCode ?? e.message}`);
            // 403 means the subscription was made with an older server key.
            if ([403, 404, 410].includes(e.statusCode)) await db.query('DELETE FROM push_subs WHERE endpoint=$1', [s.endpoint]);
          })));
    }
    return { sent, failed };
  }
  return {
    publicKey: keys.publicKey as string,
    async subscribe(userId: string, matchId: string, sub: any) {
      let url: URL;
      try { url = new URL(sub?.endpoint); } catch { throw new HttpError(400, 'Invalid subscription'); }
      if (url.protocol !== 'https:' || !HOSTS.test(url.hostname) || !sub.keys?.p256dh || !sub.keys?.auth)
        throw new HttpError(400, 'Invalid subscription');
      await db.query(`INSERT INTO push_subs (endpoint,user_id,match_id,data) VALUES ($1,$2,$3,$4)
        ON CONFLICT (endpoint) DO UPDATE SET user_id=excluded.user_id, match_id=excluded.match_id, data=excluded.data`,
        [sub.endpoint, userId, matchId, JSON.stringify(sub)]);
    },
    async unsubscribe(userId: string, endpoint: string) {
      await db.query('DELETE FROM push_subs WHERE endpoint=$1 AND user_id=$2', [String(endpoint), userId]);
    },
    async notify(matchId: string, payload: Alert) {
      await send(await db.query('SELECT endpoint,data FROM push_subs WHERE match_id=$1', [matchId]), payload);
    },
    /** Lets a fan check their own device end to end. */
    async test(userId: string, payload: Alert) {
      return send(await db.query('SELECT endpoint,data FROM push_subs WHERE user_id=$1', [userId]), payload);
    },
  };
}
