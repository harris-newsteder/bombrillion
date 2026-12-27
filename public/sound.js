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
  startMusic();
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
  throw: () => tone(240, 760, 0.18, 0.2, 0, 'triangle'),
  land: () => tone(200, 80, 0.12, 0.25, 0, 'triangle'),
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

// ---------- music ----------

// An original calypso-style loop: 16 bars of 8 steps. '-' holds a note, '.' is silence.
const BEAT = 0.17; // seconds per step
const LEAD = `
  E5 - G5 C6 - G5 E5 -   F5 - A5 C6 - A5 F5 -   D5 - G5 B5 - A5 G5 F5   E5 - G5 E5 - C5 . .
  E5 - G5 C6 - G5 E5 -   F5 - A5 C6 - A5 F5 -   B5 - A5 G5 - F5 D5 -    C5 - E5 C5 - . . .
  A5 . A5 C6 . A5 F5 .   G5 . G5 E5 . G5 C5 .   F5 . F5 D5 . F5 B4 .    E5 - D5 E5 - G5 - .
  A5 . A5 C6 . D6 C6 A5  G5 . E5 G5 . C6 G5 .   F5 - E5 D5 - B4 D5 -    C5 - - . G4 . C5 .
`.trim().split(/\s+/);
const CHORDS = 'CFGC CFGC FCGC FCGC'.replaceAll(' ', '');
const CHORD_NOTES = { C: ['C4', 'E4', 'G4'], F: ['C4', 'F4', 'A4'], G: ['B3', 'D4', 'G4'] };
const BASS = { C: ['C3', 'G2', 'C3'], F: ['F2', 'C3', 'F2'], G: ['G2', 'D3', 'G2'] };

const pitch = (note) => 440 * 2 ** (('C D EF G A B'.indexOf(note[0]) - 9) / 12 + Number(note[1]) - 4);

let musicMuted = localStorage.getItem('musicMuted') === '1';
let musicOut = null;
let musicTimer = null;
let step = 0;
let nextStep = 0; // when the next step is due, on the audio clock

function note(type, frequency, volume, start, length) {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.value = frequency;
  const g = ctx.createGain();
  g.gain.setValueAtTime(volume, start);
  g.gain.exponentialRampToValueAtTime(0.001, start + length);
  o.connect(g).connect(musicOut);
  o.start(start);
  o.stop(start + length);
}

function shaker(volume, start) {
  const s = ctx.createBufferSource();
  s.buffer = noise;
  const f = ctx.createBiquadFilter();
  f.type = 'highpass';
  f.frequency.value = 6000;
  const g = ctx.createGain();
  g.gain.setValueAtTime(volume, start);
  g.gain.exponentialRampToValueAtTime(0.001, start + 0.05);
  s.connect(f).connect(g).connect(musicOut);
  s.start(start);
  s.stop(start + 0.05);
}

function playStep(n, t) {
  const chord = CHORDS[Math.floor(n / 8)], beat = n % 8;
  if (!'-.'.includes(LEAD[n])) {
    let held = 1;
    while (LEAD[n + held] === '-') held++;
    note('square', pitch(LEAD[n]), 0.07, t, BEAT * (held + 0.6));
  }
  const accent = [0, 3, 6].indexOf(beat); // the 3-3-2 beat that makes it calypso
  if (accent >= 0) {
    note('triangle', pitch(BASS[chord][accent]), 0.22, t, BEAT * 2);
    note('triangle', accent ? 900 : 700, 0.06, t, 0.05); // wood block
  }
  note('square', pitch(CHORD_NOTES[chord][n % 3]), 0.022, t, BEAT * 0.7);
  shaker(beat % 2 ? 0.05 : 0.025, t);
}

/** Queue the steps due soon. Timers are too uneven to play each note on time. */
function queueMusic() {
  if (ctx.state !== 'running') return;
  if (nextStep < ctx.currentTime) nextStep = ctx.currentTime + 0.05;
  while (nextStep < ctx.currentTime + 0.3) {
    playStep(step, nextStep);
    step = (step + 1) % LEAD.length;
    nextStep += BEAT;
  }
}

function startMusic() {
  if (!ctx || musicTimer !== null || musicMuted || document.hidden) return;
  musicOut = ctx.createGain(); // a new one each time, so notes cut off by stopMusic stay silent
  musicOut.gain.value = 0.6;
  musicOut.connect(ctx.destination);
  musicTimer = setInterval(queueMusic, 60);
}

function stopMusic() {
  if (musicTimer === null) return;
  clearInterval(musicTimer);
  musicTimer = null;
  musicOut.disconnect();
}

export const isMusicMuted = () => musicMuted;
export function toggleMusic() {
  musicMuted = !musicMuted;
  localStorage.setItem('musicMuted', musicMuted ? '1' : '0');
  if (musicMuted) stopMusic();
  else startMusic();
}
// Browsers slow timers down in hidden tabs, which would make the music stutter.
document.addEventListener('visibilitychange', () => (document.hidden ? stopMusic() : startMusic()));

export function play(name) {
  if (ctx && !muted && ctx.state === 'running') SOUNDS[name]?.();
}
