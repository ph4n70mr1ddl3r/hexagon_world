// Tiles -> renderable geometry. Each tile becomes a flat-shaded prism:
// top polygon at its terrain height, side walls down to a shared base radius.
// Corners are shrunk slightly toward the tile center so the hex grid reads
// as grooves between tiles. Water tiles go in a separate translucent mesh.

import * as THREE from 'three';
import { BIOME, WATER_BIOMES } from './world.js';
import { hashSeed, mulberry32 } from './rng.js';

const SHRINK = 0.07;
const BOT_R = 0.955;
const TREE_COLORS = { forest: 0x2e6b34, jungle: 0x1e6b3c, taiga: 0x3a634e };
const TILING_HEX = 0x5b8cba; // flat-tiling mode: hexagon color
const TILING_PENT = 0xe8743c; // flat-tiling mode: pentagon color

function shrink(c, t, s) {
  const x = c[0] * (1 - s) + t[0] * s;
  const y = c[1] * (1 - s) + t[1] * s;
  const z = c[2] * (1 - s) + t[2] * s;
  const l = Math.hypot(x, y, z);
  return [x / l, y / l, z / l];
}

function normalize3(v) {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

export function topRadius(tile) {
  if (WATER_BIOMES.has(tile.biome)) return 0.995; // sea level
  if (tile.biome === 'ice') return 0.998;
  return Math.max(1.002, 1 + tile.landH * 0.16);
}

function tileGeometry(tiles, tileMeta, mode = 'world') {
  const pos = [];
  const col = [];
  const faceTile = [];
  const c = new THREE.Color();

  for (const tile of tiles) {
    let topR;
    if (mode === 'tiling') {
      // Flat tiling: uniform height, one color for all hexagons, another for pentagons.
      topR = 1;
      c.setHex(tile.isPent ? TILING_PENT : TILING_HEX);
    } else {
      topR = topRadius(tile);
      c.setHex(BIOME[tile.biome].color);
      if (!WATER_BIOMES.has(tile.biome)) c.offsetHSL(0, 0, tile.jit);
    }
    const corners = tile.corners.map((k) => shrink(k, tile.center, SHRINK));
    const top = corners.map((k) => [k[0] * topR, k[1] * topR, k[2] * topR]);
    const bot = corners.map((k) => [k[0] * BOT_R, k[1] * BOT_R, k[2] * BOT_R]);
    const rgb = [c.r, c.g, c.b];

    const push = (a, b, d) => {
      for (const p of [a, b, d]) {
        pos.push(p[0], p[1], p[2]);
        col.push(rgb[0], rgb[1], rgb[2]);
        faceTile.push(tile.id);
      }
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
    tileMeta[tile.id] = { corners, topR };
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.computeVertexNormals(); // non-indexed -> per-face normals -> flat shading
  return { geometry: geo, faceTile: Uint32Array.from(faceTile) };
}

function buildTrees(world) {
  const rand = mulberry32(hashSeed(world.seed) ^ 0x51ed270b);
  const spots = [];
  for (const tile of world.tiles) {
    if (!BIOME[tile.biome].trees) continue;
    const corners = tile.corners.map((k) => shrink(k, tile.center, 0.05));
    const count = 1 + Math.floor(rand() * 3);
    for (let k = 0; k < count; k++) {
      const a = corners[Math.floor(rand() * corners.length)];
      const b = corners[Math.floor(rand() * corners.length)];
      const u = rand();
      const dir = normalize3([
        a[0] * u + b[0] * (1 - u),
        a[1] * u + b[1] * (1 - u),
        a[2] * u + b[2] * (1 - u),
      ]);
      const r = topRadius(tile) + 0.002;
      spots.push({
        pos: [dir[0] * r, dir[1] * r, dir[2] * r],
        dir,
        scale: 0.7 + rand() * 0.7,
        color: TREE_COLORS[tile.biome],
      });
    }
  }
  if (!spots.length) return null;

  // Shrink trees proportionally on finer grids so they don't dwarf their tiles.
  const sizeK = Math.min(1, 12 / world.n);
  const geo = new THREE.ConeGeometry(0.011, 0.05, 5);
  geo.translate(0, 0.025, 0); // base at origin, so instances sit on the surface
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.9, flatShading: true });
  const mesh = new THREE.InstancedMesh(geo, mat, spots.length);

  const up = new THREE.Vector3(0, 1, 0);
  const q = new THREE.Quaternion();
  const m4 = new THREE.Matrix4();
  const v = new THREE.Vector3();
  const colc = new THREE.Color();
  spots.forEach((s, i) => {
    q.setFromUnitVectors(up, v.set(s.dir[0], s.dir[1], s.dir[2]));
    const k = s.scale * sizeK;
    m4.compose(new THREE.Vector3(s.pos[0], s.pos[1], s.pos[2]), q, new THREE.Vector3(k, k, k));
    mesh.setMatrixAt(i, m4);
    colc.setHex(s.color).offsetHSL(0, 0, (rand() - 0.5) * 0.08);
    mesh.setColorAt(i, colc);
  });
  mesh.instanceMatrix.needsUpdate = true;
  return mesh;
}

export function buildPlanetMeshes(world, mode = 'world') {
  const tileMeta = [];
  if (mode === 'tiling') {
    // Single mesh, all tiles, no water/trees.
    return { land: tileGeometry(world.tiles, tileMeta, 'tiling'), water: null, trees: null, tileMeta };
  }
  const land = tileGeometry(world.tiles.filter((t) => !WATER_BIOMES.has(t.biome)), tileMeta, 'world');
  const water = tileGeometry(world.tiles.filter((t) => WATER_BIOMES.has(t.biome)), tileMeta, 'world');
  return { land, water, trees: buildTrees(world), tileMeta };
}
