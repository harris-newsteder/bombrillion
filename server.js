import http from 'node:http';
import os from 'node:os';
import { readFile } from 'node:fs/promises';
import { createHash, randomInt, randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { WebSocketServer } from 'ws';
import { Game } from './game.js';
import { TPS, MAX_PLAYERS } from './public/shared.js';

const PORT = Number(process.env.PORT) || 3000;
const MAX_ROOMS = 200;
const EMPTY_ROOM_TICKS = 30 * TPS; // keep an empty room this long, for reloads
const AWAY_TICKS = 8 * TPS; // a disconnected player is out after this
const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

// ---------- static files ----------

const FILES = {
  '/': ['index.html', 'text/html'],
  '/style.css': ['style.css', 'text/css'],
  '/client.js': ['client.js', 'text/javascript'],
  '/sprites.js': ['sprites.js', 'text/javascript'],
  '/sound.js': ['sound.js', 'text/javascript'],
  '/render3d.js': ['render3d.js', 'text/javascript'],
  '/shared.js': ['shared.js', 'text/javascript'],
};

// Read once, so that pages always match the rules this server is running. BUILD tells
// a page left open from before an update that it needs to reload.
const bodies = new Map();
for (const [url, [name]] of Object.entries(FILES)) {
  bodies.set(url, await readFile(new URL(`./public/${name}`, import.meta.url)));
}
const BUILD = createHash('sha256').update(Buffer.concat([...bodies.values()])).digest('hex').slice(0, 12);
bodies.set('/', String(bodies.get('/')).replace('data-build=""', `data-build="${BUILD}"`));

const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0], file = Object.hasOwn(FILES, url) && FILES[url];
  if (!file) {
    res.writeHead(404).end('Not found');
    return;
  }
  res.writeHead(200, { 'Content-Type': `${file[1]}; charset=utf-8`, 'Cache-Control': 'no-cache' });
  res.end(bodies.get(url));
});

// ---------- rooms ----------

const rooms = new Map();
const send = (ws, msg) => {
  if (ws && ws.readyState === 1) ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg));
};

function lanAddress() {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list) if (a.family === 'IPv4' && !a.internal) return `http://${a.address}:${PORT}`;
  }
  return null;
}

class Room {
  constructor(code) {
    this.code = code;
    this.players = []; // { id, token, name, color, wins, ws, away }
    this.nextId = 1;
    this.target = 3;
    this.state = 'lobby'; // lobby, count, play, over, champion
    this.timer = 0;
    this.game = null;
    this.winner = null;
    this.solo = false;
    this.emptyFor = 0;
  }

  get online() { return this.players.filter((p) => p.ws); }
  get host() { return this.online[0]; }

  join(ws, name, token) {
    let p = this.players.find((q) => q.token === token && !q.ws);
    if (!p) {
      if (this.players.length >= MAX_PLAYERS) return null;
      const used = new Set(this.players.map((q) => q.color));
      let color = 0;
      while (used.has(color)) color++;
      p = { id: this.nextId++, token: randomUUID(), color, wins: 0 };
      this.players.push(p);
    }
    p.name = name;
    p.ws = ws;
    p.away = 0;
    if (this.game) this.game.players.get(p.id)?.queue.splice(0);
    send(ws, { t: 'joined', code: this.code, id: p.id, token: p.token, lan: lanAddress() });
    this.announce();
    if (this.game) send(ws, this.frame(true));
    return p;
  }

  leave(p) {
    p.ws = null;
    if (this.state === 'lobby') this.players = this.players.filter((q) => q !== p);
    this.announce();
  }

  announce() {
    const msg = JSON.stringify({
      t: 'room', state: this.state, target: this.target, winner: this.winner,
      host: this.host?.id ?? null, solo: this.solo,
      players: this.players.map((p) => ({
        id: p.id, name: p.name, color: p.color, wins: p.wins, online: !!p.ws,
      })),
    });
    for (const p of this.players) send(p.ws, msg);
  }

  setState(state, seconds = 0) {
    this.state = state;
    this.timer = Math.round(seconds * TPS);
  }

  startMatch() {
    this.players = this.online;
    for (const p of this.players) p.wins = 0;
    this.solo = this.players.length === 1;
    this.startRound();
  }

  startRound() {
    this.game = new Game(this.online.map((p) => p.id));
    this.winner = null;
    this.setState('count', 3);
    this.announce();
  }

  toLobby() {
    this.game = null;
    this.winner = null;
    this.players = this.online;
    this.setState('lobby');
    this.announce();
  }

