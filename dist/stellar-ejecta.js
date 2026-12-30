/** @file A detached prominence in its expanding rest frame. +Y points away from the star. */

// Sample a broken, twisted shell with cooler knots in the wake. The workbench
// and flight both tint this neutral field at use time. RGBA8, X fastest.
export function createEjectaField(side = 32, seed = 1) {
  const field = new Uint8Array(4 * side ** 3);
  const phase = (seed * 2.399963) % (Math.PI * 2);
  const coordinate = i => (2 * i + 1) / side - 1;
  const byte = value => Math.round(255 * Math.min(1, Math.max(0, value)));
  let at = 0;
  for (let k = 0; k < side; k++) {
    const z = coordinate(k);
    for (let j = 0; j < side; j++) {
      const y = coordinate(j);
      for (let i = 0; i < side; i++, at += 4) {
        const x = coordinate(i);
        const r2 = x * x + y * y + z * z;
        if (r2 >= 1) continue;
        const twist = Math.sin(7 * z + 5 * x + phase) + .55 * Math.sin(13 * y - 8 * x);
        const knot = Math.sin(11 * x + 4 * y + phase) * Math.sin(9 * z - 6 * y + phase);
        const u = x + .068 * twist;
        const v = y - .08 + .065 * knot + .075 * Math.sin(5 * x - phase);
        const w = z + .16 * Math.sin(4 * x + 3 * y + phase) + .055 * knot;
        const shell = Math.sqrt(.75 * u * u + 1.22 * v * v + 1.55 * w * w);
        const ripple = Math.sin(28 * shell + 3 * twist + 7 * w + 2 * knot);
        const edge = Math.exp(-72 * (shell - .54 - .042 * ripple) ** 2);
        const wake = Math.exp(-12 * u * u - 9 * (v + .34) ** 2 - 15 * w * w);
        const mass = (edge * (.62 + .36 * v) + .65 * wake) * (.9 + .36 * ripple + .43 * knot);
        const density = mass * Math.min(1, (1 - r2) * 4);
        field[at] = byte(.58 + .47 * density);
        field[at + 1] = byte(.19 + .68 * density + .13 * ripple);
        field[at + 2] = byte(.07 + .41 * density);
        field[at + 3] = byte(density);
      }
    }
  }
  return field;
}
