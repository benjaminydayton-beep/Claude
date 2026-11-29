import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RENDER_STRIDE } from '../sim/protocol';
import { WATER_LEVEL, type TerrainMesh } from './terrain';
import { speciesColor } from './colors';

/**
 * Creatures as simple low-poly bodies (one instanced mesh = one draw call for all of them).
 * Size follows body mass, length follows the speed gene, colour follows the colour genes.
 * Detailed gene-driven bodies arrive in milestone (e).
 *
 * Positions are interpolated between the two most recent snapshots from the simulation, so
 * movement looks smooth even though the simulation updates at its own fixed rate.
 */
function part(g: THREE.BufferGeometry, shade: number): THREE.BufferGeometry {
  const ng = g.index ? g.toNonIndexed() : g;
  const n = ng.getAttribute('position').count;
  const col = new Float32Array(n * 3).fill(shade);
  ng.setAttribute('color', new THREE.BufferAttribute(col, 3));
  ng.deleteAttribute('uv');
  return ng;
}

function creatureGeometry(): THREE.BufferGeometry {
  const parts = [
    // body (along +x = facing direction)
    part(new THREE.IcosahedronGeometry(0.5, 0).scale(1.35, 0.85, 0.9).translate(0, 0.72, 0), 1),
    // head
    part(new THREE.IcosahedronGeometry(0.3, 0).translate(0.72, 0.98, 0), 1),
    // snout
    part(new THREE.ConeGeometry(0.13, 0.28, 4).rotateZ(-Math.PI / 2).translate(1.0, 0.93, 0), 0.85),
    // eyes
    part(new THREE.IcosahedronGeometry(0.06, 0).translate(0.9, 1.06, 0.15), 0.08),
    part(new THREE.IcosahedronGeometry(0.06, 0).translate(0.9, 1.06, -0.15), 0.08),
    // ears
    part(new THREE.ConeGeometry(0.08, 0.2, 3).translate(0.62, 1.26, 0.13), 0.8),
    part(new THREE.ConeGeometry(0.08, 0.2, 3).translate(0.62, 1.26, -0.13), 0.8),
    // tail
    part(new THREE.ConeGeometry(0.09, 0.45, 4).rotateZ(Math.PI / 2 + 0.5).translate(-0.78, 0.86, 0), 0.8),
  ];
  // legs
  for (const [lx, lz] of [[0.36, 0.24], [0.36, -0.24], [-0.36, 0.24], [-0.36, -0.24]]) {
    parts.push(part(new THREE.CylinderGeometry(0.07, 0.06, 0.5, 4).translate(lx, 0.25, lz), 0.55));
  }
  const g = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  g.computeVertexNormals();
  return g;
}