  frame(full) {
    return { t: 's', st: this.state, tm: this.timer, ...this.game.snapshot(full) };
  }

  tick() {
    this.emptyFor = this.online.length ? 0 : this.emptyFor + 1;
    if (this.emptyFor > EMPTY_ROOM_TICKS) {
      rooms.delete(this.code);
      return;
    }
    if (!this.game) return;

    for (const p of this.players) {
      if (p.ws || ++p.away !== AWAY_TICKS || this.state !== 'play') continue;
      const body = this.game.players.get(p.id);
      if (body?.alive) this.game.kill(body);
    }

    this.game.step(this.state !== 'count');
    if (this.timer > 0) this.timer--;

    if (this.state === 'count' && this.timer === 0) {
      this.setState('play');
      this.announce();
    } else if (this.state === 'play' && this.game.result) {
      this.winner = this.game.result.winner;
      const champ = this.players.find((p) => p.id === this.winner);
      if (champ) champ.wins++;
      if (champ && champ.wins >= this.target) this.setState('champion', 7);
      else this.setState('over', 3);
      this.announce();
    } else if (this.state === 'over' && this.timer === 0) {
      if (this.solo || this.online.length < 2) this.toLobby();
      else this.startRound();
    } else if (this.state === 'champion' && this.timer === 0) {
      this.toLobby();
    }

    if (!this.game) return;
    const msg = JSON.stringify(this.frame(false));
    this.game.fresh = false;
    for (const p of this.players) send(p.ws, msg);
  }
}

function newCode() {
  let code;
  do {
    code = Array.from({ length: 4 }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join('');
  } while (rooms.has(code));
  return code;
}

// ---------- connections ----------

const wss = new WebSocketServer({ server, maxPayload: 1024 });

wss.on('connection', (ws) => {
  let room = null;
  let me = null;
  ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('error', () => {}); // 'close' always follows
  send(ws, { t: 'build', build: BUILD });

  ws.on('message', (data) => {
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (!m || typeof m !== 'object') return;

    if (!me) {
      if (m.t !== 'create' && m.t !== 'join') return;
      const name = String(m.name ?? '').replace(/\p{C}/gu, '').trim().slice(0, 12) || 'Monkey';
      if (m.t === 'create') {
        if (rooms.size >= MAX_ROOMS) return send(ws, { t: 'err', m: 'The server is full. Try again later.' });
        room = new Room(newCode());
        rooms.set(room.code, room);
      } else {
        room = rooms.get(String(m.code ?? '').toUpperCase());
        if (!room) return send(ws, { t: 'err', m: 'No room has that code. Check it with your friend.' });
      }
      me = room.join(ws, name, m.token);
      if (!me) send(ws, { t: 'err', m: `That room is full (${MAX_PLAYERS} players).` });
      return;
    }

    if (m.t === 'i') {
      const within = (n, most) => Number.isInteger(n) && Math.abs(n) <= most; // all in hundredths
      if (Number.isInteger(m.s) && within(m.x, 100) && within(m.y, 100) && within(m.a, 315)) {
        room.game?.input(me.id, m.s, m.x / 100, m.y / 100, m.a / 100, m.b === 1,
          Number.isFinite(m.v) ? m.v : undefined);
      }
    } else if (room.host === me && room.state === 'lobby') {
      if (m.t === 'start') room.startMatch();
      if (m.t === 'target' && [1, 3, 5].includes(m.n)) {
        room.target = m.n;
        room.announce();
      }
    }
  });

  ws.on('close', () => { if (me) room.leave(me); });
});

setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false;
    ws.ping();
  }
}, 15000);

// Timers are coarse on Windows, so measure elapsed time instead of trusting them.
let last = performance.now();
setInterval(() => {
  const now = performance.now();
  if (now - last > 500) last = now - 500; // after a long stall, skip ahead
  while (now - last >= 1000 / TPS) {
    last += 1000 / TPS;
    for (const room of rooms.values()) room.tick();
  }
}, 5);

server.on('error', (err) => {
  console.error(err.code === 'EADDRINUSE'
    ? `Port ${PORT} is already in use. Is the game already running?`
    : err.message);
  process.exit(1);
});

server.listen(PORT, () => {
  console.log('Bombrillion is running.');
  console.log(`  On this computer:  http://localhost:${PORT}`);
  const lan = lanAddress();
  if (lan) console.log(`  On your network:   ${lan}`);
});
