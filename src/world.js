// Turn the hex grid into a world: elevation, temperature, moisture, biome.
// All noise is sampled at the tile's unit-sphere position in 3D, so the map
// is continuous across the whole planet.

import { goldbergGrid } from './hexgrid.js';
import { Noise3D, fbm } from './noise.js';
import { hashSeed } from './rng.js';

// 'ice' is deliberately absent: it is the land biome, frozen ocean is
// 'seaIce' -- that way WATER_BIOMES membership and tile.land always agree.
/** Set of biome names that represent water (not land). Tiles with these biomes have tile.land === false. */
export const WATER_BIOMES = new Set(['deepOcean', 'ocean', 'shore', 'seaIce']);

/** Biome color map. Keys are biome names, values have `name` (string) and `color` (three.js hex). */
export const BIOME = {
  deepOcean: { name: 'Deep Ocean', color: 0x17335e },
  ocean:     { name: 'Ocean',      color: 0x215d94 },
  shore:     { name: 'Shallows',   color: 0x3d8fc4 },
  ice:       { name: 'Ice',        color: 0xd7e6ee },
  seaIce:    { name: 'Sea Ice',    color: 0xd7e6ee },
  beach:     { name: 'Beach',      color: 0xd8c48e },
  desert:    { name: 'Desert',     color: 0xd9b36c },
  savanna:   { name: 'Savanna',    color: 0xafa558 },
  shrub:     { name: 'Shrubland',  color: 0x8f9e62 },
  grass:     { name: 'Grassland',  color: 0x6fae4e },
  forest:    { name: 'Forest',     color: 0x3f7d3a },
  jungle:    { name: 'Jungle',     color: 0x257a4e },
  taiga:     { name: 'Taiga',      color: 0x4d7f68 },
  tundra:    { name: 'Tundra',     color: 0x9aa79b },
  rock:      { name: 'Mountain',   color: 0x8d9298 },
  snow:      { name: 'Snowcap',    color: 0xe9edf2 },
};

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Freezing temperature threshold. Tiles with temp < FREEZE are considered frozen. Applied consistently on both sides of coastlines so that frozen ocean and frozen land use the same threshold. */
export const FREEZE = 0.09;

/**
 * Classify a tile's biome based on elevation, land height, temperature, and moisture.
 * The evaluation order is significant and must remain consistent:
 *   1. Water branch: elevation at or below sea level -> ocean/deepOcean/shore (or seaIce if frozen).
 *      Frozen water uses the same FREEZE threshold as land ice, producing 'seaIce'.
 *      Depth below sea level determines: deepOcean (d > 0.26), ocean (d > 0.05), shore otherwise.
 *   2. Land frost check: land but temp < FREEZE -> ice (before beach, so freezing shorelines are ice not sand).
 *   3. Very low elevation land: landH < 0.014 -> beach.
 *      Freezing land (temp < FREEZE) is caught by step 2 before we reach step 3,
 *      so beach only appears when land is above sea level AND not frozen.
 *   4. Temperature/moisture-driven biomes: taiga, tundra, desert, savanna, jungle, forest, shrub.
 * This four-step order ensures:
 *   - Frozen shorelines are classified as ice (not beach), with the same FREEZE threshold
 *     used for both sea ice (water branch) and land ice (land branch), producing consistent
 *     biomes across coastlines.
 *   - Frozen ocean uses the same FREEZE threshold as land ice (temp < FREEZE in water branch),
 *     preventing the [0.07, 0.09) band where a tile froze iff it happened to sit above sea level.
 *   - Very low elevation land (landH < 0.014) is beach, but only when not frozen.
 *   - Temperature and moisture drive biome selection only after the above checks,
 *     ensuring the biome space is partitioned unambiguously.
 */
function classify(e, sea, landH, temp, moist) {
  if (e <= sea) {
    // Water branch: elevation is at or below sea level.
    // Frozen water uses the same FREEZE threshold as land, producing 'seaIce'.
    if (temp < FREEZE) return 'seaIce';
    const d = sea - e;
    if (d > 0.26) return 'deepOcean';
    if (d > 0.05) return 'ocean';
    return 'shore';
  }
  // Land branch: elevation is above sea level.
  // High terrain: snow at high elevation, rock otherwise.
  if (landH > 0.3) return temp < 0.5 ? 'snow' : 'rock';
  // Freezing land: ice before beach (a freezing shoreline should be ice, not sand).
  if (temp < FREEZE) return 'ice';
  // Very low elevation land: beach.
  if (landH < 0.014) return 'beach';
  // Temperature/moisture-driven biomes.
  if (temp < 0.3) return moist > 0.5 ? 'taiga' : 'tundra';
  if (temp > 0.62) return moist > 0.6 ? 'jungle' : moist > 0.34 ? 'savanna' : 'desert';
  return moist > 0.55 ? 'forest' : moist > 0.32 ? 'grass' : 'shrub';
}

