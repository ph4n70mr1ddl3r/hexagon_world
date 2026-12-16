// Headless tests for the board mesh. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBoard, BOARD_N, nearestTile, raySpherePoint } from '../src/mesh.js';
import { goldbergGrid } from '../src/hexgrid.js';
import { Noise3D, fbm } from '../src/noise.js';
import { buildWorld, WATER_BIOMES, FREEZE } from '../src/world.js';
import { hashSeed, mulberry32 } from '../src/rng.js';

const key = (x, y, z) => `${Math.round(x * 1e4)},${Math.round(y * 1e4)},${Math.round(z * 1e4)}`;

test('faceTile is indexed per triangle (main.js reads faceTile[faceIndex])', () => {
  for (const n of [1, 2, 3]) {
    const { geometry, faceTile } = buildBoard(n);
    const triangleCount = geometry.getAttribute('position').count / 3;
    assert.equal(
      faceTile.length,
      triangleCount,
      `n=${n}: faceTile has ${faceTile.length} entries but the geometry has ${triangleCount} triangles`
    );
  }
});

test('every triangle is attributed to the tile that owns its vertices', () => {
  for (const n of [1, 2, 3]) {
    const { geometry, faceTile, tileMeta } = buildBoard(n);
    const pos = geometry.getAttribute('position');
    const triangleCount = pos.count / 3;

    for (let f = 0; f < triangleCount; f++) {
      const tile = faceTile[f];
      const meta = tileMeta[tile];
      assert.ok(meta, `n=${n}: face ${f} maps to unknown tile ${tile}`);

      // Top and bottom vertices both lie along the tile's corner directions,
      // so each vertex, normalized, must match one of the tile's corners.
      const allowed = new Set(meta.corners.map((c) => key(...c)));
      for (let k = 0; k < 3; k++) {
        const v = [pos.getX(f * 3 + k), pos.getY(f * 3 + k), pos.getZ(f * 3 + k)];
        const r = Math.hypot(...v);
        const dir = key(v[0] / r, v[1] / r, v[2] / r);
        assert.ok(
          allowed.has(dir),
          `n=${n}: face ${f} is attributed to tile ${tile} but vertex ${k} does not lie on one of its corners`
        );
      }
    }
  }
});

test('every tile is reachable from faceTile', () => {
  const { faceTile, grid } = buildBoard(2);
  const seen = new Set(faceTile);
  assert.equal(seen.size, grid.tiles.length, 'some tiles are never referenced by any triangle');
});

test('hexagons get 20 triangles, pentagons 16', () => {
  const { faceTile, grid } = buildBoard(2);
  const counts = new Map();
  for (const t of faceTile) counts.set(t, (counts.get(t) || 0) + 1);
  for (const tile of grid.tiles) {
    const want = tile.isPent ? 16 : 20;
    assert.equal(counts.get(tile.id), want, `tile ${tile.id} (pent=${tile.isPent}) has ${counts.get(tile.id)} triangles, want ${want}`);
  }
});

// The app ships GP(24,0) (mesh.js BOARD_N) -- the shipped size must be
// verified, not just the small test grids. A rounding collision in the
// vertex dedup or a bad index would only show up at scale.
test('production board GP(24,0) has 5,762 tiles: 5,750 hexagons + 12 pentagons', () => {
  assert.equal(BOARD_N, 24);
  const { grid, geometry, faceTile, tileMeta } = buildBoard();
  assert.equal(grid.tiles.length, 5762);
  assert.equal(grid.tiles.filter((t) => t.isPent).length, 12);
  assert.equal(tileMeta.length, 5762);
  // Each tile is a prism with 2 caps (m-2 tris each) + 2m wall tris = 4m-4.
  let expectedTris = 0;
  for (const tile of grid.tiles) {
    assert.equal(tile.corners.length, tile.isPent ? 5 : 6);
    expectedTris += 4 * tile.corners.length - 4;
  }
  assert.equal(faceTile.length, expectedTris);
  assert.equal(geometry.getAttribute('position').count / 3, expectedTris);
});

test('production board is a closed, outward-oriented shell', () => {
  const { geometry, grid } = buildBoard();
  const pos = geometry.getAttribute('position');
  const triangleCount = pos.count / 3;

  // Every directed edge must appear exactly once, and its reverse too.
  const edgeKey = (v) => v.map((x) => Math.round(x * 1e5)).join(',');
  const directed = new Map();
  let volume = 0;
  for (let f = 0; f < triangleCount; f++) {
    const v = [0, 1, 2].map((k) => [pos.getX(f * 3 + k), pos.getY(f * 3 + k), pos.getZ(f * 3 + k)]);
    for (let k = 0; k < 3; k++) {
      const e = edgeKey(v[k]) + '>' + edgeKey(v[(k + 1) % 3]);
      directed.set(e, (directed.get(e) || 0) + 1);
    }
    volume += (v[0][0] * (v[1][1] * v[2][2] - v[1][2] * v[2][1])
      + v[0][1] * (v[1][2] * v[2][0] - v[1][0] * v[2][2])
      + v[0][2] * (v[1][0] * v[2][1] - v[1][1] * v[2][0])) / 6;
  }
  for (const [e, count] of directed) {
    assert.equal(count, 1, `directed edge ${e} appears ${count} times`);
    const [a, b] = e.split('>');
    assert.ok(directed.has(b + '>' + a), `edge ${e} has no reverse (surface not closed)`);
  }
  assert.ok(volume > 0, `signed volume ${volume} <= 0: triangles wound inward`);
  assert.equal(grid.tiles.length, 5762);
});

// In classify() the beach check (landH < 0.014) ran before the ice check
// (temp < 0.09), so a freezing shoreline tile -- e.g. at the poles, temp ~0 --
// was classified as sandy beach instead of ice, right next to ice-classified
// ocean tiles. Ice must be tested before beach.
test('freezing shoreline tiles are ice, not beach', () => {
  for (const [seed, n] of [['validator-seed', 4], ['seed-0', 6], ['seed-1', 5]]) {
    const { tiles } = buildWorld(seed, n);
    for (const tile of tiles) {
      assert.ok(
        !(tile.biome === 'beach' && tile.temp < FREEZE),
        `seed=${seed} n=${n}: tile ${tile.id} is beach at temp ${tile.temp} (< FREEZE ice threshold)`
      );
    }
  }
  // The known regression case: polar shoreline tile in the validator world.
  const { tiles } = buildWorld('validator-seed', 4);
  assert.equal(tiles[30].biome, 'ice', `tile 30 (temp ${tiles[30].temp}) should be ice, got ${tiles[30].biome}`);
  // Warm beaches still exist -- the fix must not remove the biome outright.
  assert.ok(tiles.some((t) => t.biome === 'beach' && t.temp >= FREEZE), 'warm beach tiles should still be classified beach');
});

