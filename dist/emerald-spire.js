/** @file Reconstruct Emerald Spire as a seeded gas volume and a separate stellar field. */
import {cloudGrainCPU} from './cloud-noise.js';
import {encodeVolume} from './volume-export.js';

const PERIOD = 16; // Seconds per loop in both the preview and the RFL system.
const HALF = 1.25; // Cube half extent in units of half the portrait height.
const SAMPLES = 4; // Depth strata per luminous column.
const STRIDE = 9; // XYZ, phase cosine and sine, optical depth and RGB.
const EXTINCTION = 8;
const STAR_CONTRAST = 26; // Minimum local peak above the brightest crossing filament, in RGBA8.
const clamp = value => Math.min(1, Math.max(0, value)); // Unit coverage.

/** Curl the green rims forward from the blue veil around the central cluster. */
export function cloudCenter(x, y, green, blue) {
  return 0.16 * Math.sin(6 * y + 2 * x) + 0.7 * (green - blue) / 255;
}

/** Isolate compact peaks above the surrounding gas before assigning any depth. */
function separateStars(
  pixels, // Original RGBA8 texture, also used by the C renderer.
  width, // Decoded row length in pixels.
  height, // Sets the conversion from pixels to world units.
) {
  const gas = pixels.slice(); // Removing a star must leave Texture view unchanged.
  const stars = [];
  const axes = [1, width, width - 1, width + 1]; // Horizontal, vertical and both diagonals.
  const ring = axes.flatMap(d => [-d, d]); // Eight neighbours of a potential star.
  const contrast = new Float32Array(width * height); // Peak excess above a two-pixel ring.

  for (let y = 2; y < height - 2; y++) {
    for (let x = 2; x < width - 2; x++) {
      const i = y * width + x;

      for (let k = 0; k < 3; k++) {
        const p = 4 * i + k;
        let ridge = 0; // A filament stays bright along at least one axis.

        for (const d of axes) ridge = Math.max(ridge, (pixels[p - 8 * d] + pixels[p + 8 * d]) / 2);
        contrast[i] = Math.max(contrast[i], pixels[p] - ridge);
      }
    }
  }

  for (let i = 0; i < contrast.length; i++) {
    if (contrast[i] < STAR_CONTRAST || ring.some(d => contrast[i + d] > contrast[i])) continue;
    const excess = []; // Rank and tint stars independently of the underlying gas.

    for (let k = 0; k < 3; k++) {
      let sum = 0;

      for (const offset of ring) sum += pixels[4 * (i + 2 * offset) + k];
      const floor = sum / ring.length;
      excess.push(Math.max(0, pixels[4 * i + k] - floor) / 255);
      gas[4 * i + k] = floor;

      for (const offset of ring) {
        const j = 4 * (i + offset) + k;
        gas[j] = Math.min(gas[j], floor + 6);
      }
    }

    const x = (2 * (i % width) + 1 - width) / height;
    const y = 1 - (2 * Math.floor(i / width) + 1) / height;
    const green = gas[4 * i + 1];
    const blue = gas[4 * i + 2];
    const cluster = Math.min(0.8, Math.max(green, blue) / 160); // Embed the two bright clusters.
    const offset = Math.imul(i, 0x9e3779b9) / 0x80000000; // Fixed parallax across gas seeds.
    const z = cluster * cloudCenter(x, y, green, blue) + (1 - cluster) * offset;
    const power = Math.max(...excess);
    stars.push({x, y, z, color: excess.map(c => c / power), power});
  }

  stars.sort((a, b) => b.power - a.power);

  return {gas, stars};
}

