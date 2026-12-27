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
  g.players.get(1).dir = 2;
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
  const hold = () => { g.input(1, ++seq, 2, false, false, true); g.step(); };
  hold();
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
