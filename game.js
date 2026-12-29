// One round of the game. No networking in here, so it can be tested directly.
import {
  TPS, ARENA, ROUND_TICKS, BLAST_TICKS, BLAST_RADIUS, WEAPONS, MAX_SPEED, RADIUS, BEAM_RADIUS,
  SHELL_SPEED, SHELL_RADIUS, MAX_SHELLS, lavaAt, roll, settle, bump, trigger, beamEnd, fly,
} from './public/shared.js';

const SPAWNS = [[1, 1], [13, 11], [13, 1], [1, 11], [7, 1], [7, 11], [1, 6], [13, 6]];
const WALLS = 11; // rows of tiki heads, or fewer if they don't fit
const GAP = 1.1; // left around every wall, so that a ball always fits through
const START_ITEMS = 4;
const ITEM_EVERY = 5 * TPS; // upgrades keep turning up on the sand...
const MAX_ITEMS = 5; // ...until this many are waiting
const ITEM_REACH = RADIUS + 0.35;
const MUZZLE = 0.6; // from the middle of the ball to where coconuts appear
const RELOAD = Math.round(0.3 * TPS);
const OWN_SAFE = Math.round(0.3 * TPS); // your own coconut passes you by for this long, so a wall beside you isn't instant death
const DEADLY = 5; // ticks at the start of a blast when it still hurts
const REWIND = 10; // the most ticks a shot can reach back, to hit what the shooter saw
const MAX_CREDIT = 6;
const MAX_QUEUE = 12;

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/** How far p is from the nearest point of the line from a to b. */
function offLine(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const k = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p.x - a.x - dx * k, p.y - a.y - dy * k);
}

export class Game {
  constructor(ids, rng = Math.random) {
    this.rng = rng;
    this.tick = 0;
    this.shots = []; // lasers fired this tick: { id, x, y, end, seen }
    this.nextShellId = 1;
    this.shells = []; // coconuts in flight
    this.blasts = []; // { x, y, ttl }
    this.past = []; // where everyone was in the last few ticks, newest first
    this.items = []; // { x, y, type }
    this.events = [];
    this.endTimer = -1;
    this.result = null; // { winner: id | null } once the round is decided
    this.solo = ids.length === 1;
    this.fresh = true; // the walls haven't been sent yet

    const shuffle = (list) => {
      for (let i = list.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [list[i], list[j]] = [list[j], list[i]];
      }
      return list;
    };
    const spots = shuffle(SPAWNS.slice(0, ids.length));
    // As even a split as possible, so two players always get one of each.
    const first = Math.floor(rng() * WEAPONS.length);
    const weapons = shuffle(ids.map((_, i) => WEAPONS[(first + i) % WEAPONS.length]));
    this.walls = [];
    this.placeWalls();
    this.players = new Map(ids.map((id, i) => {
      const [x, y] = spots[i];
      return [id, {
        id, x, y, vx: 0, vy: 0, aim: Math.atan2(7 - x, 6 - y), alive: true,
        weapon: weapons[i], speed: 0,
        charge: 0, cool: 0, // in ticks, for the laser
        loaded: 0, // the tick the bazooka can shoot again
        queue: [], credit: 0, ack: 0, silent: 0,
      }];
    }));
    for (let i = 0; i < START_ITEMS; i++) this.addItem();
  }

  /** Scatter the walls. The gaps between them mean nobody can be shut in anywhere. */
  placeWalls() {
    const between = (a, b) => Math.hypot(
      Math.max(0, Math.abs(a.x - b.x) - (a.w + b.w) / 2), Math.max(0, Math.abs(a.y - b.y) - (a.h + b.h) / 2));
    const starts = SPAWNS.map(([x, y]) => ({ x, y, w: 1, h: 1 }));
    const within = (low, high, size) => {
      const from = low + GAP + size / 2, to = high - GAP - size / 2;
      return Math.round((from + this.rng() * (to - from)) * 100) / 100;
    };
    for (let tries = 0; tries < 400 && this.walls.length < WALLS; tries++) {
      const long = 1 + Math.floor(this.rng() * 3), upright = this.rng() < 0.5;
      const w = upright ? 1 : long, h = upright ? long : 1;
      const wall = { x: within(ARENA.left, ARENA.right, w), y: within(ARENA.top, ARENA.bottom, h), w, h };
      if (this.walls.some((o) => between(wall, o) < GAP) || starts.some((o) => between(wall, o) < 0.5)) continue;
      this.walls.push(wall);
    }
  }

