import * as webpush from 'web-push';
import type { Db } from './db.ts';
import { HttpError } from './errors.ts';

// Only real browser push services: stops the server being used to call arbitrary URLs.
const HOSTS = /(^|\.)(googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com|push\.apple\.com)$/;

export async function createPush(db: Db) {
  await db.query('INSERT INTO kv (k,v) VALUES ($1,$2) ON CONFLICT (k) DO NOTHING', ['vapid', JSON.stringify(webpush.generateVAPIDKeys())]);
  const keys = JSON.parse((await db.query('SELECT v FROM kv WHERE k=$1', ['vapid']))[0].v);
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:admin@example.com', keys.publicKey, keys.privateKey);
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
    async notify(matchId: string, title: string, body: string) {
      const subs = await db.query('SELECT endpoint,data FROM push_subs WHERE match_id=$1', [matchId]);
      for (let i = 0; i < subs.length; i += 50) {
        await Promise.all(subs.slice(i, i + 50).map((s: any) =>
          webpush.sendNotification(JSON.parse(s.data), JSON.stringify({ title, body }), { TTL: 60, timeout: 5000 })
            .catch(async (e: any) => {
              if (e.statusCode === 404 || e.statusCode === 410) await db.query('DELETE FROM push_subs WHERE endpoint=$1', [s.endpoint]);
            })));
      }
    },
  };
}
