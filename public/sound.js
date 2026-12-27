// Every sound is synthesised, so there are no audio files to load.
let ctx = null;
let noise = null;
let muted = localStorage.getItem('muted') === '1';

// Browsers only allow audio after the player has clicked or pressed a key.
export function unlock() {
  if (!ctx) {
    ctx = new AudioContext();
    noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === 'suspended') ctx.resume();
}

export const isMuted = () => muted;
export function toggleMute() {
  muted = !muted;
  localStorage.setItem('muted', muted ? '1' : '0');
  return muted;
}

function envelope(volume, start, length) {
  const g = ctx.createGain();
  g.gain.setValueAtTime(volume, start);
  g.gain.exponentialRampToValueAtTime(0.001, start + length);
  g.connect(ctx.destination);
  return g;
}

function tone(from, to, length, volume = 0.08, delay = 0, type = 'square') {
  const t = ctx.currentTime + delay;
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(from, t);
  o.frequency.exponentialRampToValueAtTime(to, t + length);
  o.connect(envelope(volume, t, length));
  o.start(t);
  o.stop(t + length);
}

function crash(length, cutoff, volume) {
  const t = ctx.currentTime;
  const s = ctx.createBufferSource();
  s.buffer = noise;
  const f = ctx.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.setValueAtTime(cutoff, t);
  f.frequency.exponentialRampToValueAtTime(60, t + length);
  s.connect(f).connect(envelope(volume, t, length));
  s.start(t);
  s.stop(t + length);
}

const SOUNDS = {
  plant: () => tone(180, 90, 0.1),
  kick: () => tone(120, 420, 0.12),
  boom: () => { crash(0.5, 2200, 0.35); tone(130, 35, 0.35, 0.2, 0, 'triangle'); },
  pickup: () => { tone(520, 520, 0.07); tone(780, 780, 0.1, 0.08, 0.07); },
  die: () => tone(640, 60, 0.55, 0.1, 0, 'sawtooth'),
  slam: () => crash(0.15, 700, 0.25),
  beep: () => tone(440, 440, 0.12),
  go: () => tone(880, 880, 0.3),
  win: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, f, 0.16, 0.08, i * 0.12)),
};

export function play(name) {
  if (ctx && !muted && ctx.state === 'running') SOUNDS[name]?.();
}
