// The 3D view: a small WebGL2 renderer, and the models it draws, all made in code.
// One unit is one tile. x runs right, y up, and z towards the viewer (the board's y).
import { W, H, ARENA, BLAST_TICKS, BLAST_RADIUS, COLORS, NEON, WEAPONS, RADIUS as BALL, stones } from './shared.js';

const SEE_THROUGH = { alpha: true, antialias: true, premultipliedAlpha: true };
const FLOATS = 20; // per instance: a 4x4 matrix, then red, green, blue and glow
const WATER = 2; // a glow value that means "draw this as the sea"

// ---------- maths (4x4 matrices, stored by column) ----------

function multiply(a, b) {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

/** Scale, then turn (z, x, then y), then move. */
function transform([x, y, z], [sx, sy, sz] = [1, 1, 1], [ax, ay, az] = [0, 0, 0]) {
  const cx = Math.cos(ax), nx = Math.sin(ax), cy = Math.cos(ay), ny = Math.sin(ay), cz = Math.cos(az), nz = Math.sin(az);
  const a = [cy, 0, -ny], b = [ny * nx, cx, cy * nx];
  return new Float32Array([
    (cz * a[0] + nz * b[0]) * sx, nz * b[1] * sx, (cz * a[2] + nz * b[2]) * sx, 0,
    (cz * b[0] - nz * a[0]) * sy, cz * b[1] * sy, (cz * b[2] - nz * a[2]) * sy, 0,
    ny * cx * sz, -nx * sz, cy * cx * sz, 0,
    x, y, z, 1,
  ]);
}

/** Turn by `angle` around a unit axis lying in the ground plane. */
function roll(ax, az, angle) {
  const c = Math.cos(angle), s = Math.sin(angle), k = 1 - c;
  return new Float32Array([
    c + ax * ax * k, az * s, ax * az * k, 0,
    -az * s, c, ax * s, 0,
    ax * az * k, -ax * s, c + az * az * k, 0,
    0, 0, 0, 1,
  ]);
}

const unit = (v) => { const l = Math.hypot(...v); return v.map((n) => n / l); };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function lookAt(eye, target) {
  const z = unit(eye.map((n, i) => n - target[i])), x = unit(cross([0, 1, 0], z)), y = cross(z, x);
  return new Float32Array([
    x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1,
  ]);
}

function perspective(fov, aspect, near, far) {
  const f = 1 / Math.tan(fov / 2);
  return new Float32Array([
    f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0,
  ]);
}

function orthographic(w, h, near, far) {
  return new Float32Array([1 / w, 0, 0, 0, 0, 1 / h, 0, 0, 0, 0, -2 / (far - near), 0, 0, 0, -(far + near) / (far - near), 1]);
}

function project(m, [x, y, z]) {
  const w = m[3] * x + m[7] * y + m[11] * z + m[15];
  return [(m[0] * x + m[4] * y + m[8] * z + m[12]) / w, (m[1] * x + m[5] * y + m[9] * z + m[13]) / w];
}

/** A camera whose picture is zoomed and shifted until `points` exactly fill it. */
function fittedCamera(eye, target, aspect, points) {
  const vp = multiply(perspective(0.5, aspect, 5, 90), lookAt(eye, target));
  const seen = points.map((p) => project(vp, p));
  const xs = seen.map((p) => p[0]), ys = seen.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const zoom = Math.min(1.98 / (x1 - x0), 1.98 / (y1 - y0));
  const crop = transform([-zoom * (x0 + x1) / 2, -zoom * (y0 + y1) / 2, 0], [zoom, zoom, 1]);
  return { eye, vp: multiply(crop, vp) };
}

// ---------- shapes ----------

function shapes() {
  const make = (build) => {
    const data = [];
    build((points, normals) => points.forEach((p, i) => data.push(...p, ...(normals ? normals[i] : unit(
      cross(points[1].map((n, j) => n - points[0][j]), points[2].map((n, j) => n - points[0][j])))))));
    return new Float32Array(data);
  };
  const ball = (across, down, smooth, bump = () => 1) => make((tri) => {
    const at = (i, j) => {
      const a = (i % across) / across * Math.PI * 2, b = j / down * Math.PI, r = bump(i % across, j);
      return [Math.sin(b) * Math.cos(a) * r, Math.cos(b) * r, Math.sin(b) * Math.sin(a) * r];
    };
    for (let i = 0; i < across; i++) {
      for (let j = 0; j < down; j++) {
        const q = [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)];
        for (const t of [[q[0], q[1], q[2]], [q[0], q[2], q[3]]]) {
          if (j === 0 && t[1] === q[1]) continue; // no area at the poles
          if (j === down - 1 && t[1] === q[2]) continue;
          tri(t, smooth ? t.map(unit) : null);
        }
      }
    }
  });
  /** A round column from y = 0 to 1. */
  const column = () => make((tri) => {
    const n = 14, at = (i, y) => [Math.cos(i / n * Math.PI * 2), y, Math.sin(i / n * Math.PI * 2)];
    const up = [0, 1, 0];
    for (let i = 0; i < n; i++) {
      const a = at(i, 0), b = at(i + 1, 0), c = at(i + 1, 1), d = at(i, 1);
      tri([a, b, c], [a, b, b]);
      tri([a, c, d], [a, b, a]);
      tri([d, c, up], [up, up, up]);
    }
  });
  return {
    box: make((tri) => {
      for (const axis of [0, 1, 2]) {
        for (const s of [-1, 1]) {
          const at = (u, v) => { const p = []; p[axis] = s / 2; p[(axis + 1) % 3] = u / 2; p[(axis + 2) % 3] = v / 2; return p; };
          const normal = [0, 0, 0];
          normal[axis] = s;
          const all = [normal, normal, normal];
          tri([at(-1, -1), at(1, -1), at(1, 1)], all);
          tri([at(-1, -1), at(1, 1), at(-1, 1)], all);
        }
      }
    }),
    ball: ball(20, 14, true),
    rock: ball(8, 6, false, (i, j) => 0.86 + ((i * 37 + j * 53) % 11) / 38),
    tube: column(),
  };
}

