// Match-moment sounds, synthesised in the browser so there are no audio files to license or load.
// Drop your own recordings at web/public/sounds/{four,six,wicket}.mp3 to use those instead.
export type Moment = 'four' | 'six' | 'wicket';

const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
let enabled = read('kb.sound') !== 'off';
let ctx: AudioContext | null = null;
const custom = new Map<Moment, AudioBuffer>();
const played = new Set<string>();

export const soundOn = () => enabled;
export const canPlay = () => enabled && ctx?.state === 'running';
export function setSound(on: boolean) {
  enabled = on;
  try { localStorage.setItem('kb.sound', on ? 'on' : 'off'); } catch { /* private mode */ }
}

/** Browsers only allow audio after a tap or key press. */
export function unlockAudio() {
  if (!ctx) {
    ctx = new AudioContext();
    for (const kind of ['four', 'six', 'wicket'] as Moment[])
      fetch(`/sounds/${kind}.mp3`).then(async r => {
        if (r.ok && r.headers.get('content-type')?.startsWith('audio')) custom.set(kind, await ctx!.decodeAudioData(await r.arrayBuffer()));
      }).catch(() => {});
  }
  void ctx.resume();
}

function noise(c: BaseAudioContext, at: number, length: number, type: BiquadFilterType, from: number, to: number, peak: number, attack = 0.005) {
  const buf = c.createBuffer(1, Math.ceil(c.sampleRate * length), c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const src = c.createBufferSource();
  src.buffer = buf;
  const f = c.createBiquadFilter();
  f.type = type;
  f.frequency.setValueAtTime(from, at);
  f.frequency.linearRampToValueAtTime(to, at + length);
  const g = c.createGain();
  g.gain.setValueAtTime(0.001, at);
  g.gain.exponentialRampToValueAtTime(peak, at + attack);
  g.gain.exponentialRampToValueAtTime(0.001, at + length);
  src.connect(f).connect(g).connect(c.destination);
  src.start(at);
}

function tone(c: BaseAudioContext, at: number, length: number, type: OscillatorType, from: number, to: number, peak: number) {
  const o = c.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(from, at);
  o.frequency.exponentialRampToValueAtTime(to, at + length);
  const g = c.createGain();
  g.gain.setValueAtTime(0.001, at);
  g.gain.exponentialRampToValueAtTime(peak, at + Math.min(0.03, length / 4));
  g.gain.exponentialRampToValueAtTime(0.001, at + length);
  o.connect(g).connect(c.destination);
  o.start(at);
  o.stop(at + length);
}

const batCrack = (c: BaseAudioContext, t: number) => {
  noise(c, t, 0.06, 'highpass', 1800, 1800, 0.9, 0.002);
  tone(c, t, 0.12, 'triangle', 420, 140, 0.7);
};

export function synth(c: BaseAudioContext, kind: Moment) {
  const t = c.currentTime + 0.02;
  if (kind === 'wicket') {
    // stumps clattering, then the whole ground going "ohhh"
    [0, 0.045, 0.08, 0.15, 0.21].forEach((d, i) => {
      tone(c, t + d, 0.09, 'square', 950 - i * 120, 300, 0.55);
      noise(c, t + d, 0.05, 'bandpass', 2500, 1800, 1, 0.002);
    });
    for (const f of [262, 311, 392]) tone(c, t + 0.3, 1.5, 'sawtooth', f, f * 0.62, 0.16);
    noise(c, t + 0.3, 1.8, 'bandpass', 800, 250, 1.3, 0.25);
    return;
  }
  batCrack(c, t);
  if (kind === 'six') {
    noise(c, t + 0.1, 3, 'bandpass', 600, 1700, 0.9, 0.9);
    // stadium horn: da-da-da-DAAA
    [[0.45, 392, 0.13], [0.6, 523, 0.13], [0.75, 659, 0.13], [0.92, 784, 0.7]].forEach(([d, f, len]) => {
      tone(c, t + d, len, 'sawtooth', f, f, 0.16);
      tone(c, t + d, len, 'square', f / 2, f / 2, 0.08);
    });
  } else {
    noise(c, t + 0.08, 1.5, 'bandpass', 800, 1300, 0.55, 0.3);
    [0.3, 0.46, 0.62, 0.78].forEach(d => noise(c, t + d, 0.04, 'bandpass', 1300, 1300, 0.9, 0.002));
  }
}

const SHOUT: Record<Moment, string> = { four: 'Four!', six: "That's a six!", wicket: 'Howzat!' };

/** Plays once per event, however many times it is reported (socket and push). */
export function playMoment(key: string, kind: Moment) {
  if (played.has(key)) return;
  played.add(key);
  if (played.size > 200) played.delete(played.values().next().value!);
  if (!canPlay()) return;
  navigator.vibrate?.(kind === 'wicket' ? [200, 80, 200, 80, 400] : kind === 'six' ? [80, 40, 80, 40, 200] : 80);
  const buffer = custom.get(kind);
  if (buffer) {
    const s = ctx!.createBufferSource();
    s.buffer = buffer;
    s.connect(ctx!.destination);
    s.start();
    return;
  }
  synth(ctx!, kind);
  if ('speechSynthesis' in window) {
    const u = new SpeechSynthesisUtterance(SHOUT[kind]);
    u.pitch = 1.3;
    u.lang = 'en-IN';
    setTimeout(() => { speechSynthesis.cancel(); speechSynthesis.speak(u); }, kind === 'wicket' ? 450 : 1100);
  }
}
