// Rules used by BOTH the server and the browser. The browser runs the same
// code to predict its own player, so the two must never diverge.

// Distances are in tiles, though nothing is on a grid any more. The picture is W by H,
// and its outermost tile on each side is jungle. (0, 0) is the middle of the top left one.
export const W = 15;
export const H = 13;
export const TPS = 30;
export const ARENA = { left: 0.5, right: W - 1.5, top: 0.5, bottom: H - 1.5 };

export const ROUND_TICKS = 120 * TPS; // after this, lava starts to close in
const LAVA_TICKS = 35 * TPS; // until it covers everything

export const BLAST_TICKS = 15; // how long a blast can be seen
export const BLAST_RADIUS = 1.3;

export const WEAPONS = ['laser', 'bazooka']; // dealt out at random every round
export const MAX_PLAYERS = 8;
export const MAX_SPEED = 5;

export const COLORS = [
  '#f25f4c', '#3da9fc', '#ffd23f', '#4ecb71',
  '#ff8fd0', '#f6f7f9', '#ff9130', '#35d6c8',
];

/** The same colours as neon, for lasers and aiming lines. */
export const NEON = [
  '#ff1744', '#00a8ff', '#fff200', '#14ff4f',
  '#ff2bd6', '#ffffff', '#ff7a00', '#00ffe1',
];

/** How far the lava has come in from every side. */
export const lavaAt = (tick) => Math.max(0, tick - ROUND_TICKS) / LAVA_TICKS * (ARENA.bottom - ARENA.top) / 2;

/** A wall is a row of tiki heads, one tile each: { x, y, w, h }, (x, y) being its middle. */
export function stones({ x, y, w, h }) {
  const out = [];
  for (let i = 0; i < w; i++) for (let j = 0; j < h; j++) out.push([x - (w - 1) / 2 + i, y - (h - 1) / 2 + j]);
  return out;
}

// ---------- balls ----------

export const RADIUS = 0.42;
// These two times are what give the balls their weight.
const SPEED_UP = 0.4; // seconds of pushing to reach top speed
const ROLL_OUT = 0.6; // seconds to roll to a stop from top speed
const BOUNCE = 0.3; // how much speed comes back off a wall...
const BOUNCE_FROM = 2; // ...when hitting it at least this fast, in tiles per second
const BUMP = 0.9; // the same for two balls meeting: they knock each other away

/** Tiles per second at a given speed level. */
export const topSpeed = (level) => 5.5 + 0.5 * level;

/** Roll p for one tick, pushed towards (x, y), which is at most 1 long. */
export function roll(p, { x, y }, walls) {
  const top = topSpeed(p.speed);
  // The speed can only change so fast, whether that's starting, turning or stopping.
  const dvx = x * top - p.vx, dvy = y * top - p.vy, change = Math.hypot(dvx, dvy);
  const most = top / (x || y ? SPEED_UP : ROLL_OUT) / TPS;
  const k = change > most ? most / change : 1;
  p.vx += dvx * k;
  p.vy += dvy * k;
  p.x += p.vx / TPS;
  p.y += p.vy / TPS;
  settle(p, walls);
}

/** Move a ball out of anything solid that it's in, and turn its speed away from it. */
export function settle(p, walls) {
  for (let n = 0; n < 4; n++) { // deepest first
    let deep = 1e-9, nx = 0, ny = 0;
    const touch = (d, x, y) => { if (d > deep) { deep = d; nx = x; ny = y; } };
    touch(ARENA.left + RADIUS - p.x, 1, 0);
    touch(p.x + RADIUS - ARENA.right, -1, 0);
    touch(ARENA.top + RADIUS - p.y, 0, 1);
    touch(p.y + RADIUS - ARENA.bottom, 0, -1);
    for (const { x, y, w, h } of walls) {
      const dx = p.x - x, dy = p.y - y;
      const ex = Math.abs(dx) - w / 2, ey = Math.abs(dy) - h / 2; // above 0 is outside its edges
      if (ex >= RADIUS || ey >= RADIUS) continue;
      const far = Math.hypot(Math.max(0, ex), Math.max(0, ey));
      if (far) touch(RADIUS - far, Math.max(0, ex) * Math.sign(dx) / far, Math.max(0, ey) * Math.sign(dy) / far);
      else if (ex > ey) touch(RADIUS - ex, Math.sign(dx) || 1, 0);
      else touch(RADIUS - ey, 0, Math.sign(dy) || 1);
    }
    if (!nx && !ny) return;
    p.x += nx * deep;
    p.y += ny * deep;
    const into = -(p.vx * nx + p.vy * ny);
    if (into > 0) {
      const back = into * (into > BOUNCE_FROM ? 1 + BOUNCE : 1);
      p.vx += nx * back;
      p.vy += ny * back;
    }
  }
}

