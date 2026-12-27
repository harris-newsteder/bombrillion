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

// Astronaut: 14 x 18. dir 1 up, 2 right, 3 down, 4 left. step 0 standing, 1/2 walking.
function astronaut(color, dir, step) {
  const dark = shade(color, 0.68);
  const glass = '#1d3a52', shine = '#a9e4ff', pack = '#aab7c0';
  return outlined(art(14, 18, (r) => {
    const l = step === 1 ? 1 : 0, rt = step === 2 ? 1 : 0;
    const side = dir === 2 || dir === 4;
    // legs
    if (side) {
      r(dark, step ? 3 : 5, 14, 3, 3 - l);
      r(dark, step ? 8 : 6, 14, 3, 3 - rt);
    } else {
      r(dark, 4, 14, 2, 4 - l);
      r(dark, 8, 14, 2, 4 - rt);
    }
    // body and arms
    if (side) {
      const back = dir === 2 ? 2 : 10;
      r(pack, back, 9, 2, 5);
      r(color, 4, 9, 6, 6);
      r(dark, 6, 10 + l, 2, 3);
    } else {
      r(color, 3, 9, 8, 6);
      r(dark, 1, 10 - l, 2, 3);
      r(dark, 11, 10 - rt, 2, 3);
      if (dir === 1) r(pack, 4, 9, 6, 5);
      else { r('#f4f7f9', 5, 11, 4, 2); r('#f25f4c', 5, 11); }
    }
    // helmet
    r(color, 3, 0, 8, 9);
    r(color, 2, 1, 10, 7);
    r(dark, 3, 8, 8, 1);
    if (dir === 3) { r(glass, 3, 2, 8, 5); r(shine, 4, 3, 2, 1); r(shine, 4, 4); }
    if (dir === 2) { r(glass, 7, 2, 5, 5); r(shine, 8, 3, 2, 1); }
    if (dir === 4) { r(glass, 2, 2, 5, 5); r(shine, 3, 3, 2, 1); }
    if (dir === 1) r(dark, 5, 3, 4, 1);
  }));
}

// Rocket: 10 x 14, with fins in the owner's colour.
const rocket = (color, hot) => outlined(art(10, 14, (r) => {
  const body = hot ? '#ffd9d2' : '#eef3f6', side = hot ? '#ff9c8f' : '#b9c6ce';
  r(color, 0, 9, 10, 4);
  r(shade(color, 0.68), 7, 9, 3, 4);
  r(body, 2, 3, 6, 9);
  r(side, 6, 3, 2, 9);
  r('#f25f4c', 3, 1, 4, 2);
  r('#f25f4c', 4, 0, 2, 1);
  r('#1d3a52', 4, 5, 2, 2);
  r('#56636d', 3, 12, 4, 2);
}));

const floor = (alt) => art(16, 16, (r) => {
  const base = alt ? '#34434e' : '#394955';
  r(base, 0, 0, 16, 16);
  r('#2c3943', 0, 15, 16, 1);
  r('#2c3943', 15, 0, 1, 16);
  r('#465966', 1, 1);
  r('#465966', 13, 1);
  r('#465966', 1, 13);
  r('#465966', 13, 13);
});

const wall = art(16, 16, (r) => {
  r('#8ea1ae', 0, 0, 16, 16);
  r('#c6d3db', 0, 0, 16, 2);
  r('#c6d3db', 0, 0, 2, 16);
  r('#566773', 0, 14, 16, 2);
  r('#566773', 14, 0, 2, 16);
  r('#7a8d9a', 4, 4, 8, 8);
  r('#566773', 4, 4, 8, 1);
  r('#566773', 4, 4, 1, 8);
});

const crate = art(16, 16, (r) => {
  r('#6e431c', 0, 0, 16, 16);
  r('#c98a3c', 1, 1, 14, 13);
  r('#e2aa5b', 1, 1, 14, 1);
  r('#9c642a', 1, 5, 14, 1);
  r('#9c642a', 1, 10, 14, 1);
  r('#8a5522', 3, 1, 2, 13);
  r('#8a5522', 11, 1, 2, 13);
  r('#e9d9b8', 6, 6, 4, 3);
});

const ITEM_ART = {
  rocket: (r) => {
    r('#f25f4c', 7, 3, 2, 1); r('#eef3f6', 6, 4, 4, 6); r('#1d3a52', 7, 5, 2, 2);
    r('#f25f4c', 5, 8, 1, 3); r('#f25f4c', 10, 8, 1, 3); r('#ffb02e', 7, 10, 2, 2);
  },
  range: (r) => {
    r('#f25f4c', 5, 6, 6, 6); r('#f25f4c', 7, 3, 2, 3); r('#ffb02e', 6, 8, 4, 4); r('#fff3c4', 7, 10, 2, 2);
  },
  speed: (r) => {
    r('#ffe14d', 8, 3, 3, 2); r('#ffe14d', 7, 5, 3, 2); r('#ffe14d', 5, 7, 6, 2);
    r('#ffe14d', 7, 9, 2, 2); r('#ffe14d', 6, 11, 2, 1);
  },
  kick: (r) => {
    r('#eef3f6', 5, 3, 4, 6); r('#eef3f6', 5, 8, 7, 3); r('#f25f4c', 5, 4, 4, 1); r('#7d8d98', 5, 11, 7, 1);
  },
};
const ITEM_BG = { rocket: '#24566e', range: '#4b2a2a', speed: '#2b5a40', kick: '#5a4a24' };

const item = (type) => art(16, 16, (r) => {
  r(INK, 1, 1, 14, 14);
  r('#eef3f6', 2, 2, 12, 12);
  r(ITEM_BG[type], 3, 3, 10, 10);
  ITEM_ART[type](r);
});

export const sprites = {
  floor: [floor(false), floor(true)],
  wall,
  crate,
  items: Object.fromEntries(Object.keys(ITEM_ART).map((t) => [t, item(t)])),
  guys: COLORS.map((c) => [1, 2, 3, 4].map((d) => [0, 1, 2].map((s) => astronaut(c, d, s)))),
  rockets: COLORS.map((c) => [rocket(c, false), rocket(c, true)]),
};

/** Draw an astronaut whose feet rest on the tile centred at (cx, cy), in screen pixels. */
export function drawGuy(g, color, dir, moving, time, cx, cy) {
  const step = moving ? [1, 0, 2, 0][Math.floor(time / 90) % 4] : 0;
  const img = sprites.guys[color][dir - 1][step];
  const w = img.width * PX, h = img.height * PX;
  g.fillStyle = 'rgba(0,0,0,0.3)';
  g.fillRect(Math.round(cx - 5 * PX), Math.round(cy + 5 * PX), 10 * PX, 2 * PX);
  g.drawImage(img, Math.round(cx - w / 2), Math.round(cy + 7 * PX - h), w, h);
}
