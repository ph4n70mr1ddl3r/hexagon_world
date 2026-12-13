// Seeded 3D simplex noise (Stefan Gustavson's public-domain formulation)
// + fbm helper. Sampling in 3D on the unit sphere means the world map is
// seamless everywhere -- no poles, no wraparound seams.

import { mulberry32 } from './rng.js';

const GRAD3 = new Float32Array([
  1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1, 0,
  1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, -1,
  0, 1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1,
]);

export class Noise3D {
  constructor(seed) {
    // No default: an omitted seed is garbage input like any other -- the
    // old `seed = 0` made new Noise3D() silently equal Noise3D(0), while
    // mulberry32() with no arg throws. Validate before the `>>> 0`
    // coercion below can collapse garbage to 0.
    if (!Number.isFinite(seed)) {
      throw new RangeError('Noise3D: seed must be finite');
    }
    const rand = mulberry32(seed >>> 0);
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;
    for (let i = 255; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = p[i];
      p[i] = p[j];
      p[j] = tmp;
    }
    this.perm = new Uint8Array(512);
    this.permMod12 = new Uint8Array(512);
    for (let i = 0; i < 512; i++) {
      this.perm[i] = p[i & 255];
      this.permMod12[i] = this.perm[i] % 12;
    }
  }

  noise(xin, yin, zin) {
    // Reject non-finite coordinates: NaN cell indices / Inf-Inf offsets made
    // every kernel term fail its `t > 0` test, silently returning a
    // plausible-looking 0 indistinguishable from a genuine zero crossing.
    if (!Number.isFinite(xin) || !Number.isFinite(yin) || !Number.isFinite(zin)) {
      throw new RangeError('Noise3D.noise: coordinates must be finite');
    }
    const { perm, permMod12 } = this;
    const F3 = 1 / 3;
    const G3 = 1 / 6;
    let n0 = 0, n1 = 0, n2 = 0, n3 = 0;

    const s = (xin + yin + zin) * F3;
    const i = Math.floor(xin + s), j = Math.floor(yin + s), k = Math.floor(zin + s);
    const t = (i + j + k) * G3;
    const x0 = xin - (i - t), y0 = yin - (j - t), z0 = zin - (k - t);

    // Finite inputs can still overflow here: xin+yin+zin -> Infinity makes
    // the cell indices Infinity and the offsets NaN (Inf - Inf), and every
    // kernel term then fails `t > 0`, silently returning 0. Reject the
    // non-finite offsets so overflowed sums surface instead of masking as
    // zero. (Huge-but-finite offsets, e.g. past 2^53 where no fractional
    // precision remains, stay accepted: the value is quantized but finite
    // and deterministic, and an exact lattice point legitimately reads 0.)
    if (!Number.isFinite(x0) || !Number.isFinite(y0) || !Number.isFinite(z0)) {
      throw new RangeError('Noise3D.noise: coordinates overflow the simplex cell arithmetic');
    }

    let i1, j1, k1, i2, j2, k2;
    if (x0 >= y0) {
      if (y0 >= z0) { i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 1; k2 = 0; }
      else if (x0 >= z0) { i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 0; k2 = 1; }
      else { i1 = 0; j1 = 0; k1 = 1; i2 = 1; j2 = 0; k2 = 1; }
    } else {
      if (y0 < z0) { i1 = 0; j1 = 0; k1 = 1; i2 = 0; j2 = 1; k2 = 1; }
      else if (x0 < z0) { i1 = 0; j1 = 1; k1 = 0; i2 = 0; j2 = 1; k2 = 1; }
      else { i1 = 0; j1 = 1; k1 = 0; i2 = 1; j2 = 1; k2 = 0; }
    }

    const x1 = x0 - i1 + G3, y1 = y0 - j1 + G3, z1 = z0 - k1 + G3;
    const x2 = x0 - i2 + 2 * G3, y2 = y0 - j2 + 2 * G3, z2 = z0 - k2 + 2 * G3;
    const x3 = x0 - 1 + 3 * G3, y3 = y0 - 1 + 3 * G3, z3 = z0 - 1 + 3 * G3;

    const ii = i & 255, jj = j & 255, kk = k & 255;

    let t0 = 0.6 - x0 * x0 - y0 * y0 - z0 * z0;
    if (t0 > 0) {
      const gi = permMod12[ii + perm[jj + perm[kk]]] * 3;
      t0 *= t0;
      n0 = t0 * t0 * (GRAD3[gi] * x0 + GRAD3[gi + 1] * y0 + GRAD3[gi + 2] * z0);
    }
    let t1 = 0.6 - x1 * x1 - y1 * y1 - z1 * z1;
    if (t1 > 0) {
      const gi = permMod12[ii + i1 + perm[jj + j1 + perm[kk + k1]]] * 3;
      t1 *= t1;
      n1 = t1 * t1 * (GRAD3[gi] * x1 + GRAD3[gi + 1] * y1 + GRAD3[gi + 2] * z1);
    }
    let t2 = 0.6 - x2 * x2 - y2 * y2 - z2 * z2;
    if (t2 > 0) {
      const gi = permMod12[ii + i2 + perm[jj + j2 + perm[kk + k2]]] * 3;
      t2 *= t2;
      n2 = t2 * t2 * (GRAD3[gi] * x2 + GRAD3[gi + 1] * y2 + GRAD3[gi + 2] * z2);
    }
    let t3 = 0.6 - x3 * x3 - y3 * y3 - z3 * z3;
    if (t3 > 0) {
      const gi = permMod12[ii + 1 + perm[jj + 1 + perm[kk + 1]]] * 3;
      t3 *= t3;
      n3 = t3 * t3 * (GRAD3[gi] * x3 + GRAD3[gi + 1] * y3 + GRAD3[gi + 2] * z3);
    }
    return 32 * (n0 + n1 + n2 + n3); // roughly [-1, 1]
  }
}

