import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { buildBoard, nearestTile, raySpherePoint } from './mesh.js'; // defaults to BOARD_N (24)

const $ = (s) => document.querySelector(s);

let renderer;
try {
  renderer = new THREE.WebGLRenderer({ antialias: true });
} catch {
  window.__hexworldReadySoon?.();
  const p = document.createElement('p');
  p.style.cssText = 'padding:2em;font-family:monospace';
  p.textContent = 'WebGL is not available in this browser.';
  document.body.replaceChildren(p);
  throw new Error('WebGL unavailable');
}
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.setClearColor(0x000000);
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(42, innerWidth / innerHeight, 0.1, 200);
camera.position.set(0, 1.2, 2.7);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.minDistance = 1.3;
controls.maxDistance = 12;
// No panning: the hint/README document orbit + zoom only, and a pan can
// fling the board off-screen with no obvious way back.
controls.enablePan = false;
// Honor prefers-reduced-motion: a continuously auto-rotating board is
// motion sickness for vestibular-sensitive users, and the board is fully
// usable without it (drag to orbit). No live re-check on toggle mid-session
// is needed for the same reason a static prefers-reduced-motion query is
// enough -- reload reapplies it when the OS setting changes.
controls.autoRotate = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
controls.autoRotateSpeed = 0.7;
controls.addEventListener('start', () => { controls.autoRotate = false; });

// Lights
const sun = new THREE.DirectionalLight(0xfff1dc, 2.4);
sun.position.set(4, 2.5, 3);
scene.add(sun);
scene.add(new THREE.HemisphereLight(0xbfd6e8, 0x2a241e, 1.1));

// Starfield
{
  const p = [];
  for (let i = 0; i < 900; i++) {
    const z = Math.random() * 2 - 1;
    const a = Math.random() * Math.PI * 2;
    const r2 = Math.sqrt(1 - z * z);
    const r = 30 + Math.random() * 10;
    p.push(r2 * Math.cos(a) * r, z * r, r2 * Math.sin(a) * r);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  scene.add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0xcfd8ff, size: 0.08 })));
}

// Atmospheric rim glow
scene.add(
  new THREE.Mesh(
    new THREE.SphereGeometry(1.24, 48, 48),
    new THREE.ShaderMaterial({
      vertexShader:
        'varying vec3 vN; void main(){ vN = normalize(normalMatrix * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader:
        'varying vec3 vN; void main(){ float i = pow(max(0.0, 0.62 - dot(vN, vec3(0.0, 0.0, 1.0))), 2.5); gl_FragColor = vec4(0.3, 0.55, 1.0, 1.0) * i * 1.6; }',
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
    })
  )
);

// The board: one mesh, hexagons + pentagons, flat.
const matTiles = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
const boardData = buildBoard();
const board = new THREE.Mesh(boardData.geometry, matTiles);
board.userData.faceTile = boardData.faceTile;
scene.add(board);

const tiles = boardData.grid.tiles;
const pents = tiles.filter((t) => t.isPent).length;
$('#stats').textContent = `${tiles.length.toLocaleString()} tiles · ${pents} pentagons · ${(tiles.length - pents).toLocaleString()} hexagons`;

// Click to identify a tile.
const matHighlight = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 1 });
const matHighlightFill = new THREE.MeshBasicMaterial({
  color: 0xffffff,
  transparent: true,
  opacity: 0.35, // unlit translucent white tint -- the tile's own color shows through
  depthWrite: false,
});
let highlight = null;
let highlightFill = null;

function clearHighlight() {
  if (highlight) {
    highlight.geometry.dispose();
    scene.remove(highlight);
    highlight = null;
  }
  if (highlightFill) {
    highlightFill.geometry.dispose();
    scene.remove(highlightFill);
    highlightFill = null;
  }
}

