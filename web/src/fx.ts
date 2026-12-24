// Synthesised crowd roar (no audio files) and haptics.
let ctx: AudioContext | null = null;

export function unlockAudio() {
  ctx ??= new AudioContext();
  void ctx.resume();
}

export function roar(kind: 'four' | 'six' | 'wicket') {
  navigator.vibrate?.(kind === 'wicket' ? [120, 60, 120] : 60);
  if (!ctx || ctx.state !== 'running') return;
  const seconds = kind === 'four' ? 1.2 : 2.2;
  const buf = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let smooth = 0;
  for (let i = 0; i < d.length; i++) { smooth = smooth * 0.82 + (Math.random() * 2 - 1) * 0.18; d[i] = smooth * 3; }
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(kind === 'wicket' ? 500 : 900, ctx.currentTime);
  filter.frequency.linearRampToValueAtTime(kind === 'wicket' ? 300 : 1500, ctx.currentTime + seconds);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.001, ctx.currentTime);
  gain.gain.exponentialRampToValueAtTime(kind === 'four' ? 0.25 : 0.45, ctx.currentTime + 0.25);
  gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + seconds);
  src.connect(filter).connect(gain).connect(ctx.destination);
  src.start();
}