// Fractal Brownian motion: layered octaves of noise, normalized to ~[-1, 1].
export function fbm(n, x, y, z, octaves = 4, lacunarity = 2.0, gain = 0.5) {
  // The noise source is a duck-typed dependency: without a noise() method
  // every octave throws a confusing TypeError deep in the loop (or, with
  // octaves <= 0, silently returns 0 without ever touching it). Reject it
  // up front with a clear TypeError -- a wrong-typed argument, not a
  // wrong-valued one, hence TypeError rather than the RangeError used for
  // this function's value checks below.
  if (!n || typeof n.noise !== 'function') {
    throw new TypeError('fbm: first argument must be a noise object with a noise(x, y, z) method');
  }
  // Reject non-finite loop parameters: octaves=Infinity looped forever, and
  // infinite/NaN gain or lacunarity returned NaN or silently discarded the
  // signal. (Finite values, including octaves <= 0, are unaffected.)
  if (!Number.isFinite(octaves) || !Number.isFinite(lacunarity) || !Number.isFinite(gain)) {
    throw new RangeError('fbm: octaves, lacunarity and gain must be finite');
  }
  // Same for the sampling coordinates: noise() used to turn NaN/Infinity
  // into a silent 0 (see Noise3D.noise), so validate here too -- fbm must
  // not depend on the injected noise object's own checks.
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
    throw new RangeError('fbm: coordinates must be finite');
  }
  // freq = lacunarity^o grows without bound: for large |lacunarity| and
  // octave counts it overflows to Infinity, after which x*freq is
  // non-finite and noise() throws a confusing deep error. Reject up front
  // instead (checked in log2 space, so the check itself cannot overflow).
  // Octave counts are whole layers: a fractional count rounds up (2.5 -> 3
  // layers, as `o < octaves` always behaved) -- spelled out as `layers` so
  // the semantics are explicit rather than an accident of the loop bound.
  const layers = Math.ceil(octaves);
  // Bound the layer count: with |lacunarity| <= 1 the frequency check below
  // never fires, so a finite-but-absurd count (1e8 layers, ~6 s of noise
  // calls) ran to completion -- the same unbounded-work class as the
  // octaves=Infinity hang. 1e6 layers is far beyond any real fbm and still
  // only tens of milliseconds, so reject past it instead of burning the time.
  if (layers > 1e6) {
    throw new RangeError('fbm: octaves must be at most 1000000');
  }
  if (layers > 1 && Math.abs(lacunarity) > 1 &&
      (layers - 1) * Math.log2(Math.abs(lacunarity)) >= 1024) {
    throw new RangeError('fbm: lacunarity and octaves overflow the sampling frequency');
  }
  let amp = 1, freq = 1, sum = 0, norm = 0;
  for (let o = 0; o < layers; o++) {
    sum += amp * n.noise(x * freq, y * freq, z * freq);
    norm += Math.abs(amp); // magnitudes: signed sum cancels for gain < 0
    // Rescale BEFORE amp *= gain can overflow it to Infinity: with |gain|
    // large the old order let amp reach Infinity first (Inf/Inf -> NaN),
    // and for |gain| > MAX/2 the old limit itself was 0 (2*|gain| overflowed
    // to Infinity), halving every term to 0 and silently discarding the
    // whole signal. Halving sum, norm and amp together preserves sum/norm
    // exactly, so rescale until the upcoming multiply stays comfortably
    // finite. Ordinary gains never trigger this: amp only ever grows when
    // |gain| > 1, and only past 1e150 does the rescale engage.
    // MAX_VALUE / 2 / |gain| (not MAX_VALUE / (2 * |gain|)): the latter
    // overflows to Infinity for |gain| > MAX/2, making the limit 0.
    const ampLimit = gain === 0 ? Infinity : Number.MAX_VALUE / 2 / Math.abs(gain);
    while ((Math.abs(sum) > 1e150 || norm > 1e150 || Math.abs(amp) > ampLimit) &&
           Number.isFinite(amp) && Number.isFinite(sum) && Number.isFinite(norm)) {
      amp *= 0.5;
      sum *= 0.5;
      norm *= 0.5;
    }
    amp *= gain;
    freq *= lacunarity;
  }
  return norm ? sum / norm : 0; // no octaves -> no signal (never NaN)
}
