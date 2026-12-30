/** @file Model the two filament fans and narrow dust lane of Crimson Wings. */
import {glareImage} from './noctis-glare.js';
import {encodeVolume} from './volume-export.js';

const HALF_WIDTH = 480; // Waist is centered horizontally in the portrait.
const HALF_HEIGHT = 640; // One world unit in the original portrait framing.
const PERIOD = 12; // Seconds for one full cycle of the outflow.
const EXTENT = 1.5; // Half-width of the exported cube in world units.
const RESOLUTION = 256; // Reference pixels per unit for projected mass.
const TAU = 2 * Math.PI; // Phase range shared by preview and bake.
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]; // 4 × 4 ranks.
const clamp = (value) => Math.max(0, Math.min(1, value)); // Unit coverage.

// Cubic spines in the portrait frame. Each row gives the control points (x,y,z),
// the spread at the waist and tip, and the emission relative to the inner rims.
// prettier-ignore
const FANS = [
  [[470,680,0], [500,520,-80], [418,515,-30], [620,30,90], 13,39,.63],
  [[477,662,0], [506,447,-32], [668,382,-110], [775,42,-180], 14,39,.82],
  [[492,703,0], [689,581,64], [810,637,147], [1060,250,70], 21,68,.55],
  [[491,716,0], [677,836,80], [786,524,120], [1070,367,-52], 51,93,.45],
  [[490,696,0], [528,456,150], [802,320,194], [748,-54,120], 145,263,.67],
  [[475,717,0], [332,682,52], [175,745,136], [-164,980,185], 42,144,.72],
  [[469,710,0], [274,751,-83], [248,1090,-179], [-178,1038,-76], 128,246,.42],
  [[476,726,0], [525,896,68], [325,1089,176], [158,1328,26], 17,39,.75],
  [[460,725,0], [414,974,35], [264,1102,145], [59,1358,83], 77,162,.46],
  [[488,697,0], [612,607,-100], [830,570,-194], [907,65,-52], 123,302,.86],
  [[484,715,0], [330,777,-48], [178,799,-142], [-120,1320,20], 118,364,.39],
  [[479,690,0], [563,618,40], [730,519,-100], [1134,319,-60], 125,187,.54],
  [[466,693,0], [372,603,-20], [214,507,65], [-85,483,118], 7,19,.12],
  [[501,718,0], [584,813,-18], [729,791,-32], [1046,1022,-160], 7,19,.12],
  [[476,681,0], [534,615,-54], [587,765,-42], [950,403,-165], 75,210,.43],
  [[457,705,0], [435,774,26], [301,690,24], [45,935,154], 103,284,.36],
  [[458,687,0], [248,576,-71], [91,423,-180], [-85,483,152], 41,128,.085],
  [[547,740,0], [664,832,-107], [745,843,-3], [1034,957,155], 32,185,.12],
];

// The bright stars keep their bearings when the turbulence seed changes.
// prettier-ignore
const STARS = [
  [313,257,-.46,1], [915,998,.18,.63], [523,1178,-.58,.63], [322,468,.62,.63],
  [776,287,.37,.63], [869,50,-.34,.63], [57,965,-.72,.63], [92,337,.41,.38],
  [665,59,-.11,.38], [482,23,.52,.38], [791,1190,.32,.38], [910,601,-.32,.38],
  [662,857,-.37,.38], [938,669,.52,.38], [528,10,-.55,.38],
].map(([x,y,z,size]) => ({
  x: (x - HALF_WIDTH) / HALF_HEIGHT, y: 1 - y / HALF_HEIGHT, z, size,
  color: size === 1 ? [.55,.76,1] : size > .5 ? [.82,.83,1] : [1,.8,.72],
}));

