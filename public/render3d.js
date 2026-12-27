// The 3D view: a small WebGL2 renderer, and the models it draws, all made in code.
// One unit is one tile. x runs right, y up, and z towards the viewer (the board's y).
import { W, H, WALL, CRATE, FIRE_TICKS, COLORS, HOP_RISE as HOP } from './shared.js';

const SEE_THROUGH = { alpha: true, antialias: true, premultipliedAlpha: true };
const FLOATS = 20; // per instance: a 4x4 matrix, then red, green, blue and glow
// Glow values above 1 pick a pattern to draw instead.
const WATER = 2, BRICK = 3, WOOD = 4, LAVA = 5, PAVING = 6;
export const WALL_HEIGHT = 1; // of anything that blocks the view in first person
const EYE = 0.52;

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
  /** A round column from y = 0 to 1 whose radius goes from 1 to `top`. */
  const column = (top) => make((tri) => {
    const n = 14, at = (i, y, r) => [Math.cos(i / n * Math.PI * 2) * r, y, Math.sin(i / n * Math.PI * 2) * r];
    for (let i = 0; i < n; i++) {
      const a = at(i, 0, 1), b = at(i + 1, 0, 1), c = at(i + 1, 1, top), d = at(i, 1, top);
      const na = unit(at(i, 1 - top, 1)), nb = unit(at(i + 1, 1 - top, 1));
      tri([a, b, c], [na, nb, nb]);
      if (top) {
        tri([a, c, d], [na, nb, na]);
        tri([d, c, [0, 1, 0]], [[0, 1, 0], [0, 1, 0], [0, 1, 0]]);
      }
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
    tube: column(1),
    cone: column(0),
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
uniform float time, night, haze;
out vec4 result;
const vec3 SUN = vec3(-0.41, 0.82, 0.40);
vec3 screen(vec3 c) { return pow(min(c, 1.0), vec3(1.0 / 2.2)); }
/** Night closes in with distance. Bright things carry further. */
vec3 fogged(vec3 c, float glow) {
  float d = length(world - eye) * haze;
  return mix(c, vec3(0.006, 0.010, 0.022), night * (1.0 - exp(-d * d)) * (1.0 - 0.75 * glow));
}
`;

const SOLID = `${SHARED}
uniform sampler2DShadow shadows;
uniform vec4 fires[8];
float sunlight() {
  vec3 p = sunSpot.xyz * 0.5 + 0.5;
  float sum = 0.0;
  for (int i = 0; i < 4; i++) {
    vec2 o = vec2(float(i & 1) - 0.5, float(i >> 1) - 0.5) / 1100.0;
    sum += texture(shadows, vec3(p.xy + o, p.z - 0.0015));
  }
  return sum / 4.0;
}
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
/** Chunky textures, as on an old maze screensaver. Returns a colour, and its glow in a. */
vec4 pattern(vec3 n, float kind, vec3 tint) {
  vec2 uv = (abs(n.y) > 0.5 ? world.xz : abs(n.x) > 0.5 ? world.zy + vec2(0.0, 0.5) : world.xy + vec2(0.0, 0.5)) + 0.5;
  uv = (floor(uv * 32.0) + 0.5) / 32.0;
  float near = 1.0 - smoothstep(7.0, 14.0, length(world - eye)), speck = 0.88 + 0.24 * hash(uv);
  vec2 cell = fract(uv);
  vec3 c = tint;
  float glow = 0.0;
  if (kind < 3.5) { // bricks
    float row = floor(uv.y * 5.0), along = uv.x * 2.0 + 0.5 * mod(row, 2.0);
    c *= (0.7 + 0.5 * hash(vec2(floor(along), row))) * speck;
    if (fract(along) < 0.07 || fract(uv.y * 5.0) < 0.16) c = vec3(0.16, 0.15, 0.13) * speck;
  } else if (kind < 4.5) { // a wooden box: planks in a frame, with a brace
    c *= (0.72 + 0.4 * hash(vec2(floor(cell.x * 5.0), 3.0))) * speck;
    if (fract(cell.x * 5.0) < 0.16) c *= 0.4;
    vec2 edge = min(cell, 1.0 - cell);
    if (min(edge.x, edge.y) < 0.12 || abs(cell.x - cell.y) < 0.08) c = tint * 1.35 * speck;
    if (abs(min(edge.x, edge.y) - 0.13) < 0.016) c *= 0.35;
    if (min(edge.x, edge.y) < 0.02) c *= 0.3;
  } else if (kind < 5.5) { // rock with lava in its cracks
    c *= 0.6 + 0.8 * hash(floor(uv * 8.0));
    float crack = abs(sin(uv.x * 9.0 + 2.0 * sin(uv.y * 7.0)) + sin(uv.y * 11.0 + 1.5 * sin(uv.x * 5.0)));
    if (crack < 0.16) { c = vec3(1.0, 0.22, 0.02); glow = 1.0; }
  } else { // paving
    c *= (0.82 + 0.3 * hash(floor(uv * 2.0))) * speck;
    if (min(fract(uv.x * 2.0), fract(uv.y * 2.0)) < 0.07) c *= 0.55;
  }
  return vec4(mix(tint * 0.8, c, near), glow * near);
}
void main() {
  if (color.a > 1.5 && color.a < 2.5) {
    vec2 far = max(max(vec2(-1.3) - world.xz, world.xz - vec2(${W}.3, ${H}.3)), 0.0);
    float shore = length(far);
    float wave = sin(world.x * 1.9 + time) + sin(world.z * 2.6 - time * 1.3 + sin(world.x * 1.3));
    vec3 c = mix(vec3(0.05, 0.55, 0.55), vec3(0.01, 0.17, 0.26), smoothstep(0.0, 3.0, shore));
    c += 0.10 * smoothstep(1.3, 1.9, wave);
    c = mix(c, vec3(0.85, 0.95, 0.92), 1.0 - smoothstep(0.04, 0.2, abs(shore - 0.3 - 0.1 * sin(time * 1.4 + world.x + world.z))));
    result = vec4(screen(fogged(c * (1.0 - 0.75 * night), 0.0)), 1.0);
    return;
  }
  vec3 n = normalize(facing);
  vec4 paint = color.a > 2.5 ? pattern(n, color.a, color.rgb) : color;
  vec3 light = mix(vec3(0.34, 0.28, 0.22), vec3(0.42, 0.50, 0.60), n.y * 0.5 + 0.5);
  light *= mix(1.0, 0.17, night);
  light += mix(vec3(1.05, 0.94, 0.74), vec3(0.16, 0.22, 0.36), night) * max(dot(n, SUN), 0.0) * sunlight();
  vec3 lamp = eye - world; // a weak light carried by the player
  light += night * vec3(0.80, 0.58, 0.36) * (0.35 + 0.65 * max(dot(n, normalize(lamp)), 0.0)) / (1.0 + 0.4 * dot(lamp, lamp));
  for (int i = 0; i < 8; i++) {
    vec3 d = fires[i].xyz - world;
    light += vec3(2.4, 0.9, 0.2) * fires[i].w * (0.5 + 0.5 * dot(n, normalize(d))) / (1.0 + 1.5 * dot(d, d));
  }
  vec3 shine = vec3(0.10) * pow(max(dot(reflect(-SUN, n), normalize(eye - world)), 0.0), 24.0);
  vec3 lit = mix(paint.rgb * light + shine * (1.0 - night), paint.rgb, paint.a);
  result = vec4(screen(fogged(lit, paint.a)), 1.0);
}`;

// The clear ball around a monkey: tinted at its rim, with bands that show it rolling.
const GLASS = `${SHARED}
void main() {
  vec3 n = normalize(facing), v = normalize(eye - world);
  float straight = dot(n, v);
  if (straight < 0.0) discard;
  float rim = pow(1.0 - straight, 2.0);
  float band = 1.0 - smoothstep(0.05, 0.07, abs(local.y));
  float cap = smoothstep(0.90, 0.92, abs(local.y));
  float glint = pow(max(dot(reflect(-SUN, n), v), 0.0), 70.0);
  float alpha = max(mix(0.16, 1.0, min(1.0, rim * 1.6)), max(band * 0.6, cap * 0.7));
  vec3 c = color.rgb * (0.75 + 0.35 * max(dot(n, SUN), 0.0)) * (1.0 - 0.5 * night) + glint;
  result = vec4(screen(fogged(c, 0.2)), min(1.0, alpha + glint));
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

function crate(b, x, z) {
  const m = transform([x, 0, z]);
  b.at(m, 'box', '#7a5a22', [0, 0.32, 0], [0.8, 0.6, 0.8]);
  for (let i = 0; i < 5; i++) {
    b.at(m, 'tube', i % 2 ? '#c9ab4a' : '#dcc262', [-0.36 + i * 0.18, 0.62, -0.43], [0.09, 0.86, 0.07], [Math.PI / 2, 0, 0]);
    b.at(m, 'tube', i % 2 ? '#dcc262' : '#c9ab4a', [-0.36 + i * 0.18, 0, 0.4], [0.09, 0.64, 0.05]);
  }
  for (const side of [-0.25, 0.25]) b.at(m, 'box', '#7a4a26', [0, 0.36, side], [0.93, 0.72, 0.09]);
}

/** A squat stone, so it hides little, with its face carved on top where the camera sees it. */
function tiki(b, x, z) {
  const m = transform([x, 0, z]), light = '#a9bab0', dark = '#26302c';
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
function boulder(b, x, z, height = 0) {
  const m = transform([x, height, z], cube(1), [0, x * 2 + z, 0]);
  b.at(m, 'rock', '#4a3c37', [0, 0.36, 0], [0.56, 0.5, 0.56]);
  for (const [a, y] of [[0.3, 0.66], [2.2, 0.72], [4.1, 0.62], [5.3, 0.4], [1.3, 0.4]]) {
    const r = y > 0.6 ? 0.26 : 0.46;
    b.at(m, 'ball', '#ff6a1f', [Math.cos(a) * r, y, Math.sin(a) * r], [0.13, 0.08, 0.06], [0, a, 0.3], 1);
  }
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
  palm(b, x, z);
}

function palm(b, x, z) {
  const m = transform([x, 0, z]), side = x === 0 ? -1 : x === W - 1 ? 1 : 0;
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

function upgrade(b, type, x, z, now, first) {
  const pad = { rocket: '#bfe8d8', range: '#4b2a2a', speed: '#3fbf7f', kick: '#f3dfae' }[type];
  const s = first ? 0.6 : 1; // small enough to see past, up close
  b.put('tube', transform([x, 0.01, z], [0.42 * s, 0.05 * s, 0.42 * s]), '#fff8e6');
  b.put('tube', transform([x, 0.03 * s, z], [0.35 * s, 0.05 * s, 0.35 * s]), pad, 0.35);
  const m = transform([x, 0.2 * s + 0.05 * Math.sin(now / 260 + x), z], cube(1.1 * s), first ? [0, now / 500 + x, 0] : [0.9, Math.sin(now / 500 + x) * 0.4, 0]);
  if (type === 'rocket') coconut(b, multiply(m, transform([0, 0, 0], cube(0.68))), '#f25f4c', false, now);
  if (type === 'range') {
    const flame = multiply(m, transform([0, 0.15, 0.1], cube(1), [first ? 0 : -1.3, 0, 0])); // laid back, to show its shape from above
    b.at(flame, 'ball', '#f0532d', [0, 0, 0], [0.2, 0.19, 0.12], undefined, 0.5);
    b.at(flame, 'cone', '#f0532d', [0, 0.05, 0], [0.18, 0.42, 0.11], undefined, 0.5);
    b.at(flame, 'ball', '#ffd23f', [0, -0.02, 0.07], [0.11, 0.12, 0.08], undefined, 1);
    b.at(flame, 'cone', '#ffd23f', [0, 0.02, 0.07], [0.1, 0.22, 0.07], undefined, 1);
  }
  if (type === 'speed') {
    for (let i = 0; i < 7; i++) { // a banana is a row of balls along a curve
      const a = -1.1 + i * 0.37, r = 0.1 - Math.abs(i - 3) * 0.013;
      b.at(m, 'ball', '#ffdc3a', [Math.sin(a) * 0.3, 0.46 - Math.cos(a) * 0.3, 0], [r * 1.25, r, r], [0, 0, a], 0.1);
    }
    b.at(m, 'ball', '#6b3f22', [0.31, 0.37, 0], cube(0.045));
  }
  if (type === 'kick') {
    const shoe = multiply(m, transform([0, 0.2, 0], cube(1), [0.6, 0.4, 0]));
    b.at(shoe, 'ball', '#3da9fc', [0, 0, 0.13], [0.16, 0.06, 0.19]);
    b.at(shoe, 'ball', '#3da9fc', [0, 0, -0.13], [0.13, 0.06, 0.17]);
    for (const s of [-1, 1]) b.at(shoe, 'box', '#f25f4c', [s * 0.07, 0.08, 0.1], [0.04, 0.05, 0.24], [0, s * 0.55, 0]);
  }
}

/** An angry monkey, `m` being the middle of its ball. */
function monkey(b, m, color, now, moving) {
  const fur = '#7a4826', skin = '#eab588', ink = '#1c110a';
  const swing = moving ? Math.sin(now / 55) * 0.6 : 0;
  b.at(m, 'ball', color, [0, -0.15, 0], [0.15, 0.15, 0.13]); // a shirt in the player's colour
  for (const s of [-1, 1]) {
    b.at(m, 'ball', fur, [s * 0.17, -0.12, s * swing * 0.12 + 0.04], [0.05, 0.12, 0.05], [s * swing, 0, s * 0.5]);
    b.at(m, 'ball', fur, [s * 0.08, -0.3, -s * swing * 0.14], [0.06, 0.07, 0.09]);
    b.at(m, 'ball', fur, [s * 0.23, 0.1, -0.01], [0.09, 0.1, 0.05]);
    b.at(m, 'ball', skin, [s * 0.235, 0.1, 0.03], [0.06, 0.07, 0.03]);
    b.at(m, 'ball', skin, [s * 0.075, 0.13, 0.135], [0.095, 0.1, 0.08]);
    b.at(m, 'ball', '#ffe14d', [s * 0.08, 0.13, 0.2], [0.062, 0.058, 0.03], undefined, 0.6);
    b.at(m, 'ball', '#e0201b', [s * 0.066, 0.122, 0.225], cube(0.026), undefined, 0.8);
    b.at(m, 'box', ink, [s * 0.085, 0.195, 0.215], [0.15, 0.04, 0.05], [0, 0, s * 0.45]); // scowl
    b.at(m, 'cone', '#ffffff', [s * 0.055, 0.02, 0.235], [0.018, -0.055, 0.018], undefined, 0.3); // fangs
  }
  b.at(m, 'ball', fur, [0, 0.1, 0], [0.22, 0.2, 0.19]);
  b.at(m, 'ball', skin, [0, 0, 0.13], [0.14, 0.085, 0.1]);
  b.at(m, 'ball', ink, [0, 0, 0.2], [0.1, 0.035, 0.035]);
  for (let i = 0; i < 4; i++) { // tail
    b.at(m, 'ball', fur, [Math.sin(i + now / 250) * 0.03, -0.22 + i * 0.05, -0.14 - Math.sin(i * 0.9) * 0.08], cube(0.035));
  }
}

/** The arena as a maze at night: solid blocks, so there are no gaps to peek through. */
function maze(b, grid, falling) {
  const block = (x, z, height, color, look) => b.put('box', transform([x, height / 2, z], [1, height, 1]), color, look);
  for (let z = 0; z < H; z++) {
    for (let x = 0; x < W; x++) {
      const c = grid[z * W + x], edge = !x || !z || x === W - 1 || z === H - 1;
      b.put('box', transform([x, -0.05, z], [1, 0.1, 1]), '#d2b172', PAVING);
      if (edge) {
        block(x, z, 1.25, '#b0402c', BRICK);
        palm(b, x, z);
      } else if (c === CRATE) block(x, z, WALL_HEIGHT, '#b98a3c', WOOD);
      else if (c === WALL && (x % 2 || z % 2)) {
        if (!falling.has(z * W + x)) block(x, z, WALL_HEIGHT, '#4a3c37', LAVA);
      } else if (c === WALL) {
        block(x, z, WALL_HEIGHT, '#6f8a78', BRICK);
        for (let i = 0; i < 4; i++) { // a tiki face watching each way
          const m = transform([x, 0, z], cube(1), [0, i * Math.PI / 2, 0]);
          for (const s of [-1, 1]) {
            b.at(m, 'box', '#1a211e', [s * 0.2, 0.66, 0.5], [0.26, 0.16, 0.03]);
            b.at(m, 'ball', '#ff7a1f', [s * 0.19, 0.65, 0.51], [0.06, 0.045, 0.03], undefined, 1);
            b.at(m, 'box', '#8fa297', [s * 0.2, 0.78, 0.52], [0.32, 0.08, 0.08], [0, 0, s * 0.3]);
          }
          b.at(m, 'box', '#8fa297', [0, 0.52, 0.52], [0.12, 0.26, 0.1]);
          b.at(m, 'box', '#1a211e', [0, 0.27, 0.5], [0.54, 0.18, 0.03]);
          for (const s of [-0.18, 0, 0.18]) b.at(m, 'box', '#d8e2da', [s, 0.32, 0.51], [0.09, 0.08, 0.03]);
        }
      }
    }
  }
  // The horizon: a moon, some stars, and the volcano.
  b.put('ball', transform([24, 19, -34], cube(2.4)), '#f4ecd0', 1);
  for (let i = 0; i < 90; i++) {
    const a = i * 2.4, up = 6 + (i * 7.3) % 30;
    b.put('box', transform([7 + Math.cos(a) * 48, up, 6 + Math.sin(a) * 48], cube(0.1 + (i % 3) * 0.05)), '#dfe8ff', 1);
  }
  b.put('cone', transform([2, -1, -36], [17, 17, 12]), '#2a1712', 0.4);
  b.put('ball', transform([2, 15, -36], [1.9, 1.3, 1.9]), '#ff5a1a', 1);
}

/** Stars circling a dizzy head. */
function stars(b, x, y, z, now) {
  for (let i = 0; i < 5; i++) {
    const a = now / 170 + i * 1.257;
    b.put('rock', transform([x + Math.cos(a) * 0.34, y + 0.04 * Math.sin(a * 2), z + Math.sin(a) * 0.34], cube(0.055), [a, a, 0]), '#ffe14d', 1);
  }
}

/** Taller than the walls, so a hop can show where it is. */
function gorilla(b, m, now, { moving, stunned, smashing }) {
  const fur = '#2c2522', ink = '#0d0908', skin = '#5a4a43';
  const stride = moving && !stunned ? Math.sin(now / 130) * 0.16 : 0;
  b.at(m, 'ball', fur, [0, 0.6, 0], [0.35, 0.42, 0.27]);
  b.at(m, 'ball', '#463a35', [0, 0.68, 0.13], [0.26, 0.25, 0.17]);
  b.at(m, 'ball', '#8d9096', [0, 0.7, -0.12], [0.28, 0.3, 0.18]);
  b.at(m, 'ball', fur, [0, 1.12, 0.1], [0.21, 0.23, 0.2]);
  b.at(m, 'ball', fur, [0, 1.29, 0.04], [0.1, 0.13, 0.16]);
  b.at(m, 'ball', skin, [0, 1.05, 0.23], [0.16, 0.13, 0.11]);
  b.at(m, 'box', ink, [0, 1.185, 0.28], [0.32, 0.06, 0.1]);
  b.at(m, 'ball', ink, [0, 0.98, 0.31], [0.12, 0.05, 0.04]);
  for (const s of [-1, 1]) {
    b.at(m, 'ball', stunned ? '#ffe9a0' : '#ff2a1a', [s * 0.075, 1.11, 0.31], [0.042, stunned ? 0.012 : 0.034, 0.03], undefined, 1);
    b.at(m, 'cone', '#ffffff', [s * 0.06, 1.01, 0.335], [0.02, -0.075, 0.02], undefined, 0.5);
    const lift = smashing ? 0.55 + 0.35 * Math.sin(now / 70 + s) : 0;
    b.at(m, 'ball', fur, [s * 0.39, 0.74 + lift * 0.3, s * stride * 0.6 + lift * 0.12], [0.13, 0.27, 0.13], [0, 0, s * 0.15]);
    b.at(m, 'ball', fur, [s * 0.42, 0.34 + lift, 0.08 + s * stride + lift * 0.25], [0.13, 0.22, 0.14]);
    b.at(m, 'ball', skin, [s * 0.42, 0.14 + lift * 1.4, 0.13 + s * stride + lift * 0.3], [0.12, 0.11, 0.13]);
    b.at(m, 'ball', fur, [s * 0.18, 0.2, -s * stride], [0.14, 0.22, 0.16]);
  }
}

/** Someone who is out: drawn with the glass, so you can see through them. */
function ghost(solids, glass, guy, now) {
  const m = transform([guy.x, 0.95 + Math.sin(now / 400 + guy.x) * 0.07, guy.y], cube(1), [guy.lean ?? -0.4, TURN[guy.dir], 0]);
  glass.at(m, 'ball', '#dff4ff', [0, 0.1, 0], [0.27, 0.27, 0.25]);
  glass.at(m, 'cone', COLORS[guy.color], [0, 0.05, 0], [0.24, -0.6, 0.22]);
  for (const s of [-1, 1]) {
    glass.at(m, 'ball', '#dff4ff', [s * 0.27, 0.13, 0], cube(0.09));
    solids.at(m, 'ball', '#ff5a4a', [s * 0.09, 0.13, 0.23], [0.045, 0.06, 0.03], [0, 0, s * 0.5], 1);
  }
  solids.at(m, 'ball', '#10161c', [0, -0.02, 0.24], [0.05, 0.07 + 0.02 * Math.sin(now / 200), 0.02]);
}

function fire(b, x, z, ttl, kind, now) {
  const age = 1 - ttl / FIRE_TICKS;
  const swell = Math.min(1, age * 6 + 0.4) * Math.min(1, (1 - age) * 3);
  const spots = kind === 1 ? [[-0.27, 0], [0.27, 0]] : kind === 2 ? [[0, -0.27], [0, 0.27]] : [[0, 0]];
  for (const [dx, dz] of spots) {
    const s = swell * (kind ? 0.8 : 1.15) * (1 + 0.1 * Math.sin(now / 35 + dx * 9 + dz * 7 + x + z));
    b.put('rock', transform([x + dx, 0.18 * s, z + dz], cube(0.46 * s), [0, now / 200, 0]), '#f0441f', 0.95);
    b.put('ball', transform([x + dx, 0.38 * s, z + dz], cube(0.34 * s)), '#ffa21f', 1);
    b.put('ball', transform([x + dx, 0.58 * s, z + dz], cube(0.2 * s)), '#fff3c4', 1);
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
  const solid = program(SOLID), glass = program(GLASS), shade = program(NOTHING);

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
    render({ camera, eye, sunCamera, batches, balls, fires = [], time, night = 0, haze = 0 }) {
      const scale = Math.min(devicePixelRatio || 1, 2);
      const w = Math.min(1600, Math.max(1, Math.round(canvas.clientWidth * scale)));
      const h = Math.max(1, Math.round(w * canvas.clientHeight / Math.max(1, canvas.clientWidth)));
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }

      gl.disable(gl.BLEND);
      gl.depthMask(true);
      gl.bindTexture(gl.TEXTURE_2D, null); // it can't be read while it's being drawn
      gl.bindFramebuffer(gl.FRAMEBUFFER, shadowTarget);
      gl.viewport(0, 0, SHADOW, SHADOW);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.useProgram(shade.p);
      gl.uniformMatrix4fv(shade.at.camera, false, sunCamera);
      for (const b of batches) drawBatch(b);

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, w, h);
      gl.clearColor(...(night ? [0.055, 0.075, 0.12, 1] : [0, 0, 0, 0]));
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.bindTexture(gl.TEXTURE_2D, shadowMap);
      const lights = new Float32Array(32);
      fires.slice(0, 8).forEach((f, i) => lights.set(f, i * 4));
      for (const { p, at } of [solid, glass]) {
        gl.useProgram(p);
        gl.uniformMatrix4fv(at.camera, false, camera);
        if (at.sunCamera) gl.uniformMatrix4fv(at.sunCamera, false, sunCamera);
        gl.uniform3fv(at.eye, eye);
        if (at.time) gl.uniform1f(at.time, time);
        gl.uniform1f(at.night, night);
        gl.uniform1f(at.haze, haze);
        if (at.fires) gl.uniform4fv(at.fires, lights);
        if (p === solid.p) {
          for (const b of batches) drawBatch(b);
          gl.enable(gl.BLEND);
          gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
          gl.depthMask(false);
        }
      }
      drawBatch(balls);
      gl.depthMask(true);
    },
  };
}

const BALL = 0.5; // radius
const TURN = [0, Math.PI, Math.PI / 2, 0, -Math.PI / 2]; // which way each direction faces

/** Remembers how each ball has rolled, so it turns as far as it travels. */
class Rollers {
  constructor() { this.all = new Map(); }

  draw(solids, balls, guy, now, dt) {
    let r = this.all.get(guy.id);
    const jumped = !r || Math.hypot(guy.x - r.x, guy.y - r.y) > 1.5;
    if (jumped) r = { x: guy.x, y: guy.y, yaw: TURN[guy.dir], spin: transform([0, 0, 0], cube(1), [0.2, 0, 0.3]) };
    this.all.set(guy.id, r);
    const dx = guy.x - r.x, dz = guy.y - r.y, far = Math.hypot(dx, dz);
    if (far > 0.0001) r.spin = multiply(roll(dz / far, -dx / far, far / BALL), r.spin);
    r.x = guy.x;
    r.y = guy.y;
    const gap = TURN[guy.dir] - r.yaw;
    r.yaw += Math.atan2(Math.sin(gap), Math.cos(gap)) * Math.min(1, dt * 16);

    const color = COLORS[guy.color], bob = guy.moving ? Math.abs(Math.sin(now / 55)) * 0.03 : 0;
    const up = (guy.height ?? 0) * HOP;
    const middle = [guy.x, BALL + up, guy.y];
    // Lean back towards the camera, so the scowl shows from above.
    const lean = transform([guy.x, BALL - 0.02 + bob + up, guy.y], cube(1.25), [guy.lean ?? -0.75, 0, 0]);
    monkey(solids, multiply(lean, transform([0, 0, 0], cube(1), [0, r.yaw, 0])), color, now, guy.moving);
    balls.put('ball', multiply(transform(middle, cube(BALL)), r.spin), color);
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
  let beastYaw = 0;
  let builtFirst = false; // was the scenery last built for first person?
  let falling = new Map(); // boulders still in the air: tile -> seconds left

  function buildScenery(grid, first) {
    scenery.clear();
    scenery.put('box', transform([7, -0.75, 6], [70, 0.1, 70]), '#0c5a63', WATER);
    scenery.put('box', transform([7, -0.35, 6], [W + 1.2, 0.6, H + 1.2]), '#c9a765');
    builtFirst = first;
    if (first) maze(scenery, grid, falling);
    for (let y = 0; y < H && !first; y++) {
      for (let x = 0; x < W; x++) {
        const c = grid[y * W + x], edge = !x || !y || x === W - 1 || y === H - 1;
        if (edge) { jungle(scenery, x, y); continue; }
        scenery.put('box', transform([x, -0.05, y], [1, 0.1, 1]), (x + y) % 2 ? '#e0c388' : '#d2b172');
        if (c === CRATE) crate(scenery, x, y);
        else if (c === WALL && !(x % 2) && !(y % 2)) tiki(scenery, x, y);
        else if (c === WALL && !falling.has(y * W + x)) boulder(scenery, x, y);
      }
    }
    renderer.upload(scenery);
    builtFrom = grid;
  }

  return {
    /** The volcano hit a tile, so show the boulder coming down. */
    drop(x, y) { falling.set(y * W + x, 0.16); builtFrom = null; },

    draw({ grid, guys, bombs, fires, items, target, warnings, particles, shake, now, dt, first = null, beast = null }) {
      let landed = false;
      for (const [i, left] of falling) {
        if (left - dt > 0) falling.set(i, left - dt);
        else { falling.delete(i); landed = true; }
      }
      if (grid !== builtFrom || landed || !!first !== builtFirst) buildScenery(grid, !!first);
      moving.clear();
      balls.clear();

      for (const [i, left] of falling) boulder(moving, i % W, Math.floor(i / W), left * 35);
      for (const { x, y, strength } of warnings) {
        moving.put('box', transform([x, 0.01, y], [0.96, 0.03, 0.96]), '#ff3a22', strength);
      }
      if (target) {
        const { x, y, color, ready } = target, glow = 0.4 + 0.12 * Math.sin(now / 160);
        if (ready) {
          const sand = rgb('#d9ba7c'), soft = rgb(color).map((n, i) => sand[i] + (n - sand[i]) * glow); // a tint, so the monkey stands out
          moving.put('box', transform([x, 0.005, y], [0.96, 0.02, 0.96]), soft);
        }
        for (const a of [-1, 1]) {
          for (const b of [-1, 1]) {
            const paint = ready ? color : '#a08858';
            moving.put('box', transform([x + a * 0.36, 0.03, y + b * 0.465], [0.26, 0.05, 0.07]), paint, ready ? 0.7 : 0);
            moving.put('box', transform([x + a * 0.465, 0.03, y + b * 0.36], [0.07, 0.05, 0.26]), paint, ready ? 0.7 : 0);
          }
        }
      }
      for (const { x, y, type } of items) upgrade(moving, type, x, y, now, !!first);
      for (const { x, y, z, color, hot, size, spin } of bombs) {
        coconut(moving, transform([x, z, y], cube(size), [spin, 0, 0]), COLORS[color], hot, now);
      }
      for (const { x, y, ttl, kind } of fires) fire(moving, x, y, ttl, kind, now);
      for (const { x, y, color, size, age } of particles) {
        moving.put('box', transform([x, 0.3 + age * (1 - age) * 5, y], cube(size), [age * 9, age * 7, 0]), color, 0.25);
      }
      for (const g of guys) {
        const guy = first ? { ...g, lean: 0 } : g;
        if (guy.ghost) {
          ghost(moving, balls, guy, now);
          continue;
        }
        rollers.draw(moving, balls, guy, now, dt);
        if (guy.stunned) stars(moving, guy.x, 1.12, guy.y, now);
      }
      if (beast) {
        const gap = TURN[beast.dir] - beastYaw;
        beastYaw += Math.atan2(Math.sin(gap), Math.cos(gap)) * Math.min(1, dt * 9);
        const m = multiply(transform([beast.x, 0, beast.y], cube(1), [first ? 0 : -0.45, 0, 0]), transform([0, 0, 0], cube(1), [0, beastYaw, 0]));
        gorilla(moving, m, now, beast);
        if (beast.stunned) stars(moving, beast.x, 1.5, beast.y, now);
      }
      rollers.keep(new Set(guys.map((g) => g.id)));
      renderer.upload(moving);
      renderer.upload(balls);

      const jolt = () => (Math.random() - 0.5) * shake * 0.0035;
      let { vp, eye } = view;
      if (first) {
        // Sit back a little, still inside our own tile, or a wall ahead would fill the view.
        const back = 0.3;
        eye = [first.x - Math.sin(first.yaw) * back, EYE + first.height * HOP, first.y + Math.cos(first.yaw) * back];
        const pitch = first.pitch - first.height * 0.42; // look down over the walls
        const ahead = [Math.sin(first.yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(first.yaw) * Math.cos(pitch)];
        const tilt = transform([0, 0, 0], cube(1), [0, 0, first.tilt ?? 0]);
        vp = multiply(perspective(1.35, W / H, 0.04, 90), multiply(tilt, lookAt(eye, eye.map((n, i) => n + ahead[i]))));
      }
      const camera = shake ? multiply(transform([jolt(), jolt(), 0]), vp) : vp;
      renderer.render({
        camera, eye, sunCamera, batches: [scenery, moving], balls, time: now / 1000,
        night: first ? 1 : 0, haze: first ? 0.21 - 0.165 * first.height + 0.6 * (first.dark ?? 0) : 0,
        // Blast centres light their surroundings, the freshest ones first.
        fires: fires.filter((f) => !f.kind).sort((a, b) => b.ttl - a.ttl).map((f) => [f.x, 0.7, f.y, f.ttl / FIRE_TICKS]),
      });
      return (x, height, y) => { // null if it's behind the camera
        if (camera[3] * x + camera[7] * height + camera[11] * y + camera[15] < 0.1) return null;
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
  const wide = 4, tall = wide * 84 / 480;
  const view = fittedCamera([0, 5, 22], [0, 0.45, 0], 480 / 84, [[-wide, 0.5, 0], [wide, 0.5, 0]]);
  const sunCamera = sunCameraFor([0, 0, 0], wide + 2, tall + 2);
  return {
    draw(now, dt, still) {
      solids.clear();
      balls.clear();
      const span = COLORS.length * 1.15;
      COLORS.forEach((_, i) => {
        const x = (((still ? 0 : now / 900) + i * 1.15) % span) - span / 2;
        rollers.draw(solids, balls, { id: i, x, y: 0, dir: 2, moving: !still, color: i, lean: 0 }, now + i * 40, dt);
      });
      renderer.upload(solids);
      renderer.upload(balls);
      renderer.render({ camera: view.vp, eye: view.eye, sunCamera, batches: [solids], balls, time: now / 1000 });
    },
  };
}
