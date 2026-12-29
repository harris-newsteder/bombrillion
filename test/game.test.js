import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../game.js';
import {
  TPS, ARENA, ROUND_TICKS, RADIUS, BEAM_RADIUS, CHARGE_TICKS, COOL_TICKS, BLAST_RADIUS,
  SHELL_SPEED, SHELL_RADIUS, MAX_SHELLS, roll, bump, beamEnd, fly, topSpeed,
} from '../public/shared.js';

const seeded = (s) => () => (s = (s * 16807) % 2147483647) / 2147483647;
const RIGHT = Math.PI / 2;

/** A round with no walls or upgrades, all lasers, and players placed where the test wants them. */
function arena(...spots) {
  const g = new Game(spots.map((_, i) => i + 1), seeded(1));
  g.walls = [];
  g.items = [];
  g.addItem = () => {};
  spots.forEach(([x, y], i) => Object.assign(g.players.get(i + 1), { x, y, weapon: 'laser' }));
  return g;
}
function bazookas(...spots) {
  const g = arena(...spots);
  for (const p of g.players.values()) p.weapon = 'bazooka';
  return g;
}
const run = (g, n) => { for (let i = 0; i < n; i++) g.step(); };
let seq = 0;
const press = (g, id, x, y, aim = 0, fire = false) => { g.input(id, ++seq, x, y, aim, fire); g.step(); };
const near = (a, b, text) => assert.ok(Math.abs(a - b) < 1e-6, text ?? `${a} should be ${b}`);
/** How far a point is outside a wall, or 0 inside it. */
const outside = (p, w) => Math.hypot(Math.max(0, Math.abs(p.x - w.x) - w.w / 2), Math.max(0, Math.abs(p.y - w.y) - w.h / 2));

test('balls never enter walls, whatever is pressed', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const rng = seeded(seed), g = new Game([1], rng), p = g.players.get(1);
    p.speed = seed % 6;
    let push = { x: 0, y: 0 };
    const visited = new Set();
    for (let i = 0; i < 3000; i++) {
      if (rng() < 0.15) {
        const a = rng() * 7;
        push = rng() < 0.2 ? { x: 0, y: 0 } : { x: Math.cos(a), y: Math.sin(a) };
      }
      roll(p, push, g.walls);
      visited.add(`${Math.round(p.x)},${Math.round(p.y)}`);
      assert.ok(p.x > ARENA.left + RADIUS - 1e-6 && p.x < ARENA.right - RADIUS + 1e-6);
      assert.ok(p.y > ARENA.top + RADIUS - 1e-6 && p.y < ARENA.bottom - RADIUS + 1e-6);
      for (const w of g.walls) assert.ok(outside(p, w) > RADIUS - 1e-3);
    }
    assert.ok(visited.size > 20, 'gets about');
  }
});

test('balls take time to get going, and roll on when let go', () => {
  const g = arena([2, 6]), p = g.players.get(1);
  press(g, 1, 1, 0);
  assert.ok(p.vx > 0 && p.vx < topSpeed(0) / 5);
  for (let i = 0; i < 15; i++) press(g, 1, 1, 0);
  near(p.vx, topSpeed(0));
  const { x } = p;
  for (let i = 0; i < 25; i++) press(g, 1, 0, 0);
  assert.equal(p.vx, 0);
  assert.ok(p.x - x > 1 && p.x - x < 2, `rolled on ${p.x - x}`);
});

test('balls knock each other away, and never overlap', () => {
  const a = { x: 5, y: 5, vx: 4, vy: 0 }, b = { x: 5.8, y: 5, vx: 0, vy: 0 };
  assert.equal(bump(a, b), 4);
  near(a.vx + b.vx, 4, 'no momentum is lost');
  assert.ok(b.vx > 3.5 && a.vx < 0.5);
  near(b.x - a.x, RADIUS * 2);

  const g = arena([2, 6], [4, 6]), [p, q] = g.players.values(); // squashed against a wall
  for (let i = 0; i < 90; i++) {
    g.input(1, ++seq, 1, 0, 0, false);
    press(g, 2, 1, 0.1);
    assert.ok(Math.hypot(p.x - q.x, p.y - q.y) > RADIUS * 2 - 0.12);
    assert.ok(q.x < ARENA.right - RADIUS + 1e-6);
  }
});