/** Split each cubic into streams with progressively finer turbulent branches. */
function buildStreams(
  seed /* Repeatable cloud and background star seed. */,
  scale /* Knot frequency. */,
) {
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const jitter = () => random() + random() + random() - 1.5; // Bell-shaped offsets.
  const strands = 128; // Per spine, shared by all animation frames.
  const steps = 256; // Power of two for midpoint displacement.
  const points = new Float32Array(FANS.length * strands * steps * 6); // XYZ, mass and two flow waves.
  const path = new Float32Array(3 * (steps + 1)); // Reused across strands.
  let at = 0; // Next particle in the packed array.
  for (const [a, b, c, d, base, tip, light] of FANS) {
    for (let strand = 0; strand < strands; strand++) {
      for (let axis = 0; axis < 3; axis++) {
        const spread = axis === 2 ? 2.4 : 1; // Fill the lobes behind the bright edges.
        const start = jitter() * base * spread; // Offset the root in the waist.
        const end = jitter() * tip * spread; // Open the flow outwards.
        const bend = jitter() * tip * spread; // Curl filaments around the cavity.
        path[axis] = start;
        path[3 * steps + axis] = end;
        for (let half = steps / 2; half >= 1; half /= 2) {
          const width = (base > 50 ? 2.9 : base > 9 ? 0.85 : 0.46) * Math.pow(half, 0.68); // Smaller eddies at shorter wavelengths.
          for (let i = half; i < steps; i += 2 * half) {
            path[3 * i + axis] =
              jitter() * width + 0.5 * (path[3 * (i - half) + axis] + path[3 * (i + half) + axis]);
          }
        }
        for (let i = 0; i < steps; i++) {
          const t = i / steps; // Distance along the strand.
          const s = 1 - t; // Weight towards the root.
          path[3 * i + axis] +=
            s * s * s * a[axis] +
            3 * s * t * (s * b[axis] + t * c[axis]) +
            t * t * t * d[axis] +
            s * t * bend;
        }
      }
      const phase = random() * TAU; // Offset travelling knots between neighbouring filaments.
      for (let i = 0; i < steps; i++) {
        const t = i / steps; // Fade gas near the tips.
        const x = path[3 * i] - HALF_WIDTH;
        const y = HALF_HEIGHT - path[3 * i + 1];
        const lane = (y + 62 + 0.8 * x) / 12; // Oblique absorbing dust through the centre.
        const mass =
          light *
          (1 - t) *
          (1 - t ** 3) *
          (0.39 + 0.61 * Math.sin(phase + 3.4 * scale * t) ** 2) *
          (1 - 0.92 * Math.exp(-lane * lane - (x * x) / 11200));
        points[at++] = x / HALF_HEIGHT;
        points[at++] = y / HALF_HEIGHT;
        points[at++] = path[3 * i + 2] / HALF_HEIGHT;
        points[at++] = mass;
        points[at++] = Math.cos(phase - 2.4 * scale * t);
        points[at++] = Math.sin(phase - 2.4 * scale * t);
      }
    }
  }
  const backgroundStars = Array.from({length: 2600}, () => ({
    x: random() * 2 - 1,
    y: random() * 2 - 1,
    z: random() * 2 - 1,
    power: 0.072 + 0.64 * random() ** 5,
  })); // Faint stars have no diffraction halo.
  return {points, backgroundStars};
}

/** Sample emission at an absolute time so pausing and seeking are deterministic. */
function visitGas(points, time, params, emit) {
  const offset = 0.006 * params[4]; // Small transverse motion in world units.
  const cutoff = params[8]; // Thin out the faintest filaments.
  const stretch = Math.sqrt(params[10]); // Keep the projected mass per unit area stable.
  const angle = (TAU * (time % PERIOD)) / PERIOD; // Travel one wave per loop.
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  for (let i = 0; i < points.length; i += 6) {
    const u = points[i + 4] * cos - points[i + 5] * sin;
    const v = points[i + 5] * cos + points[i + 4] * sin;
    const mass = points[i + 3] * (1 + 0.39 * u) - cutoff;
    if (mass > 0) {
      emit(
        (points[i] + u * offset) * stretch,
        (points[i + 1] + v * offset) / stretch,
        points[i + 2] - v * offset,
        mass,
      );
    }
  }
}

