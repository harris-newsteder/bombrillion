// One round of the game. No networking in here, so it can be tested directly.
import {
  W, H, TPS, EMPTY, WALL, CRATE, FUSE, FIRE_TICKS, ROUND_TICKS, BREACH_EVERY,
  MAX_ROCKETS, MAX_RANGE, MAX_SPEED, DX, DY, SPIRAL, idx, stepSize, move,
} from './public/shared.js';

const SPAWNS = [[1, 1], [13, 11], [13, 1], [1, 11], [7, 1], [7, 11], [1, 7], [13, 5]];
const CRATE_CHANCE = 0.8;
const ITEM_CHANCE = 0.35;
const ITEM_BAG = ['rocket', 'rocket', 'rocket', 'range', 'range', 'range', 'speed', 'speed', 'kick'];
const SLIDE = 8 / TPS;
const MAX_CREDIT = 6;
const MAX_QUEUE = 12;

export class Game {
  constructor(ids, rng = Math.random) {
    this.rng = rng;
    this.tick = 0;
    this.nextRocketId = 1;
    this.rockets = [];
    this.fires = new Map(); // tile -> { ttl, kind, drop }
    this.items = new Map(); // tile -> type
    this.events = [];
    this.breach = 0;
    this.endTimer = -1;
    this.result = null; // { winner: id | null } once the round is decided
    this.solo = ids.length === 1;
    this.gridChanged = true;

    const spots = SPAWNS.slice(0, ids.length);
    for (let i = spots.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [spots[i], spots[j]] = [spots[j], spots[i]];
    }

    this.grid = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const edge = x === 0 || y === 0 || x === W - 1 || y === H - 1;
        if (edge || (x % 2 === 0 && y % 2 === 0)) this.grid[idx(x, y)] = WALL;
        else if (spots.some(([a, b]) => Math.abs(a - x) + Math.abs(b - y) <= 1)) continue;
        else if (rng() < CRATE_CHANCE) this.grid[idx(x, y)] = CRATE;
      }
    }

    this.players = new Map(ids.map((id, i) => [id, {
      id, x: spots[i][0], y: spots[i][1], dir: 3, moving: false, alive: true,
      speed: 0, rockets: 1, range: 2, kick: false,
      queue: [], credit: 0, ack: 0,
    }]));
  }

  input(id, seq, dir, fire) {
    const p = this.players.get(id);
    if (!p) return;
    p.queue.push({ seq, dir, fire });
    if (p.queue.length > MAX_QUEUE) p.ack = p.queue.shift().seq;
  }

  rocketAt(x, y) {
    return this.rockets.find((r) => Math.round(r.x) === x && Math.round(r.y) === y);
  }

  solid = (x, y) => this.grid[idx(x, y)] !== EMPTY || !!this.rocketAt(x, y);

  /** Advance one tick. While `active` is false, players only have inputs acknowledged. */
  step(active = true) {
    this.events = [];
    for (const p of this.players.values()) this.stepPlayer(p, active);
    if (!active) return;
    this.tick++;
    for (const r of this.rockets) this.stepRocket(r);
    this.burnDown();
    this.explode();
    if (this.result) return; // keep animating, but the outcome is settled

    this.stepBreach();
    for (const p of this.players.values()) {
      if (p.alive && this.fires.has(idx(Math.round(p.x), Math.round(p.y)))) this.kill(p);
    }
    this.checkEnd();
  }

  stepPlayer(p, active) {
    // Each input is worth one tick of movement. Credit lets a laggy player
    // catch up after a gap without ever moving faster than real time overall.
    p.credit = Math.min(p.credit + 1, MAX_CREDIT);
    for (let n = 0; n < 3 && p.queue.length && p.credit >= 1; n++) {
      const { seq, dir, fire } = p.queue.shift();
      p.credit--;
      p.ack = seq;
      p.moving = false;
      if (!active || !p.alive) continue;
      if (dir) {
        p.dir = dir;
        p.moving = true;
        move(p, dir, stepSize(p.speed), this.solid);
        if (p.kick) this.tryKick(p, dir);
      }
      this.pickUp(p);
      if (fire && !this.result) this.plant(p);
    }
  }

  plant(p) {
    const x = Math.round(p.x), y = Math.round(p.y);
    if (this.rocketAt(x, y) || this.fires.has(idx(x, y))) return;
    if (this.rockets.filter((r) => r.owner === p.id).length >= p.rockets) return;
    this.rockets.push({ id: this.nextRocketId++, x, y, dir: 0, fuse: FUSE, owner: p.id, range: p.range });
    this.events.push(['plant', x, y]);
  }

  tryKick(p, dir) {
    const x = Math.round(p.x), y = Math.round(p.y);
    if ((p.x - x) * DX[dir] + (p.y - y) * DY[dir] < 0) return; // not touching yet
    if (DX[dir] ? p.y !== y : p.x !== x) return;
    const r = this.rocketAt(x + DX[dir], y + DY[dir]);
    if (!r || r.dir || this.slideBlocked(r, dir)) return;
    r.dir = dir;
    this.events.push(['kick', r.x, r.y]);
  }

  slideBlocked(r, dir) {
    const x = Math.round(r.x) + DX[dir], y = Math.round(r.y) + DY[dir];
    if (this.solid(x, y)) return true;
    for (const p of this.players.values()) {
      if (p.alive && Math.round(p.x) === x && Math.round(p.y) === y) return true;
    }
    return false;
  }

  stepRocket(r) {
    r.fuse--;
    if (!r.dir) return;
    const axis = DX[r.dir] ? 'x' : 'y';
    const s = DX[r.dir] || DY[r.dir];
    const cell = Math.round(r[axis]);
    const past = (r[axis] - cell) * s;
    if (this.slideBlocked(r, r.dir) && past + SLIDE >= 0) {
      r[axis] = cell;
      r.dir = 0;
    } else {
      r[axis] += s * SLIDE;
    }
  }

  pickUp(p) {
    const i = idx(Math.round(p.x), Math.round(p.y));
    const type = this.items.get(i);
    if (!type) return;
    this.items.delete(i);
    if (type === 'rocket') p.rockets = Math.min(p.rockets + 1, MAX_ROCKETS);
    if (type === 'range') p.range = Math.min(p.range + 1, MAX_RANGE);
    if (type === 'speed') p.speed = Math.min(p.speed + 1, MAX_SPEED);
    if (type === 'kick') p.kick = true;
    this.events.push(['pickup', Math.round(p.x), Math.round(p.y)]);
  }

  burnDown() {
    for (const [i, f] of this.fires) {
      if (--f.ttl > 0) continue;
      this.fires.delete(i);
      if (f.drop && this.grid[i] === EMPTY) this.items.set(i, f.drop);
    }
  }

  // kind: 0 centre, 1 horizontal arm, 2 vertical arm
  ignite(i, kind) {
    const f = this.fires.get(i);
    if (!f) this.fires.set(i, { ttl: FIRE_TICKS, kind, drop: null });
    else {
      f.ttl = FIRE_TICKS;
      if (f.kind !== kind) f.kind = 0;
    }
  }

  explode() {
    const queue = this.rockets.filter(
      (r) => r.fuse <= 0 || this.fires.has(idx(Math.round(r.x), Math.round(r.y))));
    if (!queue.length) return;
    // Crates and items are removed only after every blast in the chain has been
    // traced, so the result doesn't depend on which rocket went first.
    const crates = new Set(), items = new Set(), gone = new Set();
    while (queue.length) {
      const r = queue.pop();
      if (gone.has(r)) continue;
      gone.add(r);
      const cx = Math.round(r.x), cy = Math.round(r.y);
      this.ignite(idx(cx, cy), 0);
      this.events.push(['boom', cx, cy]);
      for (let d = 1; d <= 4; d++) {
        for (let n = 1; n <= r.range; n++) {
          const x = cx + DX[d] * n, y = cy + DY[d] * n, i = idx(x, y);
          if (this.grid[i] === WALL) break;
          this.ignite(i, DX[d] ? 1 : 2);
          if (this.grid[i] === CRATE) { crates.add(i); break; }
          if (this.items.has(i)) { items.add(i); break; }
          const other = this.rocketAt(x, y);
          if (other) { queue.push(other); break; }
        }
      }
    }
    this.rockets = this.rockets.filter((r) => !gone.has(r));
    for (const i of items) this.items.delete(i);
    for (const i of crates) {
      this.grid[i] = EMPTY;
      this.gridChanged = true;
      this.events.push(['crate', i % W, Math.floor(i / W)]);
      if (this.rng() < ITEM_CHANCE) {
        this.fires.get(i).drop = ITEM_BAG[Math.floor(this.rng() * ITEM_BAG.length)];
      }
    }
  }

  stepBreach() {
    const t = this.tick - ROUND_TICKS;
    if (t < 0 || t % BREACH_EVERY || this.breach >= SPIRAL.length) return;
    const [x, y] = SPIRAL[this.breach++];
    const i = idx(x, y);
    this.grid[i] = WALL;
    this.gridChanged = true;
    this.items.delete(i);
    this.fires.delete(i);
    this.rockets = this.rockets.filter((r) => Math.round(r.x) !== x || Math.round(r.y) !== y);
    this.events.push(['slam', x, y]);
    for (const p of this.players.values()) {
      if (p.alive && Math.round(p.x) === x && Math.round(p.y) === y) this.kill(p);
    }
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
    const r2 = (n) => Math.round(n * 1000) / 1000;
    const s = {
      k: this.tick,
      p: [...this.players.values()].map((p) => [
        p.id, p.x, p.y, p.dir, p.moving ? 1 : 0, p.alive ? 1 : 0,
        p.speed, p.rockets, p.range, p.kick ? 1 : 0, p.ack]),
      r: this.rockets.map((r) => [r.id, r2(r.x), r2(r.y), r.fuse, r.owner]),
      f: [...this.fires].map(([i, f]) => [i, f.ttl, f.kind]),
      i: [...this.items],
      br: this.breach,
      e: this.events,
    };
    if (full || this.gridChanged) s.g = this.grid.join('');
    return s;
  }
}
