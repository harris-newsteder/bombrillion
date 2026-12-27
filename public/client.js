import {
  W, H, TPS, WALL, CRATE, FIRE_TICKS, ROUND_TICKS, COLORS, SPIRAL, DX, DY, idx, advance, hopHeight, leapTarget, HOP_RISE,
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
    if (m.t === 's') onSnapshot(m);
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
$('views').onclick = (e) => {
  const { first } = e.target.dataset;
  if (first !== undefined) tell({ t: 'view', first: first === '1' });
};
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
  showView();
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
    for (const b of $('views').querySelectorAll('button')) {
      b.disabled = !isHost;
      b.setAttribute('aria-pressed', String((b.dataset.first === '1') === !!m.first));
    }
    if (document.pointerLockElement) document.exitPointerLock();
    $('start').hidden = !isHost;
    $('start').textContent = m.players.length > 1 ? 'Start' : 'Practice alone';
    $('waiting').hidden = isHost;
    show('lobby');
    return;
  }
  show('play');
  if (m.state === 'count' && before !== 'count') {
    resetRound();
    document.activeElement?.blur(); // so Space drops a bomb, not a button press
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

const KEYS = {
  ArrowUp: 1, KeyW: 1, ArrowRight: 2, KeyD: 2, ArrowDown: 3, KeyS: 3, ArrowLeft: 4, KeyA: 4,
};
let held = []; // most recent direction last, so it wins
let tapped = null; // a press shorter than one tick still counts
let wantRocket = false;
let wantThrow = false;
let wantHop = false;
let padFire = false;
let padThrow = false;
let padHop = false;

// First person: which way we look, in radians clockwise from the top of the board.
let yaw = 0;
let yawGoal = 0; // yaw glides towards this, so key turns are smooth
let pitch = -0.1;
let heading = 1; // the direction nearest to yaw
let yawChosen = false; // each round starts facing an open path
const QUARTER = Math.PI / 2;

const firstPerson = () => !!(room?.first && board3d && me);

/** Keys and pads give a direction on the board, or in first person relative to our view. */
const steer = (d) => (d && firstPerson() ? ((heading - 1 + d - 1) % 4) + 1 : d);

function turn(ms) {
  yaw += (yawGoal - yaw) * Math.min(1, ms / 60);
  // Only change heading well past the halfway point, or it would flicker there.
  const off = yaw / QUARTER - (heading - 1);
  if (Math.abs(off - 4 * Math.round(off / 4)) > 0.58) heading = ((((Math.round(yaw / QUARTER) % 4) + 4) % 4) + 1);
}

function chooseYaw() {
  const x = Math.round(me.x), y = Math.round(me.y);
  heading = [1, 2, 3, 4].find((d) => !grid[idx(x + DX[d], y + DY[d])]) ?? 1;
  yaw = yawGoal = (heading - 1) * QUARTER;
  pitch = -0.1;
  yawChosen = true;
}

$('stage').onclick = () => {
  if (firstPerson() && !document.pointerLockElement) $('stage').requestPointerLock()?.catch?.(() => {});
};
$('stage').oncontextmenu = (e) => e.preventDefault();
addEventListener('mousemove', (e) => {
  if (!document.pointerLockElement || !firstPerson()) return;
  yawGoal += e.movementX * 0.0028;
  yaw += e.movementX * 0.0028; // straight away, as gliding would feel slow
  pitch = Math.max(-0.8, Math.min(0.6, pitch - e.movementY * 0.0024));
});
addEventListener('mousedown', (e) => {
  // In first person, the first click only captures the mouse.
  if (firstPerson() ? !document.pointerLockElement : !$('stage').contains(e.target)) return;
  usingPad = false;
  if (e.button === 0) wantRocket = true;
  if (e.button === 2) wantThrow = true;
});
let usingPad = false; // decides which buttons the hints name
let throws = 0; // the hint on the board goes away once a player has the idea

addEventListener('keydown', (e) => {
  sound.unlock();
  if ($('play').hidden || e.ctrlKey || e.metaKey || e.altKey) return;
  usingPad = false;
  if (KEYS[e.code]) {
    e.preventDefault();
    if (e.repeat) return;
    if (firstPerson() && (e.code === 'ArrowLeft' || e.code === 'ArrowRight')) {
      yawGoal = (Math.round(yawGoal / QUARTER) + (e.code === 'ArrowLeft' ? -1 : 1)) * QUARTER;
      return;
    }
    held.push(e.code);
    tapped = e.code;
  } else if (e.code === 'Enter') {
    e.preventDefault();
    if (!e.repeat) wantRocket = true;
  } else if (e.code === 'KeyE') {
    e.preventDefault();
    if (!e.repeat) wantThrow = true;
  } else if (e.code === 'Space') {
    e.preventDefault();
    if (!e.repeat) wantHop = true;
  }
});
addEventListener('keyup', (e) => { held = held.filter((k) => k !== e.code); });
addEventListener('blur', () => { held = []; });
addEventListener('pointerdown', () => sound.unlock());

function readPad() {
  for (const pad of navigator.getGamepads?.() ?? []) {
    if (!pad) continue;
    const [x = 0, y = 0] = pad.axes;
    const down = (n) => pad.buttons[n]?.pressed;
    const fire = !!(down(0) || down(1));
    if (fire && !padFire) wantRocket = true;
    padFire = fire;
    const toss = !!down(2), hop = !!down(3);
    if (hop && !padHop) wantHop = true;
    padHop = hop;
    if (Math.abs(pad.axes[2] ?? 0) > 0.2) yawGoal += pad.axes[2] * 0.1;
    if (toss && !padThrow) wantThrow = true;
    padThrow = toss;
    if (fire || toss || hop || [12, 13, 14, 15].some(down) || Math.max(Math.abs(x), Math.abs(y)) > 0.5) usingPad = true;
    if (down(12)) return 1;
    if (down(15)) return 2;
    if (down(13)) return 3;
    if (down(14)) return 4;
    if (Math.max(Math.abs(x), Math.abs(y)) > 0.5) {
      return Math.abs(x) > Math.abs(y) ? (x > 0 ? 2 : 4) : (y > 0 ? 3 : 1);
    }
    return 0;
  }
  return 0;
}

// ---------- game state ----------

let latest = null; // newest snapshot
let snaps = []; // recent snapshots, for smooth drawing of everyone else
let clockOffset = null; // local time minus server time
let frameNo = 0;
let grid = null;
let me = null; // predicted position of this player
let mePrev = null;
let pending = []; // inputs the server hasn't confirmed yet
let seq = 0;
let particles = [];
let shake = 0;
let lastCount = 0;
let notice = { text: '', until: 0 }; // a short message across the middle

function resetRound() {
  latest = null;
  snaps = [];
  clockOffset = null;
  grid = null;
  me = mePrev = null;
  pending = [];
  particles = [];
  shake = 0;
  lastCount = 0;
  notice = { text: '', until: 0 };
  wantRocket = wantThrow = wantHop = false;
  yawChosen = false;
  sound.setHurry(false);
}

const solid = (x, y) => grid[idx(x, y)] !== 0
  || latest.r.some((r) => Math.round(r[1]) === x && Math.round(r[2]) === y);

const canMove = () => latest && latest.st !== 'count' && me; // ghosts move too

function onSnapshot(m) {
  if (m.g) grid = Array.from(m.g, Number);
  if (!grid) return;
  const wasAlive = latest ? [...latest.p.values()].filter((p) => p.alive).length : -1;
  m.p = new Map(m.p.map(([id, x, y, dir, moving, alive, speed, rockets, range, kick, ack, hop = 0, stun = 0, dark = 0, rest = 0, leap = 0]) =>
    [id, { id, x, y, dir, moving, alive, speed, rockets, range, kick, ack, hop, stun, dark, rest, leap }]));
  m.air ??= []; // a server started before throwing existed doesn't send it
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
    pending =pending.filter((i) => i.s > mine.ack);
    const old = me;
    me = { ...mine };
    if (canMove()) for (const i of pending) advance(me, i, solid);
    if (old) {
      me.dir = old.dir;
      me.moving = old.moving;
      if (Math.hypot(old.x - me.x, old.y - me.y) > 1) mePrev = { x: me.x, y: me.y, hop: me.hop };
    }
    mePrev ??= { x: me.x, y: me.y, hop: me.hop };
    if (!yawChosen) chooseYaw();
  }

  for (const e of m.e) onEvent(e);
  listen(m);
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

/** In first person, sounds come from where they happen. `floor` is the quietest they get. */
function hearing(x, y, floor = 0.12) {
  if (!firstPerson()) return {};
  const dx = x - me.x, dy = y - me.y, far = Math.hypot(dx, dy);
  const side = far > 0.4 ? (dx * Math.cos(yaw) + dy * Math.sin(yaw)) / far : 0;
  return { volume: Math.max(floor, 1 / (1 + (far / 4) ** 2)), pan: side * 0.85 };
}

/** The small sounds that give away a monkey or a lit bomb close by. */
const rolled = new Map(); // player -> distance since we last heard them
function listen(m) {
  if (!firstPerson() || snaps.length < 2) return;
  const before = snaps.at(-2).p;
  for (const p of m.p.values()) {
    const was = before.get(p.id);
    if (p.id === myId || !p.alive || !was) continue;
    const far = (rolled.get(p.id) ?? 0) + Math.hypot(p.x - was.x, p.y - was.y);
    const heard = far > 0.6 && Math.hypot(p.x - me.x, p.y - me.y) < 5;
    if (heard) sound.play('roll', hearing(p.x, p.y));
    rolled.set(p.id, far > 0.6 ? 0 : far);
  }
  for (const [, x, y, fuse] of m.r) {
    if (fuse % 8 === 0 && Math.hypot(x - me.x, y - me.y) < 4) sound.play('fuse', hearing(x, y));
  }
}

function onEvent([type, x, y, id]) {
  if (type !== 'crate') {
    const floor = { die: 0.4, gorilla: 0.7, squash: 0.7, roar: 0.3, stomp: 0.02 }[type];
    // From above, its steps would thump at full volume all round long.
    sound.play(type, type === 'stomp' && !firstPerson() ? { volume: 0.25 } : hearing(x, y, floor));
  }
  if (type === 'stomp' && firstPerson()) shake = Math.min(9, shake + 7 / (1 + Math.hypot(x - me.x, y - me.y) ** 2));
  if (type === 'gorilla') announce('The Gorilla is loose!');
  if (type === 'squash') announce('The Gorilla got squashed!');
  if (type === 'dodge' && id === myId) announce('Nice leap!', 900);
  if (type === 'bonk') burst(x, y, ['#ffe14d', '#ffffff'], 8);
  if (type === 'bonk' && id === myId) announce('Bonk!', 900);
  if (type === 'die' && id === myId && !room?.solo) announce('You\u2019re a ghost! Get close and screech', 3500);
  if (type === 'throw' && id === myId) throws++;
  if (type === 'land') burst(x, y, ['#ead5a4', '#c4a566'], 6);
  if (type === 'boom') shake = Math.min(shake + 5, 9);
  if (type === 'crate') burst(x, y, ['#b99a3e', '#8a6c26', '#dcc262'], 9);
  if (type === 'pickup') burst(x, y, ['#ffffff', '#ffe14d'], 8);
  if (type === 'slam') board3d?.drop(x, y);
  if (type === 'slam') burst(x, y, ['#5a4a44', '#ff7a2e'], 6);
  if (type === 'die') {
    const p = room?.players.find((q) => q.id === id);
    const color = COLORS[p?.color ?? 0];
    burst(x, y, [color, color, '#6b3f22', '#ffffff'], 26);
  }
}

function announce(text, ms = 2200) { notice = { text, until: performance.now() + ms }; }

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
  turn(STEP);
  if (!latest || !latest.p.has(myId) || ws?.readyState !== 1) return;
  let d = steer(KEYS[held.at(-1) ?? tapped] ?? pad);
  tapped = null;
  steering = d;
  // With the Gorilla in our face, hop on its own is enough to leap over it.
  if (wantHop && !d) {
    const chance = leapChance();
    if (chance?.beast) d = chance.dir;
  }
  const input = {
    t: 'i', s: ++seq, d, b: wantRocket ? 1 : 0, h: wantThrow ? 1 : 0, j: wantHop ? 1 : 0, f: firstPerson() ? heading : 0,
  };
  wantRocket = wantThrow = wantHop = false;
  tell(input);
  pending.push(input);
  if (pending.length > 90) pending.shift();
  mePrev = { x: me.x, y: me.y, hop: me.hop };
  me.moving = false;
  if (canMove()) advance(me, input, solid);
}