// ---------- shaders ----------

const VERTEX = `#version 300 es
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
layout(location=2) in mat4 model;
layout(location=6) in vec4 tint;
uniform mat4 camera, sunCamera;
out vec3 world, facing, local;
out vec4 color, sunSpot;
void main() {
  vec4 p = model * vec4(position, 1.0);
  mat3 m = mat3(model);
  world = p.xyz;
  local = position;
  facing = m * (normal / vec3(dot(m[0], m[0]), dot(m[1], m[1]), dot(m[2], m[2])));
  color = tint;
  sunSpot = sunCamera * vec4(world + normalize(facing) * 0.03, 1.0);
  gl_Position = camera * p;
}`;

const SHARED = `#version 300 es
precision highp float;
precision highp sampler2DShadow;
in vec3 world, facing, local;
in vec4 color, sunSpot;
uniform vec3 eye;
uniform float time;
out vec4 result;
const vec3 SUN = vec3(-0.41, 0.82, 0.40);
vec3 screen(vec3 c) { return pow(min(c, 1.0), vec3(1.0 / 2.2)); }
`;

const SOLID = `${SHARED}
uniform sampler2DShadow shadows;
uniform vec4 glows[8]; // where a shot lights things up, and how strongly
uniform vec3 glowColor;
float sunlight() {
  vec3 p = sunSpot.xyz * 0.5 + 0.5;
  float sum = 0.0;
  for (int i = 0; i < 4; i++) {
    vec2 o = vec2(float(i & 1) - 0.5, float(i >> 1) - 0.5) / 1100.0;
    sum += texture(shadows, vec3(p.xy + o, p.z - 0.0015));
  }
  return sum / 4.0;
}
void main() {
  if (color.a > 1.5) {
    vec2 far = max(max(vec2(-1.3) - world.xz, world.xz - vec2(${W}.3, ${H}.3)), 0.0);
    float shore = length(far);
    float wave = sin(world.x * 1.9 + time) + sin(world.z * 2.6 - time * 1.3 + sin(world.x * 1.3));
    vec3 c = mix(vec3(0.05, 0.55, 0.55), vec3(0.01, 0.17, 0.26), smoothstep(0.0, 3.0, shore));
    c += 0.10 * smoothstep(1.3, 1.9, wave);
    c = mix(c, vec3(0.85, 0.95, 0.92), 1.0 - smoothstep(0.04, 0.2, abs(shore - 0.3 - 0.1 * sin(time * 1.4 + world.x + world.z))));
    result = vec4(screen(c), 1.0);
    return;
  }
  vec3 n = normalize(facing);
  vec3 light = mix(vec3(0.34, 0.28, 0.22), vec3(0.42, 0.50, 0.60), n.y * 0.5 + 0.5);
  light += vec3(1.05, 0.94, 0.74) * max(dot(n, SUN), 0.0) * sunlight();
  for (int i = 0; i < 8; i++) {
    vec3 d = glows[i].xyz - world;
    light += glowColor * glows[i].w * (0.5 + 0.5 * dot(n, normalize(d))) / (1.0 + 1.5 * dot(d, d));
  }
  vec3 shine = vec3(0.10) * pow(max(dot(reflect(-SUN, n), normalize(eye - world)), 0.0), 24.0);
  result = vec4(screen(mix(color.rgb * light + shine, color.rgb, color.a)), 1.0);
}`;

