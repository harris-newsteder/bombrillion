import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../game.js';
import {
  W, H, TPS, EMPTY, WALL, CRATE, FUSE, ROUND_TICKS, SPIRAL, idx, move, stepSize, HOP_TICKS, HOP_REST, hopHeight,
} from '../public/shared.js';

/** A round with no crates and players placed where the test wants them. */
function arena(...spots) {
  const g = new Game(spots.map((_, i) => i + 1), () => 0.99);
  for (let i = 0; i < g.grid.length; i++) if (g.grid[i] === CRATE) g.grid[i] = EMPTY;
  spots.forEach(([x, y], i) => Object.assign(g.players.get(i + 1), { x, y }));
  return g;
}
const run = (g, n) => { for (let i = 0; i < n; i++) g.step(); };
let seq = 0;
const press = (g, id, dir, fire = false) => { g.input(id, ++seq, dir, fire); g.step(); };

test('players never enter solid tiles, whatever they press', () => {
  for (let seed = 1; seed <= 20; seed++) {
    let s = seed;
    const rng = () => (s = (s * 16807) % 2147483647) / 2147483647;
    const g = new Game([1], rng);
    const p = g.players.get(1);
    p.speed = seed % 6;
    let dir = 1;
    for (let i = 0; i < 3000; i++) {
      if (rng() < 0.15) dir = Math.floor(rng() * 5);
      move(p, dir, stepSize(p.speed), g.solid);
      assert.ok(Number.isInteger(p.x) || Number.isInteger(p.y), 'stays centred on one axis');
      for (const x of [Math.floor(p.x), Math.ceil(p.x)]) {
        for (const y of [Math.floor(p.y), Math.ceil(p.y)]) assert.equal(g.grid[idx(x, y)], EMPTY);
      }
    }
  }
});

test('turning slightly off-centre slides into the open lane', () => {
  const g = arena([1.3, 1]);
  for (let i = 0; i < 12; i++) press(g, 1, 3);
  const p = g.players.get(1);
  assert.equal(p.x, 1);
  assert.ok(p.y > 1.5);
});

test('every spawn point can hide from its first rocket', () => {
  const g = new Game([1, 2, 3, 4, 5, 6, 7, 8], () => 0.5); // 0.5 < 0.8, so crates everywhere
  for (const p of g.players.values()) {
    const { x, y } = p;
    const open = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([a, b]) => !g.grid[idx(x + a, y + b)]);
    assert.ok(open.some(([a]) => a) && open.some(([, b]) => b), `spawn ${x},${y} has an L shape`);
  }
});

test('a rocket blasts its range, stops at walls and kills', () => {
  const g = arena([1, 1], [3, 1], [13, 11]);
  press(g, 1, 0, true);
  assert.equal(g.rockets.length, 1);
  Object.assign(g.players.get(1), { x: 13, y: 1 });
  run(g, FUSE);
  assert.ok(g.fires.has(idx(3, 1)));
  assert.ok(!g.fires.has(idx(4, 1)));
  assert.ok(!g.fires.has(idx(0, 1)));
  assert.equal(g.players.get(2).alive, false);
  assert.equal(g.players.get(3).alive, true);
});

test('a crate stops the blast, breaks, and its item survives that blast', () => {
  const g = arena([1, 1], [13, 11]);
  g.grid[idx(2, 1)] = CRATE;
  g.grid[idx(3, 1)] = CRATE;
  g.rng = () => 0;
  press(g, 1, 0, true);
  Object.assign(g.players.get(1), { x: 13, y: 1 });
  run(g, FUSE + TPS);
  assert.equal(g.grid[idx(2, 1)], EMPTY);
  assert.equal(g.grid[idx(3, 1)], CRATE);
  assert.equal(g.items.get(idx(2, 1)), 'rocket');
});

test('rockets set each other off', () => {
  const g = arena([1, 1], [3, 1], [13, 11]);
  press(g, 1, 0, true);
  run(g, 30);
  press(g, 2, 0, true);
  for (const id of [1, 2]) Object.assign(g.players.get(id), { x: 13, y: 1 });
  run(g, FUSE - 31);
  assert.equal(g.rockets.length, 0);
  assert.ok(g.fires.has(idx(5, 1)));
});

test('a player holds only as many rockets as they own', () => {
  const g = arena([1, 1], [13, 11]);
  g.players.get(1).rockets = 1;
  press(g, 1, 0, true);
  for (let i = 0; i < 15; i++) press(g, 1, 2, true);
  assert.equal(g.rockets.length, 1);
});

test('kicked rockets slide until something stops them', () => {
  const g = arena([1, 1], [13, 11]);
  g.players.get(1).kick = true;
  g.rockets.push({ id: 99, x: 2, y: 1, dir: 0, fuse: 999, owner: 2, range: 2 });
  press(g, 1, 2);
  run(g, 60);
  assert.equal(g.rockets[0].x, 13);
  assert.equal(g.rockets[0].dir, 0);
});