test('walls land somewhere new each round, with room to roll round every one', () => {
  const boards = new Set();
  let fewest = 99;
  for (let seed = 1; seed <= 200; seed++) {
    const g = new Game([1, 2, 3, 4, 5, 6, 7, 8], seeded(seed));
    boards.add(JSON.stringify(g.walls));
    fewest = Math.min(fewest, g.walls.length);
    g.walls.forEach((a, i) => {
      assert.ok(a.x - a.w / 2 - ARENA.left > RADIUS * 2 && ARENA.right - a.x - a.w / 2 > RADIUS * 2);
      assert.ok(a.y - a.h / 2 - ARENA.top > RADIUS * 2 && ARENA.bottom - a.y - a.h / 2 > RADIUS * 2);
      for (const b of g.walls.slice(i + 1)) assert.ok(outside(a, { ...b, w: a.w + b.w, h: a.h + b.h }) > RADIUS * 2);
      for (const p of g.players.values()) assert.ok(outside(p, a) > RADIUS, 'starts are clear');
    });
  }
  assert.equal(boards.size, 200);
  assert.ok(fewest >= 6, `only ${fewest} walls`);
});

/** Hold the trigger for n ticks. Returns how many times it fired. */
function hold(g, n, aim = RIGHT, seen) {
  let fired = 0;
  for (let i = 0; i < n; i++) {
    g.input(1, ++seq, 0, 0, aim, true, seen);
    g.step();
    fired += g.events.filter((e) => e[0] === 'fire').length;
  }
  return fired;
}

test('the laser takes 1.25 seconds to charge, fires by itself, then cools for a second', () => {
  assert.ok(Math.abs(CHARGE_TICKS / TPS - 1.25) < 0.02);
  assert.equal(COOL_TICKS / TPS, 1);
  const g = arena([2, 2], [13, 11]);
  assert.equal(hold(g, CHARGE_TICKS - 1), 0);
  assert.equal(hold(g, 1), 1);
  assert.equal(hold(g, COOL_TICKS + CHARGE_TICKS - 1), 0, 'even when still held');
  assert.equal(hold(g, 1), 1);
});

test('letting go early loses the charge', () => {
  const g = arena([2, 6], [6, 6]);
  hold(g, CHARGE_TICKS - 1);
  press(g, 1, 0, 0, RIGHT, false);
  assert.equal(hold(g, CHARGE_TICKS - 1), 0);
  assert.equal(g.players.get(2).alive, true);
});

test('one hit is enough, for everyone in line and nobody else', () => {
  const reach = RADIUS + BEAM_RADIUS;
  const g = arena([2, 6], [5, 6], [9, 6 + reach - 0.01], [7, 6 - reach - 0.01], [1, 6]);
  hold(g, CHARGE_TICKS);
  assert.deepEqual([...g.players.values()].map((p) => p.alive), [true, false, false, true, true]);
});

test('walls stop the laser, from any angle', () => {
  const g = arena([2, 6], [10, 6]);
  g.walls = [{ x: 6, y: 6, w: 1, h: 3 }];
  hold(g, CHARGE_TICKS);
  assert.equal(g.players.get(2).alive, true);
  near(beamEnd(2, 6, RIGHT, g.walls).x, 5.5);
  near(beamEnd(2, 6, RIGHT, []).x, ARENA.right);
  for (let seed = 1; seed <= 50; seed++) {
    const rng = seeded(seed), { walls } = new Game([1], rng);
    for (let n = 0; n < 40; n++) {
      const end = beamEnd(1, 1, rng() * 7, walls);
      for (let k = 0; k < 1; k += 0.01) {
        const p = { x: 1 + (end.x - 1) * k, y: 1 + (end.y - 1) * k };
        for (const w of walls) assert.ok(outside(p, w) > 0);
      }
    }
  }
});

test('two lasers fired together hit each other', () => {
  const g = arena([2, 6], [10, 6]);
  for (let i = 0; i < CHARGE_TICKS; i++) {
    g.input(1, ++seq, 0, 0, RIGHT, true);
    g.input(2, ++seq, 0, 0, -RIGHT, true);
    g.step();
  }
  assert.deepEqual([...g.players.values()].map((p) => p.alive), [false, false]);
});