/** Distribute each gas column through a turbulent layer. Depth is inferred for this portrait. */
function buildGas(
  gas, // Starlight removed, source colours preserved.
  {width, height}, // Portrait dimensions, independent of the current canvas.
  {seed, params}, // Workbench noise and shape controls.
) {
  const [scale, octaves, persistence, lacunarity, warp,,,, cutoff, softness] = params;

  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;

    return seed / 4294967296;
  };

  const origin = [random() * 32, random() * 32, random() * 32];
  const points = new Float32Array(width * height * SAMPLES * STRIDE);
  let at = 0; // First unoccupied component of the next knot.

  for (let row = 0; row < height; row++) {
    const y = 1 - (2 * row + 1) / height; // World Y points up.

    for (let col = 0; col < width; col++) {
      const i = 4 * (row * width + col);
      const peak = Math.max(gas[i], gas[i + 1], gas[i + 2]) / 255;

      if (peak <= cutoff) continue;
      const x = (2 * col + 1 - width) / height;
      const edge = Math.min(1 - Math.abs(y), width / height - Math.abs(x)); // Feather the crop.
      const fade = clamp(edge / 0.13) * clamp((peak - cutoff) / (0.32 * softness));
      const mass = -Math.log(1 - 0.98 * peak) * fade;
      const center = cloudCenter(x, y, gas[i + 1], gas[i + 2]);
      const depth = 0.09 + 0.30 * peak + 0.075 * (1 - y);
      let noise = 0; // Fractal displacement shared by knots in this column.
      let frequency = scale;
      let amplitude = 1;

      for (let octave = 0; octave < octaves; octave++) {
        noise += amplitude * (cloudGrainCPU([
          origin[0] + x * frequency, origin[1] + y * frequency, origin[2] + center * frequency,
        ]) - 0.5);
        frequency *= lacunarity;
        amplitude *= persistence;
      }

      const start = at;
      let total = 0;

      for (let j = 0; j < SAMPLES; j++) {
        const t = 2 * (j + random()) / SAMPLES - 1; // Stratified depth avoids regular sheets.
        const z = center + depth * t + 0.34 * warp * noise;
        const grain = cloudGrainCPU([origin[0] + x * scale, origin[1] + y * scale, origin[2] + z * scale]);
        const weight = (1 - t * t) * (0.08 + grain ** 3);
        const phase = 3 * y + 5 * x + 2 * noise - 1.8 * z; // Adjacent filaments travel together.
        total += weight;
        points[at++] = x;
        points[at++] = y;
        points[at++] = z;
        points[at++] = Math.cos(phase);
        points[at++] = Math.sin(phase);
        points[at++] = weight;

        for (let k = 0; k < 3; k++) points[at++] = gas[i + k] / (255 * peak);
      }

      const factor = mass * Math.max(0, 1 + 0.32 * noise) / total;

      for (let j = start + 5; j < at; j += STRIDE) points[j] *= factor;
    }
  }

  return points.subarray(0, at);
}

/** Evaluate a frame from absolute time so camera changes and export never advance the simulation. */
function visitGas(points, params, time, emit) {
  const angle = 2 * Math.PI * (time % PERIOD) / PERIOD;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const sway = 0.003 * params[4]; // Domain warp scales transverse drift.
  const stretch = Math.sqrt(params[10]);

  for (let i = 0; i < points.length; i += STRIDE) {
    const u = points[i + 3] * cos - points[i + 4] * sin;
    const v = points[i + 4] * cos + points[i + 3] * sin;
    emit(
      (points[i] + sway * u) * stretch,
      (points[i + 1] + sway * v) / stretch,
      points[i + 2] - 0.03 * u,
      points[i + 5] * (1 + 0.13 * v),
      points[i + 6], points[i + 7], points[i + 8],
    );
  }
}

/** Accumulate premultiplied emission and optical depth at one grid or preview sample. */
function add(field, index, weight, r, g, b) {
  field[index] += weight * r;
  field[index + 1] += weight * g;
  field[index + 2] += weight * b;
  field[index + 3] += weight;
}

/** Bilinear deposition shared by the camera and each slice of the RFL grid. */
function deposit(field, stride, i, dx, dy, mass, r, g, b) {
  add(field, i, mass * (1 - dx) * (1 - dy), r, g, b);
  add(field, i + 4, mass * dx * (1 - dy), r, g, b);
  add(field, i + stride, mass * (1 - dx) * dy, r, g, b);
  add(field, i + stride + 4, mass * dx * dy, r, g, b);
}

/** Spread each projected knot over its pixel footprint before adding point sources. */
function filterGas(field, width, height, radius) {
  // A forward and reverse exponential filter keeps the centre fixed at fractional zooms.
  const weight = 2 / (1 + Math.sqrt(1 + 2 * radius ** 2));
  const row = width * 4; // RGBA components per scanline.

  for (let start = 0; start < field.length; start += row) {
    for (let i = start + 4; i < start + row; i++) {
      field[i] = field[i - 4] + weight * (field[i] - field[i - 4]);
    }

    for (let i = start + row - 5; i >= start; i--) {
      field[i] = field[i + 4] + weight * (field[i] - field[i + 4]);
    }
  }

  for (let i = row; i < row * height; i++) {
    field[i] = field[i - row] + weight * (field[i] - field[i - row]);
  }

  for (let i = row * (height - 1) - 1; i >= 0; i--) {
    field[i] = field[i + row] + weight * (field[i] - field[i + row]);
  }
}

