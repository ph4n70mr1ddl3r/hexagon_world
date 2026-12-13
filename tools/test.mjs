// Headless tests for the board mesh. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBoard } from '../src/mesh.js';
import { goldbergGrid } from '../src/hexgrid.js';
import { Noise3D, fbm } from '../src/noise.js';
import { buildWorld, WATER_BIOMES } from '../src/world.js';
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

// The app ships GP(24,0) (main.js N=24) -- the shipped size must be verified,
// not just the small test grids. A rounding collision in the vertex dedup or a
// bad index would only show up at scale.
test('production board GP(24,0) has 5,762 tiles: 5,750 hexagons + 12 pentagons', () => {
  const { grid, geometry, faceTile, tileMeta } = buildBoard(24);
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
  const { geometry, grid } = buildBoard(24);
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
        !(tile.biome === 'beach' && tile.temp < 0.09),
        `seed=${seed} n=${n}: tile ${tile.id} is beach at temp ${tile.temp} (< 0.09 ice threshold)`
      );
    }
  }
  // The known regression case: polar shoreline tile in the validator world.
  const { tiles } = buildWorld('validator-seed', 4);
  assert.equal(tiles[30].biome, 'ice', `tile 30 (temp ${tiles[30].temp}) should be ice, got ${tiles[30].biome}`);
  // Warm beaches still exist -- the fix must not remove the biome outright.
  assert.ok(tiles.some((t) => t.biome === 'beach' && t.temp >= 0.09), 'warm beach tiles should still be classified beach');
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
      if (!tile.land && tile.temp < 0.09) {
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
// input it accepts, and reject only the inputs with no well-defined value.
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