  /** Put an upgrade somewhere free that isn't right beside anyone. */
  addItem() {
    if (this.items.length >= MAX_ITEMS) return;
    const within = (low, high) => Math.round((low + 0.6 + this.rng() * (high - low - 1.2)) * 100) / 100;
    for (let tries = 0; tries < 60; tries++) {
      const item = {
        x: within(ARENA.left, ARENA.right), y: within(ARENA.top, ARENA.bottom),
        type: 'speed',
      };
      if (this.walls.some((o) => Math.abs(item.x - o.x) < o.w / 2 + 0.6 && Math.abs(item.y - o.y) < o.h / 2 + 0.6)) continue;
      if (this.items.some((o) => distance(o, item) < 1.2)) continue;
      if ([...this.players.values()].some((p) => p.alive && distance(p, item) < 2.2)) continue;
      this.items.push(item);
      return;
    }
  }

  /**
   * (x, y) is the way they're pushing, at most 1 long. Aim 0 is down the board, then anticlockwise.
   * `fire` is whether the trigger is held, and `seen` the tick they were being shown others at.
   */
  input(id, seq, x, y, aim, fire, seen = Infinity) {
    const p = this.players.get(id);
    if (!p) return;
    const far = Math.max(1, Math.hypot(x, y));
    p.queue.push({ seq, x: x / far, y: y / far, aim, fire, seen });
    if (p.queue.length > MAX_QUEUE) p.ack = p.queue.shift().seq;
  }

  /** Advance one tick. While `active` is false, players can aim but not move or shoot. */
  step(active = true) {
    this.events = [];
    if (active) this.tick++;
    for (const p of this.players.values()) this.stepPlayer(p, active);
    if (!active) return;
    this.collide();
    this.past.unshift(new Map([...this.players.values()].map((p) => [p.id, { x: p.x, y: p.y }])));
    if (this.past.length > REWIND + 1) this.past.pop();
    this.stepShots();
    this.stepShells();
    this.stepBlasts();
    if (this.result) return; // keep animating, but the outcome is settled
    this.stepLava();
    if (this.tick % ITEM_EVERY === 0 && this.tick < ROUND_TICKS) this.addItem();
    this.checkEnd();
  }

  stepPlayer(p, active) {
    // Each input is worth one tick of movement. Credit lets a laggy player
    // catch up after a gap without ever moving faster than real time overall.
    p.credit = Math.min(p.credit + 1, MAX_CREDIT);
    p.silent = p.queue.length ? 0 : p.silent + 1;
    if (p.silent > TPS / 2) p.charge = 0; // they've gone, so they aren't holding the trigger
    for (let n = 0; n < 3 && p.queue.length && p.credit >= 1; n++) {
      const { seq, x, y, aim, fire, seen } = p.queue.shift();
      p.credit--;
      p.ack = seq;
      if (!p.alive) continue;
      p.aim = aim;
      if (!active) continue;
      roll(p, { x, y }, this.walls);
      this.pickUp(p);
      if (this.result) continue;
      if (p.weapon === 'bazooka') {
        if (fire) this.shoot(p);
      } else if (trigger(p, fire)) {
        const end = beamEnd(p.x, p.y, aim, this.walls);
        this.shots.push({ id: p.id, x: p.x, y: p.y, end, seen });
        this.events.push(['fire', p.x, p.y, p.id, end.x, end.y]);
      }
    }
  }

  collide() {
    const all = [...this.players.values()].filter((p) => p.alive);
    for (let pass = 0; pass < 2; pass++) { // twice, as being kept out of a wall can push balls together
      all.forEach((a, i) => {
        for (const b of all.slice(i + 1)) {
          if (bump(a, b) > 1.5) this.events.push(['bump', (a.x + b.x) / 2, (a.y + b.y) / 2]);
        }
      });
      for (const p of all) settle(p, this.walls);
    }
  }

  /** Lasers go through monkeys, but not walls. All shots in a tick count, so two can hit each other. */
  stepShots() {
    const hit = new Set();
    for (const shot of this.shots) {
      for (const p of this.players.values()) {
        if (p.alive && p.id !== shot.id && offLine(this.whereWas(p.id, shot.seen), shot, shot.end) < RADIUS + BEAM_RADIUS) hit.add(p);
      }
    }
    this.shots = [];
    for (const p of hit) this.kill(p);
  }

  /** Others are drawn a little late, so hits are judged by where the shooter saw them. */
  whereWas(id, tick) {
    const ago = Math.max(0, Math.min(this.past.length - 1, this.tick - tick)), k = ago % 1;
    const a = this.past[Math.floor(ago)].get(id), b = this.past[Math.ceil(ago)].get(id);
    return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
  }