/** Smooth the projected gas while retaining the sharp stellar layer. */
function smoothGas(field, width, height) {
  const line = new Float32Array(field.length); // Intermediate horizontal pass.
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < field.length; i++) {
      line[i] =
        0.5 * field[i] + 0.25 * (field[i % width ? i - 1 : i] + field[(i + 1) % width ? i + 1 : i]);
    }
    for (let i = 0; i < field.length; i++) {
      field[i] =
        0.5 * line[i] +
        0.25 * (line[i < width ? i : i - width] + line[i < width * (height - 1) ? i + width : i]);
    }
  }
}

/** Render aligned Noctis diffraction points with the workbench's stellar glow setting. */
function drawStars(m, rgba, backgroundStars, project, sprites) {
  const {width, height} = m;
  const glow = m.space[3]; // Optical emission independent of gas opacity.
  if (!glow) return;
  function add(x, y, power, r, g, b) {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const i = 4 * (x + y * width);
    const alpha = Math.max(rgba[i + 3], Math.min(255, power * 255));
    if (!alpha) return;
    rgba[i] = (rgba[i] * rgba[i + 3] + r * power * 255) / alpha;
    rgba[i + 1] = (rgba[i + 1] * rgba[i + 3] + g * power * 255) / alpha;
    rgba[i + 2] = (rgba[i + 2] * rgba[i + 3] + b * power * 255) / alpha;
    rgba[i + 3] = alpha;
  }
  for (const star of backgroundStars) {
    const [x, y] = project(star);
    add(x, y, star.power * glow, 213, 202, 255);
  }
  for (const star of STARS) {
    const [x, y] = project(star);
    const side = 2 * Math.round(Math.max(16, height * star.size * 0.12));
    const key = side + '/' + star.size; // Small sprites can share a side but have different tints.
    if (!sprites.has(key)) {
      sprites.set(key, glareImage(side, side, side / 2, side / 2, 1, 2.35, star.color).data);
    }
    const data = sprites.get(key);
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3]) {
        add(
          x + ((i / 4) % side) - side / 2,
          y + Math.floor(i / 4 / side) - side / 2,
          (data[i + 3] * glow) / 255,
          data[i],
          data[i + 1],
          data[i + 2],
        );
      }
    }
    add(x, y, glow, 255, 255, 255);
  }
}

/** Interpret the editable six-swatch palette as byte triplets. */
function paletteBytes(colors) {
  return colors.map((hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)));
}

/** Spread one knot over adjacent columns without rounding its projected position. */
function deposit(field, width, index, dx, dy, mass) {
  field[index] += mass * (1 - dx) * (1 - dy);
  field[index + 1] += mass * dx * (1 - dy);
  field[index + width] += mass * (1 - dx) * dy;
  field[index + width + 1] += mass * dx * dy;
}

/** Integrate the same moving knots into 3D cells for the flight renderer. */
function bakeWings(m, points) {
  const palette = paletteBytes(m.colors);
  const volume = {stars: STARS, half: EXTENT, opacity: 8 * m.params[13], frames: 8, duration: PERIOD};
  return encodeVolume(m, volume, (bytes, n, time) => {
    const field = new Float32Array(n ** 3);
    const scale = n / (2 * EXTENT); // Cells per unit.
    const center = (n - 1) / 2;
    const weight = scale ** 3 / (RESOLUTION ** 2 * 8); // Mass per unit volume.
    visitGas(points, time, m.params, (x, y, z, mass) => {
      const u = center + x * scale;
      const v = center + y * scale;
      const w = center + z * scale;
      if (u < 0 || v < 0 || w < 0 || u >= n - 1 || v >= n - 1 || w >= n - 1) return;
      const i = Math.floor(u) + n * (Math.floor(v) + n * Math.floor(w));
      const dx = u - Math.floor(u);
      const dy = v - Math.floor(v);
      const dz = w - Math.floor(w);
      deposit(field, n, i, dx, dy, mass * weight * (1 - dz));
      deposit(field, n, i + n * n, dx, dy, mass * weight * dz);
    });
    for (let i = 0; i < field.length; i++) {
      const d = field[i];
      const tone = (5 * d) / (d + 0.26); // Dense inner knots glow coral.
      const low = Math.floor(tone);
      for (let k = 0; k < 3; k++) {
        const c = palette[low][k] * (1 - (tone - low)) + palette[low + 1][k] * (tone - low);
        bytes[i * 4 + k] = Math.round((c * m.params[12]) / 4); // RFLNEB1 stores quarter radiance.
      }
      bytes[i * 4 + 3] = Math.round(255 * clamp(d));
    }
  });
}

