/** @file Write the RFLNEB1 header, stellar records and animated grids for JS volumes. */
const HEADER = 160; // Byte offset of the first source.
const STAR_BYTES = 48; // Eleven float fields and a flag word per source.

/** Encode a uniformly sampled loop with successively smaller RGBA8 cubes. */
export function encodeVolume(
  request, // Workbench export settings.
  {stars, half, opacity, frames, duration}, // Extent in world units and loop duration in seconds.
  writeLevel,
) {
  const {side, seed, name, space} = request;
  if (![16, 32, 64].includes(side)) throw Error('Unsupported volume size');
  const levels = []; // Every distance chain ends at 8³.
  for (let n = side; n >= 8; n /= 2) levels.push(n);
  const stride = levels.reduce((sum, n) => sum + 4 * n ** 3, 0); // Bytes per frame.
  const bytes = new Uint8Array(HEADER + stars.length * STAR_BYTES + frames * (4 + stride));
  const view = new DataView(bytes.buffer); // Little-endian wire fields.
  const u32 = (offset, value) => view.setUint32(offset, value, true);
  const f32 = (offset, value) => view.setFloat32(offset, value, true);
  const encoder = new TextEncoder();
  bytes.set(encoder.encode('RFLNEB1'));
  [HEADER, 1, side, levels.length, frames, stars.length, 1, seed].forEach((v, i) => u32(8 + 4 * i, v));
  [duration, half, opacity, space[3], 0, 4].forEach((v, i) => f32(40 + 4 * i, v));
  u32(64, bytes.length);
  bytes.set(encoder.encode(name.replace(/[^ -~]/g, ' ').slice(0, 63)), 96);
  let at = HEADER;
  for (const star of stars) {
    const axis = star.glareAxis ?? [0, 0, 1]; // Default forward axis for ordinary stars.
    const rgb = star.color.map((channel) => channel * (star.power ?? 1));
    [star.x, star.y, star.z, 0, ...axis, ...rgb, 0].forEach((v, i) => f32(at + 4 * i, v));
    u32(at + 44, star.glareAxis ? 1 : 0);
    at += STAR_BYTES;
  }
  const times = at; // All frame times precede the first grid.
  at += frames * 4;
  for (let frame = 0; frame < frames; frame++) {
    const time = (frame * duration) / frames;
    f32(times + frame * 4, time);
    for (const n of levels) {
      const end = at + 4 * n ** 3;
      writeLevel(bytes.subarray(at, end), n, time);
      at = end;
    }
  }
  let hash = 2166136261; // Checksum slot still contains zeroes.
  for (const byte of bytes) hash = Math.imul(hash ^ byte, 16777619);
  u32(68, hash);
  return bytes;
}
