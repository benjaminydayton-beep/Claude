import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TerrainMesh, WATER_LEVEL } from './terrain';
import { WaterMesh } from './water';
import { PlantProps } from './plants';
import { CreatureBodies } from './bodies';
import { CorpseLayer } from './corpses';
import type { OverlayMode, CellFields } from './colors';
import type { WorldMessage } from '../sim/protocol';

const SKY_NIGHT = new THREE.Color(0x1c2f4f);
const SKY_DAWN = new THREE.Color(0xe9a26f);
const SKY_DAY = new THREE.Color(0x9fcbe6);

/** Owns the Three.js scene: terrain, water, plants, lighting/day-night and the camera. */
export class Renderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: OrbitControls;
  terrain: TerrainMesh | null = null;
  private water: WaterMesh | null = null;
  private plants: PlantProps | null = null;
  readonly creatures = new CreatureBodies();
  readonly corpses = new CorpseLayer();
  /** When set, the camera keeps the selected creature in view. */
  follow = false;
  private sun = new THREE.DirectionalLight(0xfff1dd, 2.2);
  private hemi = new THREE.HemisphereLight(0xcfe6ff, 0x5a4a35, 1.0);
  private skyColor = new THREE.Color();
  private extent = 256;
  private flight: { from: THREE.Vector3; to: THREE.Vector3; camFrom: THREE.Vector3; camTo: THREE.Vector3; t: number } | null = null;
  overlay: OverlayMode = 'natural';
  private fields: CellFields | null = null;
  private lastPropsRebuild = -1e9;
  private propsBiomeVersion = -1;
  private pendingPropsRebuild = false;
  private timer = new THREE.Timer();
  private fpsFrames = 0;
  private fpsTime = 0;
  fps = 0;
  /** Average milliseconds of JavaScript spent laying out creature bodies per frame. */
  creatureMs = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.5, 2000);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.46;
    this.controls.minDistance = 12;
    this.controls.maxDistance = 520;
    this.controls.screenSpacePanning = false;
    this.controls.listenToKeyEvents(window);
    this.controls.keyPanSpeed = 25;
    this.scene.add(this.sun, this.sun.target, this.hemi, this.creatures.group, this.corpses.mesh);
    this.scene.fog = new THREE.Fog(SKY_DAY.getHex(), 400, 1100);
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  setWorld(w: WorldMessage): void {
    for (const obj of [this.terrain?.mesh, this.water?.mesh, this.plants?.group]) if (obj) this.scene.remove(obj);
    this.extent = w.size * w.cellSize;
    this.terrain = new TerrainMesh(w.size, w.cellSize, w.elevation);
    this.water = new WaterMesh(this.extent);
    this.plants = new PlantProps(this.terrain);
    this.scene.add(this.terrain.mesh, this.water.mesh, this.plants.group);
    this.creatures.setTerrain(this.terrain);
    this.corpses.setTerrain(this.terrain);
    this.follow = false;
    this.fields = null;
    this.propsBiomeVersion = -1;
    const c = this.extent / 2;
    this.controls.target.set(c, 0, c);
    this.camera.position.set(c, this.extent * 0.75, c + this.extent * 1.05);
    this.controls.update();
  }

  setFields(f: CellFields & { capacity: Float32Array }, biomeVersion: number): void {
    this.fields = f;
    if (!this.terrain || !this.plants) return;
    this.terrain.updateColors(this.overlay, f);
    if (biomeVersion !== this.propsBiomeVersion) {
      this.pendingPropsRebuild = true;
      this.propsBiomeVersion = biomeVersion;
    }
    // rebuilding props is the most expensive step: at most once per second
    const now = performance.now();
    if (this.pendingPropsRebuild && now - this.lastPropsRebuild > 1000) {
      this.plants.rebuild(f.biome);
      this.lastPropsRebuild = now;
      this.pendingPropsRebuild = false;
    }
    this.plants.updateBiomass(f.plant, f.biome);
  }

  /** The player reshaped the land (or undid it): move the terrain and replant the props. */
  updateTerrain(elevation: Float32Array): void {
    if (!this.terrain) return;
    this.terrain.setElevation(elevation);
    this.pendingPropsRebuild = true;
    this.lastPropsRebuild = -1e9;
    if (this.fields) this.setFields(this.fields as CellFields & { capacity: Float32Array }, this.propsBiomeVersion);
    if (this.brushAt) this.setBrush(this.brushAt.x, this.brushAt.z, this.brushAt.r, this.brushAt.color);
  }

  private brush: THREE.LineLoop | null = null;
  private brushAt: { x: number; z: number; r: number; color: number } | null = null;

  /** Show the tool's brush as a ring on the ground (r in metres), or hide it with r <= 0. */
  setBrush(x: number, z: number, r: number, color = 0xffffff): void {
    if (r <= 0 || !this.terrain) {
      if (this.brush) this.brush.visible = false;
      this.brushAt = null;
      return;
    }
    const SEG = 72;
    if (!this.brush) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SEG * 3), 3));
      this.brush = new THREE.LineLoop(g, new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.9 }));
      this.brush.renderOrder = 10;
      this.brush.frustumCulled = false;
      this.scene.add(this.brush);
    }
    const pos = this.brush.geometry.getAttribute('position') as THREE.BufferAttribute;
    for (let k = 0; k < SEG; k++) {
      const a = (k / SEG) * Math.PI * 2;
      const px = x + Math.cos(a) * r;
      const pz = z + Math.sin(a) * r;
      pos.setXYZ(k, px, Math.max(WATER_LEVEL, this.terrain.heightAt(px, pz)) + 0.4, pz);
    }
    pos.needsUpdate = true;
    (this.brush.material as THREE.LineBasicMaterial).color.setHex(color);
    this.brush.visible = true;
    this.brushAt = { x, z, r, color };
  }

  /** While a tool is active the left mouse button uses the tool instead of turning the camera. */
  setToolActive(active: boolean): void {
    this.controls.mouseButtons.LEFT = active ? (-1 as THREE.MOUSE) : THREE.MOUSE.ROTATE;
  }

  setOverlay(mode: OverlayMode): void {
    this.overlay = mode;
    if (this.fields && this.terrain) this.terrain.updateColors(mode, this.fields);
    if (this.plants) this.plants.group.visible = mode === 'natural';
  }

  /** timeOfDay: 0..1 (0 = midnight). */
  setTimeOfDay(timeOfDay: number): void {
    const angle = (timeOfDay - 0.25) * Math.PI * 2; // sunrise at 0.25
    const elev = Math.sin(angle);
    const daylight = Math.max(0, Math.min(1, elev * 2.2 + 0.25));
    const c = this.extent / 2;
    const r = this.extent * 1.2;
    this.sun.position.set(c + Math.cos(angle) * r, Math.max(15, elev * r), c + r * 0.35);
    this.sun.target.position.set(c, 0, c);
    // at night the "sun" light becomes a dim blue moonlight so the world stays readable
    this.sun.intensity = 0.7 + 1.6 * daylight;
    this.sun.color.setRGB(0.55 + 0.45 * daylight, 0.62 + 0.36 * daylight, 0.85 + 0.1 * daylight);
    this.hemi.intensity = 0.85 + 0.25 * daylight;
    this.hemi.color.setRGB(0.6 + 0.21 * daylight, 0.7 + 0.2 * daylight, 1);
    // sky: night → dawn/dusk → day
    const dawn = Math.max(0, 1 - Math.abs(elev) * 4);
    this.skyColor.copy(SKY_NIGHT).lerp(SKY_DAY, daylight).lerp(SKY_DAWN, dawn * 0.45);
    this.scene.background = this.skyColor;
    (this.scene.fog as THREE.Fog).color.copy(this.skyColor);
    this.water?.setNightTint(daylight);
  }

  /** Smoothly move the camera to look at world point (x, z) metres. */
  flyTo(x: number, z: number, distance = 70): void {
    const y = this.terrain ? Math.max(WATER_LEVEL, this.terrain.heightAt(x, z)) : 0;
    const to = new THREE.Vector3(x, y, z);
    const camTo = new THREE.Vector3(x, y + distance * 0.62, z + distance * 0.8);
    this.flight = { from: this.controls.target.clone(), to, camFrom: this.camera.position.clone(), camTo, t: 0 };
  }

  /** Id of the creature under a screen point, or -1. */
  pickCreature(clientX: number, clientY: number): number {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    return this.creatures.pick(ray);
  }

  /** Screen position of a creature (for tests), or null if not drawn. */
  creatureScreenPos(id: number): { x: number; y: number } | null {
    const p = this.creatures.positionOf(id);
    if (!p) return null;
    p.y += 0.6;
    p.project(this.camera);
    const rect = this.renderer.domElement.getBoundingClientRect();
    return { x: rect.left + ((p.x + 1) / 2) * rect.width, y: rect.top + ((1 - p.y) / 2) * rect.height };
  }

  /** Fly to a creature if it is drawn. */
  flyToCreature(id: number, distance = 22): boolean {
    const p = this.creatures.positionOf(id);
    if (!p) return false;
    this.flyTo(p.x, p.z, distance);
    return true;
  }

  plantInstanceCount(): number {
    return this.plants?.instanceCount() ?? 0;
  }

  /** Is a camera flight in progress? */
  get flying(): boolean {
    return this.flight !== null;
  }

  /** World (x, z) under the given screen point, or null if the ray misses the terrain. */
  pick(clientX: number, clientY: number): { x: number; z: number } | null {
    if (!this.terrain) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const o = ray.ray.origin;
    const d = ray.ray.direction;
    const surface = (p: THREE.Vector3): number => Math.max(WATER_LEVEL, this.terrain!.heightAt(p.x, p.z));
    const p = new THREE.Vector3();
    let prevT = 0;
    for (let t = 0; t < 1500; t += 1) {
      p.copy(o).addScaledVector(d, t);
      if (p.y < surface(p)) {
        // refine between prevT and t
        let lo = prevT;
        let hi = t;
        for (let k = 0; k < 12; k++) {
          const mid = (lo + hi) / 2;
          p.copy(o).addScaledVector(d, mid);
          if (p.y < surface(p)) hi = mid;
          else lo = mid;
        }
        if (p.x < 0 || p.z < 0 || p.x >= this.extent || p.z >= this.extent) return null;
        return { x: p.x, z: p.z };
      }
      prevT = t;
    }
    return null;
  }

  frame(): void {
    this.timer.update();
    const dt = this.timer.getDelta();
    const time = this.timer.getElapsed();
    if (this.flight) {
      const f = this.flight;
      f.t = Math.min(1, f.t + dt / 1.1);
      const k = f.t * f.t * (3 - 2 * f.t);
      this.controls.target.lerpVectors(f.from, f.to, k);
      this.camera.position.lerpVectors(f.camFrom, f.camTo, k);
      if (f.t >= 1) this.flight = null;
    }
    const t0 = performance.now();
    this.creatures.frame(time, this.camera);
    this.creatureMs = this.creatureMs * 0.9 + (performance.now() - t0) * 0.1;
    if (this.follow && !this.flight && this.creatures.selectedId >= 0) {
      const p = this.creatures.positionOf(this.creatures.selectedId);
      if (p) {
        const delta = p.clone().sub(this.controls.target).multiplyScalar(Math.min(1, dt * 4));
        this.controls.target.add(delta);
        this.camera.position.add(delta);
      }
    }
    // keep the camera target over the map
    const tg = this.controls.target;
    tg.x = Math.min(this.extent, Math.max(0, tg.x));
    tg.z = Math.min(this.extent, Math.max(0, tg.z));
    this.controls.update();
    this.water?.update(time);
    this.renderer.render(this.scene, this.camera);
    this.fpsFrames++;
    this.fpsTime += dt;
    if (this.fpsTime >= 0.5) {
      this.fps = this.fpsFrames / this.fpsTime;
      this.fpsFrames = 0;
      this.fpsTime = 0;
    }
  }

  private resize(): void {
    const canvas = this.renderer.domElement;
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
}