// Frozen ocean fell through the cracks between classify's two branches:
// sea-ice tiles were biome 'ice' with tile.land=false, but WATER_BIOMES
// could not contain 'ice' without also claiming land ice (which legitimately
// shares the name), so biome-based land calculations -- validate.mjs's land
// % -- counted frozen ocean as land. And the water branch froze at
// temp < 0.07 while land ice used temp < 0.09, so in the band [0.07, 0.09)
// a tile froze iff it happened to sit above sea level, even though temp is
// continuous across the coastline. Frozen ocean needs its own biome (same
// colour, so rendering is unchanged) and the same freezing threshold.
test('sea ice is a water biome and freezing uses one threshold', () => {
  for (const [seed, n] of [['validator-seed', 4], ['validator-seed', 6], ['seed-0', 6], ['a', 5]]) {
    const { tiles } = buildWorld(seed, n);
    for (const tile of tiles) {
      assert.equal(
        tile.land,
        !WATER_BIOMES.has(tile.biome),
        `seed=${seed} n=${n}: tile ${tile.id} biome=${tile.biome} land=${tile.land} disagrees with WATER_BIOMES`
      );
      if (!tile.land && tile.temp < FREEZE) {
        assert.equal(
          tile.biome,
          'seaIce',
          `seed=${seed} n=${n}: freezing ocean tile ${tile.id} (temp ${tile.temp}) is ${tile.biome}, want seaIce`
        );
      }
    }
    // These worlds really do have frozen ocean -- the fix must not make the
    // ocean unfrozen, just name the frozen part correctly.
    assert.ok(tiles.some((t) => t.biome === 'seaIce'), `seed=${seed} n=${n}: no seaIce tiles`);
  }
});

// fbm normalizes by the summed amplitude, which is 0 for octaves <= 0 -- so it
// returned NaN. NaN then spreads silently through anything it feeds
// (terrain, colors, comparisons), so the empty case must be a real number.
test('fbm is finite and zero when there are no octaves', () => {
  const noise = new Noise3D(1);
  for (const octaves of [0, -2]) {
    const v = fbm(noise, 0.1, 0.2, 0.3, octaves);
    assert.ok(Number.isFinite(v), `fbm(octaves=${octaves}) = ${v}, want a finite number`);
    assert.equal(v, 0, `fbm(octaves=${octaves}) with no layers should sum to 0`);
  }
  // And the normal path still layers octaves normally.
  assert.equal(fbm(noise, 0.1, 0.2, 0.3, 1), noise.noise(0.1, 0.2, 0.3));
});

// hashSeed is documented as FNV-1a, which is defined over octets: XOR each
// byte, then multiply. The old implementation XORed each whole Unicode code
// point in one step, which coincides with FNV-1a for ASCII but diverges for
// any non-ASCII seed -- so e.g. a reference FNV-1a (over UTF-8 bytes) in
// another implementation disagrees on 'café' or '🌍'. Expected values are
// canonical FNV-1a-32 over the UTF-8 encoding; ASCII vectors also pin the
// legacy hashes that existing ASCII-seeded worlds depend on.
test('hashSeed is FNV-1a over the UTF-8 bytes of the seed', () => {
  const vectors = new Map([
    ['', 2166136261],
    ['a', 3826002220],
    ['foobar', 3214735720],
    ['validator-seed', 1333486017], // ASCII: must not change (existing worlds)
    ['café', 2821410889],
    ['Ā', 2005931497],
    ['🌍', 819108635],
  ]);
  for (const [seed, want] of vectors) {
    assert.equal(hashSeed(seed), want, `hashSeed(${JSON.stringify(seed)}) = ${hashSeed(seed)}, want FNV-1a ${want}`);
  }
});

// A lone surrogate is ill-formed UTF-16 with no UTF-8 encoding. Canonical
// UTF-8 encoding (TextEncoder / Buffer.from(s, 'utf8')) substitutes U+FFFD
// for each lone surrogate. The hand-rolled encoder instead encoded the
// surrogate code point itself as a 3-byte sequence (CESU-8, e.g. ED A0 80
// for U+D800), which is not valid UTF-8 -- so hashSeed diverged from every
// reference FNV-1a for seeds containing unpaired surrogates. Valid
// surrogate *pairs* must still encode as their astral code point.
test('hashSeed encodes lone surrogates as U+FFFD, like canonical UTF-8', () => {
  const vectors = new Map([
    ['\uFFFD', 55024714], // replacement char itself (anchor)
    ['\uD800', 55024714], // lone lead surrogate -> one U+FFFD
    ['\uDC00', 55024714], // lone trail surrogate -> one U+FFFD
    ['\uD800\uD800', 468195463], // two lone surrogates -> two U+FFFD
    ['a\uD800b', 1982953453],
    ['\uD800\uDC00', 364204981], // valid pair = U+10000, NOT two replacements
  ]);
  for (const [seed, want] of vectors) {
    assert.equal(hashSeed(seed), want, `hashSeed(${JSON.stringify(seed)}) = ${hashSeed(seed)}, want FNV-1a ${want}`);
  }
  assert.equal(hashSeed('\uD800'), hashSeed('\uFFFD'), 'lone surrogate must hash as U+FFFD');
});

// fbm normalizes by the summed amplitudes, but it summed them signed. With a
// negative gain the per-octave amplitudes alternate in sign (1, -1, 1, ...),
// so the signed sum cancels: for gain=-1 with an even octave count it is
// exactly 0 and fbm returned 0 everywhere -- discarding real signal (e.g.
// noise(x) - noise(2x) = -0.57 at the point below) -- and with an odd count
// >= 3 the denominator stays 1 while the numerator sums up to 3 octaves, so
// the output reached +/-2.59, far outside the documented ~[-1, 1]. The
// normalization must sum amplitude magnitudes; for gain >= 0 (every in-repo
// caller uses the default 0.5) that is identical to the old sum, so existing
// worlds are unchanged -- pinned by the exact default-gain value below.
test('fbm normalization sums amplitude magnitudes (negative gain stays in [-1, 1])', () => {
  const noise = new Noise3D(9);

  // gain=-1, 2 octaves: amplitudes 1, -1. Normalized by magnitudes this is
  // the plain average of noise(x) and -noise(2x), not the old forced 0.
  const two = fbm(noise, 0.3, 0.4, 0.5, 2, 2, -1);
  const wantTwo = (noise.noise(0.3, 0.4, 0.5) - noise.noise(0.6, 0.8, 1.0)) / 2;
  assert.ok(Math.abs(two - wantTwo) < 1e-12, `fbm(gain=-1, octaves=2) = ${two}, want ${wantTwo}`);
  assert.notEqual(two, 0, 'fbm(gain=-1, octaves=2) discarded the signal as 0');

  // Negative gains must stay within the documented ~[-1, 1] on a fixed grid
  // (the old signed normalization put ~18% of these samples outside it).
  for (const [octaves, gain] of [[3, -1], [4, -1], [4, -0.5], [3, -0.25]]) {
    for (let i = 0; i < 24; i++) {
      for (let j = 0; j < 24; j++) {
        for (let k = 0; k < 24; k++) {
          const v = fbm(noise, i * 0.173 - 2, j * 0.173 - 2, k * 0.173 - 2, octaves, 2, gain);
          assert.ok(Math.abs(v) <= 1, `fbm(octaves=${octaves}, gain=${gain}) = ${v} outside [-1, 1]`);
        }
      }
    }
  }

  // Positive gain (the default, used by every in-repo caller) is unchanged.
  assert.equal(fbm(noise, 0.3, 0.4, 0.5, 4), -0.07913155555555557);
  assert.equal(fbm(noise, 0.3, 0.4, 0.5, 4, 2, 0.5), -0.07913155555555557);
});