const toss = (g, id, dir = 0) => { g.input(id, ++seq, dir, false, true); g.step(); };

test('a thrown bomb clears walls, lands three tiles on, and waits to go off', () => {
  const g = arena([1, 1], [13, 11]);
  g.grid[idx(2, 1)] = WALL;
  Object.assign(g.players.get(1), { dir: 2, rockets: 1 });
  press(g, 1, 0, true);
  toss(g, 1);
  assert.equal(g.rockets.length, 0);
  assert.equal(g.flying.length, 1);
  const { fuse } = g.flying[0];
  press(g, 1, 0, true); // still counts towards the limit
  assert.equal(g.rockets.length, 0);
  assert.equal(g.flying[0].fuse, fuse);
  run(g, 15);
  assert.equal(g.flying.length, 0);
  assert.deepEqual([g.rockets[0].x, g.rockets[0].y], [4, 1]);
  run(g, FUSE);
  assert.equal(g.rockets.length, 0);
});

test('a thrown bomb never lands in something solid or outside the arena', () => {
  const taken = arena([1, 1], [13, 11]);
  taken.players.get(1).dir = 2;
  press(taken, 1, 0, true);
  taken.grid[idx(4, 1)] = CRATE;
  toss(taken, 1);
  taken.grid[idx(5, 1)] = CRATE; // appears while the bomb is in the air
  run(taken, 40);
  assert.equal(taken.rockets[0].x, 6);

  const edge = arena([12, 1], [1, 11]);
  edge.players.get(1).dir = 2;
  press(edge, 1, 0, true);
  toss(edge, 1);
  run(edge, 20);
  assert.equal(edge.rockets[0].x, 13);

  const stuck = arena([13, 1], [1, 11]);
  stuck.players.get(1).dir = 2;
  press(stuck, 1, 0, true);
  toss(stuck, 1);
  assert.equal(stuck.flying.length, 0);
  assert.equal(stuck.rockets.length, 1);
});

test('a hop stays on the spot, needs a rest, and shows in the snapshot', () => {
  const g = arena([1, 1], [13, 11]);
  const p = g.players.get(1);
  const hold = () => { g.input(1, ++seq, 2, false, false, false); g.step(); };
  g.input(1, ++seq, 0, false, false, true);
  g.step();
  assert.ok(g.events.some(([type]) => type === 'hop'));
  let top = 0;
  for (let i = 1; i < HOP_TICKS; i++) { hold(); top = Math.max(top, hopHeight(p.hop)); }
  assert.equal(p.x, 1);
  assert.ok(top > 0.95);
  assert.equal(g.snapshot().p[0][11], p.hop);
  for (let i = 0; i < HOP_REST - 1; i++) { hold(); assert.equal(hopHeight(p.hop), 0); }
  assert.ok(p.x > 1);
});

test('a player can face, and throw, a different way from how they move', () => {
  const g = arena([5, 5], [13, 11]);
  g.input(1, ++seq, 0, true, false, false, 1);
  g.step();
  g.input(1, ++seq, 2, false, true, false, 1); // moving right, looking up
  g.step();
  assert.equal(g.players.get(1).dir, 1);
  run(g, 20);
  assert.deepEqual([g.rockets[0].x, g.rockets[0].y], [5, 2]);
});

test('a thrown bomb stuns the player it hits, and bounces off', () => {
  const g = arena([1, 1], [3, 1], [13, 11]);
  g.players.get(1).dir = 2;
  press(g, 1, 0, true);
  toss(g, 1);
  for (let i = 0; i < 30 && !g.players.get(2).stun; i++) g.step();
  const p = g.players.get(2);
  assert.ok(p.stun > 0);
  g.input(2, ++seq, 2, true); // too dizzy to move or drop a bomb
  g.step();
  assert.equal(p.x, 3);
  run(g, 20);
  assert.equal(g.rockets.length, 1);
  assert.ok(g.rockets[0].x < 3);
  for (let i = 0; i < 40; i++) press(g, 2, 2);
  assert.ok(p.x > 3, 'it wears off');
});

/** An arena with the Gorilla already awake at a spot. */
function jungle(at, ...spots) {
  const g = arena(...spots);
  g.tick = 1000;
  g.releaseGorilla();
  Object.assign(g.gorilla, { x: at[0], y: at[1], stun: 0 });
  return g;
}

test('the Gorilla goes to a noise, through crates, and catches players', () => {
  const g = jungle([1, 1], [13, 11], [13, 1]);
  g.grid[idx(1, 2)] = g.grid[idx(2, 1)] = CRATE; // shut in
  g.noise(1, 5, 14);
  for (let i = 0; i < 200 && !(g.gorilla.x === 1 && g.gorilla.y === 5); i++) g.step();
  assert.deepEqual([g.gorilla.x, g.gorilla.y], [1, 5]);
  assert.equal(g.grid[idx(1, 2)], EMPTY);

  const hunt = jungle([1, 1], [5, 1], [13, 11]);
  run(hunt, 60);
  assert.equal(hunt.players.get(1).alive, false);
  assert.equal(hunt.players.get(2).alive, true);
});

