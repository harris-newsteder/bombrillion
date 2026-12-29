// All art is drawn in code on tiny canvases, then scaled up 3x for the board.
import { COLORS, NEON } from './shared.js';

export const PX = 3; // screen pixels per art pixel
export const T = 16 * PX; // tile size on the board

const INK = '#10161c';

function art(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  draw((color, x, y, bw = 1, bh = 1) => {
    g.fillStyle = color;
    g.fillRect(x, y, bw, bh);
  });
  return c;
}

/** Add a one-pixel dark outline around a sprite. */
function outlined(src) {
  const c = document.createElement('canvas');
  c.width = src.width + 2;
  c.height = src.height + 2;
  const g = c.getContext('2d');
  for (const [x, y] of [[0, 1], [2, 1], [1, 0], [1, 2]]) g.drawImage(src, x, y);
  g.globalCompositeOperation = 'source-in';
  g.fillStyle = INK;
  g.fillRect(0, 0, c.width, c.height);
  g.globalCompositeOperation = 'source-over';
  g.drawImage(src, 1, 1);
  return c;
}

function shade(hex, k) {
  const n = parseInt(hex.slice(1), 16);
  const f = (v) => Math.round(Math.min(255, v * k));
  return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
}

/** Blend a colour towards white. */
function pale(hex, k) {
  const n = parseInt(hex.slice(1), 16);
  const f = (v) => Math.round(v + (255 - v) * k);
  return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
}

function flipped(src) {
  const c = document.createElement('canvas');
  c.width = src.width;
  c.height = src.height;
  const g = c.getContext('2d');
  g.scale(-1, 1);
  g.drawImage(src, -src.width, 0);
  return c;
}

/** A filled circle, optionally only the rows from `top` down. */
function disc(r, color, cx, cy, radius, top = 0) {
  for (let y = Math.max(top, Math.floor(cy - radius)); y < cy + radius; y++) {
    const half = Math.round(Math.sqrt(Math.max(0, radius ** 2 - (y + 0.5 - cy) ** 2)));
    if (half) r(color, cx - half, y, half * 2, 1);
  }
}

const FUR = '#8a5128', FUR_DARK = '#643718', SKIN = '#ffd9ae', BLUSH = '#ff9a94';

// A cute monkey standing on a ball: 16 x 22. dir 1 up, 2 right, 3 down, 4 left. step 0 still,
// 1/2 rolling. The middle of the ball is at (8, BALL_Y).
const BALL_Y = 15.5;
function monkey(color, dir, step) {
  if (dir === 4) return flipped(monkey(color, 2, step));
  const dark = shade(color, 0.68);
  return outlined(art(16, 22, (r) => {
    disc(r, color, 8, BALL_Y, 6);
    disc(r, dark, 8, BALL_Y, 6, 19);
    for (const x of [2, 6, 10]) r(pale(color, 0.6), x + (step === 1 ? 1 : step === 2 ? -1 : 0), 15, 3, 2); // these make it roll
    r('#ffffff', 4, 12, 2, 1); // shine
    r(FUR, step === 1 ? 5 : 6, 10, 2, 1); // feet
    r(FUR, step === 2 ? 9 : 8, 10, 2, 1);
    r(shade(color, 0.85), 5, 8, 6, 2); // shirt
    if (dir === 2) {
      r(FUR_DARK, 2, 5, 1, 3); // tail
      r(FUR_DARK, 3, 7, 2, 1);
      r(FUR, 5, 0, 6, 1);
      r(FUR, 4, 1, 8, 7);
      r(SKIN, 9, 2, 4, 5);
      r(SKIN, 13, 5, 1, 2);
      r(SKIN, 5, 4, 2, 2); // ear
      r(INK, 10, 3, 2, 3); // big shiny eye
      r('#ffffff', 11, 3);
      r(BLUSH, 9, 6, 2, 1);
      r(INK, 12, 7); // smile
      r(INK, 13, 6);
    } else {
      r(FUR, 1, 3, 2, 3); // ears
      r(FUR, 13, 3, 2, 3);
      r(FUR, 4, 0, 8, 1);
      r(FUR, 3, 1, 10, 7);
      if (dir === 1) {
        r(FUR_DARK, 5, 2, 6, 1);
        r(FUR_DARK, 7, 6, 2, 4); // tail
        r(FUR_DARK, 9, 6, 2, 1);
      } else {
        r(SKIN, 2, 4);
        r(SKIN, 13, 4);
        r(SKIN, 4, 2, 3, 1);
        r(SKIN, 9, 2, 3, 1);
        r(SKIN, 4, 3, 8, 5);
        for (const x of [5, 9]) { // big shiny eyes
          r(INK, x, 3, 2, 3);
          r('#ffffff', x + 1, 3);
        }
        r(BLUSH, 4, 6);
        r(BLUSH, 11, 6);
        r(INK, 6, 6); // smile
        r(INK, 9, 6);
        r(INK, 7, 7, 2, 1);
      }
    }
  }));
}

// Coconut bomb: 12 x 15, with a band in the owner's colour and the fuse on top.
const coconut = (color, hot) => outlined(art(12, 15, (r) => {
  const husk = hot ? '#ff8a6b' : '#7a4a26', light = hot ? '#ffc2ae' : '#a56b3a';
  r('#e9d9b8', 6, 1, 1, 3);
  r('#e9d9b8', 7, 0, 1, 2);
  disc(r, husk, 6, 9, 6);
  r(light, 3, 5, 3, 1);
  r(light, 2, 6, 2, 1);
  r(color, 0, 9, 12, 3);
  r(shade(color, 0.68), 0, 11, 12, 1);
  for (const [x, y] of [[5, 6], [8, 6], [6, 7]]) r(INK, x, y);
}));