// fbm's loop parameters were never validated: octaves=Infinity made the
// for-loop run forever (it never came back -- verified with a timeout kill),
// gain=+/Infinity returned NaN (Inf/Inf normalization) despite the documented
// finite ~[-1, 1] range, and NaN gain/lacunarity silently zeroed or diluted
// the signal. Non-finite loop parameters have no well-defined value (an
// infinite octave sum need not converge), so reject them -- the same way
// goldbergGrid rejects a non-integer n -- instead of hanging or returning
// garbage. Finite behaviour is unchanged, including octaves <= 0 -> 0 above.
test('fbm rejects non-finite octaves/gain/lacunarity instead of hanging or returning NaN', () => {
  const noise = new Noise3D(9);
  for (const bad of [Infinity, -Infinity, NaN]) {
    assert.throws(() => fbm(noise, 0.3, 0.4, 0.5, bad), RangeError, `octaves=${bad} should throw`);
    assert.throws(() => fbm(noise, 0.3, 0.4, 0.5, 4, 2, bad), RangeError, `gain=${bad} should throw`);
    assert.throws(() => fbm(noise, 0.3, 0.4, 0.5, 4, bad, 0.5), RangeError, `lacunarity=${bad} should throw`);
  }
  // Finite degenerate cases keep working (the loop simply never runs / the
  // first octave is the whole signal).
  assert.equal(fbm(noise, 0.3, 0.4, 0.5, 0), 0);
  assert.equal(fbm(noise, 0.3, 0.4, 0.5, -2), 0);
  assert.equal(fbm(noise, 0.3, 0.4, 0.5, 4, 2, 0), noise.noise(0.3, 0.4, 0.5));
});

// buildWorld never validated seaLevel. The mountain term calls
// smoothstep(sea + 0.22, sea + 0.55, e), whose (b - a) denominator is NaN for
// sea = NaN and Inf - Inf = NaN for sea = +/-Infinity, so every tile's elev
// (and, via landH, its temp) became NaN. Classification then fell through
// every comparison to the temperate land biomes, while tile.land
// (e > sea) was false -- an all-NaN world whose land flag disagreed with
// WATER_BIOMES on every tile, instead of a rejected parameter. Finite sea
// levels are unaffected (goldbergGrid already rejects a bad n the same way).
test('buildWorld rejects non-finite seaLevel instead of producing an all-NaN world', () => {
  for (const sea of [NaN, Infinity, -Infinity]) {
    assert.throws(() => buildWorld('x', 3, sea), RangeError, `seaLevel=${sea} should throw`);
  }
  // Finite sea levels still build finite worlds where land and biome agree.
  for (const sea of [0, 0.25, -0.25]) {
    const { tiles } = buildWorld('validator-seed', 4, sea);
    for (const tile of tiles) {
      assert.ok(
        Number.isFinite(tile.elev) && Number.isFinite(tile.temp) && Number.isFinite(tile.moist),
        `seaLevel=${sea}: tile ${tile.id} is not finite (elev=${tile.elev}, temp=${tile.temp})`
      );
      assert.equal(
        tile.land,
        !WATER_BIOMES.has(tile.biome),
        `seaLevel=${sea}: tile ${tile.id} biome=${tile.biome} land=${tile.land} disagrees with WATER_BIOMES`
      );
    }
  }
});

// The sampling coordinates were the one input noise/fbm never validated.
// For NaN the simplex cell indices are all NaN and every kernel term fails
// its `t > 0` test, and for +/-Infinity the fractional offsets are
// Inf - Inf = NaN -- so both entry points silently returned a plausible
// looking 0 for garbage coordinates (verified: noise(NaN,0.2,0.3),
// fbm(noise, Infinity, 0.2, 0.3, 4) both === 0), indistinguishable from a
// genuine zero crossing. A NaN creeping into a caller's coordinates would
// be masked as flat zero signal instead of surfacing. Reject non-finite
// coordinates the same way fbm already rejects non-finite loop parameters
// and buildWorld rejects a non-finite seaLevel. Finite coordinates are
// unaffected (existing worlds unchanged), pinned by the exact value below.
test('noise and fbm reject non-finite coordinates instead of silently returning 0', () => {
  const noise = new Noise3D(9);
  for (const bad of [NaN, Infinity, -Infinity]) {
    for (const args of [[bad, 0.2, 0.3], [0.3, bad, 0.3], [0.3, 0.2, bad]]) {
      assert.throws(() => noise.noise(...args), RangeError, `noise(${args}) should throw`);
      assert.throws(() => fbm(noise, ...args, 4), RangeError, `fbm(${args}) should throw`);
    }
    // Even with no octaves to sample, a garbage coordinate is still garbage
    // input -- it must not quietly become a 0 elevation contribution.
    assert.throws(() => fbm(noise, bad, 0.2, 0.3, 0), RangeError, `fbm(octaves=0, x=${bad}) should throw`);
  }
  // Finite coordinates still work, with unchanged values.
  assert.equal(fbm(noise, 0.3, 0.4, 0.5, 4), -0.07913155555555557);
  assert.ok(Number.isFinite(noise.noise(0.3, 0.4, 0.5)));
});

// The non-finite checks on fbm's loop parameters covered Infinity/NaN, but
// finite extremes still broke it: with |gain| large the amplitude overflowed
// to Infinity and Inf/Inf returned NaN (gain=1e308, octaves=2000 with
// gain=2), and with |lacunarity| > 1 and many octaves the sampling frequency
// overflowed to Infinity, surfacing later as a confusing RangeError deep
// inside noise(). fbm must stay finite and in [-1, 1] for every finite
// input it accepts (and, per the next test, must not discard the signal at
// extreme gains), and reject only the inputs with no well-defined value.
// Ordinary behaviour is pinned exactly (gain=2, 4 octaves completes without
// triggering the rescale, so it must match the pre-fix value).
test('fbm stays finite for extreme-but-finite gain/octaves, and rejects frequency overflow up front', () => {
  const noise = new Noise3D(9);

  for (const [octaves, lacunarity, gain] of [[4, 2, 1e308], [4, 2, -1e308], [2000, 1, 2], [100, 1, 10]]) {
    const v = fbm(noise, 0.3, 0.4, 0.5, octaves, lacunarity, gain);
    assert.ok(Number.isFinite(v), `fbm(octaves=${octaves}, lacunarity=${lacunarity}, gain=${gain}) = ${v}, want finite`);
    assert.ok(Math.abs(v) <= 1, `fbm(octaves=${octaves}, lacunarity=${lacunarity}, gain=${gain}) = ${v} outside [-1, 1]`);
  }

  // lacunarity^1999 overflows float: no well-defined sample positions, so
  // reject with a clear error instead of noise()'s deep coordinate check.
  assert.throws(() => fbm(noise, 0.3, 0.4, 0.5, 2000, 2, 0.5), RangeError);
  assert.throws(() => fbm(noise, 0.3, 0.4, 0.5, 4, 1e308, 0.5), RangeError);
  // Ordinary gains are unchanged by the rescale (it never triggers).
  assert.equal(fbm(noise, 0.3, 0.4, 0.5, 4, 2, 2), 0.13438622222222232);
  assert.equal(fbm(noise, 0.3, 0.4, 0.5, 4), -0.07913155555555557);
});