/** Two balls knock into each other. Returns how hard, in tiles per second. */
export function bump(a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, far = Math.hypot(dx, dy);
  if (far >= RADIUS * 2) return 0;
  const nx = far ? dx / far : 1, ny = far ? dy / far : 0, apart = (RADIUS * 2 - far) / 2;
  a.x -= nx * apart;
  a.y -= ny * apart;
  b.x += nx * apart;
  b.y += ny * apart;
  const closing = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
  if (closing <= 0) return 0;
  const push = closing * (1 + BUMP) / 2;
  a.vx -= nx * push;
  a.vy -= ny * push;
  b.vx += nx * push;
  b.vy += ny * push;
  return closing;
}

// ---------- lasers ----------

export const CHARGE_TICKS = Math.round(1.25 * TPS); // hold the trigger this long, and it goes off
export const COOL_TICKS = 1 * TPS; // then it can't charge for this long
export const BEAM_RADIUS = 0.1;

/** One tick of a player's trigger. Letting go loses the charge. True at the moment it fires. */
export function trigger(p, held) {
  if (p.cool > 0) {
    p.cool--;
    return false;
  }
  p.charge = held ? p.charge + 1 : 0;
  if (p.charge < CHARGE_TICKS) return false;
  p.charge = 0;
  p.cool = COOL_TICKS;
  return true;
}

/** When something at `from`, moving at `v`, enters and leaves the space from -half to half. */
function pass(from, v, half) {
  if (!v) return Math.abs(from) < half ? [-Infinity, Infinity] : [Infinity, -Infinity];
  const a = (-half - from) / v, b = (half - from) / v;
  return a < b ? [a, b] : [b, a];
}

// ---------- coconuts from the bazooka ----------

export const SHELL_SPEED = 9; // tiles per second, always
export const SHELL_RADIUS = 0.18;
export const MAX_SHELLS = 2; // in the air at once, for each player
const BOUNCES = 1;

/**
 * Fly a shell for some seconds: { x, y, vx, vy, bounced }. It goes dead straight and never
 * slows down, and the exact moment of each impact is worked out, so it doesn't matter how
 * the time is split up. Returns 'bounce', 'burst' if it hit more than it can take, or ''.
 * Each place it hits something is added to `hits`, if given.
 */
export function fly(s, seconds, walls, hits) {
  let left = seconds, did = '';
  while (left > 0) {
    let when = left, axis = '';
    const hit = (t, a) => { if (t <= when) { when = Math.max(0, t); axis = a; } };
    if (s.vx) hit(((s.vx > 0 ? ARENA.right - SHELL_RADIUS : ARENA.left + SHELL_RADIUS) - s.x) / s.vx, 'x');
    if (s.vy) hit(((s.vy > 0 ? ARENA.bottom - SHELL_RADIUS : ARENA.top + SHELL_RADIUS) - s.y) / s.vy, 'y');
    for (const { x, y, w, h } of walls) {
      const across = pass(s.x - x, s.vx, w / 2 + SHELL_RADIUS), along = pass(s.y - y, s.vy, h / 2 + SHELL_RADIUS);
      const enter = Math.max(across[0], along[0]);
      if (enter > -1e-9 && enter < Math.min(across[1], along[1])) hit(enter, across[0] > along[0] ? 'x' : 'y');
    }
    s.x += s.vx * when;
    s.y += s.vy * when;
    if (!axis) break;
    hits?.push({ x: s.x, y: s.y });
    if (s.bounced >= BOUNCES) return 'burst';
    s.bounced++;
    did = 'bounce';
    if (axis === 'x') s.vx = -s.vx;
    else s.vy = -s.vy;
    left -= when;
  }
  return did;
}

/** Where a laser from (x, y) hits the first wall. */
export function beamEnd(x, y, aim, walls) {
  const vx = Math.sin(aim), vy = Math.cos(aim);
  let far = Infinity;
  if (vx) far = Math.min(far, ((vx > 0 ? ARENA.right : ARENA.left) - x) / vx);
  if (vy) far = Math.min(far, ((vy > 0 ? ARENA.bottom : ARENA.top) - y) / vy);
  for (const wall of walls) {
    const across = pass(x - wall.x, vx, wall.w / 2), along = pass(y - wall.y, vy, wall.h / 2);
    const enter = Math.max(across[0], along[0]);
    if (enter >= 0 && enter < Math.min(across[1], along[1])) far = Math.min(far, enter);
  }
  return { x: x + vx * far, y: y + vy * far };
}