test('a shot hits what the shooter saw, but only so far back', () => {
  const shot = (ago) => {
    const g = arena([2, 6], [8, 6]);
    hold(g, CHARGE_TICKS - 1);
    // They were in line until 5 ticks ago.
    g.past.forEach((spots, i) => { if (i < 4) spots.set(2, { x: 8, y: 9 }); });
    Object.assign(g.players.get(2), { x: 8, y: 9 });
    hold(g, 1, RIGHT, g.tick + 1 - ago);
    return g.players.get(2).alive;
  };
  assert.equal(shot(0), true);
  assert.equal(shot(7), false);
  const g = arena([2, 6], [8, 6]);
  hold(g, 10);
  Object.assign(g.players.get(2), { x: 8, y: 9 });
  hold(g, CHARGE_TICKS - 10, RIGHT, 1); // claims to see the distant past
  assert.equal(g.players.get(2).alive, true);
});

test('a player who vanishes stops charging', () => {
  const g = arena([2, 6], [8, 6]);
  hold(g, 20);
  run(g, TPS);
  assert.equal(g.players.get(1).charge, 0);
});

test('weapons are dealt at random, as evenly as possible', () => {
  const firsts = new Set(), odd = new Set();
  for (let seed = 1; seed <= 60; seed++) {
    for (const n of [1, 2, 3, 8]) {
      const got = [...new Game([...Array(n).keys()], seeded(seed * 7919)).players.values()].map((p) => p.weapon);
      const lasers = got.filter((w) => w === 'laser').length;
      assert.equal(got.filter((w) => w === 'bazooka').length, n - lasers);
      assert.ok(Math.abs(n - lasers * 2) <= 1);
      if (n === 2) firsts.add(got[0]);
      if (n === 3) odd.add(lasers);
    }
  }
  assert.equal(firsts.size, 2);
  assert.equal(odd.size, 2);
});

test('each weapon only does its own thing', () => {
  const g = bazookas([2, 6], [12, 1]);
  hold(g, CHARGE_TICKS + 5);
  assert.equal(g.players.get(1).charge, 0);
  const l = arena([2, 6], [12, 1]);
  hold(l, CHARGE_TICKS + 5);
  assert.equal(l.shells.length, 0);
});

test('coconuts fly straight at one speed, bounce once like light, then burst', () => {
  const s = { x: 5, y: 6, vx: 3, vy: 4, bounced: 0 };
  assert.equal(fly(s, 1, []), '');
  near(s.x, 8);
  near(s.y, 10);
  assert.equal(fly(s, 1, []), 'bounce'); // off the bottom
  near(s.x, 11);
  near(s.y, 2 * (ARENA.bottom - SHELL_RADIUS) - 14);
  assert.deepEqual([s.vx, s.vy], [3, -4]);
  assert.equal(fly(s, 5, []), 'burst');
  near(s.x, ARENA.right - SHELL_RADIUS);
});

test('coconuts bounce off tiki heads, however the time is split up', () => {
  const walls = [{ x: 8, y: 6, w: 1, h: 3 }];
  const whole = { x: 5, y: 5.5, vx: 8, vy: 1, bounced: 0 }, split = { ...whole };
  assert.equal(fly(whole, 0.5, walls), 'bounce');
  for (let i = 0; i < 50; i++) fly(split, 0.01, walls);
  near(whole.x, split.x);
  near(whole.y, split.y);
  assert.equal(whole.vx, -8);

  // And never pass through one, at any angle.
  for (let seed = 1; seed <= 50; seed++) {
    const rng = seeded(seed), g = new Game([1], rng);
    for (let n = 0; n < 20; n++) {
      const a = rng() * 7, r = { x: 1, y: 1, vx: Math.sin(a) * SHELL_SPEED, vy: Math.cos(a) * SHELL_SPEED, bounced: 0 };
      let t = 0;
      while (fly(r, 1 / TPS, g.walls) !== 'burst') {
        assert.ok(++t < 300, 'always bursts');
        near(Math.hypot(r.vx, r.vy), SHELL_SPEED);
        for (const w of g.walls) assert.ok(outside(r, w) > SHELL_RADIUS - 1e-6);
      }
    }
  }
});

