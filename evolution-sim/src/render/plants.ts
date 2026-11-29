import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BIOMES, B } from '../sim/world/biomes';
import { hash01 } from './colors';
import type { TerrainMesh } from './terrain';

/**
 * Instanced low-poly plant props. Each biome has a prop style and density. A prop's size
 * follows the plant biomass in its cell, so grazed or winter-bare ground visibly thins out.
 * One draw call per prop style.
 */
type PropKind = 'conifer' | 'broadleaf' | 'jungle' | 'grass' | 'cactus' | 'reeds' | 'shrub' | 'rock';

const BIOME_PROPS: Partial<Record<number, { kind: PropKind; density: number; scale: number }>> = {
  [B.TUNDRA]: { kind: 'shrub', density: 0.12, scale: 0.7 },
  [B.BOREAL]: { kind: 'conifer', density: 0.55, scale: 1.0 },
  [B.TEMPERATE]: { kind: 'broadleaf', density: 0.45, scale: 1.0 },
  [B.GRASSLAND]: { kind: 'grass', density: 0.5, scale: 1.0 },
  [B.DESERT]: { kind: 'cactus', density: 0.05, scale: 1.0 },
  [B.RAINFOREST]: { kind: 'jungle', density: 0.75, scale: 1.25 },
  [B.WETLAND]: { kind: 'reeds', density: 0.8, scale: 1.0 },
  [B.MOUNTAIN]: { kind: 'rock', density: 0.18, scale: 1.0 },
};

function coloured(g: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const ng = g.index ? g.toNonIndexed() : g;
  const n = ng.getAttribute('position').count;
  const c = new THREE.Color(hex);
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  ng.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  ng.deleteAttribute('uv');
  return ng;
}

function makePropGeometry(kind: PropKind): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const trunk = (h: number, r: number): THREE.BufferGeometry => coloured(new THREE.CylinderGeometry(r * 0.7, r, h, 5).translate(0, h / 2, 0), 0x6b4a2f);
  switch (kind) {
    case 'conifer':
      parts.push(trunk(0.8, 0.18));
      parts.push(coloured(new THREE.ConeGeometry(1.1, 1.8, 6).translate(0, 1.6, 0), 0x2f5a3a));
      parts.push(coloured(new THREE.ConeGeometry(0.8, 1.4, 6).translate(0, 2.5, 0), 0x376a43));
      break;
    case 'broadleaf':
      parts.push(trunk(1.2, 0.2));
      parts.push(coloured(new THREE.IcosahedronGeometry(1.15, 0).translate(0, 2.0, 0), 0x5d9a3e));
      break;
    case 'jungle':
      parts.push(trunk(2.2, 0.22));
      parts.push(coloured(new THREE.IcosahedronGeometry(1.4, 0).scale(1.2, 0.7, 1.2).translate(0, 2.8, 0), 0x23703a));
      parts.push(coloured(new THREE.IcosahedronGeometry(0.8, 0).translate(0.6, 2.1, 0.3), 0x2d8040));
      break;
    case 'grass':
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2;
        parts.push(coloured(new THREE.ConeGeometry(0.16, 0.9, 3).translate(Math.cos(a) * 0.25, 0.45, Math.sin(a) * 0.25), i % 2 ? 0xb8c25e : 0x9fb04c));
      }
      break;
    case 'cactus':
      parts.push(coloured(new THREE.CylinderGeometry(0.28, 0.32, 1.8, 6).translate(0, 0.9, 0), 0x5f8f4a));
      parts.push(coloured(new THREE.CylinderGeometry(0.16, 0.18, 0.7, 5).translate(0.42, 1.1, 0), 0x5f8f4a));
      parts.push(coloured(new THREE.CylinderGeometry(0.14, 0.16, 0.55, 5).translate(-0.38, 0.85, 0), 0x6a9a52));
      break;
    case 'reeds':
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + 0.4;
        const h = 1.6 + 0.4 * (i % 3);
        parts.push(coloured(new THREE.CylinderGeometry(0.05, 0.09, h, 3).translate(Math.cos(a) * 0.35, h / 2, Math.sin(a) * 0.35), i % 2 ? 0xa3a858 : 0x6f8a4a));
      }
      // a reed head on the tallest stems
      parts.push(coloured(new THREE.CylinderGeometry(0.11, 0.11, 0.35, 4).translate(0.35, 1.9, 0), 0x6b4a2f));
      // a small pool of standing water
      parts.push(coloured(new THREE.CircleGeometry(0.9, 6).rotateX(-Math.PI / 2).translate(-0.3, 0.06, 0.4), 0x4f8a98));
      break;
    case 'shrub':
      parts.push(coloured(new THREE.IcosahedronGeometry(0.5, 0).scale(1, 0.6, 1).translate(0, 0.25, 0), 0x7d8f6a));
      break;
    case 'rock':
      parts.push(coloured(new THREE.DodecahedronGeometry(0.8, 0).scale(1, 0.65, 0.9).translate(0, 0.25, 0), 0x8a8580));
      break;
  }
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  merged.computeVertexNormals();
  return merged;
}

