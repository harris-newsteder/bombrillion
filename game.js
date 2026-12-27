// One round of the game. No networking in here, so it can be tested directly.
import {
  W, H, TPS, EMPTY, WALL, CRATE, FUSE, FIRE_TICKS, ROUND_TICKS, BREACH_EVERY,
  MAX_ROCKETS, MAX_RANGE, MAX_SPEED, DX, DY, HOP_TICKS, HOP_REST, HOP_RISE, hopHeight, SPIRAL, idx, advance,
} from './public/shared.js';

const SPAWNS = [[1, 1], [13, 11], [13, 1], [1, 11], [7, 1], [7, 11], [1, 7], [13, 5]];
const CRATE_CHANCE = 0.6;
const ITEM_CHANCE = 0.35;
const ITEM_BAG = ['rocket', 'rocket', 'rocket', 'range', 'range', 'range', 'speed', 'speed', 'kick'];
const SLIDE = 8 / TPS;
const THROW = 3; // tiles a thrown bomb flies, or further if that spot is taken
const STUN = TPS; // after being hit by a thrown bomb
const STUN_GRACE = 2.5 * TPS; // from one hit until the next can stun the same player

const SCREECH_RANGE = 2.5; // a ghost's, in tiles
const SCREECH_REST = 10 * TPS;
const DARK = 4 * TPS; // how long a screech puts a player's light out

const GORILLA_AT = 15 * TPS; // when it's let loose
const GORILLA_WALK = 2.5 / TPS; // slower than any player...
const GORILLA_CHASE = 3.5 / TPS; // ...even when it can see one
const GORILLA_STUN = 4 * TPS; // from a blast
const GORILLA_BONK = 2 * TPS; // stunned by a thrown bomb
const GORILLA_LOST = Math.round(0.9 * TPS); // confused by a player leaping over it
const GORILLA_SMASH = Math.round(0.8 * TPS); // to break a crate in its way
const GORILLA_SIGHT = 6; // tiles, in a straight line
// How loud things are. It goes to whatever seems loudest from where it is.
const LOUD = { step: 1.4, plant: 4, hop: 6, throw: 6, screech: 10, boom: 14 };
const TOO_QUIET = 0.6;

const MAX_CREDIT = 6;
const MAX_QUEUE = 12;

