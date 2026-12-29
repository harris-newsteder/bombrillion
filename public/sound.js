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
  fire: () => { // a crack, a falling scream, and a rumble
    crash(0.9, 7000, 0.4);
    tone(2400, 70, 0.55, 0.16, 0, 'sawtooth');
    tone(1200, 45, 0.8, 0.2, 0, 'square');
    tone(90, 30, 0.9, 0.45, 0, 'sine');
  },
  shoot: () => { crash(0.12, 1400, 0.2); tone(210, 70, 0.14, 0.28, 0, 'triangle'); }, // hollow thump
  bounce: () => tone(520, 300, 0.07, 0.18, 0, 'triangle'), // coconut on stone
  boom: () => { crash(0.5, 2200, 0.35); tone(130, 35, 0.35, 0.2, 0, 'triangle'); },
  bump: () => { tone(190, 110, 0.12, 0.3, 0, 'sine'); tone(620, 480, 0.05, 0.08, 0, 'triangle'); },
  pickup: () => { tone(520, 520, 0.07); tone(780, 780, 0.1, 0.08, 0.07); },
  die: () => { // monkey scream: ooh-ooh-EEEAAAH, a little different each time
    const k = 0.88 + Math.random() * 0.24;
    cry([500 * k, 850 * k], 0.11, 0.3, 0.1); // starts just after the bang, so it's heard
    cry([560 * k, 950 * k], 0.11, 0.3, 0.24);
    cry([900 * k, 1500 * k, 1350 * k, 520 * k], 0.75, 0.4, 0.38);
  },
  volcano: () => { crash(1.6, 500, 0.6); tone(70, 28, 1.4, 0.4, 0, 'sine'); },
  beep: () => tone(440, 440, 0.12),
  go: () => { // ooh, ooh, aah
    tone(330, 440, 0.12, 0.2, 0, 'triangle');
    tone(330, 440, 0.12, 0.2, 0.16, 'triangle');
    tone(600, 900, 0.25, 0.2, 0.32, 'triangle');
  },
  win: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, f, 0.3, 0.2, i * 0.12, 'triangle')),
};

// The rising whine of lasers charging up, one for each player doing it.
const whines = new Map();
/** Call often, with player -> { level: 0 to 1, volume }. Anyone left out goes quiet. */
export function whine(levels) {
  if (!ctx) return;
  const t = ctx.currentTime, on = !muted && ctx.state === 'running';
  for (const [id, w] of whines) {
    if (on && levels.has(id)) continue;
    w.out.gain.setTargetAtTime(0, t, 0.02);
    for (const v of w.voices) v.stop(t + 0.15);
    whines.delete(id);
  }
  if (!on) return;
  for (const [id, { level, volume }] of levels) {
    let w = whines.get(id);
    if (!w) {
      const out = ctx.createGain();
      out.gain.value = 0;
      out.connect(ctx.destination);
      w = { out, voices: ['sawtooth', 'sine'].map((type) => {
        const o = ctx.createOscillator();
        o.type = type;
        o.frequency.value = 130;
        o.connect(out);
        o.start();
        return o;
      }) };
      whines.set(id, w);
    }
    w.out.gain.setTargetAtTime(volume * (0.3 + 0.7 * level), t, 0.03);
    w.voices.forEach((o, i) => o.frequency.setTargetAtTime(130 * 2 ** (level * 3.3 + i), t, 0.03));
  }
}

// ---------- music ----------

// An original ambient drum and bass loop: 32 bars of 16 steps at 172 beats a minute.
// Chords last two bars, called a slot here, so there are 16 slots of 32 steps.
const BEAT = 60 / 172 / 4; // seconds per step
const SLOT = 32;
const CHORDS = 'F Em Dm Am F G Am Am F Em Dm Am Dm Em F G'.split(' ');
const STEPS = CHORDS.length * SLOT;
const CHORD_NOTES = { // bass root, then a soft jazzy voicing
  F: ['F1', 'A3', 'C4', 'E4', 'G4'], Em: ['E1', 'G3', 'B3', 'D4', 'G4'],
  Dm: ['D2', 'F3', 'A3', 'C4', 'E4'], Am: ['A1', 'G3', 'B3', 'C4', 'E4'],
  G: ['G1', 'B3', 'D4', 'E4', 'G4'],
};
// Electric piano melody for the middle of the loop, as step:note within each slot.
const MELODY = {
  4: '0:E5 6:C5 12:G5 22:A5 28:G5', 5: '0:D5 6:B4 12:E5 24:D5',
  6: '0:C5 6:E5 12:B5 22:G5 28:E5', 7: '4:D5 10:E5 16:C5 26:B4',
  8: '0:E5 3:G5 6:C6 16:B5 22:G5', 9: '0:B5 6:G5 12:D5 24:E5',
  10: '0:F5 3:A5 6:C6 16:A5 22:E5', 11: '0:G5 6:E5 12:B4 20:C5',
};
// [step, steps held, semitones above the root]
const BASS = [[0, 3, 0], [3, 2, 0], [6, 2, 12], [10, 3, 0], [14, 2, 7],
  [16, 2, 0], [19, 1, 0], [20, 2, 12], [22, 3, 0], [26, 2, 12], [28, 2, 7], [30, 2, 0]];
