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
// octets, so hash the UTF-8 bytes (one XOR + multiply per byte), not whole
// code points -- otherwise non-ASCII seeds diverge from reference FNV-1a.
export function hashSeed(str) {
  let h = 2166136261 >>> 0;
  const step = (byte) => {
    h ^= byte;
    h = Math.imul(h, 16777619) >>> 0;
  };
  for (const ch of String(str)) {
    const cp = ch.codePointAt(0);
    if (cp < 0x80) {
      step(cp);
    } else if (cp >= 0xd800 && cp <= 0xdfff) {
      // Lone surrogate (valid pairs arrive as one astral code point): no
      // UTF-8 encoding exists, so canonical encoding substitutes U+FFFD.
      step(0xef);
      step(0xbf);
      step(0xbd);
    } else if (cp < 0x800) {
      step(0xc0 | (cp >> 6));
      step(0x80 | (cp & 0x3f));
    } else if (cp < 0x10000) {
      step(0xe0 | (cp >> 12));
      step(0x80 | ((cp >> 6) & 0x3f));
      step(0x80 | (cp & 0x3f));
    } else {
      step(0xf0 | (cp >> 18));
      step(0x80 | ((cp >> 12) & 0x3f));
      step(0x80 | ((cp >> 6) & 0x3f));
      step(0x80 | (cp & 0x3f));
    }
  }
  return h;
}
