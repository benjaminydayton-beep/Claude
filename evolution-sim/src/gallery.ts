/**
 * Developer page: a grid of creatures with chosen gene values, drawn by the real creature renderer.
 * Used to check by eye (and by automated screenshot) that bodies vary sensibly with genes and that
 * related creatures look related. Not part of the game UI.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CreatureBodies } from './render/bodies';
import { TerrainMesh } from './render/terrain';
import { RENDER_STRIDE, RB } from './sim/protocol';
import { hslToPacked } from './sim/Simulation';

interface Sample {
  label: string;
  speed?: number;
  diet?: number;
  defense?: number;
  insulation?: number;
  sensory?: number;
  swimming?: number;
  mass?: number;
  adultMass?: number;
  hue?: number;
  sat?: number;
  light?: number;
}

const base: Required<Omit<Sample, 'label'>> = { speed: 1, diet: 0.05, defense: 0.2, insulation: 0.2, sensory: 8, swimming: 0.1, mass: 1, adultMass: 1, hue: 30, sat: 0.4, light: 0.45 };
const predator = { speed: 1.15, diet: 0.85, defense: 0.2, insulation: 0.2, sensory: 8, swimming: 0.1, mass: 1.4, adultMass: 1.4, hue: 30, sat: 0.4, light: 0.45 };

const rows: Sample[][] = [
  [
    { label: 'base plant-eater' },
    { label: 'fast (speed 2.2)', speed: 2.2 },
    { label: 'slow (speed 0.5)', speed: 0.5 },
    { label: 'big (3 kg)', mass: 3, adultMass: 3 },
    { label: 'juvenile', mass: 0.25, adultMass: 1 },
  ],
  [
    { label: 'swimmer (0.9)', swimming: 0.9, hue: 190, sat: 0.35 },
    { label: 'armoured (0.8)', defense: 0.8, hue: 60, sat: 0.3, light: 0.35 },
    { label: 'furry (insulation 0.9)', insulation: 0.9, hue: 40, sat: 0.15, light: 0.8 },
    { label: 'keen senses (18 m)', sensory: 18 },
    { label: 'meat-eater (diet 0.95)', diet: 0.95, speed: 1.3, mass: 1.5, adultMass: 1.5, hue: 15, sat: 0.5, light: 0.35 },
  ],
  // a lineage: plant-eater gradually becoming the predator template (related forms look related)
  [0, 0.25, 0.5, 0.75, 1].map((f) => ({
    label: `lineage ${Math.round(f * 100)}% → predator`,
    speed: base.speed + (predator.speed - base.speed) * f,
    diet: base.diet + (predator.diet - base.diet) * f,
    mass: base.mass + (predator.mass - base.mass) * f,
    adultMass: base.adultMass + (predator.adultMass - base.adultMass) * f,
  })),
  [
    { label: 'arctic grazer', insulation: 0.8, mass: 2, adultMass: 2, hue: 200, sat: 0.08, light: 0.85, speed: 0.8 },
    { label: 'desert runner', speed: 2, insulation: 0, mass: 0.6, adultMass: 0.6, hue: 40, sat: 0.45, light: 0.7 },
    { label: 'spiny marsh dweller', defense: 0.7, swimming: 0.5, hue: 110, sat: 0.35, light: 0.35 },
    { label: 'forest stalker', diet: 0.9, speed: 1.6, sensory: 14, hue: 100, sat: 0.3, light: 0.3, mass: 1.3, adultMass: 1.3 },
    { label: 'marine hunter', diet: 0.8, swimming: 0.95, speed: 1.4, hue: 210, sat: 0.4, light: 0.4, mass: 1.6, adultMass: 1.6 },
  ],
];

// ?view=row0..row3 shows one row close up (with only that row's labels); default shows everything
const view = new URLSearchParams(location.search).get('view');
const onlyRow = view?.startsWith('row') ? Number(view.slice(3)) : -1;

const canvas = document.getElementById('view') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9fcbe6);
const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 500);
const controls = new OrbitControls(camera, canvas);
const sun = new THREE.DirectionalLight(0xfff1dd, 2.4);
sun.position.set(20, 30, 25);
scene.add(sun, new THREE.HemisphereLight(0xcfe6ff, 0x5a4a35, 1.1));

// flat ground: a tiny terrain at constant elevation
const size = 24;
const terrain = new TerrainMesh(size, 2, new Float32Array(size * size).fill(0.002));
const ground = new THREE.Mesh(new THREE.PlaneGeometry(48, 48).rotateX(-Math.PI / 2).translate(24, 0.05, 24), new THREE.MeshStandardMaterial({ color: 0xa9b65a, flatShading: true }));
scene.add(ground);

const bodies = new CreatureBodies(64);
bodies.setTerrain(terrain);
scene.add(bodies.group);

const all = rows.flat();
const buf = new Float32Array(all.length * RENDER_STRIDE);
const spacingX = 7;
const spacingZ = 7;
const positions: THREE.Vector3[] = [];
rows.forEach((row, r) => {
  row.forEach((sample, c) => {
    const k = r * 5 + c;
    const v = { ...base, ...sample };
    const o = k * RENDER_STRIDE;
    const x = 10 + c * spacingX;
    const z = 10 + r * spacingZ;
    buf[o + RB.id] = k + 1;
    buf[o + RB.x] = x;
    buf[o + RB.y] = z;
    buf[o + RB.heading] = -0.6;
    buf[o + RB.mass] = v.mass;
    buf[o + RB.adultMass] = v.adultMass;
    buf[o + RB.speed] = v.speed;
    buf[o + RB.color] = hslToPacked(v.hue, v.sat, v.light);
    buf[o + RB.flags] = 0;
    buf[o + RB.species] = 1;
    buf[o + RB.diet] = v.diet;
    buf[o + RB.defense] = v.defense;
    buf[o + RB.insulation] = v.insulation;
    buf[o + RB.sensory] = v.sensory;
    buf[o + RB.swimming] = v.swimming;
    positions.push(new THREE.Vector3(x, 0, z));
    const label = document.createElement('div');
    label.className = 'label';
    label.textContent = sample.label;
    label.dataset.k = String(k);
    if (onlyRow < 0 || onlyRow === r) document.body.appendChild(label);
  });
});
bodies.update(buf, all.length);
bodies.update(buf, all.length);

if (onlyRow >= 0) {
  const r = onlyRow;
  controls.target.set(10 + 2 * spacingX, 0.8, 10 + r * spacingZ);
  camera.position.set(10 + 2 * spacingX, 9, 10 + r * spacingZ + 16);
} else {
  controls.target.set(10 + 2 * spacingX, 0.8, 10 + 1.5 * spacingZ);
  camera.position.set(10 + 2 * spacingX, 20, 10 + 1.5 * spacingZ + 22);
}
controls.update();

function resize(): void {
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

const clock = new THREE.Timer();
const labels = Array.from(document.querySelectorAll<HTMLElement>('.label'));
function frame(): void {
  requestAnimationFrame(frame);
  clock.update();
  controls.update();
  bodies.frame(clock.getElapsed(), camera);
  renderer.render(scene, camera);
  for (const el of labels) {
    const p = positions[Number(el.dataset.k)].clone();
    p.z += 1.6;
    p.project(camera);
    el.style.left = `${((p.x + 1) / 2) * window.innerWidth}px`;
    el.style.top = `${((1 - p.y) / 2) * window.innerHeight}px`;
  }
  (window as unknown as { __galleryReady: boolean }).__galleryReady = true;
}
frame();
