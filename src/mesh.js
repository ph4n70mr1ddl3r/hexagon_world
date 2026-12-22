// Pure Goldberg tiling -> flat board geometry.
// Every hexagon is one color, every pentagon another. That's it.

import * as THREE from 'three';
import { goldbergGrid, BOARD_N } from './hexgrid.js';

export { BOARD_N };

const SHRINK = 0.07; // corner pull-in toward tile center -> grooves between tiles
const TOP_R = 1; // flat board: uniform height
const BOT_R = 0.955;

export const HEX_COLOR = 0x5b8cba;
export const PENT_COLOR = 0xe8743c;

/**
 * Pull a corner vector toward the tile center, creating a groove between tiles.
 * `factor` is the shrink factor: 0 = no pull (corner stays on the sphere),
 * 1 = corner at center (but normalized to the sphere).
 * The result is normalized so the corner stays on the unit sphere.
 * A zero-length intermediate is defensively clamped to the center vector
 * rather than returning [0,0,0], which would corrupt downstream computations.
 * A factor of 0 leaves corners unchanged (grooves are visible);
 * a factor of 0.07 (the shipped SHRINK) creates subtle grooves
 * that resolve correctly for click picking via the sphere fallback.
 * The default SHRINK of 0.07 was chosen as the sweet spot: deep enough
 * to give click picking a clear groove signal, but shallow enough that
 * the board retains its geometric integrity and the facets remain
 * largely flat when viewed from above.
 */
function shrink(corner, center, factor) {
  const x = corner[0] * (1 - factor) + center[0] * factor;
  const y = corner[1] * (1 - factor) + center[1] * factor;
  const z = corner[2] * (1 - factor) + center[2] * factor;
  const len = Math.hypot(x, y, z);
  if (len === 0 || !Number.isFinite(len)) return center;
  return [x / len, y / len, z / len];
}

function boardGeometry(tiles) {
  const pos = [];
  const col = [];
  const faceTile = [];
  const tileMeta = [];
  const c = new THREE.Color();

  for (const tile of tiles) {
    const corners = tile.corners.map((k) => shrink(k, tile.center, SHRINK));
    const top = corners.map((k) => [k[0] * TOP_R, k[1] * TOP_R, k[2] * TOP_R]);
    const bot = corners.map((k) => [k[0] * BOT_R, k[1] * BOT_R, k[2] * BOT_R]);

    c.setHex(tile.isPent ? PENT_COLOR : HEX_COLOR);
    const rgb = [c.r, c.g, c.b];
    const m = top.length;

    const push = (a, b, d) => {
      for (const p of [a, b, d]) pos.push(p[0], p[1], p[2]);
      for (let v = 0; v < 3; v++) col.push(rgb[0], rgb[1], rgb[2]);
      faceTile.push(tile.id);
    };

    for (let k = 1; k < m - 1; k++) {
      push(top[0], top[k], top[k + 1]); // top cap (CCW fan -> outward)
      push(bot[0], bot[k + 1], bot[k]); // bottom cap (reversed)
    }
    for (let k = 0; k < m; k++) {
      const k2 = (k + 1) % m;
      push(top[k], bot[k], bot[k2]); // side wall
      push(top[k], bot[k2], top[k2]);
    }
    tileMeta[tile.id] = { corners, topR: TOP_R };
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.computeVertexNormals(); // non-indexed -> per-face normals -> flat shading
  return { geometry: geo, faceTile: Uint32Array.from(faceTile), tileMeta };
}

/**
 * Direction vector types accepted by nearestTile() and raySpherePoint().
 * Accepted formats (in priority order):
 *   1) Array of [x, y, z] or a typed array (not DataView) of 3 finite numbers.
 *   2) Object with numeric .x, .y, .z properties.
 *   3) Object with a .center property containing a 3-vector (array or typed array).
 * @typedef {import('./mesh.js').DirLike} DirLike
 */

/**
 * Find the tile nearest to a given direction vector from the sphere center.
 * @param {{tiles: Array}} grid - Grid object from `goldbergGrid` or `buildBoard`.
 * @param {DirLike} dir - Direction to locate a tile for.
 *     Accepted formats (in priority order):
 *     1) Array of [x, y, z] or a typed array (not DataView) of 3 finite numbers.
 *     2) Object with numeric .x, .y, .z properties.
 *     3) Object with a .center property containing a 3-vector (array or typed array).
 *     If an object has both `.x/.y/.z` and `.center`, format 2 takes priority.
 * @returns {number} The tile ID most aligned with the given direction.
 * @throws {TypeError} If grid is invalid or direction has wrong type/structure.
 * @throws {RangeError} If direction is zero/non-finite, or grid is empty.
 */
export function nearestTile(grid, dir) {
  if (!grid || !Array.isArray(grid.tiles)) {
    throw new TypeError('nearestTile: first argument must be a grid with a tiles array');
  }
  if (grid.tiles.length === 0) {
    throw new RangeError('nearestTile: grid has no tiles');
  }
  let dx, dy, dz;
  // Resolve dx,dy,z from dir accepted formats:
  // 1) [x,y,z] or typed array (not DataView)
   if (Array.isArray(dir) || (ArrayBuffer.isView(dir) && !(dir instanceof DataView))) {
     [dx, dy, dz] = dir;
   }
   // 2) object with .x/.y/.z properties
   else if (dir && typeof dir === 'object' && dir.x !== undefined && dir.y !== undefined && dir.z !== undefined) {
     dx = dir.x; dy = dir.y; dz = dir.z;
   }
   // 3) object with .center property containing a 3-vector
   else if (dir && typeof dir === 'object' && dir.center !== undefined) {
     const center = dir.center;
     if (Array.isArray(center) || (ArrayBuffer.isView(center) && !(center instanceof DataView))) {
       [dx, dy, dz] = center;
     } else {
       throw new RangeError('nearestTile: direction object .center must be a 3-vector');
     }
   } else {
     throw new TypeError('nearestTile: direction must be an [x, y, z] vector, a typed array, or an object with x/y/z or .center');
   }
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || !Number.isFinite(dz)) {
    throw new RangeError('nearestTile: direction components must be finite');
  }
  const l = Math.hypot(dx, dy, dz);
  if (!(l > 0)) {
    throw new RangeError('nearestTile: direction must be a non-zero vector');
  }
  dx /= l; dy /= l; dz /= l;
  let best = -1;
  let bestDot = -Infinity;
  for (const t of grid.tiles) {
    const c = t.center;
    const d = c[0] * dx + c[1] * dy + c[2] * dz;
    if (d > bestDot) {
      bestDot = d;
      best = t.id;
    }
  }
  return best;
}