// Extreme gains: for |gain| > MAX/2 the rescale limit MAX/(2|gain|) was 0
// (2|gain| overflows to Infinity), so the rescale halved amp/sum/norm all
// the way to 0 on the first octave -- fbm returned exactly 0 for every
// input, discarding the signal just like the NaN cases above. The rescale
// must preserve the signal (it only ever rescales sum/norm together).
test('fbm preserves the signal at extreme gains instead of collapsing to 0', () => {
  const noise = new Noise3D(9);
  // One octave is the whole signal whatever the gain (amp cancels in sum/norm).
  assert.equal(fbm(noise, 0.3, 0.4, 0.5, 1, 2, 1e308), noise.noise(0.3, 0.4, 0.5));
  assert.equal(fbm(noise, 0.3, 0.4, 0.5, 1, 2, Number.MAX_VALUE), noise.noise(0.3, 0.4, 0.5));
  // With a huge gain the last octave dominates: 4 octaves at gain 1e308
  // reduce to the 8x-frequency octave (the same value gain 1e300 produced).
  assert.equal(fbm(noise, 0.3, 0.4, 0.5, 4, 2, 1e308), 0.2769733333333334);
  assert.equal(fbm(noise, 0.3, 0.4, 0.5, 4, 2, Number.MAX_VALUE), 0.2769733333333334);
  assert.equal(fbm(noise, 0.3, 0.4, 0.5, 4, 2, -1e308), -0.2769733333333334);
  assert.equal(fbm(noise, 0.3, 0.4, 0.5, 2, 2, 1e308), noise.noise(0.6, 0.8, 1.0));
});

// Finite coordinates can still overflow *inside* noise(): xin+yin+zin
// = Infinity sends the simplex cell indices to Infinity and the offsets to
// NaN (Inf - Inf), and every kernel term then fails `t > 0`, so noise()
// silently returned 0 -- the same masking the finite-coordinate check
// fixed, one step deeper. noise() must reject the non-finite offsets, in
// noise() itself and through fbm() (whose own inputs here are finite, so
// the deep RangeError from noise() is the surface).
test('noise and fbm reject finite coordinates whose cell arithmetic overflows', () => {
  const noise = new Noise3D(9);
  for (const [x, y, z] of [
    [1e308, 1e308, 1e308], // sum overflows to Infinity -> cell indices Infinity, offsets NaN
    [-1e308, -1e308, -1e308],
    [1e308, 1e308, 0],
    [1e308, 0, 0], // single huge coordinate: the skew pushes it to Infinity too
  ]) {
    assert.throws(() => noise.noise(x, y, z), RangeError, `noise(${x}, ${y}, ${z}) should throw`);
    assert.throws(() => fbm(noise, x, y, z, 4), RangeError, `fbm(${x}, ${y}, ${z}) should throw`);
  }
  // Large-but-representable coordinates stay accepted and finite, even when
  // their fractional precision is long gone (past 2^53 the offsets are
  // coarse multiples, and an exact lattice point legitimately reads as 0).
  assert.ok(Number.isFinite(noise.noise(100, 200, 300)));
  assert.equal(noise.noise(1e200, 1e200, 1e200), 0); // exact lattice point: offsets are exactly 0
  assert.ok(Number.isFinite(noise.noise(1e200, 1, 2)));
  // The up-front frequency check's boundary: lacunarity 2 with 1025 layers
  // (1024 * log2(2) = 1024) is rejected up front, since 2^1024 overflows;
  // 1024 layers pass that check -- their deepest octave then samples at
  // ~2^1023x the input, which overflows inside noise() instead (also a
  // RangeError, verified here so neither path can silently return NaN/0).
  assert.throws(
    () => fbm(noise, 0.3, 0.4, 0.5, 1025, 2, 0.5),
    (e) => e instanceof RangeError && /overflow the sampling frequency/.test(e.message)
  );
  assert.throws(
    () => fbm(noise, 0.3, 0.4, 0.5, 1024, 2, 0.5),
    (e) => e instanceof RangeError && /overflow the simplex cell arithmetic/.test(e.message)
  );
  // Fractional octave counts round up to whole layers (2.5 -> 3), the loop
  // bound's behaviour spelled out -- the value must equal the 3-layer sum.
  assert.equal(fbm(noise, 0.3, 0.4, 0.5, 2.5), fbm(noise, 0.3, 0.4, 0.5, 3));
});

// goldbergGrid threw a plain Error while every other validation in the
// codebase throws RangeError, so a caller catching RangeError missed it.
// One error type for rejected parameters across the library. Oversized n is
// bounded too: n=1000 would OOM-kill the process (uncatchably), and even the
// old cap n=256 peaked at ~1.3 GB -- so the cap is 128 (163,842 tiles,
// ~0.46 GB, still more than 5x the shipped BOARD_N in tile count),
// failing fast with a catchable
// RangeError like any other bad parameter.
test('goldbergGrid rejects a bad n with RangeError like every other parameter check', () => {
  for (const bad of [0, -1, 2.5, NaN, Infinity, '3', null, undefined, 129, 256, 1000, 1e6]) {
    assert.throws(() => goldbergGrid(bad), RangeError, `goldbergGrid(${String(bad)}) should throw RangeError`);
  }
  // The cap itself is accepted (and builds the expected tile count).
  assert.equal(goldbergGrid(128).tiles.length, 10 * 128 * 128 + 2);
});

// buildWorld's whole point is determinism from a seed string: the same seed
// must reproduce the identical world (terrain, biome), and a
// different seed must actually diverge. Characterize both so a future
// refactor that injects Math.random() or reorders noise sampling fails here
// instead of silently reshuffling every seeded world.
test('buildWorld is deterministic per seed and diverges across seeds', () => {
  const a = buildWorld('determinism-probe', 3);
  const b = buildWorld('determinism-probe', 3);
  const c = buildWorld('determinism-probe-2', 3);
  assert.equal(b.tiles.length, a.tiles.length);
  for (let i = 0; i < a.tiles.length; i++) {
    assert.equal(b.tiles[i].elev, a.tiles[i].elev, `tile ${i}: elev differs across identical seeds`);
    assert.equal(b.tiles[i].temp, a.tiles[i].temp, `tile ${i}: temp differs across identical seeds`);
    assert.equal(b.tiles[i].moist, a.tiles[i].moist, `tile ${i}: moist differs across identical seeds`);
    assert.equal(b.tiles[i].biome, a.tiles[i].biome, `tile ${i}: biome differs across identical seeds`);
  }
  assert.ok(
    a.tiles.some((t, i) => t.elev !== c.tiles[i].elev || t.biome !== c.tiles[i].biome),
    'different seeds produced an identical world'
  );
});

