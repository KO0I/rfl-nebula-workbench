/** @file Orbit a detached plume in its own frame. Flight owns its trajectory and diffusion. */
import {createEjectaField} from './stellar-ejecta.js';
import {encodeVolume} from './volume-export.js';

const SIDE = 64;
const EXTINCTION = 4;

function starColor(m) {
  const rgb = parseInt(m.colors[3].slice(1), 16);
  return [rgb >> 16, (rgb >> 8) & 255, rgb & 255].map(c => c / 255);
}

function bake(m) {
  const tint = starColor(m);
  const header = {stars: [], half: 1, opacity: EXTINCTION * m.params[13], frames: 1, duration: 1};
  return encodeVolume(m, header, (bytes, side) => {
    const field = createEjectaField(side, m.seed);
    for (let i = 0; i < bytes.length; i += 4) {
      const light = field[i] * m.params[12] / 4; // RFLNEB1 stores quarter radiance.
      const pale = 0.3 * field[i + 1] / 255;
      for (let c = 0; c < 3; c++) bytes[i + c] = Math.round(light * (tint[c] * (1 - pale) + pale));
      bytes[i + 3] = field[i + 3];
    }
  });
}

// Match the linear filtering of the flight texture.
function sample(field, i, x, y, z) {
  const row = SIDE * 4;
  const j = i + row * SIDE;
  const a = (field[i] * (1 - x) + field[i + 4] * x) * (1 - y)
    + (field[i + row] * (1 - x) + field[i + row + 4] * x) * y;
  const b = (field[j] * (1 - x) + field[j + 4] * x) * (1 - y)
    + (field[j + row] * (1 - x) + field[j + row + 4] * x) * y;
  return (a * (1 - z) + b * z) / 255;
}

export function createEjectaPreview() {
  let field, seed;
  function render(m) {
    if (!field || seed !== m.seed) {
      field = createEjectaField(SIDE, m.seed);
      seed = m.seed;
    }
    const {width, height, zoom, yaw, pitch} = m;
    const rgba = new Uint8ClampedArray(width * height * 4);
    const density = new Uint8Array(width * height);
    const tint = starColor(m);
    const scale = 2 / (Math.min(width, height) * zoom);
    const cx = Math.cos(yaw), sx = Math.sin(yaw), cy = Math.cos(pitch), sy = Math.sin(pitch);
    const grid = p => Math.min(SIDE - 1.001, Math.max(0, (p + 1) * SIDE / 2 - 0.5));
    const step = 2 / 32;
    for (let i = 0; i < density.length; i++) {
      const u = (i % width + 0.5 - width / 2) * scale;
      const v = (height / 2 - Math.floor(i / width) - 0.5) * scale;
      const r2 = 1 - u * u - v * v;
      if (r2 <= 0) continue;
      const near = Math.sqrt(r2);
      let column = 0, light = 0, highlights = 0, transmission = 1;
      for (let w = near - step / 2; w > -near; w -= step) {
        const depth = v * sy + w * cy;
        const x = grid(u * cx + depth * sx), y = grid(v * cy - w * sy), z = grid(depth * cx - u * sx);
        const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
        const offset = 4 * (ix + SIDE * (iy + SIDE * iz));
        const fx = x - ix, fy = y - iy, fz = z - iz;
        const mass = sample(field, offset + 3, fx, fy, fz) * step * EXTINCTION;
        if (!mass) continue;
        column += mass;
        const absorbed = transmission * (1 - 1 / (1 + mass * m.params[13]));
        transmission -= absorbed;
        const glow = absorbed * sample(field, offset, fx, fy, fz);
        light += glow;
        highlights += glow * 0.3 * sample(field, offset + 1, fx, fy, fz);
      }
      density[i] = Math.round(255 * (1 - Math.exp(-column)));
      if (transmission === 1) continue;
      const gain = 255 * m.params[12] / (1 - transmission);
      for (let c = 0; c < 3; c++) rgba[i * 4 + c] = gain * ((light - highlights) * tint[c] + highlights);
      rgba[i * 4 + 3] = 255 * (1 - transmission);
    }
    return {rgba, density, stars: 0, jets: 0};
  }
  return {render, bake};
}