const leap = (g, id, dir) => { g.input(id, ++seq, dir, false, false, true); g.step(); };

test('a leap clears a crate or a pillar, and needs somewhere to land', () => {
  const g = arena([1, 1], [13, 11]), p = g.players.get(1);
  g.grid[idx(2, 1)] = CRATE;
  leap(g, 1, 2);
  for (let i = 0; i < 10; i++) press(g, 1, 2, true);
  assert.equal(g.rockets.length, 0, 'no bombs from the air');
  for (let i = 0; i < HOP_TICKS - 10; i++) press(g, 1, 0);
  assert.deepEqual([p.x, p.y, p.leap], [3, 1, 0]);

  const shut = arena([1, 1], [13, 11]);
  for (const x of [2, 3, 4]) shut.grid[idx(x, 1)] = CRATE;
  leap(shut, 1, 2);
  for (let i = 0; i < HOP_TICKS; i++) press(shut, 1, 0);
  assert.equal(shut.players.get(1).x, 1);
});

test('a cornered player can leap over the Gorilla and get away', () => {
  const g = jungle([2.2, 1], [1, 1], [13, 11]);
  g.grid[idx(1, 2)] = CRATE;
  g.gorilla.next = [2, 1];
  leap(g, 1, 2);
  for (let i = 0; i < 120; i++) press(g, 1, 2);
  assert.equal(g.players.get(1).alive, true);
  assert.ok(g.players.get(1).x > g.gorilla.x + 2);
});

test('a bomb thrown at the Gorilla stuns it and goes past it', () => {
  const g = jungle([3, 1], [1, 1], [13, 11]);
  g.players.get(1).dir = 2;
  g.input(1, ++seq, 0, true, true);
  run(g, 25);
  assert.ok(g.gorilla.stun > 0);
  assert.equal(g.players.get(1).alive, true);
  assert.ok(g.rockets[0].x > g.gorilla.x);
});

test('a blast stuns the Gorilla, and a stunned Gorilla is harmless', () => {
  const g = jungle([1, 1], [2, 1], [13, 11]);
  g.fires.set(idx(1, 1), { ttl: 2, kind: 0, drop: null });
  run(g, 60);
  assert.ok(g.gorilla.stun > 0);
  assert.equal(g.players.get(1).alive, true);
});

test('the Gorilla is slower than the slowest player', () => {
  const g = jungle([1, 1], [5, 1], [13, 11]);
  for (let i = 0; i < 50; i++) press(g, 1, 2);
  assert.equal(g.players.get(1).alive, true);
});

test('ghosts drift through walls, and a screech darkens only players nearby', () => {
  const g = arena([1, 2], [3, 3], [13, 11], [13, 1]);
  g.kill(g.players.get(1));
  for (let i = 0; i < 11; i++) press(g, 1, 2);
  const ghost = g.players.get(1);
  assert.ok(ghost.x > 2.9); // straight through the pillar at 2,2
  press(g, 1, 0, true);
  assert.equal(g.rockets.length, 0);
  assert.ok(g.players.get(2).darkUntil > g.tick);
  assert.equal(g.players.get(3).darkUntil, 0);
  const until = g.players.get(2).darkUntil;
  press(g, 1, 0, true); // needs a rest first
  assert.equal(g.players.get(2).darkUntil, until);
});

test('last one standing wins, and dying together is a draw', () => {
  const win = arena([1, 1], [13, 11]);
  win.kill(win.players.get(2));
  run(win, TPS + 2);
  assert.deepEqual(win.result, { winner: 1 });

  const draw = arena([1, 1], [13, 11]);
  draw.kill(draw.players.get(2));
  run(draw, 5);
  draw.kill(draw.players.get(1));
  run(draw, TPS + 2);
  assert.deepEqual(draw.result, { winner: null });
});

test('the hull breach always finishes a stalled round', () => {
  assert.equal(new Set(SPIRAL.map(String)).size, SPIRAL.length);
  const g = arena([1, 1], [7, 7]);
  assert.equal(SPIRAL.length, [...g.grid].filter((c) => c !== WALL).length);
  run(g, ROUND_TICKS + SPIRAL.length * 8 + TPS + 5);
  assert.ok(g.result);
  assert.equal(g.grid.length, W * H);
});

test('flooding inputs does not make a player faster', () => {
  const g = arena([1, 1], [13, 11]);
  for (let t = 0; t < 60; t++) {
    for (let i = 0; i < 5; i++) g.input(1, ++seq, 2, false);
    g.step();
  }
  assert.ok(g.players.get(1).x - 1 <= stepSize(0) * 66 + 1e-9);
});