// The ball under a monkey, with a band and caps that show it rolling.
const BEACH = `${SHARED}
void main() {
  vec3 n = normalize(facing), v = normalize(eye - world);
  float band = 1.0 - smoothstep(0.16, 0.19, abs(local.y));
  float cap = smoothstep(0.80, 0.83, abs(local.y));
  vec3 c = mix(color.rgb, color.rgb * 0.38, band);
  c = mix(c, vec3(1.0, 0.92, 0.78), cap);
  c *= 0.42 + 0.75 * max(dot(n, SUN), 0.0);
  c += 0.7 * pow(max(dot(reflect(-SUN, n), v), 0.0), 50.0);
  result = vec4(screen(c), 1.0);
}`;

const NOTHING = `#version 300 es
precision mediump float;
void main() {}`;

// ---------- models ----------

const palette = new Map();
/** '#rrggbb' to the linear numbers that lighting needs. */
function rgb(hex) {
  let c = palette.get(hex);
  if (!c) {
    c = [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255) ** 2.2);
    palette.set(hex, c);
  }
  return c;
}

/** A list of shapes to draw. `at` places a shape within `base`, the matrix of the whole model. */
class Batch {
  constructor() { this.lists = {}; }

  clear() { for (const k in this.lists) this.lists[k].length = 0; }

  put(shape, matrix, color, glow = 0) {
    (this.lists[shape] ??= []).push(...matrix, ...(typeof color === 'string' ? rgb(color) : color), glow);
  }

  at(base, shape, color, position, size, turn, glow) {
    this.put(shape, multiply(base, transform(position, size, turn)), color, glow);
  }
}

const cube = (s) => [s, s, s];

/** A squat stone, so it hides little, with its face carved on top where the camera sees it. */
function tiki(b, x, z) {
  const m = transform([x, 0, z], [1, 1.5, 1]), light = '#a9bab0', dark = '#26302c';
  b.at(m, 'box', '#7f9188', [0, 0.24, 0], [0.92, 0.48, 0.92]);
  b.at(m, 'box', '#8fa297', [0, 0.49, 0], [0.84, 0.06, 0.84]);
  for (const s of [-1, 1]) {
    b.at(m, 'box', light, [s * 0.2, 0.55, -0.24], [0.34, 0.1, 0.1], [0, -s * 0.25, 0]); // brow
    b.at(m, 'box', dark, [s * 0.21, 0.52, -0.1], [0.24, 0.03, 0.17]);
    b.at(m, 'ball', '#ff9a3d', [s * 0.2, 0.53, -0.09], [0.07, 0.03, 0.06], undefined, 0.8);
    b.at(m, 'box', '#4f9a55', [s * 0.36, 0.51, s * 0.34], [0.2, 0.05, 0.2]); // moss
  }
  b.at(m, 'box', light, [0, 0.55, -0.02], [0.13, 0.12, 0.26]); // nose
  b.at(m, 'box', dark, [0, 0.52, 0.25], [0.52, 0.03, 0.2]);
  for (const s of [-0.17, 0, 0.17]) b.at(m, 'box', '#e4eee6', [s, 0.54, 0.2], [0.1, 0.03, 0.09]);
}
function jungle(b, x, z) {
  const m = transform([x, 0, z]), n = (x * 7 + z * 13) % 5;
  b.at(m, 'box', '#3f7a3a', [0, 0.1, 0], [1, 0.3, 1]);
  for (let i = 0; i < 3; i++) {
    const a = i * 2.1 + n;
    b.at(m, 'rock', ['#2f8a4c', '#3fa35a', '#23733d'][(i + n) % 3],
      [Math.cos(a) * 0.24, 0.32, Math.sin(a) * 0.24], [0.3, 0.26 + 0.04 * ((i + n) % 3), 0.3], [0, a, 0]);
  }
  if (n === 1) b.at(m, 'ball', '#ff5f8a', [0.1, 0.6, 0.12], cube(0.08), undefined, 0.2);
  const side = x === 0 ? -1 : x === W - 1 ? 1 : 0;
  // Palms lean away from the arena, and none stand in front, where they'd hide players.
  if (z < H - 1 && (side ? z % 4 === 0 : z === 0 && x % 4 === 3)) {
    const p = multiply(m, transform([side * 0.2, 0.2, side ? 0 : -0.25], cube(1), [side ? 0 : -0.15, 0, -side * 0.2]));
    b.at(p, 'tube', '#9a6b3f', [0, 0, 0], [0.09, 1.32, 0.09]);
    for (let i = 0; i < 7; i++) {
      const leaf = multiply(p, transform([0, 1.35, 0], cube(1), [0, i * 0.9, 0]));
      b.at(leaf, 'ball', i % 2 ? '#3fae58' : '#59c46a', [0, 0.03, 0.3], [0.1, 0.03, 0.34], [0.15, 0, 0]);
      b.at(leaf, 'ball', i % 2 ? '#36994d' : '#4bb55d', [0, -0.1, 0.62], [0.07, 0.03, 0.2], [0.8, 0, 0]);
    }
    b.at(p, 'ball', '#6b3f22', [0.09, 1.25, 0.09], cube(0.09));
    b.at(p, 'ball', '#6b3f22', [-0.1, 1.25, 0.06], cube(0.09));
  }
}

