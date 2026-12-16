// Headless sanity checks for the hex grid + world generator. Run: npm run validate
import { goldbergGrid, BOARD_N } from '../src/hexgrid.js';
import { buildWorld, BIOME, WATER_BIOMES } from '../src/world.js';

let failures = 0;
const check = (ok, msg) => {
  if (!ok) {
    failures++;
    console.error('  FAIL:', msg);
  }
};

// n=1..6 checks the math across sizes; BOARD_N is what the app actually
// ships (mesh.js) -- validate the production board too.
const SIZES = [1, 2, 3, 4, 5, 6, BOARD_N];
for (const n of SIZES) {
  const g = goldbergGrid(n);
  const tiles = g.tiles;
  const expected = 10 * n * n + 2;
  check(tiles.length === expected, `n=${n}: tile count ${tiles.length} != ${expected}`);

  const pents = tiles.filter((t) => t.isPent).length;
  check(pents === 12, `n=${n}: ${pents} pentagons != 12`);

  let edgeCount = 0;
  for (const t of tiles) {
    const want = t.isPent ? 5 : 6;
    check(t.corners.length === want, `tile ${t.id}: ${t.corners.length} corners, want ${want}`);
    check(t.neighbors.length === want, `tile ${t.id}: ${t.neighbors.length} neighbors, want ${want}`);
    check(new Set(t.neighbors).size === t.neighbors.length, `tile ${t.id}: duplicate neighbors`);
    edgeCount += t.neighbors.length;

    const centerLen = Math.hypot(t.center[0], t.center[1], t.center[2]);
    check(Math.abs(centerLen - 1) < 1e-9, `tile ${t.id}: center is not unit length (${centerLen})`);

    for (const u of t.neighbors) {
      check(tiles[u].neighbors.includes(t.id), `edge ${t.id}-${u} not symmetric`);
    }

    // Corner winding: Newell normal must point outward (away from origin).
    const cs = t.corners;
    for (let i = 0; i < cs.length; i++) {
      const c = cs[i];
      const cLen = Math.hypot(c[0], c[1], c[2]);
      check(Math.abs(cLen - 1) < 1e-9, `tile ${t.id}: corner ${i} is not unit length (${cLen})`);
    }
    let nx = 0, ny = 0, nz = 0;
    for (let i = 0; i < cs.length; i++) {
      const a = cs[i];
      const b = cs[(i + 1) % cs.length];
      nx += a[1] * b[2] - a[2] * b[1];
      ny += a[2] * b[0] - a[0] * b[2];
      nz += a[0] * b[1] - a[1] * b[0];
    }
    check(nx * t.center[0] + ny * t.center[1] + nz * t.center[2] > 0, `tile ${t.id}: corners not CCW/outward`);
  }

  const V = tiles.length;
  const E = edgeCount / 2;
  const F = 20 * n * n;
  check(V - E + F === 2, `n=${n}: Euler V-E+F = ${V - E + F} != 2`);
  console.log(`n=${n}: ${V} tiles (${pents} pent / ${V - pents} hex), E=${E}, F=${F}, Euler=2 ✓`);
}

const w = buildWorld('validator-seed', 4, 0);
const hist = {};
for (const t of w.tiles) {
  check(BIOME[t.biome], `unknown biome ${t.biome}`);
  check(
    Number.isFinite(t.elev) && Number.isFinite(t.temp) && Number.isFinite(t.moist),
    `tile ${t.id} has non-finite terrain values`
  );
  check(
    t.land === !WATER_BIOMES.has(t.biome),
    `tile ${t.id} land=${t.land} disagrees with biome=${t.biome}`
  );
  hist[t.biome] = (hist[t.biome] || 0) + 1;
}
const landPct = Math.round((100 * w.tiles.filter((t) => !WATER_BIOMES.has(t.biome)).length) / w.tiles.length);
check(landPct > 10 && landPct < 95, `suspicious land fraction ${landPct}%`);
console.log(`world n=4: land ${landPct}%  |  ${Object.entries(hist).map(([k, v]) => `${k}:${v}`).join(' ')}`);

console.log(failures ? `\n${failures} FAILURES` : '\nALL CHECKS PASSED');
process.exit(failures ? 1 : 0);
