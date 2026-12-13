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

    const push = (a, b, d) => {
      for (const p of [a, b, d]) pos.push(p[0], p[1], p[2]);
      for (let v = 0; v < 3; v++) col.push(rgb[0], rgb[1], rgb[2]);
      faceTile.push(tile.id);
    };

    const m = top.length;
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

export function buildBoard(n = BOARD_N) {
  const grid = goldbergGrid(n);
  const { geometry, faceTile, tileMeta } = boardGeometry(grid.tiles);
  return { grid, geometry, faceTile, tileMeta };
}
