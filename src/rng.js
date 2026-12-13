// Deterministic PRNG + string->seed hashing.

export function mulberry32(seed) {
  // Reject non-finite seeds: `seed >>> 0` silently maps NaN/Infinity (and
  // non-numeric junk like 'x'/null) all to 0, so distinct garbage seeds
  // produced identical streams instead of surfacing as errors.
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

// FNV-1a: "coral-atoll-42" -> stable 32-bit int. FNV-1a is defined over
// octets, so hash the UTF-8 encoding (TextEncoder gives the canonical
// encoding, incl. U+FFFD for lone surrogates), not whole code points --
// otherwise non-ASCII seeds diverge from reference FNV-1a.
const utf8Encoder = new TextEncoder();

export function hashSeed(str) {
  // Reject non-strings instead of String()-coercing them: hashSeed(null)
  // would silently hash the text "null", so a missing seed would collide
  // with the literal seed 'null' instead of surfacing as an error.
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