function showTile(id) {
  const t = Number.isInteger(id) && id >= 0 ? tiles[id] : undefined;
  const meta = t ? boardData.tileMeta[id] : undefined;
  const info = $('#info');
  if (!t || !meta || !Array.isArray(meta.corners) || meta.corners.length < 3 || !Number.isFinite(meta.topR)) {
    info.hidden = true;
    clearHighlight();
    return;
  }
  info.hidden = false;
  info.textContent = '';
  const head = document.createElement('b');
  head.textContent = `tile #${id}`;
  info.append(head, document.createTextNode(` — ${t.isPent ? '★ pentagon' : 'hexagon'}`));

  clearHighlight();
  const r = meta.topR * 1.01;
  const pts = meta.corners.map((c) => new THREE.Vector3(c[0] * r, c[1] * r, c[2] * r));
  highlight = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), matHighlight);
  scene.add(highlight);

  // Solid fill covering the tile, floating just above the board surface.
  // Fan winding (0, k, k+1) matches the board's top-cap fan in mesh.js,
  // so the fill's triangles face outward like the tiles they cover.
  const fr = meta.topR * 1.003;
  const cs = meta.corners;
  const verts = [];
  for (let k = 1; k < cs.length - 1; k++) {
    verts.push(
      cs[0][0] * fr, cs[0][1] * fr, cs[0][2] * fr,
      cs[k][0] * fr, cs[k][1] * fr, cs[k][2] * fr,
      cs[k + 1][0] * fr, cs[k + 1][1] * fr, cs[k + 1][2] * fr
    );
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  highlightFill = new THREE.Mesh(g, matHighlightFill);
  scene.add(highlightFill);
}

const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
let downX = 0;
let downY = 0;
let downPointerId = null;
const releasePointer = (pointerId) => {
  if (downPointerId === null || pointerId !== downPointerId) return false;
  downPointerId = null;
  return true;
};
renderer.domElement.addEventListener('pointerdown', (e) => {
  // A second finger (pinch zoom) must not re-anchor this gesture, and its
  // pointerup must not be read as a tile tap.
  if (downPointerId !== null) return;
  downPointerId = e.pointerId;
  downX = e.clientX;
  downY = e.clientY;
  // Capture the pointer so an up/cancel outside the canvas still releases
  // the anchor (otherwise a missed pointerup leaves picking stuck).
  if (renderer.domElement.setPointerCapture) {
    try {
      renderer.domElement.setPointerCapture(e.pointerId);
    } catch {
      // Ignore: capture can fail for unsupported pointer types.
    }
  }
});
renderer.domElement.addEventListener('pointercancel', (e) => {
  releasePointer(e.pointerId);
});
renderer.domElement.addEventListener('lostpointercapture', (e) => {
  releasePointer(e.pointerId);
});
addEventListener('blur', () => {
  downPointerId = null;
});
renderer.domElement.addEventListener('pointerup', (e) => {
  if (!releasePointer(e.pointerId)) return;
  if (Math.hypot(e.clientX - downX, e.clientY - downY) > 6) return;
  const rect = renderer.domElement.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return;
  ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const hit = ray.intersectObjects([board], false)[0];
  if (!hit) {
    // Ray missed every shrunk tile face. Two cases: a click in a groove
    // between tiles (the ray still strikes the unit sphere the board
    // sits on) or a click on empty sky (it does not). Only the former
    // should resolve to a tile -- feed nearestTile the sphere
    // intersection point, not the ray direction, or a sky click off
    // the limb would silently pick a random limb tile. Measured: 94%
    // of groove-midpoint rays miss the shrunk faces; this costs one
    // O(tiles) scan, only here.
    const pt = raySpherePoint(ray.ray, 1);
    if (!pt) {
      $('#info').hidden = true;
      clearHighlight();
      return;
    }
    showTile(nearestTile(boardData.grid, pt));
    return;
  }
  const faceIndex = hit.faceIndex;
  const tileId = (faceIndex == null || faceIndex < 0) ? undefined : hit.object.userData.faceTile?.[faceIndex];
  if (tileId == null) {
    $('#info').hidden = true;
    clearHighlight();
    return;
  }
  showTile(tileId);
});

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  // Re-apply on resize: dragging the window onto a display with a
  // different devicePixelRatio otherwise leaves the canvas under/over-sized.
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight);
});

renderer.setAnimationLoop(() => {
  controls.update();
  renderer.render(scene, camera);
});
window.__hexworldReady = true;
window.__hexworldReadySoon?.();
const loadError = document.getElementById('load-error');
if (loadError) loadError.hidden = true; // a board that loads after the 3s grace still clears the warning
