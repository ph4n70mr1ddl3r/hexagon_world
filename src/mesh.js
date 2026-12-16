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

function shrink(c, t, s) {
  const x = c[0] * (1 - s) + t[0] * s;
  const y = c[1] * (1 - s) + t[1] * s;
  const z = c[2] * (1 - s) + t[2] * s;
  const l = Math.hypot(x, y, z);
  return [x / l, y / l, z / l];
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

// Nearest tile to a unit direction ([x,y,z] / typed array, {x,y,z}, or a
// tile-like {center:[x,y,z] / typed array}) by center dot product -- O(tiles),
// but only on the rare click that lands in a groove (see main.js). Tile
// centers are a spherical Voronoi diagram, so nearest center is the tile whose
// full-size (unshrunk) cell contains the point. Validation: wrong-typed input
// is a TypeError, wrong-valued input (NaN/Infinity, zero vector) a RangeError --
// the same split the rest of the library uses for value checks.
export function nearestTile(grid, dir) {
  if (!grid || !Array.isArray(grid.tiles)) {
    throw new TypeError('nearestTile: first argument must be a grid with a tiles array');
  }
  if (grid.tiles.length === 0) {
    throw new RangeError('nearestTile: grid has no tiles');
  }
  const isVec = (v) => Array.isArray(v) || (ArrayBuffer.isView(v) && !(v instanceof DataView));
  let dx, dy, dz;
  if (isVec(dir)) {
    [dx, dy, dz] = dir;
  } else if (dir && typeof dir === 'object') {
    dx = dir.x; dy = dir.y; dz = dir.z;
    if (dx === undefined && dy === undefined && dz === undefined && isVec(dir.center)) {
      [dx, dy, dz] = dir.center;
    }
  } else {
    throw new TypeError('nearestTile: direction must be an [x, y, z] vector or an object with x/y/z or center');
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

// Ray/sphere intersection for the unit sphere -- shared by the tests and
// the pick fallback in main.js, which needs the front intersection point
// (not the ray direction) to tell a groove click (nearest tile = the tile
// under the cursor) from an empty-sky click (nearest tile would be a
// random limb tile). Solves |o + t d|^2 = r^2 for the smallest t >= 0 and
// returns [x, y, z] in world space, or null on a miss. Wrong-typed input
// is a TypeError, wrong-valued (non-finite, zero direction, negative
// radius) a RangeError -- same split as nearestTile.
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

export function buildBoard(n = BOARD_N) {
  const grid = goldbergGrid(n);
  const { geometry, faceTile, tileMeta } = boardGeometry(grid.tiles);
  return { grid, geometry, faceTile, tileMeta };
}
