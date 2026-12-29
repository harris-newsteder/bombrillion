import {
  W, H, TPS, ROUND_TICKS, COLORS, NEON, ARENA, WEAPONS, CHARGE_TICKS, COOL_TICKS, BLAST_TICKS, BLAST_RADIUS,
  SHELL_SPEED, SHELL_RADIUS, MAX_SHELLS, lavaAt, stones, roll, settle, bump, trigger, beamEnd, fly,
} from './shared.js';
import { sprites, drawGuy, T, PX } from './sprites.js';
import * as sound from './sound.js';

const $ = (id) => document.getElementById(id);
const STEP = 1000 / TPS;
const INTERP_DELAY = 100; // other players are drawn this far in the past, to hide jitter
const calm = matchMedia('(prefers-reduced-motion: reduce)');

let ws = null;
let myId = null;
let room = null; // latest 'room' message
let roomCode = null;
let retries = 0;

// ---------- connection ----------

function connect(hello) {
  ws?.close();
  const socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`);
  ws = socket;
  let refused = false;
  socket.onopen = () => socket.send(JSON.stringify(hello));
  socket.onmessage = (e) => {
    if (ws !== socket) return;
    const m = JSON.parse(e.data);
    if (m.t === 'build') checkBuild(m.build, hello);
    else if (m.t === 's') onSnapshot(m);
    else if (m.t === 'room') onRoom(m);
    else if (m.t === 'joined') onJoined(m);
    else if (m.t === 'err') {
      refused = true;
      socket.close();
      goHome(m.m);
    }
  };
  socket.onclose = () => {
    if (ws !== socket || refused) return;
    if (!roomCode) return goHome('Could not reach the game server.');
    if (++retries > 12) return goHome('Lost the connection to the game server.');
    $('offline').hidden = false;
    setTimeout(() => { if (ws === socket) connect(joinMessage(roomCode)); }, 1000);
  };
}

/** If the game was updated while this page was open, load the new one and carry on. */
function checkBuild(build, hello) {
  const tried = sessionStorage.getItem('reloaded-for') === build; // never go round in circles
  if (build === document.documentElement.dataset.build || tried) return;
  sessionStorage.setItem('reloaded-for', build);
  sessionStorage.setItem('resume', JSON.stringify(hello));
  location.reload();
}

const myName = () => $('name').value.trim();
const joinMessage = (code) => ({
  t: 'join', code, name: myName(), token: sessionStorage.getItem(`token-${code}`) ?? '',
});
const tell = (msg) => { if (ws?.readyState === 1) ws.send(JSON.stringify(msg)); };

function onJoined(m) {
  myId = m.id;
  roomCode = m.code;
  retries = 0;
  sessionStorage.setItem(`token-${m.code}`, m.token);
  history.replaceState(null, '', `?room=${m.code}`);
  $('offline').hidden = true;
  $('roomCode').textContent = m.code;
  const local = ['localhost', '127.0.0.1'].includes(location.hostname);
  $('localNote').hidden = !local;
  if (local) {
    $('localNote').textContent = m.lan
      ? `You opened the game on localhost, so the invite link uses ${m.lan}. It only works for friends on your network.`
      : 'You opened the game on localhost, so the invite link only works on this computer.';
  }
  $('copy').dataset.link = `${local && m.lan ? m.lan : location.origin}/?room=${m.code}`;
  resetRound();
}

function goHome(message = '') {
  sound.setHurry(false);
  roomCode = null;
  room = null;
  $('offline').hidden = true;
  $('error').textContent = message;
  history.replaceState(null, '', '/');
  show('home');
  sound.whine(new Map());
}

function show(id) {
  for (const s of ['home', 'lobby', 'play']) $(s).hidden = s !== id;
}

// ---------- menus ----------

$('name').value = localStorage.getItem('name') ?? '';
$('code').value = new URLSearchParams(location.search).get('room')?.slice(0, 4).toUpperCase() ?? '';
($('name').value && $('code').value ? $('join') : $('name')).focus();

function enter(hello) {
  localStorage.setItem('name', myName());
  $('error').textContent = '';
  connect(hello);
}
$('create').onclick = () => enter({ t: 'create', name: myName() });
$('joinForm').onsubmit = (e) => {
  e.preventDefault();
  const code = $('code').value.trim().toUpperCase();
  if (code.length !== 4) $('error').textContent = 'Room codes are 4 letters.';
  else enter(joinMessage(code));
};
$('start').onclick = () => tell({ t: 'start' });
$('targets').onclick = (e) => { if (e.target.dataset.n) tell({ t: 'target', n: Number(e.target.dataset.n) }); };
$('copy').onclick = async () => {
  const { link } = $('copy').dataset;
  try {
    await navigator.clipboard.writeText(link);
    $('copy').textContent = 'Copied';
    setTimeout(() => { $('copy').textContent = 'Copy invite link'; }, 1500);
  } catch {
    // The clipboard is blocked on plain http, so let the player copy by hand.
    prompt('Copy this link:', link);
  }
};
const musicButtons = document.querySelectorAll('.music'); // one on each screen
const showMute = () => {
  $('mute').textContent = sound.isMuted() ? 'Effects off' : 'Effects on';
  for (const b of musicButtons) b.textContent = sound.isMusicMuted() ? 'Music off' : 'Music on';
};
$('mute').onclick = () => { sound.toggleMute(); showMute(); $('mute').blur(); };
for (const b of musicButtons) b.onclick = () => { sound.toggleMusic(); showMute(); b.blur(); };
showMute();

function playerRow(p) {
  const li = document.createElement('li');
  const swatch = document.createElement('span');
  swatch.className = 'swatch';
  swatch.style.background = COLORS[p.color];
  li.append(swatch, p.name + (p.id === myId ? ' (you)' : ''));
  return li;
}

function onRoom(m) {
  const before = room?.state;
  room = m;
  if (m.state === 'lobby') {
    resetRound();
    const isHost = m.host === myId;
    $('roster').replaceChildren(...m.players.map((p) => {
      const li = playerRow(p);
      if (p.id === m.host) {
        const tag = document.createElement('small');
        tag.textContent = 'host';
        li.append(tag);
      }
      return li;
    }));
    for (const b of $('targets').querySelectorAll('button')) {
      b.disabled = !isHost;
      b.setAttribute('aria-pressed', String(Number(b.dataset.n) === m.target));
    }
    $('start').hidden = !isHost;
    $('start').textContent = m.players.length > 1 ? 'Start' : 'Practice alone';
    $('waiting').hidden = isHost;
    show('lobby');
    sound.whine(new Map());
    return;
  }
  show('play');
  if (m.state === 'count' && before !== 'count') {
    resetRound();
    document.activeElement?.blur(); // so Space fires, and doesn't press a button
  }
  if (m.state === 'play' && before === 'count') sound.play('go');
  if (['over', 'champion'].includes(m.state) && before === 'play' && m.winner) sound.play('win');
  drawScores();
}

function drawScores() {
  if (!room) return;
  $('scores').replaceChildren(...room.players.map((p) => {
    const li = playerRow(p);
    const wins = document.createElement('b');
    wins.textContent = `${p.wins}/${room.target}`;
    li.append(wins);
    const body = latest?.p.get(p.id);
    if (!p.online || (body && !body.alive)) li.className = 'out';
    return li;
  }));
}

// ---------- input ----------

const UP = [0, -1], RIGHT = [1, 0], DOWN = [0, 1], LEFT = [-1, 0];
const KEYS = {
  ArrowUp: UP, KeyW: UP, ArrowRight: RIGHT, KeyD: RIGHT, ArrowDown: DOWN, KeyS: DOWN, ArrowLeft: LEFT, KeyA: LEFT,
};
let held = []; // most recent direction last, so it wins
let tapped = null; // a press shorter than one tick still counts
let clicked = false; // and so does a click
const triggers = { mouse: false, key: false, pad: false }; // held down right now: charges the laser, or keeps shooting
let usingPad = false; // decides which buttons the hints name
let pointer = null; // where the mouse is on the page, once it has been used
let stickAims = false; // has the right stick been used?
let aim = 0; // 0 is down the board, then anticlockwise

addEventListener('keydown', (e) => {
  sound.unlock();
  if ($('play').hidden || e.ctrlKey || e.metaKey || e.altKey) return;
  usingPad = false;
  if (KEYS[e.code]) {
    e.preventDefault();
    if (e.repeat) return;
    held.push(e.code);
    tapped = e.code;
  } else if (e.code === 'Space' || e.code === 'Enter') {
    e.preventDefault();
    if (!e.repeat) clicked = triggers.key = true;
  }
});
addEventListener('keyup', (e) => {
  held = held.filter((k) => k !== e.code);
  if (e.code === 'Space' || e.code === 'Enter') triggers.key = false;
});
addEventListener('mousemove', (e) => {
  pointer = { x: e.clientX, y: e.clientY };
  if (e.movementX || e.movementY) usingPad = false;
});
$('stage').addEventListener('mousedown', (e) => {
  pointer = { x: e.clientX, y: e.clientY };
  usingPad = false;
  if (e.button === 0) clicked = triggers.mouse = true;
});
addEventListener('mouseup', () => { triggers.mouse = false; });
addEventListener('blur', () => {
  held = [];
  triggers.mouse = triggers.key = false;
});
addEventListener('pointerdown', () => sound.unlock());

function readPad() {
  triggers.pad = false;
  for (const pad of navigator.getGamepads?.() ?? []) {
    if (!pad) continue;
    const [x = 0, y = 0, lookX = 0, lookY = 0] = pad.axes;
    const down = (n) => pad.buttons[n]?.pressed;
    triggers.pad = !!(down(0) || down(1) || down(5) || down(7));
    if (Math.hypot(lookX, lookY) > 0.4) {
      usingPad = stickAims = true;
      aim = Math.atan2(lookX, lookY);
    }
    const arrows = [12, 13, 14, 15].some(down);
    if (triggers.pad || arrows || Math.max(Math.abs(x), Math.abs(y)) > 0.5) usingPad = true;
    if (arrows) return [!!down(15) - !!down(14), !!down(13) - !!down(12)];
    return Math.hypot(x, y) > 0.2 ? [x, y] : [0, 0]; // a gentle push rolls gently
  }
  return [0, 0];
}

/** Which way the player is pushing. Of two opposite keys, the newer one wins. */
function pushing(pad) {
  const keys = held.length ? held : tapped ? [tapped] : [];
  if (!keys.length) return pad;
  const dirs = keys.map((k) => KEYS[k]);
  return [dirs.findLast((d) => d[0])?.[0] ?? 0, dirs.findLast((d) => d[1])?.[1] ?? 0];
}

/** Aim at the mouse. Without a mouse or a right stick, aim the way we're pushing. */
function takeAim(pushX = 0, pushY = 0) {
  if (usingPad || !pointer) {
    if ((pushX || pushY) && !(usingPad && stickAims)) aim = Math.atan2(pushX, pushY);
    return;
  }
  const box = $('board').getBoundingClientRect();
  const u = (pointer.x - box.left) / box.width, v = (pointer.y - box.top) / box.height;
  const [x, y] = board3d && want3d ? board3d.pick(u, v) : [u * W - 0.5, v * H - 0.5];
  if (Math.hypot(x - me.x, y - me.y) > 0.2) aim = Math.atan2(x - me.x, y - me.y);
}

// ---------- game state ----------

let latest = null; // newest snapshot
let snaps = []; // recent snapshots, for smooth drawing of everyone else
let clockOffset = null; // local time minus server time
let frameNo = 0;
let walls = null;
let me = null; // predicted position of this player
let mePrev = null;
let slip = { x: 0, y: 0 }; // how far off we're drawing ourselves, to hide the server's corrections
let others = []; // where we reckon everyone else is, to bump into them straight away
const shotAt = new Map(); // player -> when they last shot, for the recoil
let pending = []; // inputs the server hasn't confirmed yet
let seq = 0;
let particles = [];
let beams = []; // lasers just fired: { x, y, end, color, at }
let lastFlash = 0;
let shake = 0;
let lastCount = 0;

function resetRound() {
  latest = null;
  snaps = [];
  clockOffset = null;
  walls = null;
  me = mePrev = null;
  slip = { x: 0, y: 0 };
  others = [];
  shotAt.clear();
  pending = [];
  particles = [];
  beams = [];
  clicked = false;
  shake = 0;
  lastCount = 0;
  sound.setHurry(false);
}

/** Move ourselves one tick on, just as the server will. True if our laser goes off. */
function predict(push, fire) {
  roll(me, push, walls);
  const fired = latest.st === 'play' && me.weapon === 'laser' && trigger(me, fire) && { x: me.x, y: me.y };
  for (const o of others) {
    o.x += o.vx / TPS;
    o.y += o.vy / TPS;
    settle(o, walls);
    bump(me, o);
  }
  settle(me, walls);
  return fired;
}

const canMove = () => latest && latest.st !== 'count' && me?.alive;

function onSnapshot(m) {
  if (m.w) walls = m.w;
  if (!walls) return;
  const wasAlive = latest ? [...latest.p.values()].filter((p) => p.alive).length : -1;
  m.p = new Map(m.p.map(([id, x, y, vx, vy, way, alive, speed, weapon, charge, cool, ack]) =>
    [id, { id, x, y, vx, vy, aim: way, alive, speed, weapon: WEAPONS[weapon], charge, cool, ack }]));
  latest = m;

  // Snapshots leave the server at a fixed rate. The earliest arrivals show the
  // true offset; the slow creep upward follows a connection that gets worse.
  m.at = frameNo++ * STEP;
  const offset = performance.now() - m.at;
  clockOffset = clockOffset === null ? offset : Math.min(offset, clockOffset + 0.3);
  if (offset - clockOffset > 400) { // fell far behind (e.g. hidden tab), so start over
    clockOffset = offset;
    snaps = [];
  }
  snaps.push(m);
  if (snaps.length > 30) snaps.shift();

  // Take the server's word for where we were, then replay what it hasn't seen.
  const mine = m.p.get(myId);
  if (mine) {
    seq = Math.max(seq, mine.ack); // after a page reload, carry on from the old count
    pending = pending.filter((i) => i.s > mine.ack);
    const old = me;
    me = { ...mine };
    others = [...m.p.values()].filter((p) => p.alive && p.id !== myId).map((p) => ({ ...p }));
    if (canMove()) for (const i of pending) predict(i.push, i.fire);
    if (!old) {
      mePrev = { x: me.x, y: me.y };
      aim = mine.aim;
    } else {
      // If the server put us somewhere else, glide there instead of jumping.
      const dx = old.x - me.x, dy = old.y - me.y;
      mePrev = { x: mePrev.x - dx, y: mePrev.y - dy };
      if (Math.hypot(dx, dy) < 1.5) slip = { x: slip.x + dx, y: slip.y + dy };
    }
  }

  for (const e of m.e) onEvent(e);
  if (m.st === 'count') {
    const n = Math.ceil(m.tm / TPS);
    if (n !== lastCount && n > 0) sound.play('beep');
    lastCount = n;
  }
  const alive = [...m.p.values()].filter((p) => p.alive).length;
  if (wasAlive !== alive) drawScores();
  // Only once others are out, or a two-player match would be fast from the start.
  sound.setHurry(m.st === 'play' && m.p.size > 2 && alive === 2);
  drawHud();
}

function onEvent([type, x, y, id, x2, y2]) {
  if (type === 'fire') {
    // Our own was already shown, the moment it went off here.
    if (id !== myId || performance.now() - (shotAt.get(id) ?? -9999) > 1000) showShot(id, { x, y }, { x: x2, y: y2 });
    return;
  }
  sound.play(type);
  if (type === 'boom') shake = Math.min(shake + 4, 9);
  if (type === 'bounce') burst(x, y, ['#c9d6ce', '#93a69c'], 5);
  if (type === 'shoot') {
    burst(x, y, ['#fff3c4', '#ffb02e', '#d8d8d8'], 7);
    shotAt.set(id, performance.now());
  }
  if (type === 'volcano') shake = 14;
  if (type === 'pickup') burst(x, y, ['#ffffff', '#ffe14d'], 8);
  if (type === 'die') {
    const p = room?.players.find((q) => q.id === id);
    const color = COLORS[p?.color ?? 0];
    burst(x, y, [color, color, '#6b3f22', '#ffffff'], 26);
  }
}

function showShot(id, from, end) {
  const now = performance.now(), color = colorOf(id);
  shotAt.set(id, now);
  beams.push({ ...from, end, color, at: now });
  shake = Math.min(shake + 8, 12);
  sound.play('fire');
  burst(end.x, end.y, ['#ffffff', NEON[color], NEON[color]], 22);
  // Light up the whole page. Never more than about twice a second, as fast flashing can cause seizures.
  if (now - lastFlash < 450) return;
  lastFlash = now;
  $('flash').style.background = `color-mix(in srgb, ${NEON[color]} 30%, white)`;
  $('flash').animate([{ opacity: 0.95 }, { opacity: 0.7, offset: 0.2 }, { opacity: 0 }], 750);
}

function burst(x, y, colors, n) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, v = 40 + Math.random() * 170;
    const life = 0.35 + Math.random() * 0.35;
    particles.push({
      x: (x + 0.5) * T, y: (y + 0.5) * T, vx: Math.cos(a) * v, vy: Math.sin(a) * v,
      life, born: life, color: colors[i % colors.length],
      size: PX * (1 + Math.floor(Math.random() * 3)),
    });
  }
}

/** One fixed step of our own input: send it, and act on it right away. */
function localStep() {
  const pad = readPad();
  if (!latest || !latest.p.has(myId) || ws?.readyState !== 1) return;
  // Sent in whole hundredths, and then used exactly as the server will use it.
  let [x, y] = pushing(pad);
  const long = Math.max(1, Math.hypot(x, y));
  [x, y] = [Math.round(x / long * 100), Math.round(y / long * 100)];
  tapped = null;
  takeAim(x, y);
  const fire = clicked || triggers.mouse || triggers.key || triggers.pad;
  tell({ t: 'i', s: ++seq, x, y, a: Math.round(aim * 100), b: fire ? 1 : 0, v: seenTick() });
  clicked = false;
  const far = Math.max(1, Math.hypot(x / 100, y / 100));
  const push = { x: x / 100 / far, y: y / 100 / far };
  pending.push({ s: seq, push, fire });
  if (pending.length > 90) pending.shift();
  mePrev = { x: me.x, y: me.y };
  const shot = canMove() && predict(push, fire);
  if (shot) showShot(myId, shot, beamEnd(shot.x, shot.y, Math.round(aim * 100) / 100, walls));
}

/** The moment in the round that we're showing everyone else at, so the server can judge our shots by it. */
function seenTick() {
  const [a, b, k] = around(performance.now());
  return Math.round(lerp(a.k, b.k, k) * 100) / 100;
}

// ---------- HUD ----------

function setText(el, text) { if (el.textContent !== text) el.textContent = text; }

function drawHud() {
  const left = Math.max(0, Math.ceil((ROUND_TICKS - latest.k) / TPS));
  setText($('clock'), left ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : 'VOLCANO!');
  $('clock').className = left ? '' : 'breach';

  const mine = latest.p.get(myId);
  const stats = mine
    ? [['Weapon', mine.weapon === 'laser' ? 'Laser' : 'Bazooka'], ['Speed', mine.speed + 1]]
    : [['Watching', 'you join next round']];
  const key = JSON.stringify(stats);
  if ($('stats').dataset.key !== key) {
    $('stats').dataset.key = key;
    $('stats').replaceChildren(...stats.map(([k, v]) => {
      const li = document.createElement('li');
      const b = document.createElement('b');
      b.textContent = v;
      li.append(`${k} `, b);
      return li;
    }));
  }
  drawHints();
  setText($('banner'), bannerText());
}

/** The controls, for whatever the player is using. */
function drawHints() {
  const bazooka = latest.p.get(myId)?.weapon === 'bazooka', act = bazooka ? 'shoot' : 'charge laser';
  const hints = usingPad
    ? [['Left stick', 'roll'], ['Right stick', 'aim'], [bazooka ? 'A or trigger' : 'Hold A or trigger', act]]
    : [['WASD / arrows', 'roll'], ['Mouse', 'aim'], [bazooka ? 'Click or Space' : 'Hold click or Space', act]];
  const key = JSON.stringify(hints);
  if ($('hints').dataset.key === key) return;
  $('hints').dataset.key = key;
  $('hints').replaceChildren(...hints.map(([button, what]) => {
    const li = document.createElement('li');
    const kbd = document.createElement('kbd');
    kbd.textContent = button;
    li.append(kbd, ` ${what}`);
    return li;
  }));
}

function bannerText() {
  if (latest.st === 'count') {
    const weapon = latest.p.get(myId)?.weapon, n = Math.ceil(latest.tm / TPS) || '';
    return weapon ? `${weapon === 'laser' ? 'Laser!' : 'Bazooka!'}\n${n}` : String(n);
  }
  if (latest.st === 'play') return latest.k < TPS * 0.7 ? 'Go bananas!' : '';
  if (room?.solo) return 'Practice over';
  const w = room?.players.find((p) => p.id === room.winner);
  if (!w) return 'Draw';
  return latest.st === 'champion' ? `${w.name} wins the match!` : `${w.name} wins the round`;
}

// ---------- drawing ----------

const board = $('board').getContext('2d');
board.imageSmoothingEnabled = false;

// The same words as the stats bar, so players can connect the two.
const ITEM_LABELS = { speed: 'Speed' };

const lerp = (a, b, k) => a + (b - a) * k;
const turnTo = (a, b, k) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * k; // the short way round

/** The two snapshots around the moment we're drawing, and the blend between them. */
function around(now) {
  const t = now - clockOffset - INTERP_DELAY;
  let i = snaps.length - 1;
  while (i > 0 && snaps[i].at > t) i--;
  const a = snaps[i], b = snaps[i + 1] ?? a;
  return [a, b, a === b ? 0 : Math.max(0, Math.min(1, (t - a.at) / (b.at - a.at)))];
}

/** A round blast in the flat view, reaching exactly as far as it hurts. */
function drawBlast(g, x, y, ttl) {
  const age = 1 - ttl / BLAST_TICKS, grow = Math.min(1, age * 5 + 0.25), fade = Math.min(1, (1 - age) * 1.8);
  g.globalAlpha = fade;
  for (const [color, part] of [['#f0532d', 1], ['#ffb02e', 0.72], ['#fff3c4', 0.4]]) {
    g.fillStyle = color;
    g.beginPath();
    g.arc((x + 0.5) * T, (y + 0.5) * T, BLAST_RADIUS * part * grow * T, 0, Math.PI * 2);
    g.fill();
  }
  g.globalAlpha = 1;
}

const sight = $('sight').getContext('2d');

function clearSight() {
  // As sharp as the screen allows, unlike the pixel art, so that the lines can be very thin.
  const c = sight.canvas, scale = Math.min(devicePixelRatio || 1, 2);
  const w = Math.round(c.clientWidth * scale), h = Math.round(c.clientHeight * scale);
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  sight.clearRect(0, 0, w, h);
  return { w, h, scale };
}

const BEAM_MS = 600; // how long a shot can be seen

/** Aiming lines and lasers, over either view. `toScreen` turns a place on the board into 0 to 1 across the picture. */
function drawSights(now, guys, toScreen) {
  const { w, h, scale } = clearSight(), g = sight, tile = w / W;
  const place = ({ x, y }) => { const [u, v] = toScreen(x, y); return [u * w, v * h]; };
  /** From the front of a monkey, clear of its body, which stands up the screen from its ball. */
  const front = (p, end) => {
    const dx = end.x - p.x, dy = end.y - p.y, far = Math.hypot(dx, dy) || 1;
    const k = Math.min(1, (0.6 + 0.45 * Math.max(0, -dy / far)) / far);
    return { x: p.x + dx * k, y: p.y + dy * k };
  };
  const line = (from, to, style, width) => {
    g.strokeStyle = style;
    g.lineWidth = width;
    g.beginPath();
    g.moveTo(...from);
    g.lineTo(...to);
    g.stroke();
  };
  g.save();
  g.lineCap = 'round';

  for (const p of guys) {
    const mine = p.id === myId;
    if (mine && p.weapon === 'bazooka') {
      // Along the way a coconut would go: to the first wall, off it, and on to where it would burst.
      const s = { x: p.x, y: p.y, vx: Math.sin(p.aim) * SHELL_SPEED, vy: Math.cos(p.aim) * SHELL_SPEED, bounced: 0 }, hits = [];
      fly(s, 10, walls, hits); // far longer than it can stay in the air
      if (hits.length < 2) continue;
      const from = place(front(p, hits[0])), bounce = place(hits[0]), to = place(hits[1]), color = NEON[colorOf(p.id)];
      g.globalAlpha = latest.c.filter((c) => c[7] === myId).length < MAX_SHELLS ? 1 : 0.35;
      g.shadowColor = g.fillStyle = color;
      g.shadowBlur = 9 * scale;
      for (let n = 0; n < 3; n++) { // each pass adds to the glow
        line(from, bounce, color, 1.5 * scale);
        line(bounce, to, color, 1.5 * scale);
        g.beginPath();
        g.arc(...to, 7 * scale, 0, Math.PI * 2); // where it bursts
        g.stroke();
      }
      for (const spot of [bounce, to]) {
        g.beginPath();
        g.arc(...spot, 3 * scale, 0, Math.PI * 2);
        g.fill();
      }
      continue;
    }
    if (!mine && !p.charge) continue; // others only show while charging, as a warning
    const end = beamEnd(p.x, p.y, p.aim, walls), from = place(front(p, end)), to = place(end), color = NEON[colorOf(p.id)];
    g.globalAlpha = mine ? (p.cool ? 0.35 : 1) : 0.4 + 0.6 * p.charge;
    g.shadowColor = g.fillStyle = color;
    g.shadowBlur = (9 + 16 * p.charge) * scale;
    for (let n = 0; n < 3; n++) line(from, to, color, (1.5 + 1.5 * p.charge) * scale); // each pass adds to the glow
    if (p.charge > 0.5) line(from, to, '#ffffff', scale);
    g.beginPath();
    g.arc(...to, (3 + 4 * p.charge) * scale, 0, Math.PI * 2);
    g.fill();
    const full = p.charge || (p.cool ? 1 - p.cool : 0);
    if (!mine || !full) continue; // a ring fills up around us as it charges, and again as it cools
    g.strokeStyle = p.charge ? color : '#ffffff';
    g.lineWidth = 3.5 * scale;
    g.beginPath();
    g.arc(...place(p), 0.72 * tile, -Math.PI / 2, (full * 2 - 0.5) * Math.PI);
    g.stroke();
  }

  beams = beams.filter((b) => now - b.at < BEAM_MS);
  for (const b of beams) {
    const fade = 1 - (now - b.at) / BEAM_MS, from = place(front(b, b.end)), to = place(b.end);
    g.globalAlpha = Math.min(1, fade * 2);
    g.shadowColor = NEON[b.color];
    g.shadowBlur = 34 * scale;
    for (let n = 0; n < 2; n++) line(from, to, NEON[b.color], 0.6 * tile * fade);
    g.shadowBlur = 8 * scale;
    line(from, to, '#ffffff', 0.28 * tile * fade);
  }
  g.restore();
}

const colorOf = (id) => room?.players.find((p) => p.id === id)?.color ?? 0;

/**
 * Every coconut in flight, where it is at this very moment. They're so predictable that
 * they can be flown on from the last snapshot, which gives everyone a fair chance to dodge.
 */
function shellsNow(now) {
  const since = Math.max(0, Math.min(0.15, (now - clockOffset - latest.at) / 1000));
  return latest.c.map(([id, x, y, vx, vy, bounced, age, owner]) => {
    const s = { id, x, y, vx, vy, bounced, age, color: colorOf(owner) };
    fly(s, since, walls);
    s.hot = s.bounced > 0; // the next thing it touches sets it off
    return s;
  });
}

/** Every living player where they should be drawn right now. */
function guysNow([a, b, k], blend, now) {
  const guys = [];
  for (const p of latest.p.values()) {
    if (!p.alive) continue;
    if (p.id === myId && me) {
      guys.push({ ...me, aim, x: lerp(mePrev.x, me.x, blend) + slip.x, y: lerp(mePrev.y, me.y, blend) + slip.y });
    } else {
      const from = a.p.get(p.id) ?? p, to = b.p.get(p.id) ?? p;
      guys.push({ ...to, aim: turnTo(from.aim, to.aim, k), x: lerp(from.x, to.x, k), y: lerp(from.y, to.y, k) });
    }
  }
  for (const p of guys) {
    p.moving = Math.hypot(p.vx, p.vy) > 0.4;
    p.recoil = Math.max(0, 1 - (now - (shotAt.get(p.id) ?? -999)) / 300);
    p.charge = Math.min(1, p.charge / CHARGE_TICKS); // from here on, both are 0 to 1
    p.cool /= COOL_TICKS;
  }
  return guys.sort((p, q) => p.y - q.y);
}

/** How brightly to flash the edges, in the last seconds before the lava. */
const lavaWarning = (now) => (latest.k > ROUND_TICKS - 3 * TPS && latest.st === 'play'
  ? (Math.floor(now / 120) % 2 ? 0.9 : 0.4) : 0);

function textStyle(g, size) {
  g.font = `700 ${size}px "Cascadia Mono", Consolas, Menlo, monospace`;
  g.textAlign = 'center';
  g.lineJoin = 'round';
  g.lineWidth = 4;
  g.strokeStyle = '#10161c';
  g.fillStyle = '#ffffff';
}

function outlinedText(g, text, x, y) {
  g.strokeText(text, x, y);
  g.fillText(text, x, y);
}

function stepParticles(dt) {
  particles = particles.filter((p) => (p.life -= dt) > 0);
  for (const p of particles) {
    p.x += p.vx * dt;
    p.y += p.vy * dt;
  }
}

/** A pointer over our own monkey, for the countdown. (x, y) is just above its tip. */
function drawArrow(g, x, y) {
  g.fillStyle = '#10161c'; // dark edge, to stand out from the sand
  for (let n = 0; n < 5; n++) g.fillRect(x - (5 - n) * PX, y + n * PX - 6 - PX, (5 - n) * 2 * PX, 2 * PX);
  g.fillStyle = '#ffffff';
  for (let n = 0; n < 4; n++) g.fillRect(x - (4 - n) * PX, y + n * PX - 6, (4 - n) * 2 * PX, PX);
}

// ---------- the 3D view ----------

let board3d = null; // stays null if the browser can't do it, and the flat view is used
let parade3d = null;
let shotHeight = 0; // in the 3D view
let want3d = localStorage.getItem('view') !== 'flat';

function showView() {
  const on = want3d && !!board3d;
  $('board3d').hidden = !on;
  $('parade3d').hidden = !(want3d && parade3d);
  $('parade').hidden = !$('parade3d').hidden;
  $('view').hidden = !board3d;
  $('view').textContent = on ? '3D on' : '3D off';
}

function give3dUp(err) {
  console.error('Using the flat view, because 3D failed:', err);
  board3d = parade3d = null;
  showView();
}

$('view').onclick = () => {
  want3d = !want3d;
  localStorage.setItem('view', want3d ? '3d' : 'flat');
  showView();
  $('view').blur();
};

// Loaded separately, so that the game still runs if this file or WebGL is missing.
import('./render3d.js').then((r) => {
  shotHeight = r.SHOT_HEIGHT;
  board3d = r.createBoard($('board3d'));
  parade3d = r.createParade($('parade3d'));
  for (const id of ['board3d', 'parade3d']) $(id).addEventListener('webglcontextlost', () => give3dUp('context lost'));
  showView();
}).catch(give3dUp);

/** The 3D canvas shows the world. The flat canvas on top of it only holds the text. */
function draw3d(now, guys, shells, dt) {
  const g = board, newest = beams.at(-1);
  const mine = guys.find((p) => p.id === myId);
  const toScreen = board3d.draw({
    walls, now, dt, shells,
    blasts: latest.b.map(([x, y, ttl]) => ({ x, y, ttl })),
    glow: newest && { ...newest, power: Math.max(0, 1 - (now - newest.at) / BEAM_MS) },
    shake: calm.matches ? 0 : shake,
    guys: guys.map((p) => ({ ...p, color: colorOf(p.id) })),
    items: latest.i.map(([x, y, type]) => ({ x, y, type })),
    lavaDeep: lavaAt(latest.k),
    warning: lavaWarning(now),
    particles: particles.map((p) => ({
      x: p.x / T - 0.5, y: p.y / T - 0.5, color: p.color, size: p.size / T, age: 1 - p.life / p.born,
    })),
  });
  drawSights(now, guys, (x, y) => toScreen(x, shotHeight, y));
  const pixel = (x, height, y) => toScreen(x, height, y).map((n, i) => Math.round(n * (i ? H : W) * T));

  g.clearRect(0, 0, W * T, H * T);
  textStyle(g, 11);
  for (const [x, y, type] of latest.i) outlinedText(g, ITEM_LABELS[type], ...pixel(x, 0, y + 0.55));
  textStyle(g, 14);
  for (const p of guys) {
    const [x, y] = pixel(p.x, 1.9, p.y - 0.42);
    outlinedText(g, room?.players.find((q) => q.id === p.id)?.name ?? '', x, y);
    if (p === mine && latest.st === 'count') drawArrow(g, x, Math.max(12, y - 26 + Math.round(Math.sin(now / 120) * 3)));
  }
}

function draw(now, blend, dt) {
  const g = board;
  g.setTransform(1, 0, 0, 1, 0, 0);
  if (!latest || !walls) {
    g.clearRect(0, 0, W * T, H * T);
    clearSight();
    return;
  }
  shake = Math.max(0, shake - dt * 22);
  stepParticles(dt);
  const settled = Math.exp(-dt * 14);
  slip = { x: slip.x * settled, y: slip.y * settled };
  if (me) takeAim();
  const guys = guysNow(around(now), blend, now), shells = shellsNow(now);
  for (const s of shells) { // a trail of smoke
    if (Math.random() > dt * 28) continue;
    particles.push({ x: (s.x + 0.5) * T, y: (s.y + 0.5) * T, vx: 0, vy: 0, life: 0.3, born: 0.3, color: s.hot ? '#ffb02e' : '#efe6d2', size: PX * 1.5 });
  }
  if (latest.st === 'play') {
    sound.whine(new Map(guys.filter((p) => p.charge).map((p) => [p.id, { level: p.charge, volume: p.id === myId ? 0.07 : 0.03 }])));
  } else sound.whine(new Map());
  if (board3d && want3d) {
    try {
      return draw3d(now, guys, shells, dt);
    } catch (err) {
      give3dUp(err);
    }
  }
  if (shake && !calm.matches) {
    g.translate(Math.round((Math.random() - 0.5) * shake), Math.round((Math.random() - 0.5) * shake));
  }

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const edge = !x || !y || x === W - 1 || y === H - 1;
      g.drawImage(edge ? sprites.jungle : sprites.floor, x * T, y * T, T, T);
    }
  }

  const deep = lavaAt(latest.k), warning = lavaWarning(now);
  if (deep || warning) {
    const x = (ARENA.left + 0.5) * T, y = (ARENA.top + 0.5) * T, w = (ARENA.right - ARENA.left) * T, h = (ARENA.bottom - ARENA.top) * T;
    const band = (color, d) => {
      g.fillStyle = color;
      for (const r of [[x, y, w, d], [x, y + h - d, w, d], [x, y + d, d, h - d * 2], [x + w - d, y + d, d, h - d * 2]]) g.fillRect(...r);
    };
    if (deep) {
      band('#ffc23a', Math.min(h / 2, deep * T + PX));
      band('#e8431a', Math.min(h / 2, deep * T));
    } else band(`rgba(255,70,50,${warning})`, 0.35 * T);
  }

  for (const wall of walls) {
    for (const [x, y] of stones(wall)) g.drawImage(sprites.tiki, Math.round(x * T), Math.round(y * T), T, T);
  }

  const mine = guys.find((p) => p.id === myId);
  drawSights(now, guys, (x, y) => [(x + 0.5) / W, (y + 0.5) / H]);

  for (const [x, y, type] of latest.i) {
    const bob = Math.round(Math.sin(now / 200 + x) * 1.5);
    g.drawImage(sprites.items[type], Math.round(x * T), Math.round(y * T) + bob, T, T);
  }
  // Labels go on after every upgrade is drawn, so the one below never covers a label.
  textStyle(g, 11);
  for (const [x, y, type] of latest.i) outlinedText(g, ITEM_LABELS[type], (x + 0.5) * T, (y + 1) * T + 2);

  for (const s of shells) {
    const img = sprites.coconuts[s.color][s.hot ? 1 : 0], size = SHELL_RADIUS * 2.4 * T;
    g.save();
    g.translate((s.x + 0.5) * T, (s.y + 0.5) * T);
    g.rotate(now / 90);
    g.drawImage(img, -size / 2, -size / 2 * img.height / img.width, size, size * img.height / img.width);
    g.restore();
  }

  for (const p of guys) drawGuy(g, colorOf(p.id), p.aim, p.moving, now, (p.x + 0.5) * T, (p.y + 0.5) * T, p.weapon, p.recoil, p.charge);
  for (const [x, y, ttl] of latest.b) drawBlast(g, x, y, ttl);
  // Names go on after everyone is drawn, so no monkey covers one.
  textStyle(g, 14);
  for (const p of guys) {
    const name = room?.players.find((q) => q.id === p.id)?.name ?? '';
    outlinedText(g, name, Math.round((p.x + 0.5) * T), Math.round((p.y + 0.5) * T) - 56);
  }

  // Point out your own monkey while the countdown runs.
  if (latest.st === 'count' && mine) {
    drawArrow(g, (mine.x + 0.5) * T, Math.max(12, (mine.y + 0.5) * T - 80 + Math.round(Math.sin(now / 120) * 3)));
  }

  for (const p of particles) {
    g.fillStyle = p.color;
    g.fillRect(Math.round(p.x), Math.round(p.y), p.size, p.size);
  }
}

const parade = $('parade').getContext('2d');
parade.imageSmoothingEnabled = false;
function drawParade(now, dt) {
  if (parade3d && want3d) {
    try {
      return parade3d.draw(now, dt, calm.matches);
    } catch (err) {
      give3dUp(err);
    }
  }
  parade.clearRect(0, 0, 480, 84);
  const time = calm.matches ? 0 : now;
  COLORS.forEach((_, i) => {
    const x = ((time / 14 + i * 68) % 544) - 32;
    drawGuy(parade, i, Math.PI / 2, !calm.matches, time + i * 40, x, 60, WEAPONS[i % 2]);
  });
}

let lastFrame = performance.now();
let bank = 0;
function frame() {
  // performance.now() rather than the rAF timestamp, to match snapshot arrival times.
  const now = performance.now();
  const elapsed = now - lastFrame;
  lastFrame = now;
  bank = Math.min(bank + elapsed, STEP * 5);
  while (bank >= STEP) {
    bank -= STEP;
    localStep();
  }
  if (!$('play').hidden) draw(now, bank / STEP, Math.min(elapsed, 100) / 1000);
  else if (!$('home').hidden) drawParade(now, Math.min(elapsed, 100) / 1000);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

const resume = sessionStorage.getItem('resume');
sessionStorage.removeItem('resume');
if (resume) connect(JSON.parse(resume));