/**
 * Compute the intersection point of a ray with the unit sphere (or arbitrary radius).
 * Used by main.js to distinguish groove clicks (hits the sphere between tiles)
 * from empty-sky clicks (misses the sphere entirely).
 * @param {{origin: {x: number, y: number, z: number}, direction: {x: number, y: number, z: number}}} ray - Ray with origin and direction components.
 * @param {number} [radius=1] - Sphere radius (default 1, the board's unit sphere).
 * @returns {[number, number, number] | null} Intersection point in world space, or null if the ray misses the sphere.
 * @throws {TypeError} If ray structure is invalid (missing origin/direction or wrong types).
 * @throws {RangeError} If ray components are non-finite, direction is zero, or radius is negative.
 */
export function raySpherePoint(ray, radius = 1) {
  if (!ray || typeof ray !== 'object' ||
      !ray.origin || typeof ray.origin !== 'object' ||
      !ray.direction || typeof ray.direction !== 'object') {
    throw new TypeError('raySpherePoint: ray must be {origin, direction} with x/y/z components');
  }
  const ox = ray.origin.x, oy = ray.origin.y, oz = ray.origin.z;
  const dx = ray.direction.x, dy = ray.direction.y, dz = ray.direction.z;
  if (!Number.isFinite(ox) || !Number.isFinite(oy) || !Number.isFinite(oz) ||
      !Number.isFinite(dx) || !Number.isFinite(dy) || !Number.isFinite(dz)) {
    throw new RangeError('raySpherePoint: ray components must be finite');
  }
  if (dx === 0 && dy === 0 && dz === 0) {
    throw new RangeError('raySpherePoint: direction must be a non-zero vector');
  }
  if (!Number.isFinite(radius) || radius < 0) {
    throw new RangeError('raySpherePoint: radius must be finite and >= 0');
  }
  const a = dx * dx + dy * dy + dz * dz;
  const b = 2 * (ox * dx + oy * dy + oz * dz);
  const c = ox * ox + oy * oy + oz * oz - radius * radius;
  const disc = b * b - 4 * a * c;
  if (disc < 0 || !Number.isFinite(disc)) return null;
  const sq = Math.sqrt(disc);
  let t = (-b - sq) / (2 * a);
  if (t < 0) t = (-b + sq) / (2 * a);
  if (t < 0 || !Number.isFinite(t)) return null;
  return [ox + t * dx, oy + t * dy, oz + t * dz];
}

/**
 * Build the board mesh for a Goldberg polyhedron GP(n,0).
 * @param {number} [n=BOARD_N] - Subdivision level (1..128). Defaults to 24 (5,762 tiles).
 * @returns {{ grid: {n: number, tiles: Array}, geometry: THREE.BufferGeometry, faceTile: Uint32Array, tileMeta: Array }} Object containing the grid data, Three.js geometry, face-to-tile mapping, and per-tile metadata.
 */
export function buildBoard(n = BOARD_N) {
  const grid = goldbergGrid(n);
  const { geometry, faceTile, tileMeta } = boardGeometry(grid.tiles);
  return { grid, geometry, faceTile, tileMeta };
}