function coconut(b, m, color, hot, now) {
  b.at(m, 'ball', hot ? '#ff5a3c' : '#80502b', [0, 0.36, 0], cube(0.36), undefined, hot ? 0.6 : 0);
  b.at(m, 'tube', color, [0, 0.3, 0], [0.372, 0.1, 0.372], undefined, 0.15);
  for (const [x, y] of [[-0.09, 0.6], [0.09, 0.6], [0, 0.5]]) {
    b.at(m, 'ball', '#1c110a', [x, y, Math.sqrt(0.355 ** 2 - x * x - (y - 0.36) ** 2)], cube(0.045));
  }
  b.at(m, 'tube', '#e9d9b8', [0, 0.7, -0.04], [0.03, 0.18, 0.03], [-0.3, 0, 0]);
  b.at(m, 'ball', '#ffd23f', [0, 0.89, -0.1], cube(0.06 + 0.03 * Math.sin(now / 25)), undefined, 1);
}

function upgrade(b, type, x, z, now) {
  const pad = { speed: '#3fbf7f' }[type];
  b.put('tube', transform([x, 0.01, z], [0.42, 0.05, 0.42]), '#fff8e6');
  b.put('tube', transform([x, 0.03, z], [0.35, 0.05, 0.35]), pad, 0.35);
  const m = transform([x, 0.2 + 0.05 * Math.sin(now / 260 + x), z], cube(1.1), [0.9, Math.sin(now / 500 + x) * 0.4, 0]);
  if (type === 'speed') {
    for (let i = 0; i < 7; i++) { // a banana is a row of balls along a curve
      const a = -1.1 + i * 0.37, r = 0.1 - Math.abs(i - 3) * 0.013;
      b.at(m, 'ball', '#ffdc3a', [Math.sin(a) * 0.3, 0.46 - Math.cos(a) * 0.3, 0], [r * 1.25, r, r], [0, 0, a], 0.1);
    }
    b.at(m, 'ball', '#6b3f22', [0.31, 0.37, 0], cube(0.045));
  }
}

/** A cute little monkey, `m` being its middle. Its feet are 0.36 below that. */
function monkey(b, m, color, now, moving) {
  const fur = '#8f5429', skin = '#ffd9ae', ink = '#20130d';
  const swing = moving ? Math.sin(now / 55) * 0.6 : 0;
  const blink = (now / 1000 + parseInt(color.slice(1), 16) % 37 / 10) % 3.7 < 0.13; // not all at once
  b.at(m, 'ball', color, [0, -0.2, 0], [0.14, 0.13, 0.12]); // a shirt in the player's colour
  for (const s of [-1, 1]) {
    b.at(m, 'ball', fur, [s * 0.15, -0.18, s * swing * 0.12 + 0.05], [0.045, 0.09, 0.045], [s * swing, 0, s * 0.7]);
    b.at(m, 'ball', fur, [s * 0.075, -0.31, 0.03 - s * swing * 0.14], [0.06, 0.05, 0.085]);
    b.at(m, 'ball', fur, [s * 0.265, 0.07, -0.01], [0.1, 0.11, 0.05]);
    b.at(m, 'ball', '#ffb79a', [s * 0.27, 0.07, 0.03], [0.065, 0.075, 0.03]);
    b.at(m, 'ball', skin, [s * 0.085, 0.09, 0.11], [0.115, 0.125, 0.12]);
    b.at(m, 'ball', ink, [s * 0.085, 0.09, 0.215], [0.043, blink ? 0.01 : 0.066, 0.03]);
    if (!blink) {
      b.at(m, 'ball', '#ffffff', [s * 0.085 + 0.012, 0.118, 0.236], [0.018, 0.022, 0.009], undefined, 1); // shine
      b.at(m, 'ball', '#ffffff', [s * 0.085 - 0.014, 0.062, 0.236], [0.01, 0.01, 0.009], undefined, 1);
    }
    b.at(m, 'ball', '#ff8f8f', [s * 0.155, 0.005, 0.185], [0.035, 0.024, 0.02], [0, s * 0.6, 0], 0.3); // cheeks
  }
  b.at(m, 'ball', fur, [0, 0.08, 0], [0.26, 0.24, 0.2]);
  for (const s of [-1, 0, 1]) b.at(m, 'ball', fur, [s * 0.035, 0.335, 0.02], [0.022, 0.06, 0.022], [0, 0, -s * 0.6]); // a tuft of hair
  b.at(m, 'ball', skin, [0, -0.02, 0.12], [0.15, 0.09, 0.12]);
  b.at(m, 'ball', '#a5603a', [0, 0.02, 0.232], [0.02, 0.013, 0.013]);
  for (let i = -3; i <= 3; i++) { // smile
    b.at(m, 'ball', ink, [i * 0.016, -0.055 + i * i * 0.0032, 0.234 - i * i * 0.001], cube(0.0105));
  }
  for (let i = 0; i < 4; i++) { // tail
    b.at(m, 'ball', fur, [Math.sin(i + now / 250) * 0.03, -0.24 + i * 0.05, -0.14 - Math.sin(i * 0.9) * 0.08], cube(0.032));
  }
}