const floor = art(16, 16, (r) => {
  r('#d8ba7c', 0, 0, 16, 16);
  for (const [x, y] of [[2, 11], [6, 3], [12, 7], [9, 14]]) r('#cbad6f', x, y, 2, 1);
  r('#e2c78f', 10, 11);
  r('#e2c78f', 3, 6);
});

// The arena's edge: jungle leaves.
const jungle = art(16, 16, (r) => {
  r('#1d5a35', 0, 0, 16, 16);
  for (const [x, y] of [[1, 1], [9, 0], [5, 6], [12, 7], [0, 11], [8, 12]]) {
    r('#2f8a4c', x, y + 1, 4, 2);
    r('#2f8a4c', x + 1, y, 2, 4);
    r('#58b868', x + 1, y + 1, 2, 1);
    r('#123f25', x, y + 3);
    r('#123f25', x + 3, y + 3);
  }
});

// The fixed pillars: carved tiki stones.
const tiki = art(16, 16, (r) => {
  r('#5f6f68', 0, 0, 16, 16);
  r('#93a69c', 0, 0, 16, 2);
  r('#93a69c', 0, 0, 2, 16);
  r('#3d4a45', 0, 14, 16, 2);
  r('#3d4a45', 14, 0, 2, 16);
  r('#26302c', 3, 4, 4, 1);
  r('#26302c', 9, 4, 4, 1);
  r('#26302c', 4, 5, 2, 2);
  r('#26302c', 10, 5, 2, 2);
  r('#93a69c', 7, 5, 2, 4);
  r('#26302c', 4, 10, 8, 3);
  for (const x of [5, 8, 10]) r('#c9d6ce', x, 10);
  r('#4f9a55', 0, 0, 5, 1); // moss
  r('#4f9a55', 0, 1, 2, 2);
});

const ITEM_ART = {
  speed: (r) => { // banana
    r('#6b3f22', 10, 3, 1, 2); r('#ffe14d', 9, 5, 3, 3); r('#ffe14d', 8, 7, 3, 3);
    r('#ffe14d', 5, 9, 5, 2); r('#e0b020', 5, 11, 4, 1); r('#e0b020', 9, 10, 2, 1); r('#6b3f22', 4, 9, 1, 2);
  },
};
const ITEM_BG = { speed: '#1f6b4a' };

const item = (type) => art(16, 16, (r) => {
  r(INK, 1, 1, 14, 14);
  r('#fff8e6', 2, 2, 12, 12);
  r(ITEM_BG[type], 3, 3, 10, 10);
  ITEM_ART[type](r);
});

export const sprites = {
  floor,
  jungle,
  tiki,

  items: Object.fromEntries(Object.keys(ITEM_ART).map((t) => [t, item(t)])),
  guys: COLORS.map((c) => [1, 2, 3, 4].map((d) => [0, 1, 2].map((s) => monkey(c, d, s)))),
  coconuts: COLORS.map((c) => [coconut(c, false), coconut(c, true)]),
};

// Body, highlight and end of each weapon, so you can tell who has what.
const GUNS = { bazooka: ['#5d7a45', '#7f9c62', '#3d5230'], laser: ['#e4e9ee', '#ffffff', '#59636f'] };

/** Which of the four pictures to use for an angle: 0 is down the board, then anticlockwise. */
const dirOf = (aim) => [3, 2, 1, 4][((Math.round(aim / (Math.PI / 2)) % 4) + 4) % 4];

/** Draw a monkey on its ball, whose middle is at (cx, cy) in screen pixels. `recoil` and `charge` are 0 to 1. */
export function drawGuy(g, color, aim, moving, time, cx, cy, weapon, recoil = 0, charge = 0) {
  const step = moving ? [1, 0, 2, 0][Math.floor(time / 90) % 4] : 0, dir = dirOf(aim);
  const img = sprites.guys[color][dir - 1][step];
  const w = img.width * PX, h = img.height * PX;
  g.fillStyle = 'rgba(0,0,0,0.3)';
  g.fillRect(Math.round(cx - 5 * PX), Math.round(cy + 5 * PX), 10 * PX, 2 * PX);
  const [body, light, end] = GUNS[weapon], band = weapon === 'laser' ? NEON[color] : COLORS[color];
  const gun = () => {
    g.save();
    g.translate(Math.round(cx), Math.round(cy - (dir === 1 ? 11 : 5) * PX)); // so the face shows, or the end over the head
    g.rotate(Math.PI / 2 - aim);
    const back = -recoil * 3 * PX;
    for (const [fill, x, y, bw, bh] of [
      [INK, -3, -3, 15, 6], [body, -2, -2, 10, 4], [light, -2, -2, 10, 1],
      [band, 1, -2, 3, 4], [end, 8, -2, 3, 4],
    ]) {
      g.fillStyle = fill;
      g.fillRect(x * PX + back, y * PX, bw * PX, bh * PX);
    }
    if (charge) { // the end lights up
      const size = (2 + 5 * charge) * PX;
      g.fillStyle = NEON[color];
      g.fillRect(12 * PX + back - size / 2, -size / 2, size, size);
      g.fillStyle = '#ffffff';
      g.fillRect(12 * PX + back - size / 4, -size / 4, size / 2, size / 2);
    }
    g.restore();
  };
  if (dir === 1) gun(); // held in front, so behind it as we see it
  g.drawImage(img, Math.round(cx - w / 2), Math.round(cy - (BALL_Y + 1) * PX), w, h);
  if (dir !== 1) gun();
}