/** Maintain one seeded volume per worker. */
export function createCrimsonWings() {
  let streams; // Seeded geometry is independent of frame time and camera.
  let seed;
  let knotScale; // Rebuild the flow waves only when their frequency changes.
  const sprites = new Map(); // Cache per resolution.
  function prepare(m) {
    if (!streams || m.seed !== seed || m.params[0] !== knotScale) {
      streams = buildStreams(m.seed, m.params[0]);
      seed = m.seed;
      knotScale = m.params[0];
    }
    return streams;
  }
  function render(m) {
    const {width, height, yaw, pitch, zoom} = m;
    const {points, backgroundStars} = prepare(m);
    const field = new Float32Array(width * height);
    const scale = Math.min((width * HALF_HEIGHT) / HALF_WIDTH, height) * 0.5 * zoom; // Frame the full portrait at zoom one.
    const cx = Math.cos(yaw);
    const sx = Math.sin(yaw);
    const cy = Math.cos(pitch);
    const sy = Math.sin(pitch);
    const area = (scale / RESOLUTION) ** 2; // Keep the projected mass independent of resolution.
    visitGas(points, m.time, m.params, (x, y, z, mass) => {
      const u = width / 2 + (x * cx - z * sx) * scale;
      const v = height / 2 - (y * cy + (x * sx + z * cx) * sy) * scale;
      if (u < 0 || v < 0 || u >= width - 1 || v >= height - 1) return;
      const i = Math.floor(u) + Math.floor(v) * width;
      const dx = u - Math.floor(u);
      const dy = v - Math.floor(v);
      deposit(field, width, i, dx, dy, mass * area);
    });
    smoothGas(field, width, height);
    const rgba = new Uint8ClampedArray(width * height * 4);
    const density = new Uint8Array(width * height);
    const palette = paletteBytes(m.colors);
    const exposure = m.params[12];
    const opacity = m.params[13];
    for (let i = 0; i < field.length; i++) {
      const d = field[i] / (field[i] + 2.1);
      density[i] = Math.round(d * 255);
      const tone = clamp((0.022 + 0.978 * d) * exposure) * 5;
      const low = Math.min(4, Math.floor(tone));
      const frac = tone - low;
      const rank = (BAYER[((i % width) & 3) + 4 * (Math.floor(i / width) & 3)] + 0.5) / 16;
      const blend = m.params[14] ? 0.22 * frac + 0.78 * Number(frac >= rank) : frac;
      for (let k = 0; k < 3; k++) {
        rgba[4 * i + k] = palette[low][k] * (1 - blend) + palette[low + 1][k] * blend;
      }
      rgba[4 * i + 3] = opacity * 255;
    }
    drawStars(
      m,
      rgba,
      backgroundStars,
      ({x, y, z}) => [
        Math.floor(width / 2 + (x * cx - z * sx) * scale),
        Math.floor(height / 2 - (y * cy + (x * sx + z * cx) * sy) * scale),
      ],
      sprites,
    );
    return {rgba, density, stars: STARS.length, jets: 0};
  }
  return {render, bake: (m) => bakeWings(m, prepare(m).points)};
}
