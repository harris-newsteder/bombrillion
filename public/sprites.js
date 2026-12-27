// All art is drawn in code on tiny canvases, then scaled up 3x for the board.
import { COLORS } from './shared.js';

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

const FUR = '#6b3f22', FUR_DARK = '#4a2914', SKIN = '#e0a878';
const EYE = '#ffe14d', PUPIL = '#e0201b';

// Evil monkey in a ball: 16 x 16. dir 1 up, 2 right, 3 down, 4 left. step 0 still, 1/2 rolling.
function monkey(color, dir, step) {
  if (dir === 4) return flipped(monkey(color, 2, step));
  const dark = shade(color, 0.68);
  return outlined(art(16, 16, (r) => {
    disc(r, color, 8, 8, 8);
    disc(r, pale(color, 0.7), 8, 8, 7);
    r(FUR_DARK, 5, 11, 6, 3); // body
    if (dir === 2) {
      r(FUR_DARK, 2, 8, 1, 3); // tail
      r(FUR_DARK, 3, 10, 2, 1);
      r(FUR, 5, 2, 6, 1);
      r(FUR, 4, 3, 8, 8);
      r(SKIN, 9, 5, 4, 5);
      r(SKIN, 13, 7, 1, 3);
      r(SKIN, 5, 6, 2, 2); // ear
      r(FUR_DARK, 5, 8, 2, 1);
      r(EYE, 10, 5, 2, 2);
      r(PUPIL, 11, 6);
      r(INK, 9, 4, 2, 1); // scowl
      r(INK, 11, 5, 2, 1);
      r(INK, 10, 8, 4, 1);
      r('#ffffff', 12, 8);
    } else {
      r(FUR, 1, 5, 2, 3); // ears
      r(FUR, 13, 5, 2, 3);
      r(FUR, 4, 2, 8, 1);
      r(FUR, 3, 3, 10, 8);
      if (dir === 1) {
        r(FUR_DARK, 5, 4, 6, 1);
        r(FUR_DARK, 7, 8, 2, 4); // tail
        r(FUR_DARK, 9, 8, 2, 1);
      } else {
        r(SKIN, 2, 6);
        r(SKIN, 13, 6);
        r(SKIN, 4, 5, 8, 5);
        r(EYE, 4, 5, 3, 2);
        r(EYE, 9, 5, 3, 2);
        r(PUPIL, 6, 6);
        r(PUPIL, 9, 6);
        r(INK, 3, 4, 3, 1); // scowl
        r(INK, 6, 5);
        r(INK, 10, 4, 3, 1);
        r(INK, 9, 5);
        r(INK, 5, 8, 6, 2); // grin
        r('#ffffff', 5, 8);
        r('#ffffff', 7, 8, 2, 1);
        r('#ffffff', 10, 8);
      }
    }
    // The solid lower shell shows whose ball it is, and its notches make it roll.
    disc(r, color, 8, 8, 8, 12);
    disc(r, dark, 8, 8, 8, 15);
    for (const x of [3, 7, 11]) r(dark, x + (step === 1 ? 1 : step === 2 ? -1 : 0), 13, 2, 1);
    r('#ffffff', 3, 3, 2, 1); // shine
    r('#ffffff', 2, 4);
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

const floor = (alt) => art(16, 16, (r) => {
  r(alt ? '#d3b577' : '#dabd80', 0, 0, 16, 16);
  const grain = alt ? '#c4a566' : '#cbad6f';
  for (const [x, y] of alt ? [[3, 4], [11, 2], [8, 10], [13, 13]] : [[2, 11], [6, 3], [12, 7], [9, 14]]) {
    r(grain, x, y, 2, 1);
  }
  r('#ead5a4', alt ? 5 : 10, alt ? 13 : 11);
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

// What the volcano throws.
const boulder = art(16, 16, (r) => {
  r('#2b2320', 0, 0, 16, 16);
  r('#5a4a44', 1, 1, 13, 13);
  r('#7a665d', 2, 1, 9, 2);
  r('#7a665d', 1, 2, 2, 8);
  for (const [x, y, w, h] of [[5, 4, 1, 4], [6, 7, 4, 1], [9, 8, 1, 4], [10, 11, 3, 1], [3, 10, 3, 1]]) {
    r('#ff7a2e', x, y, w, h);
  }
  r('#ffd23f', 6, 7);
  r('#ffd23f', 9, 9);
});

// Bamboo crate.
const crate = art(16, 16, (r) => {
  r('#5b431a', 0, 0, 16, 16);
  for (const x of [1, 5, 9, 12]) {
    r('#b99a3e', x, 1, 3, 14);
    r('#dcc262', x, 1, 1, 14);
    r('#8a6c26', x, x % 2 ? 7 : 9, 3, 1);
  }
  r('#7a4a26', 0, 3, 16, 2);
  r('#7a4a26', 0, 11, 16, 2);
  r('#a56b3a', 0, 3, 16, 1);
  r('#a56b3a', 0, 11, 16, 1);
});

// Item types keep their original code names; 'rocket' is one more coconut bomb.
const ITEM_ART = {
  rocket: (r) => {
    r('#e9d9b8', 8, 3, 1, 2);
    disc(r, '#7a4a26', 8, 9, 4);
    r('#a56b3a', 6, 6, 2, 1);
    r(INK, 7, 8); r(INK, 9, 8); r(INK, 8, 10);
  },
  range: (r) => {
    r('#f25f4c', 5, 6, 6, 6); r('#f25f4c', 7, 3, 2, 3); r('#ffb02e', 6, 8, 4, 4); r('#fff3c4', 7, 10, 2, 2);
  },
  speed: (r) => { // banana
    r('#6b3f22', 10, 3, 1, 2); r('#ffe14d', 9, 5, 3, 3); r('#ffe14d', 8, 7, 3, 3);
    r('#ffe14d', 5, 9, 5, 2); r('#e0b020', 5, 11, 4, 1); r('#e0b020', 9, 10, 2, 1); r('#6b3f22', 4, 9, 1, 2);
  },
  kick: (r) => { // flip-flop
    r('#3da9fc', 6, 3, 4, 10); r('#3da9fc', 5, 4, 6, 4); r('#a9dcff', 6, 4, 4, 1);
    r('#f25f4c', 7, 5, 2, 1); r('#f25f4c', 6, 6, 1, 2); r('#f25f4c', 9, 6, 1, 2);
  },
};
const ITEM_BG = { rocket: '#bfe8d8', range: '#4b2a2a', speed: '#1f6b4a', kick: '#f3dfae' };

const item = (type) => art(16, 16, (r) => {
  r(INK, 1, 1, 14, 14);
  r('#fff8e6', 2, 2, 12, 12);
  r(ITEM_BG[type], 3, 3, 10, 10);
  ITEM_ART[type](r);
});

// The Gorilla: 20 x 20.
const gorilla = outlined(art(20, 20, (r) => {
  const fur = '#3a312d', light = '#5a4d47', skin = '#7d6a60';
  r(fur, 4, 7, 12, 10);
  r(fur, 1, 8, 4, 10);
  r(fur, 15, 8, 4, 10);
  r(fur, 5, 16, 4, 4);
  r(fur, 11, 16, 4, 4);
  r(light, 6, 10, 8, 5);
  r(fur, 5, 0, 10, 9);
  r(skin, 6, 3, 8, 5);
  r(INK, 6, 2, 8, 1);
  r('#ff2a1a', 7, 3, 2, 2);
  r('#ff2a1a', 11, 3, 2, 2);
  r(INK, 7, 6, 6, 1);
  r('#ffffff', 7, 6);
  r('#ffffff', 12, 6);
}));

export const sprites = {
  gorilla,
  floor: [floor(false), floor(true)],
  jungle,
  tiki,
  boulder,
  crate,
  items: Object.fromEntries(Object.keys(ITEM_ART).map((t) => [t, item(t)])),
  guys: COLORS.map((c) => [1, 2, 3, 4].map((d) => [0, 1, 2].map((s) => monkey(c, d, s)))),
  rockets: COLORS.map((c) => [coconut(c, false), coconut(c, true)]),
};
/** Draw a monkey whose ball rests on the tile centred at (cx, cy), in screen pixels. */
export function drawGuy(g, color, dir, moving, time, cx, cy) {
  const step = moving ? [1, 0, 2, 0][Math.floor(time / 90) % 4] : 0;
  const img = sprites.guys[color][dir - 1][step];
  const w = img.width * PX, h = img.height * PX;
  g.fillStyle = 'rgba(0,0,0,0.3)';
  g.fillRect(Math.round(cx - 5 * PX), Math.round(cy + 5 * PX), 10 * PX, 2 * PX);
  g.drawImage(img, Math.round(cx - w / 2), Math.round(cy + 7 * PX - h), w, h);
}