// The board's one visual contract: hexagons are HEX_COLOR, pentagons are
// PENT_COLOR, in exactly those (linear-space) values. mesh.js converts via
// THREE.Color.setHex, which in three r160 interprets hex as sRGB and stores
// linear -- a future three upgrade changing color management must not
// silently shift the shipped palette.
test('mesh paints hexagons HEX_COLOR and pentagons PENT_COLOR (linear)', () => {
  const { geometry, faceTile, grid } = buildBoard(2);
  const col = geometry.getAttribute('color');
  // Linear values of the palette under three's sRGB->linear conversion.
  // Colors are stored as Float32, so compare at float32 precision (~1e-7
  // relative), not double precision.
  const hex = [0.10461648408208657, 0.26225065751888765, 0.4910208498384856];
  const pent = [0.8069522576650873, 0.174647403645279, 0.04518620437910499];
  for (let f = 0; f < faceTile.length; f++) {
    const want = grid.tiles[faceTile[f]].isPent ? pent : hex;
    for (let k = 0; k < 3; k++) {
      const i = f * 3 + k;
      assert.ok(
        Math.abs(col.getX(i) - want[0]) < 1e-6 &&
        Math.abs(col.getY(i) - want[1]) < 1e-6 &&
        Math.abs(col.getZ(i) - want[2]) < 1e-6,
        `face ${f} vertex ${k}: color (${col.getX(i)}, ${col.getY(i)}, ${col.getZ(i)}) != ${want}`
      );
    }
  }
});

// mulberry32 and Noise3D coerce their seed with `>>> 0`, which silently maps
// NaN, +/-Infinity and non-numeric junk ('x', null, ...) all to 0 -- so
// distinct garbage seeds produced identical streams instead of surfacing as
// errors, hiding upstream NaN bugs exactly like the coordinate checks fixed
// above. Reject non-finite seeds; finite seeds (including fractional ones,
// which truncate via >>> 0) are unchanged.
test('mulberry32 and Noise3D reject non-finite seeds instead of silently collapsing to 0', () => {
  for (const bad of [NaN, Infinity, -Infinity, 'x', null]) {
    assert.throws(() => mulberry32(bad), RangeError, `mulberry32(${String(bad)}) should throw`);
    assert.throws(() => new Noise3D(bad), RangeError, `new Noise3D(${String(bad)}) should throw`);
  }
  assert.equal(mulberry32(0)(), 0.26642920868471265);
  assert.equal(mulberry32(1.5)(), 0.6270739405881613);
  assert.ok(Number.isFinite(new Noise3D(9).noise(0.3, 0.4, 0.5)));
});

// Omitted arguments are garbage input too: Noise3D used to default its seed
// to 0 (silently equalling Noise3D(0)) while mulberry32() threw, and
// hashSeed String()-coerced junk (hashSeed(null) hashed the text "null" and
// collided with the literal seed 'null') instead of surfacing the missing
// seed. One policy everywhere: a missing/invalid seed is a RangeError.
test('omitted seeds and non-string hashSeed inputs throw instead of coercing', () => {
  assert.throws(() => new Noise3D(), RangeError, 'new Noise3D() should throw, not default to seed 0');
  assert.throws(() => mulberry32(), RangeError, 'mulberry32() should throw');
  for (const bad of [undefined, null, 42, 0]) {
    assert.throws(() => hashSeed(bad), RangeError, `hashSeed(${String(bad)}) should throw`);
  }
  // buildWorld's defaulted arguments all stay callable and finite.
  const w = buildWorld('defaults-probe');
  assert.equal(w.tiles.length, 252, 'buildWorld() should default to n=5 (252 tiles)');
  for (const t of w.tiles) {
    assert.ok(Number.isFinite(t.elev) && Number.isFinite(t.temp) && Number.isFinite(t.moist), `tile ${t.id} not finite`);
    assert.equal(t.land, !WATER_BIOMES.has(t.biome), `tile ${t.id} land/biome disagree`);
  }
});

// Corner winding is the board's orientation contract: mesh.js relies on
// corners being CCW seen from outside (top-cap fan and wall winding both
// assume it), and a reversed sort in hexgrid.js would render every
// triangle inside-out. The winding check lived only in validate.mjs --
// npm test alone must guard it too. Newell normal must point outward;
// goldbergGrid must also be bit-for-bit deterministic (buildWorld's
// determinism rests on it).
test('goldbergGrid corners wind CCW/outward and the grid builds deterministically', () => {
  for (const n of [1, 2, 5]) {
    const a = goldbergGrid(n);
    const b = goldbergGrid(n);
    assert.equal(b.tiles.length, a.tiles.length, `n=${n}: tile count differs across builds`);
    for (let i = 0; i < a.tiles.length; i++) {
      const ta = a.tiles[i];
      const tb = b.tiles[i];
      assert.deepEqual(tb.center, ta.center, `n=${n} tile ${i}: center differs across builds`);
      assert.deepEqual(tb.corners, ta.corners, `n=${n} tile ${i}: corners differ across builds`);
      assert.deepEqual(tb.neighbors, ta.neighbors, `n=${n} tile ${i}: neighbors differ across builds`);
      assert.equal(tb.isPent, ta.isPent, `n=${n} tile ${i}: isPent differs across builds`);

      const centerLen = Math.hypot(ta.center[0], ta.center[1], ta.center[2]);
      assert.ok(Math.abs(centerLen - 1) < 1e-9, `n=${n} tile ${i}: center is not unit length (${centerLen})`);

      let nx = 0, ny = 0, nz = 0;
      const cs = ta.corners;
      for (let k = 0; k < cs.length; k++) {
        const p = cs[k];
        const q = cs[(k + 1) % cs.length];
        const pLen = Math.hypot(p[0], p[1], p[2]);
        const qLen = Math.hypot(q[0], q[1], q[2]);
        assert.ok(Math.abs(pLen - 1) < 1e-9, `n=${n} tile ${i} corner ${k}: not unit length (${pLen})`);
        assert.ok(Math.abs(qLen - 1) < 1e-9, `n=${n} tile ${i} corner ${(k + 1) % cs.length}: not unit length (${qLen})`);
        nx += p[1] * q[2] - p[2] * q[1];
        ny += p[2] * q[0] - p[0] * q[2];
        nz += p[0] * q[1] - p[1] * q[0];
      }
      assert.ok(
        nx * ta.center[0] + ny * ta.center[1] + nz * ta.center[2] > 0,
        `n=${n} tile ${i}: corners not CCW/outward (Newell normal points inward)`
      );
    }
  }
});

// three is loaded two ways: npm for these headless tests and the jsdelivr
// import map for the page. Both must be the exact same version -- a caret
// range (or a bumped import map) would let the tests exercise one three
// while the page runs another, and color-management behavior (pinned by
// the color test above) differs between releases.
test('three version is pinned identically in package.json, the lockfile, and the import map', async () => {
  const { readFile } = await import('node:fs/promises');
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  const lock = JSON.parse(await readFile(new URL('../package-lock.json', import.meta.url), 'utf8'));
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const spec = pkg.devDependencies.three;
  assert.ok(/^\d+\.\d+\.\d+$/.test(spec), `package.json three spec "${spec}" is not an exact version (caret ranges drift)`);
  assert.equal(lock.packages['node_modules/three'].version, spec, 'lockfile three version differs from package.json');
  assert.equal(lock.packages[''].devDependencies.three, spec, 'lockfile root spec differs from package.json');
  assert.ok(
    html.includes(`three@${spec}/build/three.module.js`),
    `index.html import map does not load three@${spec} -- the page would run a different three than the tests`
  );
  // The addons path is a second import-map entry resolving through the
  // same pinned package (OrbitControls loads from it): bump one without
  // the other and the page mixes two threes. Pin both.
  assert.ok(
    html.includes(`three@${spec}/examples/jsm/`),
    `index.html import map addons path does not load three@${spec} -- the page would mix two threes`
  );
  const THREE = await import('three');
  // REVISION is the bare minor ("160" for 0.160.0).
  assert.equal(THREE.REVISION, spec.split('.')[1], 'installed three REVISION differs from the pinned version');
});

