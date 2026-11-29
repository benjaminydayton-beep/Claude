import * as THREE from 'three';
import { WATER_LEVEL } from './terrain';

/** A translucent, gently rippling low-poly water surface covering the whole map at sea level. */
export class WaterMesh {
  readonly mesh: THREE.Mesh;
  private base: Float32Array;
  private geometry: THREE.BufferGeometry;
  private frame = 0;

  constructor(extent: number) {
    const margin = extent * 0.6;
    const plane = new THREE.PlaneGeometry(extent + margin * 2, extent + margin * 2, 72, 72);
    plane.rotateX(-Math.PI / 2);
    plane.translate(extent / 2, WATER_LEVEL, extent / 2);
    this.geometry = plane.toNonIndexed();
    plane.dispose();
    this.base = (this.geometry.getAttribute('position').array as Float32Array).slice();
    const material = new THREE.MeshStandardMaterial({
      color: 0x2f7fa0,
      transparent: true,
      opacity: 0.72,
      roughness: 0.35,
      metalness: 0.05,
      flatShading: true,
    });
    this.mesh = new THREE.Mesh(this.geometry, material);
    this.mesh.renderOrder = 1;
  }

  /** Animate small waves. `time` in seconds. Updated every other frame to save CPU. */
  update(time: number): void {
    this.frame++;
    if (this.frame % 2) return;
    const pos = this.geometry.getAttribute('position') as THREE.BufferAttribute;
    const arr = pos.array as Float32Array;
    for (let i = 0; i < arr.length; i += 3) {
      const x = this.base[i];
      const z = this.base[i + 2];
      arr[i + 1] = WATER_LEVEL + 0.18 * Math.sin(x * 0.21 + time * 0.9) * Math.cos(z * 0.17 + time * 0.7);
    }
    pos.needsUpdate = true;
    this.geometry.computeVertexNormals();
  }

  setNightTint(daylight: number): void {
    (this.mesh.material as THREE.MeshStandardMaterial).color.setRGB(0.12 + 0.07 * daylight, 0.3 + 0.2 * daylight, 0.42 + 0.21 * daylight);
  }
}
