// Copied from RFL JS dist/noctis-glare.js, which directly ports the original
// RFL / Nebula Workbench C Noctis dither-disc and tuned flare. Pattern retained; core and halo follow the star temperature.
function flareHash(
  x,
  y,
  seed
) {
  let h = (Math.imul(x, 1973) + Math.imul(y, 9277) + Math.imul(seed, 26699) + 0x68bc21eb) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}
export function glareImage(
  width,
  height,
  cx,
  cy,
  growth = 1,
  strength = 1,
  tint = [0.25, 1, 0.12],
) {
  const rgb = new Float32Array(width * height * 3);
  const alpha = new Float32Array(width * height);
  const put = (
    x,
    y,
    color,
    a
  ) => {
    if (x < 0 || y < 0 || x >= width || y >= height) {
      return;
    }
    const i = y * width + x;
    for (let j = 0; j < 3; j++) {
      rgb[i * 3 + j] += color[j] * a * 1.35;
    }
    alpha[i] = Math.max(alpha[i], Math.min(1, a));
  };
  const glow = (
    x,
    y,
    color,
    a,
    radius
  ) => {
    for (let j = -radius; j <= radius; j++) {
      for (let i = -radius; i <= radius; i++) {
        const d = Math.hypot(i, j);
        if (d <= radius + 0.25) {
          put(x + i, y + j, color, a * (1 - d / (radius + 0.5)));
        }
      }
    }
  };
  const disc = (
    radius,
    color,
    a,
    seed
  ) => {
    const rr = (radius | 0) + 1;
    radius = Math.max(1, radius);
    for (let y = -rr; y <= rr; y++) {
      for (let x = -rr; x <= rr; x++) {
        const q = (x * x + y * y) / (radius * radius);
        if (q > 1) {
          continue;
        }
        const coverage = a * (1 - q);
        if ((flareHash(cx + x, cy + y, seed) & 255) / 255 <= coverage) {
          put(cx + x, cy + y, color, coverage * strength);
        }
      }
    }
  };
  if (growth > 0.001 && strength > 0) {
    const vis = growth * 0.8;
    const size = (height / 256) * 0.62 * (0.28 + 0.72 * growth);
    const shape = 1.8;
    const hot = tint;
    const cool = tint;
    const core = (6 + vis * 21) * size * (1.12 - shape * 0.07);
    const halo = core * (2.55 + vis * 2.1 + shape * 0.92);
    disc(halo, cool, 0.035 + vis * 0.105, 0x91);
    disc(core * 1.28, hot, 0.16 + vis * 0.34, 0x43);
    glow(cx, cy, hot, (0.32 + vis * 0.58) * growth * strength, 1 + (growth > 0.45));
    const rounded = x => Math.trunc(x + (x < 0 ? -0.5 : 0.5));
    [
      [1, 0],
      [0.70710678, 0.70710678],
      [0, 1],
      [-0.70710678, 0.70710678],
    ].forEach((d, i) => {
      const len = (14 + vis * (i & 1 ? 58 : 82)) * size * shape;
      for (let n = 1; n <= Math.trunc(len); n++) {
        const fade = (1 - n / (len + 1)) * (0.07 + vis * 0.13) * growth * strength;
        const px = cx + rounded(d[0] * n);
        const py = cy + rounded(d[1] * n);
        const qx = cx - rounded(d[0] * n * 0.72);
        const qy = cy - rounded(d[1] * n * 0.72);
        if ((flareHash(px, py, 0x22 + i) & 3) !== 0) {
          glow(px, py, hot, fade, 1);
        }
        if ((flareHash(qx, qy, 0x53 + i) & 3) !== 1) {
          glow(qx, qy, cool, fade * 0.82, 1);
        }
      }
    });
  }
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < alpha.length; i++) {
    const a = alpha[i];
    const peak = a ? Math.max(1, ...[0, 1, 2].map(j => rgb[i * 3 + j] / a)) : 1;
    for (let j = 0; j < 3; j++) {
      data[i * 4 + j] = a ? (rgb[i * 3 + j] / a / peak) * 255 : 0;
    }
    data[i * 4 + 3] = a * 255;
  }
  return {data, width, height};
}