// Two bars of breakbeat. Digits are loudness out of 9, and dots are silence.
const KICK = '9.....5...9.....9..6......98....';
const SNARE = '....9..3.2..9..3....9..3.3..9.42';
const HAT = '5.3.5.3.5.3.5.325.3.5.3.5.325.3.';
const CONGA = '...4..6....3.5.....4..6..5.3..6.';
const FILL = '9..69.6.9.696789'; // snare roll for the last bar of a section

function pitch(name) {
  const semitone = 'C D EF G A B'.indexOf(name[0]);
  return 440 * 2 ** ((semitone - 9) / 12 + Number(name[1]) - 4);
}

let musicMuted = localStorage.getItem('musicMuted') === '1';
let musicOut = null;
let reverb = null;
let keysOut = null; // the electric piano, which also feeds the echo and reverb
let musicTimer = null;
let step = 0;
let nextStep = 0; // when the next step is due, on the audio clock
let echo = null;
let pace = BEAT; // the current length of a step

/** A gain that jumps to `volume`, then fades out over `length`. */
function fade(volume, start, length, ...outs) {
  const g = ctx.createGain();
  g.gain.setValueAtTime(volume, start);
  g.gain.exponentialRampToValueAtTime(0.0001, start + length);
  for (const out of outs) g.connect(out);
  return g;
}

function osc(type, frequency, start, length, out, detune = 0) {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(frequency, start);
  o.detune.value = detune;
  o.connect(out);
  o.start(start);
  o.stop(start + length);
  return o;
}

function filter(type, frequency, q, out) {
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = frequency;
  f.Q.value = q;
  f.connect(out);
  return f;
}

function hiss(type, frequency, q, volume, start, length, ...outs) {
  const s = ctx.createBufferSource();
  s.buffer = noise;
  s.connect(filter(type, frequency, q, fade(volume, start, length, ...outs)));
  s.start(start, Math.random() * 0.5); // a different bit of noise each time, so hits vary
  s.stop(start + length);
}

function drum(from, to, volume, start, length, ...outs) {
  osc('sine', from, start, length, fade(volume, start, length, ...outs))
    .frequency.exponentialRampToValueAtTime(to, start + length * 0.4);
}

function snare(level, t) {
  if (level > 0.6) drum(260, 175, 0.2 * level, t, 0.12, musicOut);
  hiss('bandpass', 2400, 0.6, 0.42 * level, t, level > 0.6 ? 0.17 : 0.07, musicOut);
  hiss('highpass', 6000, 0.5, 0.12 * level, t, 0.1, musicOut, reverb);
}

/** A sine you feel, plus a filtered growl so small speakers can play it too. */
function bass(frequency, t, length) {
  const sub = ctx.createGain();
  sub.gain.setValueAtTime(0.0001, t);
  sub.gain.linearRampToValueAtTime(0.24, t + 0.01);
  sub.gain.setValueAtTime(0.24, t + length * 0.7);
  sub.gain.linearRampToValueAtTime(0.0001, t + length);
  sub.connect(musicOut);
  osc('sine', frequency, t, length, sub);

  const growl = filter('lowpass', 900, 5, fade(0.13, t, length, musicOut));
  growl.frequency.setValueAtTime(1100, t);
  growl.frequency.exponentialRampToValueAtTime(180, t + length);
  osc('sawtooth', frequency * 2, t, length, growl, -9);
  osc('sawtooth', frequency * 2, t, length, growl, 9);
}

/** Slow, wide chord that swells in and overlaps the next one. */
function pad(notes, t, length) {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(0.03, t + length * 0.3);
  g.gain.setValueAtTime(0.03, t + length * 0.8);
  g.gain.linearRampToValueAtTime(0.0001, t + length * 1.2);
  g.connect(musicOut);
  g.connect(reverb);
  const f = filter('lowpass', 500, 0.7, g);
  f.frequency.setValueAtTime(500, t);
  f.frequency.linearRampToValueAtTime(1500, t + length * 0.6);
  f.frequency.linearRampToValueAtTime(600, t + length * 1.2);
  for (const n of notes) {
    osc('sawtooth', n, t, length * 1.2, f, -8);
    osc('sawtooth', n, t, length * 1.2, f, 8);
  }
}

/** Electric piano: one sine bends another, brightly at first and then mellow. */
function keys(frequency, volume, t, length) {
  const voice = osc('sine', frequency, t, length, fade(volume, t, length, keysOut));
  osc('sine', frequency * 2, t, length, fade(frequency * 1.6, t, length * 0.5, voice.frequency));
  osc('sine', frequency * 7, t, 0.08, fade(volume * 0.15, t, 0.08, keysOut)); // the hammer
}