export class CreatureLayer {
  readonly group = new THREE.Group();
  mesh: THREE.InstancedMesh;
  private geometry = creatureGeometry();
  private material = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.85 });
  private terrain: TerrainMesh | null = null;
  private prev: Float32Array = new Float32Array(0);
  private prevCount = 0;
  private prevIndex = new Map<number, number>();
  private cur: Float32Array = new Float32Array(0);
  private curCount = 0;
  private curTime = 0;
  private interval = 50;
  private dummy = new THREE.Object3D();
  private color = new THREE.Color();
  /** Interpolated world position of each drawn instance (x, y, z), for selection. */
  private positions = new Float32Array(0);
  private ids = new Float32Array(0);
  private marker: THREE.Mesh;
  selectedId = -1;
  /** 'genes' = each creature's own colour; 'species' = one distinct colour per species. */
  colorMode: 'genes' | 'species' = 'genes';

  constructor() {
    this.mesh = this.makeMesh(1024);
    this.group.add(this.mesh);
    this.marker = new THREE.Mesh(
      new THREE.TorusGeometry(0.9, 0.08, 4, 16).rotateX(Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xffe14d }),
    );
    this.marker.visible = false;
    this.group.add(this.marker);
  }

  private makeMesh(capacity: number): THREE.InstancedMesh {
    const m = new THREE.InstancedMesh(this.geometry, this.material, capacity);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.setColorAt(0, new THREE.Color(1, 1, 1));
    m.instanceColor!.setUsage(THREE.DynamicDrawUsage);
    m.count = 0;
    m.frustumCulled = false;
    return m;
  }

  setTerrain(t: TerrainMesh): void {
    this.terrain = t;
    this.prevCount = 0;
    this.curCount = 0;
    this.selectedId = -1;
  }

  /** New snapshot from the simulation. */
  update(buf: Float32Array, count: number): void {
    const now = performance.now();
    if (this.curCount > 0) this.interval = Math.min(200, Math.max(10, now - this.curTime));
    this.prev = this.cur;
    this.prevCount = this.curCount;
    this.prevIndex.clear();
    for (let i = 0; i < this.prevCount; i++) this.prevIndex.set(this.prev[i * RENDER_STRIDE], i);
    this.cur = buf;
    this.curCount = count;
    this.curTime = now;
    if (count > this.mesh.instanceMatrix.count) {
      this.group.remove(this.mesh);
      this.mesh.dispose();
      this.mesh = this.makeMesh(Math.max(count * 1.5, this.mesh.instanceMatrix.count * 2) | 0);
      this.group.add(this.mesh);
    }
  }

  /** Draw at the current moment (call every frame). `time` in seconds. */
  frame(time: number): void {
    const t = this.terrain;
    if (!t) return;
    const n = this.curCount;
    const alpha = Math.min(1, (performance.now() - this.curTime) / this.interval);
    if (this.positions.length < n * 3) {
      this.positions = new Float32Array(n * 3 * 2);
      this.ids = new Float32Array(n * 2);
    }
    const d = this.dummy;
    const S = RENDER_STRIDE;
    let markerSet = false;
    for (let i = 0; i < n; i++) {
      const o = i * S;
      const id = this.cur[o];
      let x = this.cur[o + 1];
      let z = this.cur[o + 2];
      let heading = this.cur[o + 3];
      const pi = this.prevIndex.get(id);
      if (pi !== undefined) {
        const po = pi * S;
        x = this.prev[po + 1] + (x - this.prev[po + 1]) * alpha;
        z = this.prev[po + 2] + (z - this.prev[po + 2]) * alpha;
        let dh = heading - this.prev[po + 3];
        if (dh > Math.PI) dh -= Math.PI * 2;
        if (dh < -Math.PI) dh += Math.PI * 2;
        heading = this.prev[po + 3] + dh * alpha;
      }
      const mass = this.cur[o + 4];
      const speed = this.cur[o + 5];
      const flags = this.cur[o + 7];
      const moving = (flags & 8) !== 0;
      const swim = (flags >> 4) / 15;
      // drawn ~1.3x life size so herds are visible from a distance
      const scale = 1.15 * Math.cbrt(Math.max(0.03, mass));
      const ground = t.heightAt(x, z);
      let y: number;
      if (ground < WATER_LEVEL) y = WATER_LEVEL - (0.35 + 0.3 * swim) * scale; // wading or swimming
      else y = ground;
      if (moving) y += Math.abs(Math.sin(time * 9 + id)) * 0.08 * scale;
      d.position.set(x, y, z);
      d.rotation.set(0, -heading, 0);
      d.scale.set(scale * (0.8 + 0.2 * speed), scale, scale);
      d.updateMatrix();
      this.mesh.setMatrixAt(i, d.matrix);
      const packed = this.colorMode === 'species' ? speciesColor(this.cur[o + 8]) : this.cur[o + 6];
      this.color.setHex(packed);
      this.mesh.setColorAt(i, this.color);
      this.positions[i * 3] = x;
      this.positions[i * 3 + 1] = y;
      this.positions[i * 3 + 2] = z;
      this.ids[i] = id;
      if (id === this.selectedId) {
        this.marker.position.set(x, y + 0.05, z);
        this.marker.scale.setScalar(scale * 1.2);
        markerSet = true;
      }
    }
    this.marker.visible = markerSet;
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  /** Id of the creature under the ray, or -1. */
  pick(ray: THREE.Raycaster): number {
    if (this.mesh.count === 0) return -1;
    this.mesh.computeBoundingSphere();
    const hits = ray.intersectObject(this.mesh, false);
    for (const h of hits) if (h.instanceId !== undefined && h.instanceId < this.mesh.count) return this.ids[h.instanceId];
    return -1;
  }

  /** Current interpolated position of a creature by id, or null. */
  positionOf(id: number): THREE.Vector3 | null {
    for (let i = 0; i < this.curCount; i++) if (this.ids[i] === id) return new THREE.Vector3(this.positions[i * 3], this.positions[i * 3 + 1], this.positions[i * 3 + 2]);
    return null;
  }

  count(): number {
    return this.curCount;
  }
}