// ---------- HUD ----------

function setText(el, text) { if (el.textContent !== text) el.textContent = text; }

function drawHud() {
  const left = Math.max(0, Math.ceil((ROUND_TICKS - latest.k) / TPS));
  setText($('clock'), left ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : 'VOLCANO!');
  $('clock').className = left ? '' : 'breach';

  const mine = latest.p.get(myId);
  const stats = mine && !mine.alive
    ? [['Ghost', mine.rest ? `screech ready in ${Math.ceil(mine.rest / TPS)}` : 'screech ready']]
    : mine
    ? [['Bombs', mine.rockets], ['Range', mine.range], ['Speed', mine.speed + 1], ['Kick', mine.kick ? 'yes' : 'no']]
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
  drawHints(mine);
  setText($('banner'), bannerText());
}

/** The controls, for whatever the player is using. Kick is listed once they have it. */
function drawHints(mine) {
  const hints = usingPad
    ? [['Stick', 'move'], ['A', 'drop bomb'], ['X', 'throw bomb'], ['Y', 'hop, or leap if moving']]
    : [[firstPerson() ? 'WASD' : 'WASD / arrows', 'move'], ['Click', 'drop bomb'], ['E', 'throw bomb'], ['Space', 'hop, or leap if moving']];
  if (mine && !mine.alive) hints.splice(1, 3, [usingPad ? 'A' : 'Click', 'screech']);
  if (firstPerson()) hints.splice(1, 0, usingPad ? ['Right stick', 'look'] : ['Mouse or \u2190 \u2192', 'look']);
  if (mine?.kick) hints.push(['Walk into a bomb', 'kick it']);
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

let steering = 0; // the direction being held right now

/** Is there something ahead to leap over, with somewhere to land? If so, which way, and is it the Gorilla? */
function leapChance() {
  if (latest?.st !== 'play' || !me?.alive || me.hop || me.stun) return null;
  const dir = steering || (firstPerson() ? heading : me.dir);
  if (!leapTarget(me, dir, solid)) return null;
  let beast = false;
  if (latest.go) {
    const dx = latest.go[0] - me.x, dy = latest.go[1] - me.y;
    const ahead = dx * DX[dir] + dy * DY[dir], aside = Math.abs(dx * DY[dir]) + Math.abs(dy * DX[dir]);
    beast = ahead > 0.3 && ahead < 2.2 && aside < 0.6;
  }
  return beast || solid(Math.round(me.x) + DX[dir], Math.round(me.y) + DY[dir]) ? { dir, beast } : null;
}

/** Is there a bomb under us or just ahead? The server picks the same way. */
function canThrow() {
  if (latest.st !== 'play' || !me?.alive) return false;
  const x = Math.round(me.x), y = Math.round(me.y);
  return latest.r.some((r) => {
    const rx = Math.round(r[1]), ry = Math.round(r[2]);
    return (rx === x && ry === y) || (rx === x + DX[me.dir] && ry === y + DY[me.dir]);
  });
}

function bannerText() {
  if (latest.st === 'count') return String(Math.ceil(latest.tm / TPS) || '');
  if (latest.st === 'play') {
    if (performance.now() < notice.until) return notice.text;
    return latest.k < TPS * 0.7 ? 'Go bananas!' : '';
  }
  if (room?.solo) return 'Practice over';
  const w = room?.players.find((p) => p.id === room.winner);
  if (!w) return 'Draw';
  return latest.st === 'champion' ? `${w.name} wins the match!` : `${w.name} wins the round`;
}

// ---------- drawing ----------

const board = $('board').getContext('2d');
board.imageSmoothingEnabled = false;

// The same words as the stats bar, so players can connect the two.
const ITEM_LABELS = { rocket: 'Bombs', range: 'Range', speed: 'Speed', kick: 'Kick' };

/** Jungle round the edge, tiki pillars inside, and boulders wherever the volcano hit. */
function wallAt(x, y) {
  if (!x || !y || x === W - 1 || y === H - 1) return sprites.jungle;
  return x % 2 || y % 2 ? sprites.boulder : sprites.tiki;
}

const lerp = (a, b, k) => a + (b - a) * k;

/** The two snapshots around the moment we're drawing, and the blend between them. */
function around(now) {
  const t = now - clockOffset - INTERP_DELAY;
  let i = snaps.length - 1;
  while (i > 0 && snaps[i].at > t) i--;
  const a = snaps[i], b = snaps[i + 1] ?? a;
  return [a, b, a === b ? 0 : Math.max(0, Math.min(1, (t - a.at) / (b.at - a.at)))];
}

function drawFire(g, i, ttl, kind, now) {
  const x = (i % W) * T, y = Math.floor(i / W) * T;
  const age = 1 - ttl / FIRE_TICKS;
  const swell = Math.min(1, age * 6 + 0.4) * Math.min(1, (1 - age) * 3);
  const flicker = Math.floor(now / 50) % 2;
  [['#f0532d', 14], ['#ffb02e', 10], ['#fff3c4', 5]].forEach(([color, width], n) => {
    const w = Math.max(1, Math.round(width * swell) - (n === 1 ? flicker : 0)) * PX;
    const o = Math.round((T - w) / 2);
    g.fillStyle = color;
    if (kind !== 2) g.fillRect(x, y + o, T, w);
    if (kind !== 1) g.fillRect(x + o, y, w, T);
  });
}

/** The tile our next bomb goes on, and whether we can drop one there right now. */
function bombTarget() {
  const x = Math.round(me.x), y = Math.round(me.y);
  const placed = [...latest.r, ...latest.air].filter((r) => r[4] === myId).length;
  const ready = placed < me.rockets && !latest.f.some(([i]) => i === idx(x, y))
    && !latest.r.some((r) => Math.round(r[1]) === x && Math.round(r[2]) === y);
  return { x, y, ready };
}

/** Mark the tile our next bomb goes on. It's faint while we can't drop one there. */
function drawTarget(g, color, now) {
  const { x, y, ready } = bombTarget();
  const left = x * T, top = y * T;
  g.globalAlpha = ready ? 0.45 + Math.sin(now / 160) * 0.1 : 0.12;
  g.fillStyle = color;
  g.fillRect(left, top, T, T);
  g.globalAlpha = ready ? 1 : 0.35;
  // Corner brackets, which stay visible around the monkey.
  for (const [fill, long, thick] of [['#10161c', 17, 7], [color, 15, 4]]) {
    g.fillStyle = fill;
    for (const [cx, cy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      g.fillRect(left + cx * (T - long), top + cy * (T - thick), long, thick);
      g.fillRect(left + cx * (T - thick), top + cy * (T - long), thick, long);
    }
  }
  g.globalAlpha = 1;
}

const colorOf = (id) => room?.players.find((p) => p.id === id)?.color ?? 0;

/** Every bomb where it should be drawn right now. z is its height, if it's been thrown. */
function bombsNow([a, b, k]) {
  const bombIn = (snap, id) => snap.r.find((r) => r[0] === id) ?? snap.air.find((r) => r[0] === id);
  return [...latest.r, ...latest.air].map(([id, x, y, fuse, owner, z = 0]) => {
    const from = bombIn(a, id), to = bombIn(b, id);
    if (!from || !to) return { rx: x, ry: y, z, fuse, owner };
    return {
      rx: lerp(from[1], to[1], k), ry: lerp(from[2], to[2], k), z: lerp(from[5] ?? 0, to[5] ?? 0, k), fuse, owner,
    };
  });
}

const GHOST_HEIGHT = 0.39; // as part of a hop, which puts a ghost's eyes over the walls
const myHeight = (blend) => (me.alive ? lerp(hopHeight(mePrev.hop), hopHeight(me.hop), blend) : GHOST_HEIGHT);

/** The Gorilla where it should be drawn right now, or null. */
function beastNow([a, b, k]) {
  if (!latest.go) return null;
  const [x, y, dir, stun, smash] = latest.go, from = a.go ?? latest.go, to = b.go ?? latest.go;
  return {
    x: lerp(from[0], to[0], k), y: lerp(from[1], to[1], k), dir,
    moving: from[0] !== to[0] || from[1] !== to[1], stunned: stun > 0, smashing: smash > 0,
  };
}

/** Every living player where they should be drawn right now. */
function guysNow([a, b, k], blend) {
  const guys = [];
  for (const p of latest.p.values()) {
    if (p.id === myId && me) {
      guys.push({ ...me, x: lerp(mePrev.x, me.x, blend), y: lerp(mePrev.y, me.y, blend), height: myHeight(blend) });
    } else {
      const from = a.p.get(p.id) ?? p, to = b.p.get(p.id) ?? p;
      guys.push({ ...to, x: lerp(from.x, to.x, k), y: lerp(from.y, to.y, k), height: p.alive ? lerp(hopHeight(from.hop), hopHeight(to.hop), k) : GHOST_HEIGHT });
    }
  }
  return guys.sort((p, q) => p.y - q.y);
}

const breachWarnings = () => (latest.k > ROUND_TICKS - 3 * TPS && latest.st === 'play'
  ? SPIRAL.slice(latest.br, latest.br + 4) : []);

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
let want3d = localStorage.getItem('view') !== 'flat';

function showView() {
  const on = !!board3d && (want3d || !!room?.first);
  $('board3d').hidden = !on;
  $('parade3d').hidden = !(want3d && parade3d);
  $('parade').hidden = !$('parade3d').hidden;
  $('view').hidden = !board3d || !!room?.first; // first person has no flat version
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
  board3d = r.createBoard($('board3d'));
  parade3d = r.createParade($('parade3d'));
  for (const id of ['board3d', 'parade3d']) $(id).addEventListener('webglcontextlost', () => give3dUp('context lost'));
  showView();
}).catch(give3dUp);

/** Can a point be seen from our eyes, or is something solid in the way? */
function inSight(x, height, y, eye) {
  const far = Math.hypot(x - eye.x, y - eye.y), steps = Math.ceil(far / 0.08);
  for (let n = 1; n < steps; n++) {
    const k = n / steps;
    const cx = Math.round(lerp(eye.x, x, k)), cy = Math.round(lerp(eye.y, y, k));
    if (grid[idx(cx, cy)] && lerp(eye.height, height, k) < 1) return false;
  }
  return true;
}

/** A flashing sign at the bottom of the screen when a leap would get us somewhere. */
function drawLeapSign(g, now) {
  const chance = leapChance();
  if (!chance) return;
  const button = usingPad ? 'Y' : 'SPACE';
  const forward = usingPad ? 'STICK' : firstPerson() ? 'W' : 'MOVE';
  const text = chance.beast ? `${button} to leap over him!` : `${steering ? '' : `${forward} + `}${button} to hop over`;
  const flash = calm.matches || Math.floor(now / (chance.beast ? 90 : 220)) % 2 === 0;
  const size = Math.round((chance.beast ? 30 : 22) * (calm.matches ? 1 : 1 + 0.05 * Math.sin(now / 90)));
  textStyle(g, size);
  const w = g.measureText(text).width + 36, h = size + 22, x = W * T / 2, y = H * T - 108;
  const bright = chance.beast ? '#ff4a32' : '#ffd23f';
  g.fillStyle = '#10161c';
  g.fillRect(x - w / 2 - 4, y - h / 2 - 4, w + 8, h + 8);
  g.fillStyle = flash ? bright : '#10161c';
  g.fillRect(x - w / 2, y - h / 2, w, h);
  g.fillStyle = flash ? '#10161c' : bright;
  g.fillText(text, x, y + size * 0.34);
}

/** A ghost has put our light out: only a small circle around us is left. */
function drawDark(g, x, y, reach) {
  const dark = Math.min(1, (me?.alive ? me.dark : 0) / 12); // comes back gently
  if (!dark) return;
  const shade = g.createRadialGradient(x, y, reach * 0.25, x, y, reach);
  shade.addColorStop(0, 'rgba(0,0,0,0)');
  shade.addColorStop(1, `rgba(0,0,0,${0.97 * dark})`);
  g.fillStyle = shade;
  g.fillRect(0, 0, W * T, H * T);
}

/** Text for first person. Names behind walls stay hidden, or they'd give players away. */
function drawFirstText(g, guys, pixel, blend) {
  const eye = { x: lerp(mePrev.x, me.x, blend), y: lerp(mePrev.y, me.y, blend), height: 0.52 + myHeight(blend) * HOP_RISE };
  textStyle(g, 14);
  for (const [i, type] of latest.i) {
    const x = i % W, y = Math.floor(i / W);
    if (Math.hypot(x - eye.x, y - eye.y) > 4 || !inSight(x, 0.5, y, eye)) continue;
    const at = pixel(x, -0.05, y);
    if (at) outlinedText(g, ITEM_LABELS[type], ...at);
  }
  for (const p of guys) {
    const height = 0.5 + p.height * HOP_RISE;
    if (p.id === myId || !inSight(p.x, height, p.y, eye)) continue;
    const at = pixel(p.x, height + 0.68, p.y);
    if (at) outlinedText(g, room?.players.find((q) => q.id === p.id)?.name ?? '', ...at);
  }
  const middle = W * T / 2, x = Math.round(me.x), y = Math.round(me.y);
  drawDark(g, middle, H * T / 2, 330);
  g.fillStyle = 'rgba(255,255,255,0.7)';
  g.fillRect(middle - 2, H * T / 2 - 2, 4, 4);
  const key = usingPad ? 'X' : 'E';
  if (me.stun) {
    textStyle(g, 22);
    g.fillStyle = '#ffe14d';
    outlinedText(g, 'Dizzy!', middle, H * T - 60);
  } else if (latest.st === 'play' && me.alive && latest.r.some((r) => Math.round(r[1]) === x && Math.round(r[2]) === y)) {
    textStyle(g, 20);
    g.fillStyle = Math.floor(performance.now() / 150) % 2 ? '#ff7b6b' : '#ffd23f';
    outlinedText(g, `Bomb under you! Run, or ${key} to throw`, middle, H * T - 60);
  } else if (throws < 3 && canThrow()) {
    textStyle(g, 18);
    g.fillStyle = '#ffd23f';
    outlinedText(g, `${key}: throw`, middle, H * T - 60);
  }
  if (!document.pointerLockElement && !usingPad) {
    textStyle(g, 14);
    outlinedText(g, 'Click to look with the mouse', middle, H * T - 24);
  }
}

/** The 3D canvas shows the world. The flat canvas on top of it only holds the text. */
function draw3d(now, blend, dt) {
  const g = board;
  const at = around(now), guys = guysNow(at, blend), playing = latest.st === 'play' && me?.alive;
  const first = firstPerson() ? { x: lerp(mePrev.x, me.x, blend), y: lerp(mePrev.y, me.y, blend), height: myHeight(blend), yaw, pitch,
    tilt: Math.sin(now / 110) * 0.16 * Math.min(1, me.stun / 12), dark: me.alive ? Math.min(1, me.dark / 12) : 0 } : null;
  const near = (x, y) => first && Math.hypot(x - first.x, y - first.y) < 0.6;
  const tile = (i) => ({ x: i % W, y: Math.floor(i / W) });
  const toScreen = board3d.draw({
    grid, now, dt, first, beast: beastNow(at),
    shake: calm.matches ? 0 : shake,
    guys: guys.filter((p) => !first || p.id !== myId).map((p) => ({ id: p.id, x: p.x, y: p.y, dir: p.dir, moving: p.moving, height: p.height, ghost: !p.alive, stunned: p.stun > 0, color: colorOf(p.id) })),
    bombs: bombsNow(at).map(({ rx, ry, z, fuse, owner }) => ({
      x: rx + (fuse < TPS ? Math.sin(now / 18) * 0.025 : 0), y: ry, z, color: colorOf(owner),
      hot: fuse < TPS && Math.floor(fuse / 3) % 2 === 1, size: (1 + Math.sin(fuse / 4) * 0.05) * (!z && near(rx, ry) ? 0.45 : 1), // or our eyes would be inside it
      spin: z ? now / 90 : 0,
    })),
    fires: latest.f.map(([i, ttl, kind]) => ({ ...tile(i), ttl, kind })),
    items: latest.i.map(([i, type]) => ({ ...tile(i), type })),
    target: playing ? { ...bombTarget(), color: COLORS[colorOf(myId)] } : null,
    warnings: breachWarnings().map(([x, y], n) => ({ x, y, strength: (0.9 - n * 0.2) * (Math.floor(now / 120) % 2 ? 1 : 0.5) })),
    particles: particles.map((p) => ({
      x: p.x / T - 0.5, y: p.y / T - 0.5, color: p.color, size: p.size / T, age: 1 - p.life / p.born,
    })),
  });
  const pixel = (x, height, y) => toScreen(x, height, y)?.map((n, i) => Math.round(n * (i ? H : W) * T));

  g.clearRect(0, 0, W * T, H * T);
  if (first) {
    drawFirstText(g, guys, pixel, blend);
    return drawLeapSign(g, now);
  }
  textStyle(g, 11);
  for (const [i, type] of latest.i) outlinedText(g, ITEM_LABELS[type], ...pixel(i % W, 0, Math.floor(i / W) + 0.55));
  textStyle(g, 14);
  for (const p of guys) {
    const [x, y] = pixel(p.x, 1.1 + p.height * HOP_RISE, p.y - 0.42);
    outlinedText(g, room?.players.find((q) => q.id === p.id)?.name ?? '', x, y);
  }
  if (!me) return;
  drawDark(g, ...pixel(me.x, 0.4, me.y), 120);
  const [x, y] = pixel(lerp(mePrev.x, me.x, blend), 1.1, lerp(mePrev.y, me.y, blend) - 0.42);
  if (throws < 3 && canThrow()) {
    g.fillStyle = '#ffd23f';
    outlinedText(g, `${usingPad ? 'X' : 'E'}: throw`, x, Math.max(16, y - 18));
  }
  drawLeapSign(g, now);
  if (latest.st === 'count') drawArrow(g, x, Math.max(12, y - 26 + Math.round(Math.sin(now / 120) * 3)));
}

function draw(now, blend, dt) {
  const g = board;
  g.setTransform(1, 0, 0, 1, 0, 0);
  if (!latest || !grid) {
    g.clearRect(0, 0, W * T, H * T);
    return;
  }
  shake = Math.max(0, shake - dt * 22);
  stepParticles(dt);
  if (board3d && (want3d || room?.first)) {
    try {
      return draw3d(now, blend, dt);
    } catch (err) {
      give3dUp(err);
    }
  }  if (shake && !calm.matches) {
    g.translate(Math.round((Math.random() - 0.5) * shake), Math.round((Math.random() - 0.5) * shake));
  }

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const c = grid[idx(x, y)];
      const img = c === WALL ? wallAt(x, y) : c === CRATE ? sprites.crate : sprites.floor[(x + y) % 2];
      g.drawImage(img, x * T, y * T, T, T);
    }
  }

  // Warn about the next tiles to be sealed off.
  breachWarnings().forEach(([x, y], n) => {
    g.fillStyle = `rgba(255,70,50,${(0.6 - n * 0.12) * (Math.floor(now / 120) % 2 ? 1 : 0.6)})`;
    g.fillRect(x * T, y * T, T, T);
  });

  if (latest.st === 'play' && me?.alive) drawTarget(g, COLORS[colorOf(myId)], now);

  for (const [i, type] of latest.i) {
    const bob = Math.round(Math.sin(now / 200 + i) * 1.5);
    g.drawImage(sprites.items[type], (i % W) * T, Math.floor(i / W) * T + bob, T, T);
  }
  // Labels go on after every upgrade is drawn, so the one below never covers a label.
  textStyle(g, 11);
  for (const [i, type] of latest.i) {
    outlinedText(g, ITEM_LABELS[type], (i % W + 0.5) * T, (Math.floor(i / W) + 1) * T + 2);
  }

  const at = around(now), bombs = bombsNow(at), guys = guysNow(at, blend);
  const drawBomb = ({ rx, ry, z, fuse, owner }) => {
    const hot = fuse < TPS ? Math.floor(fuse / 3) % 2 : 0;
    const img = sprites.rockets[colorOf(owner)][hot];
    const jitter = fuse < TPS ? Math.round(Math.sin(now / 18) * 1.5) : 0;
    const s = 1 + Math.sin(fuse / 4) * 0.05;
    const w = Math.round(img.width * PX * s), h = Math.round(img.height * PX * s);
    const cx = (rx + 0.5) * T + jitter, bottom = (ry + 1 - z) * T - PX;
    if (z) {
      g.fillStyle = 'rgba(0,0,0,0.3)';
      g.fillRect(Math.round(cx - 5 * PX), Math.round((ry + 1) * T - 3 * PX), 10 * PX, 2 * PX);
    }
    g.drawImage(img, Math.round(cx - w / 2), Math.round(bottom - h), w, h);
    // The lit end of the fuse.
    g.fillStyle = Math.floor(now / 70) % 2 ? '#ffb02e' : '#f0532d';
    g.fillRect(Math.round(cx + PX), Math.round(bottom - h), 2 * PX, 2 * PX);
  };
  for (const r of bombs) if (!r.z) drawBomb(r);

  for (const [i, ttl, kind] of latest.f) drawFire(g, i, ttl, kind, now);

  for (const p of guys) {
    g.globalAlpha = p.alive ? 1 : 0.35;
    drawGuy(g, colorOf(p.id), p.dir, p.moving, now, (p.x + 0.5) * T, (p.y + 0.5 - (p.alive ? p.height : 0)) * T);
    g.globalAlpha = 1;
  }
  const beast = beastNow(at);
  if (beast) {
    const { width, height } = sprites.gorilla, wag = beast.moving || beast.smashing ? Math.round(Math.sin(now / 90) * 2) : 0;
    g.drawImage(sprites.gorilla, Math.round((beast.x + 0.5) * T - width * PX / 2) + wag, Math.round((beast.y + 1) * T - height * PX), width * PX, height * PX);
  }
  for (const r of bombs) if (r.z) drawBomb(r); // in the air, so above the monkeys
  // Names go on after everyone is drawn, so no monkey covers one.
  textStyle(g, 14);
  for (const p of guys) {
    const name = room?.players.find((q) => q.id === p.id)?.name ?? '';
    outlinedText(g, name, Math.round((p.x + 0.5) * T), Math.round((p.y + 0.5) * T) - 43);
  }

  for (const p of [...guys.filter((q) => q.stun), ...(beast?.stunned ? [beast] : [])]) {
    outlinedText(g, '\u2605 \u2605 \u2605', (p.x + 0.5) * T + Math.sin(now / 120) * 6, (p.y + 0.5) * T - 24);
  }
  if (me) drawDark(g, (me.x + 0.5) * T, (me.y + 0.5) * T, 120);

  if (throws < 3 && canThrow()) {
    const x = Math.round((me.x + 0.5) * T), y = Math.max(16, Math.round((me.y + 0.5) * T) - 61);
    g.fillStyle = '#ffd23f';
    outlinedText(g, `${usingPad ? 'X' : 'E'}: throw`, x, y);
  }

  // Point out your own monkey while the countdown runs.
  if (latest.st === 'count' && me) {
    drawArrow(g, (me.x + 0.5) * T, me.y * T - 40 + Math.round(Math.sin(now / 120) * 3));
  }

  for (const p of particles) {
    g.fillStyle = p.color;
    g.fillRect(Math.round(p.x), Math.round(p.y), p.size, p.size);
  }
  drawLeapSign(g, now);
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
    drawGuy(parade, i, 2, !calm.matches, time + i * 40, x, 54);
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
