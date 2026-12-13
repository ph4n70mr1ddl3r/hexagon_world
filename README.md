# hexagon-world

A flat board of **5,762 tiles** (5,750 hexagons + 12 pentagons) covering a sphere — every hexagon one color, the 12 pentagons another. Built as the board for a board game.

Live: https://ph4n70mr1ddl3r.github.io/hexagon_world/

## Run it

```sh
cd hexagon_world
python3 -m http.server 8080
# open http://localhost:8080
```

(three.js loads from a CDN via import map; the copy in `node_modules/` is only for the headless tests, not the page. Node >= 20 is required — the tests use the built-in `node:test` runner. Run `npm install --include=dev` once for a local copy (three is a devDependency; a bare `npm install` with `omit=dev` configured skips it and the tests then fail to import); a Content-Security-Policy in `index.html` restricts external loads to the pinned jsdelivr CDN (plus `data:` images, for the favicon). three is exact-pinned identically in `package.json`, `package-lock.json`, and the import map — a test fails if they ever drift apart, since the tests must exercise the same three the page runs.)

## The board

- Goldberg polyhedron **GP(24,0)**: 5,762 tiles = **5,750 hexagons + 12 pentagons**, flat, fixed size. The rendered board is pure tiles — no terrain (the parked generator below is library code only, not wired into the page).
- Hexagons: `#5b8cba` · Pentagons: `#e8743c` (constants at the top of `src/mesh.js`; also the SVG favicon fill in `index.html`)
- drag to orbit, scroll or pinch to zoom, click a tile to identify it (a click in a groove between tiles resolves to the nearest tile; a click on empty sky clears the selection). Auto-rotation is off when the OS requests reduced motion.

Why 12 pentagons and not zero? Euler's formula `V − E + F = 2` forbids an all-hexagon tiling of the sphere and forces **exactly 12** pentagons, no matter the tile count. They sit at the 12 vertices of the construction icosahedron.

## Files

| file | job |
|---|---|
| `src/hexgrid.js` | the tiling: icosahedron → subdivide → dual → tiles + adjacency; owns `BOARD_N` (24, the shipped size) |
| `src/mesh.js` | two-color flat board geometry; re-exports `BOARD_N` |
| `src/main.js` | scene, orbit controls, click picking |
| `src/world.js` `src/noise.js` `src/rng.js` | parked terrain/biome generator from earlier iterations (not rendered; `buildWorld` gets a smoke check in `npm run validate`, and all three are unit-tested by `npm test`) — likely useful when the game needs rules |

## Validate the math

```sh
npm run validate
```

Checks tile counts, 12-pentagon invariant, adjacency symmetry, corner winding and `V − E + F = 2` for n = 1..6 and the shipped `BOARD_N` board — plus a parked-world smoke check. `npm test` runs the unit tests in `tools/test.mjs`.