// fbm rejected octaves=Infinity (it hung forever) and overflowed frequencies,
// but a finite-but-absurd layer count with |lacunarity| <= 1 slips past the
// frequency check and runs to completion -- measured 1e8 layers burn ~6.4 s
// of noise calls. Same unbounded-work class, so cap the layer count like
// goldbergGrid caps n; ordinary counts are unchanged (pinned exactly above).
test('fbm rejects absurd-but-finite octave counts instead of burning seconds', () => {
  const noise = new Noise3D(9);
  for (const octaves of [1e8, 1_000_001]) {
    assert.throws(
      () => fbm(noise, 0.3, 0.4, 0.5, octaves, 1, 0.5),
      RangeError,
      `fbm(octaves=${octaves}) should throw RangeError`
    );
  }
  // The bound itself is accepted; gain 0 zeroes every later octave, so a
  // million layers still return exactly the first octave's signal.
  assert.equal(
    fbm(noise, 0.3, 0.4, 0.5, 1e6, 1, 0),
    noise.noise(0.3, 0.4, 0.5),
    'fbm at the 1e6 bound should keep the first-octave signal'
  );
});

// index.html's CSP had no img-src, so default-src 'self' blocked the
// data:-URI favicon -- the board silently shipped without its icon. Data-URI
// images must stay allowed (favicon only); scripts/styles stay locked to
// 'self' + the pinned CDN, which is the point of the policy.
// Every overlay is pointer-events:none -- a drag starting on top of one
// must still reach the canvas (the bug #hint had: fixed-position text
// defaulted to auto and swallowed drag/tap starts along the bottom edge,
// so orbiting from the hint corner did nothing). Canvas touch-action
// stays unset here: OrbitControls itself sets touchAction='none' on the
// canvas at construction, so a CSS rule would only duplicate it.
test('overlay panels in index.html are pointer-events:none so drags reach the canvas', async () => {
  const { readFile } = await import('node:fs/promises');
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  for (const sel of ['#ui', '#info', '#hint']) {
    const rule = html.match(new RegExp(`${sel.replace('#', '\\#')}\\s*\\{[^}]*\\}`))?.[0] ?? '';
    assert.ok(rule, `index.html is missing the ${sel} rule`);
    assert.ok(/pointer-events:\s*none/.test(rule), `${sel} must be pointer-events:none or drags starting on it never reach the canvas: ${rule}`);
  }
  assert.ok(!/canvas\s*\{[^}]*touch-action/.test(html), 'canvas touch-action duplicates OrbitControls -- keep it out of the CSS');
});