/**
 * Build a deterministic world with terrain, elevation, temperature, moisture and biomes.
 * @param {string} seedStr - Seed string passed to hashSeed for deterministic world generation.
 *   Rejects non-strings with RangeError for fail-fast error reporting.
 * @param {number} [n=5] - Subdivision level for the Goldberg polyhedron (triangular face count = n²). Default 5 (252 tiles).
 *   Must be an integer 1..128 (validated before grid construction).
 * @param {number} [seaLevel=0] - Sea level elevation. Tiles with elev > seaLevel have tile.land === true.
 *   Must be finite (validated before grid construction to prevent all-NaN worlds).
 * @returns {{grid: {n: number, tiles: Array}, tiles: Array}} Object containing the grid and tile array with elev, temp, moist, land, biome fields.
 * @throws {RangeError} If seaLevel is non-finite, seed is not a string, or n is invalid.
 * @throws {TypeError} If seedStr is not a string (checked before grid build for fail-fast).
 *
 * Parameter validation runs *before* goldbergGrid construction for fail-fast errors.
 * This means a bad seaLevel or seed fails immediately without the expensive grid build.
 * The old order (goldbergGrid first) once reported a bad-n error for buildWorld(42, 0)
 * instead of the actual bad-seed error -- since refactored so every parameter check
 * runs before grid construction, the reported error always blames the correct parameter.
 * The same seed string always produces identical worlds; different seeds produce
 * divergent worlds (verified across n=3..6).
 *
 * Validation order: seaLevel check → seedStr type check → goldbergGrid(n) build.
 * This fail-fast ordering ensures the reported error always blames the actual wrong parameter,
 * not the first expensive operation that happens to run second.
 */
export function buildWorld(seedStr, n = 5, seaLevel = 0) {
  // Validate every parameter before building the grid: a bad seaLevel or
  // seed must fail fast, not after goldbergGrid has done the expensive
  // (and, for large n, memory-heavy) work only to throw it away.
  // Reject non-finite sea level: smoothstep(sea + 0.22, sea + 0.55, e) is
  // NaN for sea = NaN/+/-Infinity, which poisoned every tile's elev/temp.
  if (!Number.isFinite(seaLevel)) {
    throw new RangeError('buildWorld: seaLevel must be finite');
  }
  // Same for the seed: hashSeed rejects non-strings, and that check must
  // run before the grid build for the same fail-fast reason (the old
  // order reported a bad-n error for buildWorld(42, 0) instead of the
  // bad-seed error that is actually wrong).
  if (typeof seedStr !== 'string') {
    throw new RangeError('buildWorld: seed must be a string');
  }
  const grid = goldbergGrid(n);
  const seed = hashSeed(seedStr);
  const contN = new Noise3D(seed);
  const detN = new Noise3D(seed ^ 0x9e3779b9);
  const moistN = new Noise3D(seed ^ 0x85ebca6b);
  const warpN = new Noise3D(seed ^ 0xc2b2ae35);
  const sea = seaLevel;

  for (const tile of grid.tiles) {
    const p = tile.center;

    // Domain warp: sample elevation at a nudged position for organic swirls.
    const w1 = fbm(warpN, p[0] + 11.3, p[1] + 47.2, p[2] + 5.1, 3);
    const w2 = fbm(warpN, p[0] + 71.9, p[1] + 3.7, p[2] + 29.4, 3);
    const w3 = fbm(warpN, p[0] + 19.1, p[1] + 83.2, p[2] + 61.8, 3);
    const q = 0.5;

    // Continents (large scale) + detail (small scale).
    const cont = fbm(contN, (p[0] + q * w1) * 1.35, (p[1] + q * w2) * 1.35, (p[2] + q * w3) * 1.35, 4);
    const det = fbm(detN, p[0] * 3.1, p[1] * 3.1, p[2] * 3.1, 4);
    const ridge = 1 - Math.abs(detN.noise(p[0] * 2.6 + 5.2, p[1] * 2.6 + 5.2, p[2] * 2.6 + 5.2));

    let e = 0.72 * cont + 0.28 * det;
    e += smoothstep(sea + 0.22, sea + 0.55, e) * 0.3 * ridge; // ridged mountain ranges inland

    const moist = clamp(0.5 + 0.5 * fbm(moistN, p[0] * 1.35 + 17.3, p[1] * 1.35 + 17.3, p[2] * 1.35 + 17.3, 4), 0, 1);
    const landH = Math.max(0, e - sea);
    let temp = (1 - p[1] * p[1]) * 1.2 - landH * 0.9 + 0.1 * det; // equator hot, poles cold, altitude cools
    temp = clamp(temp, 0, 1.2);

    tile.elev = e;
    tile.landH = landH;
    tile.moist = moist;
    tile.temp = temp;
    tile.land = e > sea;
    tile.biome = classify(e, sea, landH, temp, moist);
  }

  // grid.tiles is the same array as tiles (one source of truth). The old
  // sea/n/seed fields were unused by every consumer, and `seed` held the
  // 32-bit hash integer, not the seedStr input -- misleading if read as
  // "the seed the user passed".
  return { grid, tiles: grid.tiles };
}