/** Held over the shoulder of the monkey at `m`. `recoil` runs from 1 at the shot down to 0. */
function gun(b, m, weapon, color, neon, recoil, charge) {
  const laser = weapon === 'laser', body = laser ? '#e4e9ee' : '#55713f', end = laser ? '#59636f' : '#3d5230';
  const tube = multiply(m, transform([0.2, 0.06, -0.24 - recoil * 0.14], cube(1), [Math.PI / 2, 0, 0])); // so y points ahead
  b.at(tube, 'tube', body, [0, 0, 0], [0.085, 0.72, 0.085]);
  b.at(tube, 'tube', end, [0, 0.66, 0], [0.115, 0.12, 0.115]);
  b.at(tube, 'tube', end, [0, -0.05, 0], [0.11, 0.1, 0.11]);
  b.at(tube, 'tube', laser ? neon : color, [0, 0.3, 0], [0.093, 0.12, 0.093], undefined, laser ? 0.6 + 0.4 * charge : 0.15);
  b.at(tube, 'tube', '#14180f', [0, 0.781, 0], [0.08, 0.004, 0.08]);
  if (charge) b.at(tube, 'ball', charge > 0.85 ? '#ffffff' : neon, [0, 0.8, 0], cube(0.06 + 0.13 * charge), undefined, 1);
  b.at(m, 'ball', '#8f5429', [0.17, -0.05, 0.2 - recoil * 0.14], cube(0.055)); // hand
}

/** A round blast. The ring on the sand shows exactly how far it reaches. */
function blast(b, x, z, radius, age, now) {
  const grow = Math.min(1, age * 5 + 0.25), fade = Math.min(1, (1 - age) * 1.8), s = grow * fade;
  b.put('tube', transform([x, 0.012, z], [radius * grow, 0.012, radius * grow]), '#ff7a2e', 0.9 * fade);
  b.put('rock', transform([x, 0.3, z], cube(radius * 0.55 * s), [0, now / 200, 0]), '#ffa21f', 1);
  b.put('ball', transform([x, 0.45, z], cube(radius * 0.42 * s)), '#fff3c4', 1);
  for (let i = 0; i < 9; i++) {
    const a = i * 0.698 + x, out = radius * 0.7 * grow, r = radius * 0.3 * s * (1 + 0.12 * Math.sin(now / 35 + i * 2));
    b.put('rock', transform([x + Math.cos(a) * out, 0.2, z + Math.sin(a) * out], cube(r), [a, now / 200, 0]), '#f0441f', 0.95);
    b.put('ball', transform([x + Math.cos(a) * out * 0.75, 0.32, z + Math.sin(a) * out * 0.75], cube(r * 0.75)), '#ffc23a', 1);
  }
}

/** A band `deep` wide around the inside of the arena, as [middle, size] boxes. */
function border(deep, height) {
  const { left, right, top, bottom } = ARENA, w = right - left, h = bottom - top, x = (left + right) / 2, z = (top + bottom) / 2;
  return [
    [[x, height / 2, top + deep / 2], [w, height, deep]], [[x, height / 2, bottom - deep / 2], [w, height, deep]],
    [[left + deep / 2, height / 2, z], [deep, height, h - deep * 2]], [[right - deep / 2, height / 2, z], [deep, height, h - deep * 2]],
  ];
}