  shoot(p) {
    if (this.tick < p.loaded || this.shells.filter((s) => s.owner === p.id).length >= MAX_SHELLS) return;
    p.loaded = this.tick + RELOAD;
    const s = {
      id: this.nextShellId++, owner: p.id, age: 0, bounced: 0,
      x: p.x, y: p.y, vx: Math.sin(p.aim) * SHELL_SPEED, vy: Math.cos(p.aim) * SHELL_SPEED,
    };
    this.events.push(['shoot', p.x + Math.sin(p.aim) * MUZZLE, p.y + Math.cos(p.aim) * MUZZLE, p.id]);
    s.spent = fly(s, MUZZLE / SHELL_SPEED, this.walls) === 'burst'; // fired right into a corner
    this.shells.push(s);
  }

  stepShells() {
    const hits = [];
    for (const s of this.shells) {
      s.age++;
      const did = s.spent ? 'burst' : fly(s, 1 / TPS, this.walls);
      if (did === 'bounce') this.events.push(['bounce', s.x, s.y]);
      if (did === 'burst') hits.push(s);
    }
    for (const s of this.shells) {
      const struck = [...this.players.values()].some((p) => p.alive
        && (p.id !== s.owner || (s.bounced && s.age > OWN_SAFE)) // your own can only hit you on its way back
        && distance(p, s) < RADIUS + SHELL_RADIUS);
      // Two meeting in the air count as an impact too.
      const met = this.shells.some((q) => q !== s && distance(q, s) < SHELL_RADIUS * 2);
      if (struck || met) hits.push(s);
    }
    const gone = new Set();
    while (hits.length) {
      const s = hits.pop();
      if (gone.has(s)) continue;
      gone.add(s);
      this.blasts.push({ x: s.x, y: s.y, ttl: BLAST_TICKS });
      this.events.push(['boom', s.x, s.y]);
      for (const q of this.shells) if (distance(q, s) < BLAST_RADIUS) hits.push(q); // sets those off as well
      this.items = this.items.filter((o) => distance(o, s) >= BLAST_RADIUS);
    }
    this.shells = this.shells.filter((s) => !gone.has(s));
  }

  stepBlasts() {
    for (const b of this.blasts) {
      const hurts = b.ttl > BLAST_TICKS - DEADLY;
      b.ttl--;
      if (!hurts || this.result) continue;
      for (const p of this.players.values()) if (p.alive && distance(p, b) < BLAST_RADIUS) this.kill(p);
    }
    this.blasts = this.blasts.filter((b) => b.ttl > 0);
  }

  stepLava() {
    if (this.tick === ROUND_TICKS) this.events.push(['volcano', 7, 6]);
    const deep = lavaAt(this.tick);
    if (!deep) return;
    const under = ({ x, y }) => x < ARENA.left + deep || x > ARENA.right - deep
      || y < ARENA.top + deep || y > ARENA.bottom - deep;
    this.items = this.items.filter((o) => !under(o));
    for (const p of this.players.values()) if (p.alive && under(p)) this.kill(p);
  }

  pickUp(p) {
    this.items = this.items.filter((item) => {
      if (distance(item, p) > ITEM_REACH) return true;
      p.speed = Math.min(p.speed + 1, MAX_SPEED);
      this.events.push(['pickup', item.x, item.y]);
      return false;
    });
  }

  kill(p) {
    p.alive = false;
    this.events.push(['die', p.x, p.y, p.id]);
  }

  checkEnd() {
    const alive = [...this.players.values()].filter((p) => p.alive);
    if (this.endTimer < 0) {
      // A short pause lets the last two take each other out for a draw.
      if (alive.length <= (this.solo ? 0 : 1)) this.endTimer = TPS;
    } else if (--this.endTimer <= 0) {
      this.result = { winner: alive.length ? alive[0].id : null };
    }
  }

  snapshot(full = false) {
    const r3 = (n) => Math.round(n * 1000) / 1000;
    const s = {
      k: this.tick,
      p: [...this.players.values()].map((p) => [
        p.id, p.x, p.y, p.vx, p.vy, r3(p.aim), p.alive ? 1 : 0, p.speed, WEAPONS.indexOf(p.weapon), p.charge, p.cool, p.ack]),
      c: this.shells.map((s) => [s.id, r3(s.x), r3(s.y), r3(s.vx), r3(s.vy), s.bounced, s.age, s.owner]),
      b: this.blasts.map((b) => [r3(b.x), r3(b.y), b.ttl]),
      i: this.items.map((o) => [o.x, o.y, o.type]),
      e: this.events.map(([type, ...numbers]) => [type, ...numbers.map(r3)]),
    };
    if (full || this.fresh) s.w = this.walls;
    return s;
  }
}