test('the aiming line ends where a real coconut bursts', () => {
  const g = bazookas([5, 6], [1, 1]), aim = 0.9, hits = [];
  fly({ x: 5, y: 6, vx: Math.sin(aim) * SHELL_SPEED, vy: Math.cos(aim) * SHELL_SPEED, bounced: 0 }, 10, [], hits);
  assert.equal(hits.length, 2);
  press(g, 1, 0, 0, aim, true);
  while (!g.blasts.length) g.step();
  near(g.blasts[0].x, hits[1].x);
  near(g.blasts[0].y, hits[1].y);
});

test('a direct hit bursts at once, and the blast is a circle', () => {
  const g = bazookas([2, 6], [6, 6], [6, 6 + BLAST_RADIUS + 0.3], [12, 6]);
  press(g, 1, 0, 0, RIGHT, true);
  run(g, 15);
  assert.deepEqual([...g.players.values()].map((p) => p.alive), [true, false, true, true]);

  const close = bazookas([2, 6], [6, 6], [5.6, 7], [12, 6]);
  press(close, 1, 0, 0, RIGHT, true);
  run(close, 15);
  assert.equal(close.players.get(3).alive, false, 'inside it');
});

test('your own coconut only hits you on its way back', () => {
  const g = bazookas([10, 6], [1, 1]);
  press(g, 1, 0, 0, RIGHT, true);
  run(g, 5);
  assert.equal(g.players.get(1).alive, true);
  run(g, 25);
  assert.equal(g.players.get(1).alive, false);
});

test('shooting the wall right beside you is not instant death', () => {
  const g = bazookas([13, 6], [1, 1]);
  press(g, 1, 0, 0, RIGHT, true);
  run(g, 25);
  assert.equal(g.players.get(1).alive, true);
  assert.equal(g.shells[0].bounced, 1);
});

test('blasts set off other coconuts, and take upgrades with them', () => {
  const g = bazookas([1, 1], [13, 11]);
  const shell = (id, x, vx) => ({ id, owner: 1, age: 0, bounced: 1, x, y: 6, vx, vy: 0 });
  g.shells.push(shell(1, 13.2, 9), shell(2, 12.4, 1), shell(3, 5, 1));
  g.items.push({ x: 12.5, y: 6.5, type: 'speed' }, { x: 3, y: 6, type: 'speed' });
  run(g, 1);
  assert.deepEqual(g.shells.map((r) => r.id), [3]);
  assert.equal(g.blasts.length, 2);
  assert.equal(g.items.length, 1);
});

test('there is a limit to how many coconuts one player has in the air', () => {
  const g = bazookas([2, 2], [13, 11]);
  for (let i = 0; i < 25; i++) press(g, 1, 0, 0, RIGHT, true);
  assert.equal(g.shells.length, MAX_SHELLS);
});

test('upgrades keep appearing in the open, up to a limit, and can be picked up', () => {
  const g = new Game([1, 2], seeded(7));
  assert.equal(g.items.length, 4);
  run(g, 60 * TPS);
  assert.equal(g.items.length, 5);
  for (const o of g.items) for (const w of g.walls) assert.ok(outside(o, w) > 0);
  const p = g.players.get(1), [item] = g.items;
  Object.assign(p, { x: item.x, y: item.y });
  press(g, 1, 0, 0);
  assert.equal(p.speed, 1);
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

test('the lava always finishes a stalled round', () => {
  const g = arena([1, 1], [7, 6]);
  run(g, ROUND_TICKS + 10 * TPS);
  assert.deepEqual([...g.players.values()].map((p) => p.alive), [false, true]);
  const last = arena([6.5, 6], [7.5, 6]);
  run(last, ROUND_TICKS + 37 * TPS);
  assert.ok(last.result);
});

test('flooding inputs does not make a player faster', () => {
  const g = arena([1, 1], [13, 11]);
  for (let t = 0; t < 60; t++) {
    for (let i = 0; i < 5; i++) g.input(1, ++seq, 1, 0, 0, false);
    g.step();
  }
  assert.ok(g.players.get(1).x - 1 <= topSpeed(0) / TPS * 66 + 1e-9);
});