function lava(b, deep, now) {
  for (const [middle, size] of border(deep, 0.05)) b.put('box', transform(middle, size), '#e8431a', 0.95);
  for (const [middle, size] of border(deep + 0.09, 0.03)) b.put('box', transform(middle, size), '#ffc23a', 1); // glowing edge
  for (let i = 0; i < 60; i++) { // bubbles, wherever it has reached
    const x = ARENA.left + (i * 7.31) % (W - 2), z = ARENA.top + (i * 4.77) % (H - 2);
    if (Math.min(x - ARENA.left, ARENA.right - x, z - ARENA.top, ARENA.bottom - z) > deep - 0.2) continue;
    const s = 0.05 + 0.12 * Math.max(0, Math.sin(now / 300 + i * 1.7));
    b.put('ball', transform([x, 0.03, z], cube(s)), i % 3 ? '#ff8a2a' : '#ffd23f', 1);
  }
}

// ---------- renderer ----------

/** Compile everything for one canvas. Throws if the browser can't do it. */
function createRenderer(canvas) {
  const gl = canvas.getContext('webgl2', SEE_THROUGH);
  if (!gl) throw new Error('WebGL2 is not available');

  const program = (fragment) => {
    const p = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, fragment]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, source);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'Shader failed');
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'Shaders failed to link');
    const at = {};
    for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) {
      const name = gl.getActiveUniform(p, i).name.replace('[0]', '');
      at[name] = gl.getUniformLocation(p, name);
    }
    return { p, at };
  };
  const solid = program(SOLID), beach = program(BEACH), shade = program(NOTHING);

  const meshes = {};
  for (const [name, data] of Object.entries(shapes())) {
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    meshes[name] = { buffer, count: data.length / 6 };
  }

  const SHADOW = 2048;
  const shadowMap = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, shadowMap);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SHADOW, SHADOW);
  for (const [k, v] of [
    [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
    [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
    [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE],
  ]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  const shadowTarget = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, shadowTarget);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadowMap, 0);
  gl.enable(gl.DEPTH_TEST);

  /** Send a batch to the graphics card. Reuses the buffers it made last time. */
  function upload(batch) {
    batch.ready ??= {};
    for (const [shape, list] of Object.entries(batch.lists)) {
      let r = batch.ready[shape];
      if (!r) {
        r = batch.ready[shape] = { vao: gl.createVertexArray(), buffer: gl.createBuffer(), count: 0 };
        gl.bindVertexArray(r.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, meshes[shape].buffer);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
        gl.bindBuffer(gl.ARRAY_BUFFER, r.buffer);
        for (let i = 0; i < 5; i++) {
          gl.enableVertexAttribArray(2 + i);
          gl.vertexAttribPointer(2 + i, 4, gl.FLOAT, false, FLOATS * 4, i * 16);
          gl.vertexAttribDivisor(2 + i, 1);
        }
        gl.bindVertexArray(null);
      }
      r.count = list.length / FLOATS;
      if (!r.count) continue;
      gl.bindBuffer(gl.ARRAY_BUFFER, r.buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(list), gl.DYNAMIC_DRAW);
    }
  }

  function drawBatch(batch) {
    for (const [shape, r] of Object.entries(batch.ready)) {
      if (!r.count) continue;
      gl.bindVertexArray(r.vao);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, meshes[shape].count, r.count);
    }
    gl.bindVertexArray(null);
  }

  return {
    upload,
    render({ camera, eye, sunCamera, batches, balls, glows = [], glowColor = [0, 0, 0], time }) {
      const scale = Math.min(devicePixelRatio || 1, 2);
      const w = Math.min(1600, Math.max(1, Math.round(canvas.clientWidth * scale)));
      const h = Math.max(1, Math.round(w * canvas.clientHeight / Math.max(1, canvas.clientWidth)));
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }


      gl.bindTexture(gl.TEXTURE_2D, null); // it can't be read while it's being drawn
      gl.bindFramebuffer(gl.FRAMEBUFFER, shadowTarget);
      gl.viewport(0, 0, SHADOW, SHADOW);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.useProgram(shade.p);
      gl.uniformMatrix4fv(shade.at.camera, false, sunCamera);
      for (const b of [...batches, balls]) drawBatch(b);

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, w, h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.bindTexture(gl.TEXTURE_2D, shadowMap);
      const lights = new Float32Array(32);
      glows.slice(0, 8).forEach((f, i) => lights.set(f, i * 4));
      for (const { p, at } of [solid, beach]) {
        gl.useProgram(p);
        gl.uniformMatrix4fv(at.camera, false, camera);
        if (at.sunCamera) gl.uniformMatrix4fv(at.sunCamera, false, sunCamera);
        gl.uniform3fv(at.eye, eye);
        if (at.time) gl.uniform1f(at.time, time);
        if (at.glows) gl.uniform4fv(at.glows, lights);
        if (at.glowColor) gl.uniform3fv(at.glowColor, glowColor);
        for (const b of p === solid.p ? batches : [balls]) drawBatch(b);
      }
    },
  };
}

