/** @file Keep cloud density sampling consistent across CPU and GPU paths. */

// Same deterministic 32^3 noise bytes and wrapping/trilinear sampling as
// RFL JS dist/cloud-noise.js. No runtime texture generation loops beyond 32^3.
/** Generate the reproducible 32 by 32 by 32 noise volume. */
function makeCloudNoise() {
  const data = new Uint8Array(32 * 32 * 32);
  let state = 0x9e3779b9; // Fixed xorshift sequence shared by all cloud volumes.
  for (let i = 0; i < data.length; i++) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    data[i] = state >>> 24;
  }
  return data;
}
let bytes;
/** Trilinearly sample a volume that wraps on each axis. */
export function cloudGrainCPU(p) {
  bytes ??= makeCloudNoise();
  const c = p.map(Math.floor);
  const f = p.map(
    (
      v,
      i,
    ) => v - c[i],
  );
  let result = 0;
  for (let z = 0; z < 2; z++) {
    for (let y = 0; y < 2; y++) {
      for (let x = 0; x < 2; x++) {
        result +=
          (bytes[((c[0] + x) & 31) + (((c[1] + y) & 31) << 5) + (((c[2] + z) & 31) << 10)] / 255) *
          (x ? f[0] : 1 - f[0]) *
          (y ? f[1] : 1 - f[1]) *
          (z ? f[2] : 1 - f[2]);
      }
    }
  }
  return result;
}
