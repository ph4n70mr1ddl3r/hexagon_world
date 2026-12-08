# hexworld

Procedurally generated mini planet — a sphere covered (almost) perfectly with hexagons.

A [Goldberg polyhedron](https://en.wikipedia.org/wiki/Goldberg_polyhedron) `GP(n,0)` hex grid + seeded simplex-noise terrain + biome classification, rendered with three.js. Every world is fully deterministic from its seed string.

## Run it

Any static file server works:

```sh
cd hexagon_world
python3 -m http.server 8080
# open http://localhost:8080
```

three.js is loaded from a CDN via an import map, so you need to be online (or vendor it: `npm i three` and point the import map in `index.html` at `./node_modules/three/...`).

## The math (why 12 pentagons)

Euler's formula `V − E + F = 2` forbids tiling a sphere with only hexagons — an all-hexagon, 3-faces-per-vertex tiling gives `V − E + F = 0`. Adding `p` pentagons forces `p = 12`, exactly, no matter how many hexagons you have.

So we build a **Goldberg polyhedron `GP(n,0)`**: subdivide each icosahedron face into `n²` small triangles, project to the sphere, take the dual. Result:

```
tiles    = 10n² + 2
pentagons = 12   (always, at the icosahedron's vertices)
hexagons  = 10(n² − 1)
```

`tools/validate.mjs` verifies the counts, adjacency symmetry, corner winding and `V − E + F = 2` for n = 1..6:

```sh
npm run validate
```

## Pipeline

| file | job |
|---|---|
| `src/hexgrid.js` | icosahedron → subdivide → dual → tiles + neighbor adjacency |
| `src/noise.js` | seeded 3D simplex noise + fbm (sampled *on the sphere* — seamless, no poles) |
| `src/world.js` | domain-warped elevation (continents + ridged mountains), latitude/altitude temperature, moisture → 15 biomes |
| `src/mesh.js` | tiles → flat-shaded extruded prisms, translucent ocean, instanced trees |
| `src/main.js` | three.js scene, orbit controls, click-to-inspect, seed UI |
| `index.html` | import map + controls panel |

## Controls

- drag to orbit, scroll to zoom
- view modes: **planet** (biomes, relief, ocean, trees) or **flat tiling** (uniform-height sphere, all hexagons one color, the 12 pentagons another)
- seed text + 🎲 button (same seed ⇒ same world, always)
- grid resolution: GP(3,0) 92 tiles → GP(24,0) 5,762 tiles (pentagon outlines toggle included)
- sea level slider re-floods the planet live
- click a tile to inspect it (biome, elevation, temp, moisture)

## Tuning knobs

Everything interesting is in `src/world.js`:
continent/detail blend (`0.72/0.28`), warp strength `q`, mountain `smoothstep` + `ridge` boost, and the `classify()` biome thresholds. Colors live in the `BIOME` table.

## Ideas to extend

- rivers: route water downhill along the tile adjacency graph
- plate tectonics: advect elevation along tile edges before classification
- clouds: second noise layer on a transparent outer sphere
- day/night cycle: rotate the sun, dim hemisphere light
- name generator for continents, save/load worlds as JSON
- critters: A* pathfinding over `tile.neighbors`