interface Slot {
  cell: number;
  x: number;
  z: number;
  y: number;
  rot: number;
  scale: number;
  /** Below this plant fraction the prop is hidden. */
  threshold: number;
}

export class PlantProps {
  readonly group = new THREE.Group();
  private meshes = new Map<PropKind, { mesh: THREE.InstancedMesh; slots: Slot[] }>();
  private geometries = new Map<PropKind, THREE.BufferGeometry>();
  private material = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.9 });
  private terrain: TerrainMesh;
  private dummy = new THREE.Object3D();

  constructor(terrain: TerrainMesh) {
    this.terrain = terrain;
  }

  /** Rebuild prop placement from the biome map (call when biomes change). */
  rebuild(biome: Uint8Array): void {
    for (const { mesh } of this.meshes.values()) {
      this.group.remove(mesh);
      mesh.dispose();
    }
    this.meshes.clear();
    const t = this.terrain;
    const bySlot = new Map<PropKind, Slot[]>();
    for (let c = 0; c < biome.length; c++) {
      const prop = BIOME_PROPS[biome[c]];
      if (!prop) continue;
      if (hash01(c * 7 + 3) > prop.density) continue;
      const cx = c % t.size;
      const cy = Math.floor(c / t.size);
      const x = (cx + 0.2 + 0.6 * hash01(c * 7 + 4)) * t.cellSize;
      const z = (cy + 0.2 + 0.6 * hash01(c * 7 + 5)) * t.cellSize;
      const slot: Slot = {
        cell: c, x, z, y: t.heightAt(x, z) - 0.05,
        rot: hash01(c * 7 + 6) * Math.PI * 2,
        scale: prop.scale * (0.7 + 0.6 * hash01(c * 7 + 7)),
        threshold: 0.05 + 0.4 * hash01(c * 7 + 8),
      };
      let list = bySlot.get(prop.kind);
      if (!list) bySlot.set(prop.kind, (list = []));
      list.push(slot);
    }
    const col = new THREE.Color();
    for (const [kind, slots] of bySlot) {
      let geo = this.geometries.get(kind);
      if (!geo) this.geometries.set(kind, (geo = makePropGeometry(kind)));
      const mesh = new THREE.InstancedMesh(geo, this.material, slots.length);
      mesh.castShadow = false;
      for (let i = 0; i < slots.length; i++) {
        const j = hash01(slots[i].cell * 13 + 1);
        mesh.setColorAt(i, col.setRGB(0.85 + 0.3 * j, 0.88 + 0.24 * j, 0.85 + 0.2 * (1 - j)));
      }
      this.group.add(mesh);
      this.meshes.set(kind, { mesh, slots });
    }
  }

  /** Size each prop by its cell's plant biomass (fraction of the biome's capacity). */
  updateBiomass(plant: Float32Array, biome: Uint8Array): void {
    const d = this.dummy;
    for (const { mesh, slots } of this.meshes.values()) {
      for (let i = 0; i < slots.length; i++) {
        const s = slots[i];
        const cap = BIOMES[biome[s.cell]].capacity;
        const frac = cap > 0 ? Math.min(1, plant[s.cell] / cap) : 0;
        const isRock = biome[s.cell] === B.MOUNTAIN;
        const visible = isRock || frac >= s.threshold;
        const k = isRock ? s.scale : visible ? s.scale * (0.45 + 0.55 * frac) : 0;
        d.position.set(s.x, s.y, s.z);
        d.rotation.set(0, s.rot, 0);
        d.scale.setScalar(Math.max(k, 1e-4));
        d.updateMatrix();
        mesh.setMatrixAt(i, d.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
    }
  }

  instanceCount(): number {
    let n = 0;
    for (const { mesh } of this.meshes.values()) n += mesh.count;
    return n;
  }
}