export class Game {
  constructor(ids, rng = Math.random) {
    this.rng = rng;
    this.tick = 0;
    this.nextRocketId = 1;
    this.rockets = [];
    this.flying = []; // thrown rockets in the air: they block nothing and can't go off
    this.fires = new Map(); // tile -> { ttl, kind, drop }
    this.items = new Map(); // tile -> type
    this.events = [];
    this.breach = 0;
    this.gorilla = null;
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
      speed: 0, rockets: 2, range: 2, kick: false, hop: 0, leap: 0,
      stun: 0, stunnable: 0, darkUntil: 0, screechAt: 0, // the last three are ticks
      queue: [], credit: 0, ack: 0,
    }]));
  }

  input(id, seq, dir, fire, toss = false, hop = false, face = 0) {
    const p = this.players.get(id);
    if (!p) return;
    p.queue.push({ seq, dir, fire, toss, hop, face });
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
    this.stepFlying();
    this.burnDown();
    this.explode();
    if (this.result) return; // keep animating, but the outcome is settled

    this.stepBreach();
    this.stepGorilla();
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
      const { seq, dir, fire, toss, hop, face } = p.queue.shift();
      p.credit--;
      p.ack = seq;
      p.moving = false;
      if (!active) continue;
      advance(p, { d: dir, j: hop, f: face }, this.solid);
      if (!p.alive) {
        if (fire && !this.result) this.screech(p);
        continue;
      }
      if (p.hop === HOP_TICKS + HOP_REST) {
        this.events.push(['hop', p.x, p.y, p.id]);
        this.noise(p.x, p.y, LOUD.hop);
      }
      if (p.moving) this.noise(p.x, p.y, LOUD.step);
      if (p.moving && p.kick) this.tryKick(p, dir);
      this.pickUp(p);
      if (p.leap) continue; // may be over a crate, so nothing can be put down
      if (this.grid[idx(Math.round(p.x), Math.round(p.y))] === WALL) this.kill(p); // came down on a boulder
      if (p.stun || !p.alive) continue;
      if (fire && !this.result) this.plant(p);
      if (toss && !this.result) this.throwRocket(p);
    }
  }

  plant(p) {
    const x = Math.round(p.x), y = Math.round(p.y);
    if (this.rocketAt(x, y) || this.fires.has(idx(x, y))) return;
    const mine = (r) => r.owner === p.id;
    if (this.rockets.filter(mine).length + this.flying.filter(mine).length >= p.rockets) return;
    this.rockets.push({ id: this.nextRocketId++, x, y, dir: 0, fuse: FUSE, owner: p.id, range: p.range });
    this.events.push(['plant', x, y]);
    this.noise(x, y, LOUD.plant);
  }

  /** Throw the rocket under the player, or else the one just ahead of them. */
  throwRocket(p) {
    const x = Math.round(p.x), y = Math.round(p.y);
    const r = this.rocketAt(x, y) ?? this.rocketAt(x + DX[p.dir], y + DY[p.dir]);
    if (!r || !this.launch(r, p.dir, THROW)) return;
    this.rockets = this.rockets.filter((q) => q !== r);
    r.thrower = p.id;
    r.spent = false; // once it has hit someone, it can't hit anyone else
    this.flying.push(r);
    this.events.push(['throw', r.x, r.y, p.id]);
    this.noise(r.x, r.y, LOUD.throw);
  }

  /** Aim a rocket at the first free tile from `first` onwards, or else a nearer one. */
  launch(r, dir, first) {
    const x = Math.round(r.x), y = Math.round(r.y);
    const at = (n) => [x + DX[dir] * n, y + DY[dir] * n];
    const inside = ([a, b]) => a > 0 && b > 0 && a < W - 1 && b < H - 1;
    let dist = first;
    while (inside(at(dist)) && this.solid(...at(dist))) dist++;
    if (!inside(at(dist))) {
      dist = first - 1;
      while (dist > 0 && (!inside(at(dist)) || this.solid(...at(dist)))) dist--;
      if (!dist) return false;
    }
    Object.assign(r, { x, y, dir: 0, flight: { x, y, dir, dist, t: 0, ticks: 6 + dist * 2 } });
    return true;
  }

  stepFlying() {
    for (const r of [...this.flying]) {
      const f = r.flight;
      const k = ++f.t / f.ticks;
      r.x = f.x + DX[f.dir] * f.dist * k;
      r.y = f.y + DY[f.dir] * f.dist * k;
      if (!r.spent && this.strike(r)) continue;
      if (k < 1) continue;
      // Something may have filled the spot meanwhile, so bounce on, or else back.
      if (this.solid(r.x, r.y)) {
        const back = ((f.dir + 1) % 4) + 1;
        if (this.launch(r, f.dir, 1) || this.launch(r, back, 1)) continue;
      } else {
        delete r.flight;
        this.rockets.push(r);
        this.events.push(['land', r.x, r.y]);
      }
      this.flying = this.flying.filter((q) => q !== r);
    }
  }

  /** Has a thrown rocket hit someone? If so, stun them, and bounce it back a tile. */
  strike(r) {
    const near = (o, reach) => Math.hypot(o.x - r.x, o.y - r.y) < reach;
    const height = this.flightHeight(r);
    const p = [...this.players.values()].find((q) => q.alive && q.id !== r.thrower && near(q, 0.6)
      && Math.abs(height - hopHeight(q.hop) * HOP_RISE) < 0.9);
    const beast = this.gorilla && near(this.gorilla, 0.8);
    if (!p && !beast) return false;
    r.spent = true;
    if (p && this.tick >= p.stunnable) {
      p.stun = STUN;
      p.stunnable = this.tick + STUN_GRACE;
    }
    if (beast) this.gorilla.stun = Math.max(this.gorilla.stun, GORILLA_BONK);
    this.events.push(['bonk', r.x, r.y, p?.id ?? 0]);
    const { dir } = r.flight, back = ((dir + 1) % 4) + 1;
    // Off a player it comes back a tile. Off the Gorilla it goes past, not back at the thrower.
    const first = beast ? dir : back, second = beast ? back : dir;
    return this.launch(r, first, 1) || this.launch(r, second, 1);
  }

  flightHeight({ flight: { t, ticks, dist } }) {
    const k = t / ticks;
    return (3 + dist * 0.4) * k * (1 - k);
  }

  /** A ghost puts out the lights of everyone close by. The Gorilla hears it too. */
  screech(p) {
    if (this.tick < p.screechAt) return;
    p.screechAt = this.tick + SCREECH_REST;
    this.events.push(['screech', p.x, p.y, p.id]);
    this.noise(p.x, p.y, LOUD.screech);
    for (const q of this.players.values()) {
      if (q.alive && Math.hypot(q.x - p.x, q.y - p.y) <= SCREECH_RANGE) q.darkUntil = this.tick + DARK;
    }
  }

  // ---------- the Gorilla ----------

  /** It heads for the loudest thing it has heard lately, not for whoever made the noise. */
  noise(x, y, loud) {
    const a = this.gorilla;
    if (!a) return;
    const seems = loud / (1 + Math.hypot(x - a.x, y - a.y) / 6);
    if (seems < TOO_QUIET || seems < a.heard) return;
    a.heard = seems;
    a.goal = [Math.round(x), Math.round(y)];
  }

  releaseGorilla() {
    const alive = [...this.players.values()].filter((p) => p.alive);
    let best = null, most = -1;
    for (let y = 1; y < H - 1; y++) {
      for (let x = 1; x < W - 1; x++) {
        if (this.solid(x, y)) continue;
        const far = Math.min(...alive.map((p) => Math.hypot(p.x - x, p.y - y)));
        if (far > most) { most = far; best = [x, y]; }
      }
    }
    if (!best) return;
    this.gorilla = { x: best[0], y: best[1], dir: 3, next: null, goal: null, heard: 0, stun: TPS, smash: 0 };
    this.events.push(['gorilla', ...best]);
  }

  stepGorilla() {
    if (this.tick === GORILLA_AT) this.releaseGorilla();
    const a = this.gorilla;
    if (!a) return;
    const x = Math.round(a.x), y = Math.round(a.y);
    if (this.grid[idx(x, y)] === WALL) { // a boulder landed on it
      this.gorilla = null;
      this.events.push(['squash', x, y]);
      return;
    }
    if (this.fires.has(idx(x, y)) && a.stun <= GORILLA_BONK) {
      a.stun = GORILLA_STUN;
      this.events.push(['roar', a.x, a.y]);
    }
    if (a.stun) {
      a.stun--;
      return;
    }
    a.heard *= 0.985; // memories fade, so quieter things get its attention again

    const prey = this.gorillaSees(x, y);
    if (prey) {
      a.goal = [Math.round(prey.x), Math.round(prey.y)];
      a.heard = LOUD.boom;
    }
    if (!a.next) this.gorillaTurn(a);
    if (a.next) {
      const [nx, ny] = a.next, speed = prey ? GORILLA_CHASE : GORILLA_WALK;
      const left = Math.abs(nx - a.x) + Math.abs(ny - a.y);
      if (left > speed) {
        a.x += Math.sign(nx - a.x) * speed;
        a.y += Math.sign(ny - a.y) * speed;
      } else {
        [a.x, a.y] = a.next;
        a.next = null;
        this.events.push(['stomp', a.x, a.y]);
      }
    }
    for (const p of this.players.values()) {
      if (!p.alive || Math.hypot(p.x - a.x, p.y - a.y) >= 0.6) continue;
      if (!p.leap) this.kill(p);
      else if (!a.stun) {
        a.stun = GORILLA_LOST;
        this.events.push(['dodge', p.x, p.y, p.id]);
      }
    }
  }

  /** The nearest player in a clear straight line from the Gorilla. */
  gorillaSees(x, y) {
    let prey = null, nearest = GORILLA_SIGHT + 1;
    for (const p of this.players.values()) {
      const px = Math.round(p.x), py = Math.round(p.y);
      const far = Math.abs(px - x) + Math.abs(py - y);
      if (!p.alive || p.leap || far >= nearest || (px !== x && py !== y)) continue;
      const sx = Math.sign(px - x), sy = Math.sign(py - y);
      let clear = true;
      for (let n = 1; n < far; n++) if (this.solid(x + sx * n, y + sy * n)) clear = false;
      if (clear) { prey = p; nearest = far; }
    }
    return prey;
  }

  /** At the middle of a tile: pick the next one, and break any crate that's in it. */
  gorillaTurn(a) {
    if (a.goal && a.goal[0] === a.x && a.goal[1] === a.y) {
      a.goal = null;
      a.heard = 0;
    }
    if (!a.goal) { // nothing to follow, so wander
      const x = 1 + Math.floor(this.rng() * (W - 2)), y = 1 + Math.floor(this.rng() * (H - 2));
      if (this.grid[idx(x, y)] === EMPTY) a.goal = [x, y];
      return;
    }
    const next = this.gorillaRoute(a);
    if (!next) {
      a.goal = null;
      a.heard = 0;
      return;
    }
    const [x, y] = next, i = idx(x, y);
    a.dir = [1, 2, 3, 4].find((d) => DX[d] === x - a.x && DY[d] === y - a.y);
    if (this.grid[i] === CRATE) {
      if (++a.smash < GORILLA_SMASH) return;
      this.grid[i] = EMPTY;
      this.gridChanged = true;
      this.events.push(['smash', x, y], ['crate', x, y]);
      if (this.rng() < ITEM_CHANCE) this.items.set(i, ITEM_BAG[Math.floor(this.rng() * ITEM_BAG.length)]);
    }
    a.smash = 0;
    if (!this.rocketAt(x, y)) a.next = next; // a bomb in the way holds it up
  }

  /** First step of the cheapest way to its goal. Crates and bombs count as detours. */
  gorillaRoute(a) {
    const from = idx(a.x, a.y), to = idx(...a.goal);
    const cost = new Map([[from, 0]]), came = new Map(), open = [from];
    while (open.length) {
      open.sort((p, q) => cost.get(q) - cost.get(p));
      const i = open.pop();
      if (i === to) break;
      for (let d = 1; d <= 4; d++) {
        const x = (i % W) + DX[d], y = Math.floor(i / W) + DY[d], j = idx(x, y);
        if (this.grid[j] === WALL) continue;
        const c = cost.get(i) + (this.grid[j] === CRATE ? 4 : 1) + (this.rocketAt(x, y) ? 8 : 0);
        if (c >= (cost.get(j) ?? Infinity)) continue;
        cost.set(j, c);
        came.set(j, i);
        if (!open.includes(j)) open.push(j);
      }
    }
    if (!came.has(to)) return null;
    let i = to;
    while (came.get(i) !== from) i = came.get(i);
    return [i % W, Math.floor(i / W)];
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
      this.noise(cx, cy, LOUD.boom);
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
        p.speed, p.rockets, p.range, p.kick ? 1 : 0, p.ack, p.hop,
        p.stun, Math.max(0, p.darkUntil - this.tick), Math.max(0, p.screechAt - this.tick), p.leap]),
      go: this.gorilla && [r2(this.gorilla.x), r2(this.gorilla.y), this.gorilla.dir, this.gorilla.stun, this.gorilla.smash ? 1 : 0],
      r: this.rockets.map((r) => [r.id, r2(r.x), r2(r.y), r.fuse, r.owner]),
      air: this.flying.map((r) => [r.id, r2(r.x), r2(r.y), r.fuse, r.owner, r2(this.flightHeight(r))]),
      f: [...this.fires].map(([i, f]) => [i, f.ttl, f.kind]),
      i: [...this.items],
      br: this.breach,
      e: this.events,
    };
    if (full || this.gridChanged) s.g = this.grid.join('');
    return s;
  }
}
