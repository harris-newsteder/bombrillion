// Rules used by BOTH the server and the browser. The browser runs the same
// movement code to predict its own player, so the two must never diverge.

export const W = 15;
export const H = 13;
export const TPS = 30;

export const EMPTY = 0;
export const WALL = 1;
export const CRATE = 2;

export const FUSE = Math.round(2.5 * TPS);
export const FIRE_TICKS = Math.round(0.5 * TPS);
export const ROUND_TICKS = 120 * TPS; // after this, the hull breach starts
export const BREACH_EVERY = 8; // ticks between falling blocks

export const MAX_PLAYERS = 8;
export const MAX_ROCKETS = 8;
export const MAX_RANGE = 8;
export const MAX_SPEED = 5;

// Directions: 0 none, 1 up, 2 right, 3 down, 4 left
export const DX = [0, 0, 1, 0, -1];
export const DY = [0, -1, 0, 1, 0];

export const COLORS = [
  '#f25f4c', '#3da9fc', '#ffd23f', '#4ecb71',
  '#ff8fd0', '#f6f7f9', '#ff9130', '#35d6c8',
];

export const idx = (x, y) => y * W + x;

/** Distance covered in one tick at a given speed level. */
export const stepSize = (level) => (4 + 0.6 * level) / TPS;

/**
 * Move p one tick. Whole numbers are tile centres, and a player is always
 * centred on at least one axis. Turning near a corner slides them into the
 * nearest open lane, which is what makes tight corridors feel good.
 * solid(x, y) is only ever asked about neighbouring tiles.
 */
export function move(p, dir, dist, solid) {
  if (!dir) return;
  const horizontal = DX[dir] !== 0;
  const s = horizontal ? DX[dir] : DY[dir];
  const along = horizontal ? 'x' : 'y';
  const across = horizontal ? 'y' : 'x';
  const at = (a, c) => (horizontal ? solid(a, c) : solid(c, a));

  const cell = Math.round(p[along]);
  const lane = Math.round(p[across]);
  const off = p[across] - lane;

  if (off !== 0) {
    let target = lane;
    if (at(cell + s, lane)) {
      const other = lane + Math.sign(off);
      if (at(cell, other) || at(cell + s, other)) return;
      target = other;
    }
    const gap = target - p[across];
    if (Math.abs(gap) > dist) {
      p[across] += Math.sign(gap) * dist;
      return;
    }
    p[across] = target;
    dist -= Math.abs(gap);
    if (target !== lane) {
      p[along] += s * dist;
      return;
    }
  }

  const past = (p[along] - cell) * s; // how far beyond this tile's centre
  if (!at(cell + s, lane)) p[along] += s * dist;
  else if (past < 0) p[along] = -past <= dist ? cell : p[along] + s * dist;
}

export const HOP_TICKS = 24; // time in the air
export const HOP_REST = 24; // then this long before the next hop

export const HOP_RISE = 2.3; // tiles, at the top
const GHOST_STEP = 5.5 / TPS;

/** How far through its arc a hop is, from 0 on the ground to 1 at the top. */
export function hopHeight(hop) {
  const t = (HOP_TICKS + HOP_REST - hop) / HOP_TICKS;
  return hop > HOP_REST ? 4 * t * (1 - t) : 0;
}

/** Where a leap from p in direction d comes down: two tiles on, or three, or 0 if neither is free. */
export function leapTarget(p, d, solid) {
  for (const far of [2, 3]) {
    const x = Math.round(p.x) + DX[d] * far, y = Math.round(p.y) + DY[d] * far;
    if (x > 0 && y > 0 && x < W - 1 && y < H - 1 && !solid(x, y)) return idx(x, y);
  }
  return 0;
}

/**
 * Apply one input to a player: d is the direction to move, j asks for a hop, and
 * f is the way to face, if that isn't the way they're moving. p.hop and p.stun count
 * down. A hop while moving is a leap over whatever is ahead, and p.leap is the tile
 * it will land on. Players who are out are ghosts, and drift through everything.
 */
export function advance(p, { d, j, f }, solid) {
  p.moving = false;
  if (!p.alive) {
    if (d) {
      p.moving = true;
      p.x = Math.max(1, Math.min(W - 2, p.x + DX[d] * GHOST_STEP));
      p.y = Math.max(1, Math.min(H - 2, p.y + DY[d] * GHOST_STEP));
    }
    p.dir = f || d || p.dir;
    return;
  }
  if (p.hop) p.hop--;
  if (p.leap) {
    const left = p.hop - HOP_REST + 1; // ticks, counting this one
    const x = p.leap % W, y = Math.floor(p.leap / W);
    p.x = left > 1 ? p.x + (x - p.x) / left : x;
    p.y = left > 1 ? p.y + (y - p.y) / left : y;
    if (left <= 1) p.leap = 0;
  }
  if (p.stun) {
    p.stun--;
    return;
  }
  if (!p.hop && j) {
    p.hop = HOP_TICKS + HOP_REST;
    p.leap = d ? leapTarget(p, d, solid) : 0;
  }
  if (d && p.hop <= HOP_REST && !p.leap) { // no steering in the air
    p.dir = d;
    p.moving = true;
    move(p, d, stepSize(p.speed), solid);
  }
  if (f) p.dir = f;
}

/** Interior tiles, spiralling inwards from the top left. */
export const SPIRAL = (() => {
  const out = [];
  let x0 = 1, y0 = 1, x1 = W - 2, y1 = H - 2;
  while (x0 <= x1 && y0 <= y1) {
    for (let x = x0; x <= x1; x++) out.push([x, y0]);
    for (let y = y0 + 1; y <= y1; y++) out.push([x1, y]);
    if (y1 > y0) for (let x = x1 - 1; x >= x0; x--) out.push([x, y1]);
    if (x1 > x0) for (let y = y1 - 1; y > y0; y--) out.push([x0, y]);
    x0++; y0++; x1--; y1--;
  }
  // Permanent pillars are already solid, so nothing falls there.
  return out.filter(([x, y]) => x % 2 || y % 2);
})();