export const SHOT_HEIGHT = 0.5; // of lasers, and coconuts in flight

/** Remembers how each ball has rolled, so it turns as far as it travels. */
class Rollers {
  constructor() { this.all = new Map(); }

  draw(solids, balls, guy, now, dt) {
    let r = this.all.get(guy.id);
    const jumped = !r || Math.hypot(guy.x - r.x, guy.y - r.y) > 1.5;
    if (jumped) r = { x: guy.x, y: guy.y, yaw: guy.aim, spin: transform([0, 0, 0], cube(1), [0.2, 0, 0.3]) };
    this.all.set(guy.id, r);
    const dx = guy.x - r.x, dz = guy.y - r.y, far = Math.hypot(dx, dz);
    if (far > 0.0001) r.spin = multiply(roll(dz / far, -dx / far, far / BALL), r.spin);
    r.x = guy.x;
    r.y = guy.y;
    const gap = guy.aim - r.yaw;
    r.yaw += Math.atan2(Math.sin(gap), Math.cos(gap)) * Math.min(1, dt * 30);

    const color = COLORS[guy.color], bob = guy.moving ? Math.abs(Math.sin(now / 55)) * 0.03 : 0;
    // Standing on top, and leaning back towards the camera so the face shows from above.
    const stand = transform([guy.x, BALL * 2 - 0.03 + bob, guy.y], cube(1.2), [guy.lean ?? -0.55, 0, 0]);
    const m = multiply(stand, transform([0, 0.36, 0], cube(1), [0, r.yaw, 0]));
    monkey(solids, m, color, now, guy.moving);
    gun(solids, m, guy.weapon, color, NEON[guy.color], guy.recoil ?? 0, guy.charge ?? 0);
    balls.put('ball', multiply(transform([guy.x, BALL, guy.y], cube(BALL)), r.spin), color);
  }

  /** Forget anyone who isn't in play any more. */
  keep(ids) { for (const id of this.all.keys()) if (!ids.has(id)) this.all.delete(id); }
}

const SUN = [-0.41, 0.82, 0.40];
const sunCameraFor = ([x, y, z], w, h) => multiply(
  orthographic(w, h, 1, 45), lookAt([x + SUN[0] * 22, y + SUN[1] * 22, z + SUN[2] * 22], [x, y, z]));