function playStep(n, due) {
  const slot = Math.floor(n / SLOT), at = n % SLOT;
  const chord = CHORD_NOTES[CHORDS[slot]].map(pitch);
  const t = due + (n % 2 ? pace * 0.12 : 0); // a little swing
  const calm = slot === 12 || slot === 13; // the drums thin out here, then build back up
  const fill = (slot === 3 || slot === 11 || slot === 15) && at >= 16;
  const level = (pattern, i = at) => (pattern[i] === '.' ? 0 : pattern[i] / 9);

  if (at === 0) pad(chord.slice(1), t, pace * SLOT);
  for (const [start, held, up] of BASS) {
    if (start === at && !(calm && start % 16)) bass(chord[0] * 2 ** (up / 12), t, pace * held * (calm ? 4 : 0.95));
  }
  for (const s of (MELODY[slot] ?? '').split(' ')) {
    const [start, name] = s.split(':');
    if (name && Number(start) === at) keys(pitch(name), 0.1, t, 0.9);
  }
  if ([2, 5, 8, 13, 18, 21, 24, 29].includes(at)) keys(chord[1 + (n % 4)] * 2, 0.028, t, 0.45);

  const kick = calm ? 0 : level(KICK), hit = fill ? level(FILL, at - 16) : calm ? 0 : level(SNARE);
  if (kick) {
    drum(165, 48, 0.5 * kick, t, 0.2, musicOut);
    hiss('highpass', 3000, 0.5, 0.06 * kick, t, 0.012, musicOut);
  }
  if (hit) snare(fill ? hit * (0.45 + (at - 16) / 32) : hit, t);
  if (level(HAT)) hiss('highpass', 8500, 0.7, 0.13 * level(HAT), t, at % 16 === 14 ? 0.12 : 0.035, musicOut);
  if (level(CONGA)) drum(at % 3 ? 330 : 240, at % 3 ? 290 : 205, 0.13 * level(CONGA), t, 0.14, musicOut, reverb);
  if (n === 0 || n === 4 * SLOT || n === 8 * SLOT) hiss('highpass', 5000, 0.5, 0.13, t, 1.6, musicOut, reverb);
}
/** Queue the steps due soon. Timers are too uneven to play each note on time. */
function queueMusic() {
  if (ctx.state !== 'running') return;
  if (nextStep < ctx.currentTime) nextStep = ctx.currentTime + 0.05;
  while (nextStep < ctx.currentTime + 0.3) {
    playStep(step, nextStep);
    step = (step + 1) % STEPS;
    nextStep += pace;
  }
}

/** The sound of a big room: noise that dies away over two seconds. */
function roomEcho() {
  const length = ctx.sampleRate * 2;
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 3;
  }
  return buffer;
}

function startMusic() {
  if (!ctx || musicTimer !== null || musicMuted || document.hidden) return;
  musicOut = ctx.createGain(); // a new one each time, so notes cut off by stopMusic stay silent
  musicOut.gain.value = 0.5;
  musicOut.connect(ctx.destination);
  reverb = ctx.createConvolver();
  reverb.buffer = roomEcho();
  const reverbLevel = ctx.createGain();
  reverbLevel.gain.value = 0.5;
  reverb.connect(reverbLevel).connect(musicOut);
  keysOut = ctx.createGain();
  keysOut.connect(musicOut);
  keysOut.connect(reverb);
  echo = ctx.createDelay(1);
  echo.delayTime.value = pace * 3;
  const echoLevel = ctx.createGain();
  echoLevel.gain.value = 0.35;
  keysOut.connect(echo).connect(echoLevel).connect(musicOut);
  echoLevel.connect(echo); // so each echo has a fainter one
  step -= step % SLOT; // resume where a chord starts, or the pad would be missing
  musicTimer = setInterval(queueMusic, 60);
}
function stopMusic() {
  if (musicTimer === null) return;
  clearInterval(musicTimer);
  musicTimer = null;
  musicOut.disconnect();
}

/** Play faster for a showdown, or go back to normal. */
export function setHurry(on) {
  const next = on ? BEAT * 0.87 : BEAT;
  if (next === pace) return;
  pace = next;
  if (musicTimer === null) return;
  // Glide, because jumping the delay would click.
  echo.delayTime.setValueAtTime(echo.delayTime.value, ctx.currentTime);
  echo.delayTime.linearRampToValueAtTime(pace * 3, ctx.currentTime + 0.2);
}

export const isMusicMuted = () => musicMuted;
export function toggleMusic() {
  musicMuted = !musicMuted;
  localStorage.setItem('musicMuted', musicMuted ? '1' : '0');
  if (musicMuted) stopMusic();
  else startMusic();
}
// Browsers slow timers down in hidden tabs, which would make the music stutter.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return startMusic();
  stopMusic();
  whine(new Map());
});

export function play(name) {
  if (ctx && !muted && ctx.state === 'running') SOUNDS[name]?.();
}
