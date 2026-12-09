// Headless tests for the board mesh. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBoard } from '../src/mesh.js';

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
