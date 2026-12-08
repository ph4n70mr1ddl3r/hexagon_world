import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { buildWorld, BIOME, WATER_BIOMES } from './world.js';
import { buildPlanetMeshes } from './mesh.js';

const $ = (s) => document.querySelector(s);

let renderer;
try {
  renderer = new THREE.WebGLRenderer({ antialias: true });
} catch {
  document.body.innerHTML = '<p style="padding:2em;font-family:monospace">WebGL is not available in this browser.</p>';
  throw new Error('WebGL unavailable');
}
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.setClearColor(0x04060c);
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(42, innerWidth / innerHeight, 0.1, 200);
camera.position.set(0, 1.2, 2.7);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.minDistance = 1.3;
controls.maxDistance = 12;
controls.autoRotate = true;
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

// Atmospheric rim glow (classic backside-fresnel trick)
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

const matLand = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 });
const matWater = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.25, metalness: 0.05, transparent: true, opacity: 0.94 });
const matHighlight = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9 });

let planet = null;
let world = null;
let pickables = [];
let tileMeta = null;
let highlight = null;
let pentRings = null;

function clearHighlight() {
  if (highlight) {
    highlight.geometry.dispose();
    planet.remove(highlight);
    highlight = null;
  }
}

function disposePlanet() {
  if (planet) {
    planet.traverse((o) => o.geometry && o.geometry.dispose());
    scene.remove(planet);
    planet = null;
  }
  clearHighlight();
  pentRings = null;
  pickables = [];
}

// White outlines marking the 12 pentagons (topology guarantees exactly 12).
function rebuildPentRings() {
  if (pentRings) {
    planet.remove(pentRings);
    pentRings.traverse((o) => o.geometry && o.geometry.dispose());
    pentRings = null;
  }
  if (!$('#pents').checked) return;
  pentRings = new THREE.Group();
  for (const t of world.tiles) {
    if (!t.isPent) continue;
    const meta = tileMeta[t.id];
    const r = meta.topR * 1.012;
    const pts = meta.corners.map((c) => new THREE.Vector3(c[0] * r, c[1] * r, c[2] * r));
    pentRings.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), matHighlight));
  }
  planet.add(pentRings);
}

const ADJ = ['misty', 'ember', 'coral', 'lunar', 'sable', 'jade', 'onyx', 'cobalt', 'amber', 'frost', 'salt', 'wild'];
const NOUN = ['isle', 'fjord', 'atoll', 'mesa', 'dune', 'vale', 'cape', 'reef', 'holt', 'moor', 'shaw', 'fell'];
const randomSeed = () =>
  `${ADJ[(Math.random() * ADJ.length) | 0]}-${NOUN[(Math.random() * NOUN.length) | 0]}-${((Math.random() * 900 + 100) | 0)}`;

function generate() {
  const seed = ($('#seed').value || '').trim() || randomSeed();
  $('#seed').value = seed;
  const n = parseInt($('#res').value, 10);
  const sea = parseFloat($('#sea').value);

  world = buildWorld(seed, n, sea);
  disposePlanet();

  const built = buildPlanetMeshes(world, $('#mode').value);
  planet = new THREE.Group();
  const landMesh = new THREE.Mesh(built.land.geometry, matLand);
  const waterMesh = built.water ? new THREE.Mesh(built.water.geometry, matWater) : null;
  landMesh.userData.faceTile = built.land.faceTile;
  if (waterMesh) waterMesh.userData.faceTile = built.water.faceTile;
  planet.add(landMesh);
  if (waterMesh) planet.add(waterMesh);
  if (built.trees) planet.add(built.trees);
  scene.add(planet);
  pickables = waterMesh ? [landMesh, waterMesh] : [landMesh];
  tileMeta = built.tileMeta;

  const tiles = world.tiles;
  const pents = tiles.filter((t) => t.isPent).length;
  const landPct = Math.round((100 * tiles.filter((t) => !WATER_BIOMES.has(t.biome)).length) / tiles.length);
  $('#stats').textContent = `${tiles.length} tiles · 12 pentagons · ${tiles.length - pents} hexagons · land ${landPct}%`;
  rebuildPentRings();
}

function showTile(id) {
  const t = world.tiles[id];
  const meta = tileMeta[id];
  const rel = t.elev - world.sea;
  $('#info').hidden = false;
  $('#info').innerHTML =
    `<b>tile #${id}</b> — ${t.isPent ? 'pentagon' : 'hexagon'}<br>` +
    `${BIOME[t.biome].name} · elev ${rel >= 0 ? '+' : ''}${rel.toFixed(2)}<br>` +
    `temp ${t.temp.toFixed(2)} · moist ${t.moist.toFixed(2)}`;

  clearHighlight();
  const r = meta.topR * 1.01;
  const pts = meta.corners.map((c) => new THREE.Vector3(c[0] * r, c[1] * r, c[2] * r));
  highlight = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), matHighlight);
  planet.add(highlight);
}

// Pick tiles with a click (ignore drags).
const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
let downX = 0;
let downY = 0;
renderer.domElement.addEventListener('pointerdown', (e) => {
  downX = e.clientX;
  downY = e.clientY;
});
renderer.domElement.addEventListener('pointerup', (e) => {
  if (!planet || Math.hypot(e.clientX - downX, e.clientY - downY) > 6) return;
  ndc.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const hit = ray.intersectObjects(pickables, false)[0];
  if (hit) showTile(hit.object.userData.faceTile[hit.faceIndex]);
  else {
    $('#info').hidden = true;
    clearHighlight();
  }
});

$('#gen').addEventListener('click', generate);
$('#dice').addEventListener('click', () => {
  $('#seed').value = randomSeed();
  generate();
});
$('#res').addEventListener('change', generate);
$('#mode').addEventListener('change', generate);
$('#pents').addEventListener('change', rebuildPentRings);
$('#sea').addEventListener('input', () => {
  $('#seav').textContent = (+$('#sea').value).toFixed(2);
  generate();
});

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

$('#seed').value = randomSeed();
generate();
renderer.setAnimationLoop(() => {
  controls.update();
  renderer.render(scene, camera);
});
