/** Small deterministic PRNG (mulberry32). Never use Math.random in simulations. */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Standard normal sample via Box-Muller, driven only by the supplied PRNG. */
export function sampleNormal(rng: () => number, mean: number, sd: number): number {
  let u1 = rng();
  const u2 = rng();
  if (u1 <= Number.EPSILON) {
    u1 = Number.EPSILON;
  }
  const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  return mean + z * sd;
}

/** Rounded frame offset, with -0 normalized to 0. */
export function roundOffset(value: number): number {
  const rounded = Math.round(value);
  return rounded === 0 ? 0 : rounded;
}
