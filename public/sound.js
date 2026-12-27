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

/**
 * One cry of a monkey scream. `pitches` are spread evenly over the length. A fast
 * wobble makes the voice rough, and the filters shape it like an open mouth.
 */
function cry(pitches, length, volume, delay) {
  const t = ctx.currentTime + delay;
  const out = ctx.createGain();
  out.gain.setValueAtTime(0.001, t);
  out.gain.exponentialRampToValueAtTime(volume, t + 0.02);
  out.gain.setValueAtTime(volume, t + length * 0.6);
  out.gain.exponentialRampToValueAtTime(0.001, t + length);
  out.connect(ctx.destination);

  const voice = ctx.createOscillator();
  voice.type = 'sawtooth';
  voice.frequency.setValueAtTime(pitches[0], t);
  pitches.slice(1).forEach((f, i) => {
    voice.frequency.exponentialRampToValueAtTime(f, t + (length * (i + 1)) / (pitches.length - 1));
  });
  const wobble = ctx.createOscillator();
  wobble.frequency.value = 38;
  const depth = ctx.createGain();
  depth.gain.value = 110;
  wobble.connect(depth).connect(voice.frequency);

  const breath = ctx.createBufferSource();
  breath.buffer = noise;
  const breathLevel = ctx.createGain();
  breathLevel.gain.value = 0.35;
  breath.connect(breathLevel);

  for (const [frequency, q] of [[1300, 3], [2900, 5]]) {
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = frequency;
    f.Q.value = q;
    voice.connect(f);
    breathLevel.connect(f);
    f.connect(out);
  }
  for (const s of [voice, wobble, breath]) {
    s.start(t);
    s.stop(t + length);
  }
}

const SOUNDS = {
  plant: () => tone(260, 120, 0.1, 0.2, 0, 'triangle'), // hollow coconut knock
  kick: () => tone(120, 420, 0.12),
  boom: () => { crash(0.5, 2200, 0.35); tone(130, 35, 0.35, 0.2, 0, 'triangle'); },
  pickup: () => { tone(520, 520, 0.07); tone(780, 780, 0.1, 0.08, 0.07); },
  die: () => { // monkey scream: ooh-ooh-EEEAAAH, a little different each time
    const k = 0.88 + Math.random() * 0.24;
    cry([500 * k, 850 * k], 0.11, 0.3, 0.1); // starts just after the bang, so it's heard
    cry([560 * k, 950 * k], 0.11, 0.3, 0.24);
    cry([900 * k, 1500 * k, 1350 * k, 520 * k], 0.75, 0.4, 0.38);
  },
  slam: () => crash(0.15, 700, 0.25),
  beep: () => tone(440, 440, 0.12),
  go: () => { // ooh, ooh, aah
    tone(330, 440, 0.12, 0.2, 0, 'triangle');
    tone(330, 440, 0.12, 0.2, 0.16, 'triangle');
    tone(600, 900, 0.25, 0.2, 0.32, 'triangle');
  },
  win: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, f, 0.3, 0.2, i * 0.12, 'triangle')),
};

export function play(name) {
  if (ctx && !muted && ctx.state === 'running') SOUNDS[name]?.();
}
