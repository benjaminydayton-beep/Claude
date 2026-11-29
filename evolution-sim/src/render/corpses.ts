import * as THREE from 'three';
import { WATER_LEVEL, type TerrainMesh } from './terrain';

/** Carcasses on the ground: one instanced draw call; size follows the energy left in them. */
export class CorpseLayer {
  readonly mesh: THREE.InstancedMesh;
  private terrain: TerrainMesh | null = null;
  private dummy = new THREE.Object3D();
  private capacity = 4096;

  constructor() {
    const g = new THREE.IcosahedronGeometry(0.5, 0).scale(1.3, 0.35, 0.8).translate(0, 0.12, 0);
    const m = new THREE.MeshStandardMaterial({ color: 0x6e5444, flatShading: true, roughness: 1 });
    this.mesh = new THREE.InstancedMesh(g, m, this.capacity);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
  }

  setTerrain(t: TerrainMesh): void {
    this.terrain = t;
    this.mesh.count = 0;
  }

  update(buf: Float32Array): void {
    const t = this.terrain;
    if (!t) return;
    const n = Math.min(this.capacity, buf.length / 3);
    const d = this.dummy;
    for (let i = 0; i < n; i++) {
      const x = buf[i * 3];
      const z = buf[i * 3 + 1];
      const e = buf[i * 3 + 2];
      d.position.set(x, Math.max(WATER_LEVEL - 0.2, t.heightAt(x, z)), z);
      d.rotation.set(0, (x * 12.9898 + z * 78.233) % (Math.PI * 2), 0);
      d.scale.setScalar(Math.max(0.15, Math.cbrt(e / 100)));
      d.updateMatrix();
      this.mesh.setMatrixAt(i, d.matrix);
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
