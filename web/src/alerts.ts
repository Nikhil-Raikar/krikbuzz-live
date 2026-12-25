// Web Push for when the app is closed, plus the bridge that lets an open app play the real sound.
import { api } from './api';
import { canPlay, playMoment, type Moment } from './fx';

export interface Alert { kind: Moment; matchId: string; seq: number; title: string; body: string }

export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

export function whyUnsupported(): string {
  if (!window.isSecureContext) return 'Notifications need an https link (or localhost).';
  if (/iphone|ipad/i.test(navigator.userAgent)) return 'On iPhone, use Share, then Add to Home Screen, and open the app from there.';
  return 'This browser does not support notifications.';
}

export async function registration(): Promise<ServiceWorkerRegistration> {
  await navigator.serviceWorker.register('/sw.js');
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise<never>((_, no) => setTimeout(() => no(new Error('The app is still installing. Reload and try again.')), 8000)),
  ]);
}

const bytes = (s: string) => Uint8Array.from(atob((s + '='.repeat((4 - (s.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

export async function subscribe(matchId: string, token: string) {
  const reg = await registration();
  const { key } = await api('/push/key');
  const want = bytes(key);
  let sub = await reg.pushManager.getSubscription();
  // A redeploy can change the server key; an old subscription would then fail silently.
  const have = sub?.options.applicationServerKey;
  if (sub && have && new Uint8Array(have).join() !== want.join()) { await sub.unsubscribe(); sub = null; }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: want });
  await api(`/matches/${matchId}/push`, { token, body: { subscription: sub.toJSON() } });
}

export async function unsubscribe(matchId: string, token: string) {
  const sub = await (await registration()).pushManager.getSubscription();
  if (!sub) return;
  await api(`/matches/${matchId}/push`, { method: 'DELETE', token, body: { endpoint: sub.endpoint } });
  await sub.unsubscribe();
}

export function listenForPush(onAlert: (a: Alert) => void) {
  if (!('serviceWorker' in navigator)) return () => {};
  const on = (e: MessageEvent) => {
    if (e.data?.type !== 'alert') return;
    const a: Alert = e.data.alert;
    // Tell the service worker whether we made the noise, so it can keep the system sound quiet.
    e.ports[0]?.postMessage({ played: canPlay() });
    playMoment(`${a.matchId}:${a.seq}`, a.kind);
    onAlert(a);
  };
  navigator.serviceWorker.addEventListener('message', on);
  navigator.serviceWorker.startMessages();
  return () => navigator.serviceWorker.removeEventListener('message', on);
}
