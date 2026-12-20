/**
 * Deterministic PRNG + string>seed hashing.
 * All parameter validation throws RangeError for bad values or TypeError for
 * wrong types — consistent with the rest of the codebase. Callers should catch
 * these errors fail-fast rather than letting garbage values propagate.
 */

/**
 * A deterministic PRNG producing [0, 1) floats via standard 32-bit modular
 * arithmetic. The returned function advances state on each call; do not share
 * a single instance across independent world-generation runs without
 * re-seeding, as state drift will produce divergent results.
 * @param {number} seed — Must be finite; NaN, Infinity, -Infinity, strings,
 *   null, undefined all throw RangeError rather than silently collapsing to 0.
 * @returns {function} A zero-argument function returning a float in [0, 1).
 * @throws {RangeError} If seed is not finite.
 */
export function mulberry32(seed) {
  if (!Number.isFinite(seed)) {
    throw new RangeError('mulberry32: seed must be finite');
  }
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * FNV-1a 32-bit hash over UTF-8 bytes of the seed string.
 * Rejects non-strings rather than String()-coercing them: hashSeed(null)
// would silently hash the text "null", so a missing seed would collide with the
// literal seed 'null' instead of surfacing as an error.
 * @param {string} str — the seed string to hash
 * @returns {number} a 32-bit unsigned integer hash value
 * @throws {RangeError} If str is not a string.
 */
export function hashSeed(str) {
  if (typeof str !== 'string') {
    throw new RangeError('hashSeed: seed must be a string');
  }
  let h = 2166136261 >>> 0;
  for (const byte of utf8Encoder.encode(str)) {
    h ^= byte;
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

const utf8Encoder = new TextEncoder();