/** Keep the brightest point sources in RFL's 64-star format and sample the same moving gas. */
function bake(m, points, stars, resolution) {
  const volume = {stars, half: HALF, opacity: EXTINCTION * m.params[13], frames: 8, duration: PERIOD};

  return encodeVolume(m, volume, (bytes, n, time) => {
    const field = new Float32Array(bytes.length); // X-major density and weighted colour.
    const scale = n / (2 * HALF);
    const center = (n - 1) / 2;
    const weight = scale ** 3 / (resolution ** 2 * EXTINCTION);
    visitGas(points, m.params, time, (x, y, z, mass, r, g, b) => {
      const u = center + x * scale;
      const v = center + y * scale;
      const w = center + z * scale;

      if (u < 0 || v < 0 || w < 0 || u >= n - 1 || v >= n - 1 || w >= n - 1) return;
      const i = 4 * (Math.floor(u) + n * (Math.floor(v) + n * Math.floor(w)));
      const dx = u - Math.floor(u);
      const dy = v - Math.floor(v);
      const dz = w - Math.floor(w);
      deposit(field, 4 * n, i, dx, dy, mass * weight * (1 - dz), r, g, b);
      deposit(field, 4 * n, i + 4 * n * n, dx, dy, mass * weight * dz, r, g, b);
    });

    for (let i = 0; i < field.length; i += 4) {
      const d = field[i + 3];

      if (!d) continue;
      const light = 255 * m.params[12] / (4 * d); // RFLNEB1 stores quarter radiance.

      for (let k = 0; k < 3; k++) bytes[i + k] = Math.round(light * field[i + k]);
      bytes[i + 3] = Math.round(255 * clamp(d));
    }
  });
}

/** Render the seeded portrait in the same world frame used for export. */
export function createEmeraldSpire(asset, pixels) {
  const {gas, stars} = separateStars(pixels, asset.width, asset.height);
  const resolution = asset.height / 2; // Source pixels per world unit.
  let key;
  let points;
  let field; // Reused while the camera moves.

  function prepare(m) {
    const next = [m.seed, ...m.params.slice(0, 5), m.params[8], m.params[9]].join(',');

    if (key !== next) {
      points = buildGas(gas, asset, m);
      key = next;
    }

    return points;
  }

  function render(m) {
    const {width, height, yaw, pitch, zoom, params} = m;
    const scale = 0.5 * zoom * Math.min(width * asset.height / asset.width, height);
    const area = (scale / resolution) ** 2;
    const cx = Math.cos(yaw);
    const sx = Math.sin(yaw);
    const cy = Math.cos(pitch);
    const sy = Math.sin(pitch);
    const horizontal = (x, z) => (width - 1) / 2 + (x * cx - z * sx) * scale;
    const vertical = (x, y, z) => (height - 1) / 2 - (y * cy + (x * sx + z * cx) * sy) * scale;

    if (field?.length !== 4 * width * height) field = new Float32Array(4 * width * height);
    field.fill(0);
    visitGas(prepare(m), params, m.time, (x, y, z, mass, r, g, b) => {
      const u = horizontal(x, z);
      const v = vertical(x, y, z);

      if (u < 0 || v < 0 || u >= width - 1 || v >= height - 1) return;
      const i = 4 * (Math.floor(u) + width * Math.floor(v));
      deposit(field, 4 * width, i, u - Math.floor(u), v - Math.floor(v), mass * area, r, g, b);
    });
    const tilt = Math.sqrt(1 - (cx * cy) ** 2); // Oblique views expose the stratified depth samples.
    const footprint = Math.sqrt(area); // Width of a source pixel on the zoomed canvas.
    const radius = footprint * (0.32 + 1.25 * Math.min(1, 4 * tilt)) + Math.max(0, footprint - 1);
    filterGas(field, width, height, radius);
    filterGas(field, width, height, radius);
    const density = new Uint8Array(width * height);
    const rgba = new Uint8ClampedArray(4 * width * height);

    for (let i = 0; i < field.length; i += 4) {
      const d = field[i + 3];

      if (!d) continue;
      const coverage = 1 - Math.exp(-d);
      density[i / 4] = Math.round(coverage * 255);
      field[i + 3] = coverage * params[13];
      const gain = params[12] * field[i + 3] / d;

      for (let k = 0; k < 3; k++) field[i + k] *= gain;
    }

    // Resolve compact stellar cores and softer coloured halos after integrating the gas.
    for (const {x, y, z, color, power} of stars) {
      const u = horizontal(x, z);
      const v = vertical(x, y, z);
      const radius = power > 0.3 ? 5 : 2;

      for (let j = Math.max(0, Math.ceil(v - radius)); j <= Math.min(height - 1, v + radius); j++) {
        for (let i = Math.max(0, Math.ceil(u - radius)); i <= Math.min(width - 1, u + radius); i++) {
          const d = (u - i) ** 2 + (v - j) ** 2;
          const glow = power * m.space[3] * (1.1 * Math.exp(-d) + power * 0.35 * Math.exp(-d / 8));

          for (let k = 0; k < 3; k++) field[4 * (i + width * j) + k] += glow * color[k];
        }
      }
    }

    for (let i = 0; i < field.length; i += 4) {
      const alpha = clamp(Math.max(field[i], field[i + 1], field[i + 2], field[i + 3]));

      if (!alpha) continue;

      for (let k = 0; k < 3; k++) rgba[i + k] = 255 * field[i + k] / alpha;
      rgba[i + 3] = 255 * alpha;
    }

    return {rgba, density, stars: stars.length, jets: 0};
  }

  return {render, bake: m => bake(m, prepare(m), stars.slice(0, asset.starLimit), resolution)};
}