// #info starts hidden (main.js unhides it on the first pick), but the
// #info rule sets no display, so the element defaults to block and author
// rules outside the UA sheet override the UA's [hidden]{display:none} --
// verified in a real browser: an empty bordered box sat in the corner
// before any click. And #hint was bare 45%-opacity text over bright tiles,
// near-unreadable in the same screenshot. Both need explicit CSS guards.
test('#info hidden state and #hint panel are explicit in index.html', async () => {
  const { readFile } = await import('node:fs/promises');
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const hiddenRule = html.match(/#info\[hidden\]\s*\{[^}]*\}/)?.[0] ?? '';
  assert.ok(
    /display:\s*none/.test(hiddenRule),
    `#info[hidden] must set display:none or the empty panel shows before the first click: ${hiddenRule || '(missing rule)'}`
  );
  const hintRule = html.match(/#hint\s*\{[^}]*\}/)?.[0] ?? '';
  assert.ok(
    /background:\s*var\(--panel\)/.test(hintRule),
    `#hint must carry the panel background like #ui/#info or its text sits bare over the bright board: ${hintRule}`
  );
  assert.ok(!/opacity:\s*0\.45/.test(hintRule), `#hint must not dim to 0.45 opacity over the board: ${hintRule}`);
});

// main.js paints the clear color as plain JS; it must be black so the page
// background (index.html body, #000000), the clear color, and the theme
// color all agree -- no navy-on-black seam between page edge and canvas.
test('clear color in main.js matches the page background in index.html', async () => {
  const { readFile } = await import('node:fs/promises');
  const main = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(main.includes('setClearColor(0x000000)'), 'main.js setClearColor must be 0x000000');
  assert.ok(html.includes('background: #000000'), 'index.html body background must be #000000');
  assert.ok(html.includes('content="#000000"'), 'index.html theme-color must be #000000');
  assert.ok(!/#04060c/.test(html) && !/0x04060c/.test(main), 'stale navy 0x04060c left behind -- page/canvas seam would reappear');
});

// The favicon SVG hardcodes HEX_COLOR; keep the two in sync so a palette
// change in mesh.js doesn't leave the tab icon the old blue.
test('favicon fill in index.html matches HEX_COLOR in mesh.js', async () => {
  const { readFile } = await import('node:fs/promises');
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const { HEX_COLOR } = await import('../src/mesh.js');
  const want = '#' + HEX_COLOR.toString(16).padStart(6, '0');
  assert.ok(html.includes(`fill='%23${want.slice(1)}'`), `index.html favicon fill must be ${want} (mesh.js HEX_COLOR): ${html.match(/<link rel="icon"[^>]*>/)?.[0]}`);
});

test('CSP in index.html allows the data-URI favicon without loosening script/style sources', async () => {
  const { readFile } = await import('node:fs/promises');
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const csp = html.match(/Content-Security-Policy" content="([^"]+)"/)?.[1] ?? '';
  assert.ok(csp, 'index.html has no Content-Security-Policy meta tag');
  assert.ok(/img-src[^;]*data:/.test(csp), `CSP must allow data: images or the favicon is blocked: ${csp}`);
  assert.ok(csp.includes("default-src 'self'"), 'CSP default-src must stay locked to self');
  assert.ok(/script-src[^;]*cdn\.jsdelivr\.net/.test(csp), 'CSP script-src must allow the jsdelivr CDN');
  // Plugin content and base-tag hijacking are never needed here; without
  // these, default-src 'self' still permits same-origin objects and a
  // relative <base> could redirect relative module loads.
  assert.ok(/object-src\s+'none'/.test(csp), `CSP must deny plugin objects (object-src 'none'): ${csp}`);
  assert.ok(/base-uri\s+'self'/.test(csp), `CSP must pin base-uri to self: ${csp}`);
});

// buildWorld's seedStr must be a string: it routes through hashSeed, which
// rejects non-strings, so a numeric or missing seed fails fast with a
// RangeError (same policy as every other seed input) instead of being
// silently String()-coerced into hashing e.g. the text "42".
test('buildWorld rejects non-string seeds', () => {
  for (const bad of [42, null, undefined, {}, []]) {
    assert.throws(() => buildWorld(bad, 3), RangeError, `buildWorld(${String(bad)}) should throw RangeError`);
  }
});

// buildWorld validated its parameters only after building the grid:
// goldbergGrid ran first, so a bad seed reported goldbergGrid's bad-n
// error (buildWorld(42, 0) blamed n), and a bad seaLevel still paid the
// full grid build before throwing. Every parameter check must run before
// goldbergGrid -- fail fast on the argument that is actually wrong.
test('buildWorld validates seed and seaLevel before building the grid', () => {
  assert.throws(
    () => buildWorld(42, 0),
    (e) => e instanceof RangeError && /seed must be a string/.test(e.message),
    'bad seed + bad n should blame the seed, not n'
  );
  assert.throws(
    () => buildWorld('ok', 0, NaN),
    (e) => e instanceof RangeError && /seaLevel must be finite/.test(e.message),
    'bad seaLevel + bad n should blame seaLevel, not n'
  );
  assert.throws(
    () => buildWorld(42, 3, NaN),
    (e) => e instanceof RangeError && /seaLevel must be finite/.test(e.message),
    'seaLevel is checked before the seed (both bad: seaLevel wins)'
  );
});

// fbm duck-types its noise source: a null/object without noise() used to
// throw a confusing TypeError mid-loop ("Cannot read properties of null")
// -- or silently return 0 when octaves <= 0 without ever touching it.
// Reject a missing noise() up front with a clear TypeError; a real
// Noise3D (and any duck-typed {noise} object) still works.
test('fbm rejects a noise argument without a noise() method', () => {
  for (const bad of [null, undefined, {}, { noise: 42 }, 'noise', 0]) {
    assert.throws(() => fbm(bad, 0.1, 0.2, 0.3, 4), TypeError, `fbm(${String(bad)}, ...) should throw TypeError`);
    assert.throws(() => fbm(bad, 0.1, 0.2, 0.3, 0), TypeError, `fbm(${String(bad)}, octaves=0) should throw TypeError, not silently return 0`);
  }
  const stub = { noise: () => 0.25 };
  assert.equal(fbm(stub, 0.1, 0.2, 0.3, 1), 0.25, 'a duck-typed {noise} stub should still work');
});

// Tiles are shrunk (SHRINK in mesh.js) leaving grooves between them, and a
// ray through a groove misses every face -- measured 94% of groove-midpoint
// rays miss -- so main.js falls back to nearestTile on the sphere-hit point.
// That fallback is only correct if nearest-tile-by-center == the tile whose
// unshrunk cell contains the point (spherical Voronoi), and if the sphere
// test distinguishes a groove click from an empty-sky click. Pin both:
// every tile's own corner directions must resolve to that tile or an
// adjacent one (never a distant tile), and a ray aimed past the sphere
// must miss (null) while a groove ray must hit.
test('nearestTile and raySpherePoint back the groove-click fallback in main.js', () => {
  const grid = goldbergGrid(3);
  const tiles = grid.tiles;
  for (const t of tiles) {
    assert.equal(nearestTile(grid, t.center), t.id, `tile ${t.id}: its own center must resolve to itself`);
    assert.equal(nearestTile(grid, { x: t.center[0], y: t.center[1], z: t.center[2] }), t.id, `tile ${t.id}: {x,y,z} form resolves to itself`);
    for (const c of t.corners) {
      const hit = nearestTile(grid, c);
      assert.ok(
        hit === t.id || t.neighbors.includes(hit),
        `tile ${t.id}: corner resolves to distant tile ${hit} (should be self or a neighbor)`
      );
    }
  }
  // Validation: wrong type -> TypeError,
  // wrong value (non-finite / zero vector / empty grid) -> RangeError.
  for (const bad of [null, undefined, 42, 'x']) {
    assert.throws(() => nearestTile(grid, bad), TypeError, `nearestTile(${String(bad)}) should throw TypeError`);
    assert.throws(() => nearestTile(bad, tiles[0].center), TypeError, `nearestTile(${String(bad)}, ...) should throw TypeError`);
  }
  for (const bad of [[NaN, 0, 0], [Infinity, 0, 0], [0, 0, 0]]) {
    assert.throws(() => nearestTile(grid, bad), RangeError, `nearestTile([${bad}]) should throw RangeError`);
  }
  assert.throws(() => nearestTile({ tiles: [] }, tiles[0].center), RangeError, 'nearestTile on an empty grid should throw RangeError');

  // Unit sphere: a head-on ray hits at the near point; a ray from outside
  // aimed past the limb misses (null) -- the groove-vs-sky distinction.
  const headOn = raySpherePoint({ origin: { x: 0, y: 0, z: 3 }, direction: { x: 0, y: 0, z: -1 } }, 1);
  assert.ok(headOn && Math.abs(headOn[2] - 1) < 1e-9, `head-on ray should hit the near point, got ${headOn}`);
  assert.equal(
    raySpherePoint({ origin: { x: 3, y: 0, z: 0 }, direction: { x: 0, y: 1, z: 0 } }, 1),
    null,
    'a ray missing the sphere (empty-sky click) must return null'
  );
  // Default radius is the board's unit sphere.
  assert.deepEqual(
    raySpherePoint({ origin: { x: 0, y: 0, z: 3 }, direction: { x: 0, y: 0, z: -1 } }),
    headOn
  );
  for (const bad of [null, undefined, 42, {}, { origin: { x: 0, y: 0, z: 0 } }]) {
    assert.throws(() => raySpherePoint(bad), TypeError, `raySpherePoint(${JSON.stringify(bad)}) should throw TypeError`);
  }
  assert.throws(
    () => raySpherePoint({ origin: { x: NaN, y: 0, z: 0 }, direction: { x: 0, y: 0, z: -1 } }),
    RangeError,
    'non-finite ray components should throw RangeError'
  );
  assert.throws(
    () => raySpherePoint({ origin: { x: 0, y: 0, z: 3 }, direction: { x: 0, y: 0, z: 0 } }),
    RangeError,
    'zero direction should throw RangeError'
  );
  assert.throws(
    () => raySpherePoint({ origin: { x: 0, y: 0, z: 3 }, direction: { x: 0, y: 0, z: -1 } }, -1),
    RangeError,
    'negative radius should throw RangeError'
  );
});

// index.html overlay contract: the page must not hand touch users a
// scroll-only hint, must surface a CDN/module load failure instead of a
// silent black page, and main.js must honor prefers-reduced-motion
// instead of auto-rotating a vestibular-sensitive visitor's board.
test('page tells touch users to pinch, shows a load error, and honors reduced motion', async () => {
  const { readFile } = await import('node:fs/promises');
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const main = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.ok(/scroll or pinch to zoom/.test(html), 'hint must say "scroll or pinch" so touch users are not told to scroll');
  assert.ok(/id="load-error"[^>]*hidden/.test(html), '#load-error must start hidden and appear only on a failed load');
  assert.ok(/\.load-error\s*\{/.test(html), 'load-error panel rule must style the error state');
  assert.ok(/<noscript>/.test(html), 'index.html must explain the JS requirement when scripting is disabled');
  assert.ok(/name="description"/.test(html), 'index.html should include a meta description');
  assert.ok(/name="color-scheme"\s+content="dark"/.test(html), 'index.html should declare a dark color scheme');
  assert.ok(/prefers-reduced-motion/.test(main), 'main.js must gate autoRotate on prefers-reduced-motion');
  assert.ok(/nearestTile\(boardData\.grid/.test(main), 'main.js must resolve groove clicks via nearestTile');
  assert.ok(/raySpherePoint\(ray\.ray/.test(main), 'main.js must test the ray against the sphere before resolving a miss');
  assert.ok(/opacity:\s*0\.35/.test(main) || /opacity:\s*0\.35/.test(html), 'highlight fill must be translucent so the tile color shows through');
  assert.ok(/__hexworldReadySoon/.test(html) && /__hexworldReadySoon/.test(main), 'load-error wiring must connect index.html to main.js');
  // WebGL fallback replaces the body (removing #load-error) before throwing;
  // it must clear the pending load-error timer or the timeout would try to
  // unhide a node that no longer exists.
  assert.ok(
    /catch\s*\{[\s\S]*?__hexworldReadySoon\?\.\(\);[\s\S]*?WebGL is not available/,
    'WebGL fallback must clear the load-error timer before replacing the body'
  );
});

// Extreme-but-finite seaLevel must stay finite end to end (only NaN/Infinity
// are rejected, by the test above). The mountain smoothstep interval
// (sea+0.22, sea+0.55) collapses to zero-width once |sea| passes ~2^51
// (sea+0.22 === sea in doubles), so smoothstep divides by 0 -- but clamp()
// maps the resulting +-Infinity/NaN quotient to 0 or 1, so elev/temp/moist
// stay finite and land stays consistent with the biome. Pinning this guards
// against a clamp/smoothstep refactor silently reintroducing an all-NaN
// world at extreme sea levels (which the finite-check above would miss,
// since these values pass it).
test('buildWorld stays finite at extreme-but-finite seaLevel values', () => {
  for (const sea of [100, 1e16, 1e308, -100, -1e16, -1e308]) {
    const { tiles } = buildWorld('probe', 3, sea);
    for (const tile of tiles) {
      assert.ok(
        Number.isFinite(tile.elev) && Number.isFinite(tile.temp) && Number.isFinite(tile.moist),
        `seaLevel=${sea}: tile ${tile.id} is not finite (elev=${tile.elev}, temp=${tile.temp})`
      );
      assert.equal(
        tile.land,
        !WATER_BIOMES.has(tile.biome),
        `seaLevel=${sea}: tile ${tile.id} biome=${tile.biome} land=${tile.land} disagrees with WATER_BIOMES`
      );
    }
  }
});

// main.js picking guards a pinch: only the first pointer anchors a gesture,
// a second finger must not re-anchor it, and the anchored pointer's
// pointerup must not be read as a tap. A refactor dropping the
// downPointerId checks would turn every pinch-zoom into a stray tile pick.
// (Source-pattern test, like the overlay/CSP tests above: picking needs a
// browser, but the contract is in the handler's structure.)
test('pointer picking guards pinch with a single anchored pointer', async () => {
  const { readFile } = await import('node:fs/promises');
  const main = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.ok(/let downPointerId = null/.test(main), 'main.js must track the anchored pointer id');
  assert.ok(
    /const releasePointer = \(pointerId\) => \{[\s\S]*?downPointerId = null;[\s\S]*?return true;[\s\S]*?\};/.test(main),
    'main.js must centralize pointer-anchor release so all exit paths clear the same state'
  );
  assert.ok(
    /if \(downPointerId !== null\) return;/.test(main),
    'main.js must ignore a second pointerdown (pinch) instead of re-anchoring the gesture'
  );
  assert.ok(
    /setPointerCapture\(e\.pointerId\)/.test(main),
    'main.js must capture the anchored pointer so pointerup/cancel still arrives after leaving the canvas'
  );
  assert.ok(/addEventListener\('pointercancel', \(e\) => \{\s*releasePointer\(e\.pointerId\);\s*\}\)/.test(main), 'main.js must release the anchor on pointercancel');
  assert.ok(/addEventListener\('lostpointercapture', \(e\) => \{\s*releasePointer\(e\.pointerId\);\s*\}\)/.test(main), 'main.js must release the anchor on lostpointercapture');
  assert.ok(/addEventListener\('blur', \(\) => \{\s*downPointerId = null;\s*\}\)/.test(main), 'main.js must clear the anchor on window blur');
  assert.ok(
    /if \(!releasePointer\(e\.pointerId\)\) return;/.test(main),
    'main.js must ignore pointerup from any pointer that did not anchor the gesture'
  );
});

// A raycast hit can carry an unusable face index (null/undefined) or a face
// index with no faceTile mapping; in that case the picker must clear the
// selection instead of calling showTile(undefined) and throwing.
test('pointer picking ignores hits with no usable tile mapping', async () => {
  const { readFile } = await import('node:fs/promises');
  const main = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.ok(/const faceIndex = hit\.faceIndex/.test(main), 'main.js must read faceIndex from the raycast hit');
  assert.ok(
    /const tileId = \(faceIndex == null \|\| faceIndex < 0\) \? undefined : hit\.object\.userData\.faceTile\?\.?\[faceIndex\]/.test(main),
    'main.js must resolve tileId defensively from faceIndex/faceTile (including negative faceIndex)'
  );
  assert.ok(/if \(tileId == null\) \{/.test(main), 'main.js must guard missing tile mappings');
  assert.ok(/showTile\(tileId\);/.test(main), 'main.js must pass the resolved tileId to showTile');
});

test('pointer picking maps coordinates from the canvas rect and showTile guards missing data', async () => {
  const { readFile } = await import('node:fs/promises');
  const main = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.ok(/getBoundingClientRect\(\)/.test(main), 'main.js must compute NDC from the canvas bounding rect');
  assert.ok(/e\.clientX - rect\.left/.test(main), 'main.js must offset pointer X by rect.left');
  assert.ok(/e\.clientY - rect\.top/.test(main), 'main.js must offset pointer Y by rect.top');
  assert.ok(/Number\.isInteger\(id\) && id >= 0/.test(main), 'showTile must reject non-integer or negative tile ids');
  assert.ok(/!Array\.isArray\(meta\.corners\)/.test(main), 'showTile must guard malformed tile metadata');
  assert.ok(/meta\.corners\.length < 3/.test(main), 'showTile must reject degenerate corner lists');
  assert.ok(/!Number\.isFinite\(meta\.topR\)/.test(main), 'showTile must reject non-finite top radius metadata');
});

test('nearestTile accepts a tile-like object with a center vector', () => {
  const grid = goldbergGrid(2);
  const tile = grid.tiles[7];
  assert.equal(nearestTile(grid, { center: tile.center }), tile.id);
  assert.equal(nearestTile(grid, { center: new Float32Array(tile.center) }), tile.id);
  assert.equal(nearestTile(grid, { center: new Float64Array(tile.center) }), tile.id);
  assert.throws(() => nearestTile(grid, { center: 'nope' }), RangeError);
  assert.throws(() => nearestTile(grid, { center: new Float32Array([1, 0]) }), RangeError);
});

test('nearestTile accepts typed-array directions and prefers x/y/z over center', () => {
  const grid = goldbergGrid(2);
  const tile = grid.tiles[7];
  assert.equal(nearestTile(grid, new Float32Array(tile.center)), tile.id);
  assert.equal(nearestTile(grid, new Float64Array(tile.center)), tile.id);
  assert.equal(
    nearestTile(grid, { x: tile.center[0], y: tile.center[1], z: tile.center[2], center: grid.tiles[0].center }),
    tile.id
  );
  assert.throws(() => nearestTile(grid, new Float32Array([1, 0])), RangeError);
});
