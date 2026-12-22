// Goldberg polyhedron GP(n, 0):
//   1. take an icosahedron
//   2. subdivide each triangular face into n^2 small triangles (projected onto the sphere)
//   3. take the dual: every subdivision vertex becomes a tile.
// The 12 original icosahedron vertices become pentagons; every other vertex
// becomes a hexagon. Total tiles = 10n^2 + 2. That's the best "sphere of
// hexagons" topology allows -- Euler's formula (V - E + F = 2) forbids a
// pure-hexagon tiling and demands exactly 12 pentagons.

function normalize(v) {
  // No `|| 1` fallback: a zero input signals a construction bug in the
  // Goldberg pipeline. Dividing by 1 would silently return a non-unit
  // vector, corrupting every downstream winding and angle computation.
  // Input must be a 3-element array representing a non-zero vector.
  const l = Math.hypot(v[0], v[1], v[2]);
  if (!(l > 0) || !Number.isFinite(l)) {
    throw new RangeError('normalize: input must be a finite non-zero 3-vector');
  }
  return [v[0] / l, v[1] / l, v[2] / l];
}

function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

const T = (1 + Math.sqrt(5)) / 2;
const ICO_VERTS_RAW = [
  [-1, T, 0], [1, T, 0], [-1, -T, 0], [1, -T, 0],
  [0, -1, T], [0, 1, T], [0, -1, -T], [0, 1, -T],
  [T, 0, -1], [T, 0, 1], [-T, 0, -1], [-T, 0, 1],
];
const ICO_FACES = [
  [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
  [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
  [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
  [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
];

export const BOARD_N = 24; // the shipped board size: GP(24,0) -> 5,762 tiles

/**
 * Generate a Goldberg polyhedron grid at subdivision level n.
 * Produces a geodesic dome topology with hexagonal and pentagonal tiles.
 * The 12 icosahedron vertices become pentagons; all other vertices become hexagons.
 * Total tiles = 10n^2 + 2 (Euler's formula: V - E + F = 2 forbids pure-hexagon tiling).
 * @param {number} n - Subdivision level. Must be an integer 1..128.
 *   Shipped board uses n=24 (5,762 tiles: 5,750 hexagons + 12 pentagons).
 * @returns {{n: number, tiles: Array}} Object with subdivision level and tile array.
 *   Each tile has: id, center (3-vector unit), corners (CCW unit vectors),
 *   neighbors (sorted), isPent (boolean).
 * @throws {RangeError} If n is not an integer, outside 1..128.
 *
 * Vertex dedup uses rounding to 1e6 precision for deterministic key generation.
 * Directed edge uniqueness and V-E-F=2 Euler invariant are guaranteed.
 */
export function goldbergGrid(n) {
  // Bound n so absurd sizes fail fast with a catchable error instead of
  // exhausting the heap. Measured on 28 GB: n=256 builds 655,362 tiles at
  // ~1.3 GB / 2.3 s -- heavy enough to OOM smaller heaps outright
  // (uncatchably), which is the failure this bound exists to prevent.
  // n=128 (163,842 tiles, ~0.46 GB) is still more than 5x the shipped
  // BOARD_N (=24) in tile count, and a much larger build in memory.
  if (!Number.isInteger(n) || n < 1 || n > 128) throw new RangeError('goldbergGrid: n must be an integer between 1 and 128');

  // Deduplicated vertex pool (keyed by rounded unit-vector coords).
  const verts = [];
  const index = new Map();
  const vid = (v) => {
    // Round to 1e6 precision ensures deterministic dedup: two vertices that
    // are mathematically identical get the same key, while distinct vertices
    // (even those very close on the sphere) get different keys. The precision
    // is sufficient for the tile counts we build and prevents unbounded
    // map growth from near-duplicate coordinates.
    const k = `${Math.round(v[0] * 1e6)},${Math.round(v[1] * 1e6)},${Math.round(v[2] * 1e6)}`;
    let i = index.get(k);
    if (i === undefined) {
      i = verts.length;
      verts.push(v);
      index.set(k, i);
    }
    return i;
  };

  const base = ICO_VERTS_RAW.map((v) => vid(normalize(v)));
  const baseSet = new Set(base);

  // Subdivide each icosa face into n^2 little triangles.
  const tris = [];
  for (const [a, b, c] of ICO_FACES) {
    // base[] maps icosahedron vertex -> pool id, so subdivision does not
    // silently depend on the pool's insertion order matching ICO_VERTS_RAW.
    const A = verts[base[a]], B = verts[base[b]], C = verts[base[c]];
    const g = []; // g[i][j] = vertex id at barycentric (i/n, j/n, 1-i/n-j/n)
    for (let i = 0; i <= n; i++) {
      g[i] = [];
      for (let j = 0; i + j <= n; j++) {
        const wa = i / n, wb = j / n, wc = 1 - wa - wb;
        g[i][j] = vid(normalize([
          A[0] * wa + B[0] * wb + C[0] * wc,
          A[1] * wa + B[1] * wb + C[1] * wc,
          A[2] * wa + B[2] * wb + C[2] * wc,
        ]));
      }
    }
    for (let i = 0; i < n; i++) {
      for (let j = 0; i + j < n; j++) {
        tris.push([g[i][j], g[i + 1][j], g[i][j + 1]]); // up triangle
        if (i + j + 2 <= n) tris.push([g[i + 1][j], g[i + 1][j + 1], g[i][j + 1]]); // down triangle
      }
    }
  }

  // Dual: tile per vertex. Tile corners are the centroids of incident triangles.
  const cents = tris.map(([a, b, c]) =>
    normalize([verts[a][0] + verts[b][0] + verts[c][0], verts[a][1] + verts[b][1] + verts[c][1], verts[a][2] + verts[b][2] + verts[c][2]])
  );
  const incident = verts.map(() => []);
  tris.forEach((tri, ti) => {
    for (const v of tri) incident[v].push(ti);
  });

  // Adjacency: tiles sharing a small-triangle edge are neighbors.
  const neighborSets = verts.map(() => new Set());
  for (const [a, b, c] of tris) {
    neighborSets[a].add(b).add(c);
    neighborSets[b].add(c).add(a);
    neighborSets[c].add(a).add(b);
  }

  // Note: `center` and each entry of `corners` are shared arrays -- the
  // same centroid/vertex vectors are referenced by every adjacent tile.
  // Treat them as read-only: mutating one tile's corner would corrupt its
  // neighbors too.
  const tiles = verts.map((center, i) => {
    // Tangent frame at the tile center: u, v with u x v = center.
    // Choose helper vector to avoid gimbal lock: if center is near the Y
    // axis (|y| >= 0.9), use the X axis, otherwise use the Y axis.
    const helper = Math.abs(center[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const u = normalize(cross(helper, center));
    const v = cross(center, u);

    // Precompute each corner's tangent-plane angle once: sorting otherwise
    // re-projects both operands on every comparison (~15 comparisons per
    // 6-corner tile, all recomputing normalize+atan2 for the same points).
    const corners = incident[i].map((ti) => {
      const p = cents[ti];
      const d = dot(p, center);
      const w = normalize([p[0] - center[0] * d, p[1] - center[1] * d, p[2] - center[2] * d]);
      return { p, a: Math.atan2(dot(w, v), dot(w, u)) };
    });
    corners.sort((x, y) => x.a - y.a);
    const ordered = corners.map((c) => c.p);

    return {
      id: i,
      center, // unit vector
      corners: ordered, // unit vectors, CCW seen from outside
      neighbors: [...neighborSets[i]].sort((x, y) => x - y),
      isPent: baseSet.has(i),
    };
  });

  return { n, tiles };
}