/** The match view. `draw` takes the state of the board and returns a function from tiles to pixels. */
export function createBoard(canvas) {
  const renderer = createRenderer(canvas);
  const view = fittedCamera([7, 42, 23], [7, 0, 6], W / H,
    [[-0.5, 0.6, -0.5], [W - 0.5, 0.6, -0.5], [-0.5, 0.1, H - 0.4], [W - 0.5, 0.1, H - 0.4]]);
  const sunCamera = sunCameraFor([7, 0, 6], 11.5, 11.5);
  const scenery = new Batch(), moving = new Batch(), balls = new Batch(), rollers = new Rollers();
  let builtFrom = null;

  function buildScenery(walls) {
    scenery.clear();
    scenery.put('box', transform([7, -0.75, 6], [70, 0.1, 70]), '#0c5a63', WATER);
    scenery.put('box', transform([7, -0.35, 6], [W + 1.2, 0.6, H + 1.2]), '#c9a765');
    scenery.put('box', transform([7, -0.05, 6], [W - 2, 0.1, H - 2]), '#d8ba7c');
    for (let i = 0; i < 46; i++) { // ripples in the sand
      const x = ARENA.left + 0.5 + (i * 5.37) % (W - 3), z = ARENA.top + 0.4 + (i * 3.71) % (H - 3), s = 0.25 + (i % 4) * 0.12;
      scenery.put('ball', transform([x, -0.004, z], [s * 1.7, 0.012, s * 0.5], [0, i % 3 * 0.12, 0]), i % 2 ? '#e2c78f' : '#cdae70');
    }
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) if (!x || !y || x === W - 1 || y === H - 1) jungle(scenery, x, y);
    }
    for (const wall of walls) for (const [x, y] of stones(wall)) tiki(scenery, x, y);
    renderer.upload(scenery);
    builtFrom = walls;
  }

  return {
    /** The point that is drawn at (u, v), each 0 to 1 across the picture, at the height of the shots. */
    pick(u, v) {
      const m = view.vp, px = u * 2 - 1, py = 1 - v * 2, y = SHOT_HEIGHT;
      const a = m[0] - px * m[3], b = m[8] - px * m[11], e = px * (m[7] * y + m[15]) - m[4] * y - m[12];
      const c = m[1] - py * m[3], d = m[9] - py * m[11], f = py * (m[7] * y + m[15]) - m[5] * y - m[13];
      const k = a * d - b * c;
      return [(e * d - b * f) / k, (a * f - e * c) / k];
    },

    /** `glow` is the newest laser, if it's still lighting things up: { x, y, end, color, power }. */
    draw({ walls, guys, shells, blasts, glow, items, lavaDeep, warning, particles, shake, now, dt }) {
      if (walls !== builtFrom) buildScenery(walls);
      moving.clear();
      balls.clear();

      if (lavaDeep) lava(moving, lavaDeep, now);
      else if (warning) for (const [middle, size] of border(0.35, 0.02)) moving.put('box', transform(middle, size), '#ff3a22', warning);
      for (const { x, y, type } of items) upgrade(moving, type, x, y, now);
      for (const { x, y, vx, vy, age, color, hot } of shells) {
        // It leaves the bazooka higher up than it flies. Tumbles the way it's going.
        const height = SHOT_HEIGHT + 0.6 * Math.max(0, 1 - age / 5);
        const m = multiply(transform([x, height, y], cube(0.6), [0, Math.atan2(vx, vy), 0]), transform([0, 0, 0], cube(1), [now / 70, 0, 0]));
        coconut(moving, multiply(m, transform([0, -0.36, 0])), COLORS[color], hot, now);
      }
      for (const { x, y, ttl } of blasts) blast(moving, x, y, BLAST_RADIUS, 1 - ttl / BLAST_TICKS, now);
      for (const { x, y, color, size, age } of particles) {
        moving.put('box', transform([x, 0.3 + age * (1 - age) * 5, y], cube(size), [age * 9, age * 7, 0]), color, 0.25);
      }
      for (const guy of guys) rollers.draw(moving, balls, guy, now, dt);
      rollers.keep(new Set(guys.map((g) => g.id)));
      renderer.upload(moving);
      renderer.upload(balls);

      const jolt = () => (Math.random() - 0.5) * shake * 0.0035;
      const camera = shake ? multiply(transform([jolt(), jolt(), 0]), view.vp) : view.vp;
      renderer.render({
        camera, eye: view.eye, sunCamera, batches: [scenery, moving], balls, time: now / 1000,
        // A laser lights up everything along it. Otherwise blasts do, the freshest first.
        glowColor: glow ? rgb(NEON[glow.color]) : [2.4, 0.9, 0.2],
        glows: !glow ? blasts.toReversed().map((b) => [b.x, 0.8, b.y, b.ttl / BLAST_TICKS * BLAST_RADIUS]) : Array.from({ length: 8 }, (_, i) => {
          const k = (i + 0.5) / 8;
          return [glow.x + (glow.end.x - glow.x) * k, 0.9, glow.y + (glow.end.y - glow.y) * k, glow.power * 3];
        }),
      });
      return (x, height, y) => {
        const [px, py] = project(camera, [x, height, y]);
        return [(px + 1) / 2, (1 - py) / 2];
      };
    },
  };
}

/** The row of monkeys rolling across the home page. */
export function createParade(canvas) {
  const renderer = createRenderer(canvas);
  const solids = new Batch(), balls = new Batch(), rollers = new Rollers();
  const wide = 5.3, tall = wide * 84 / 480;
  const view = fittedCamera([0, 5, 22], [0, 0.88, 0], 480 / 84, [[-wide, 0.88, 0], [wide, 0.88, 0]]);
  const sunCamera = sunCameraFor([0, 0, 0], wide + 2, tall + 2);
  return {
    draw(now, dt, still) {
      solids.clear();
      balls.clear();
      const span = COLORS.length * 1.5;
      COLORS.forEach((_, i) => {
        const x = (((still ? 0 : now / 900) + i * 1.5) % span) - span / 2;
        rollers.draw(solids, balls, { id: i, x, y: 0, aim: 0.75, moving: !still, color: i, weapon: WEAPONS[i % 2], lean: 0 }, now + i * 40, dt);
      });
      renderer.upload(solids);
      renderer.upload(balls);
      renderer.render({ camera: view.vp, eye: view.eye, sunCamera, batches: [solids], balls, time: now / 1000 });
    },
  };
}
