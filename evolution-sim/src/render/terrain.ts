import * as THREE from 'three';
import { cellColor, hash01, type CellFields, type OverlayMode } from './colors';

/** Vertical scale: metres of height per unit of elevation (land / under water). */
export const LAND_SCALE = 40;
export const SEA_SCALE = 14;
export const WATER_LEVEL = -0.35;

export function heightOf(e: number): number {
  return e > 0 ? e * LAND_SCALE : e * SEA_SCALE;
}

/**
 * Low-poly terrain: one vertex per cell centre, two flat-shaded triangles per quad.
 * Each triangle takes the average colour of its three cells, so biome borders blend.
 */
export class TerrainMesh {
  readonly mesh: THREE.Mesh;
  readonly size: number;
  readonly cellSize: number;
  readonly heights: Float32Array;
  private elevation: Float32Array;
  private colors: Float32Array;
  private positions: Float32Array;
  private geometry: THREE.BufferGeometry;
  /** For each triangle vertex, the cell index it sits on. */
  private vertCell: Uint32Array;
  private jitter: Float32Array;

  constructor(size: number, cellSize: number, elevation: Float32Array) {
    this.size = size;
    this.cellSize = cellSize;
    this.elevation = elevation;
    this.heights = new Float32Array(size * size);
    for (let c = 0; c < size * size; c++) this.heights[c] = heightOf(elevation[c]);

    const quads = (size - 1) * (size - 1);
    const vcount = quads * 6;
    const positions = new Float32Array(vcount * 3);
    this.positions = positions;
    this.colors = new Float32Array(vcount * 3);
    this.vertCell = new Uint32Array(vcount);
    this.jitter = new Float32Array(quads * 2);
    let v = 0;
    const put = (cx: number, cy: number): void => {
      const c = cy * size + cx;
      positions[v * 3] = (cx + 0.5) * cellSize;
      positions[v * 3 + 1] = this.heights[c];
      positions[v * 3 + 2] = (cy + 0.5) * cellSize;
      this.vertCell[v] = c;
      v++;
    };
    let tri = 0;
    for (let y = 0; y < size - 1; y++) {
      for (let x = 0; x < size - 1; x++) {
        // alternate the diagonal for a less regular, more "hand-made" low-poly look
        if ((x + y) % 2 === 0) {
          put(x, y); put(x, y + 1); put(x + 1, y);
          put(x + 1, y); put(x, y + 1); put(x + 1, y + 1);
        } else {
          put(x, y); put(x, y + 1); put(x + 1, y + 1);
          put(x, y); put(x + 1, y + 1); put(x + 1, y);
        }
        this.jitter[tri] = 0.94 + 0.12 * hash01(tri * 2 + 1);
        this.jitter[tri + 1] = 0.94 + 0.12 * hash01(tri * 2 + 2);
        tri += 2;
      }
    }
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.geometry.setAttribute('color', new THREE.BufferAttribute(this.colors, 3));
    this.geometry.computeVertexNormals();
    const material = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.95, metalness: 0 });
    this.mesh = new THREE.Mesh(this.geometry, material);
    this.mesh.receiveShadow = true;
  }

  /** The player reshaped the land: move every vertex to its new height. */
  setElevation(elevation: Float32Array): void {
    this.elevation.set(elevation);
    for (let c = 0; c < this.size * this.size; c++) this.heights[c] = heightOf(elevation[c]);
    for (let v = 0; v < this.vertCell.length; v++) this.positions[v * 3 + 1] = this.heights[this.vertCell[v]];
    (this.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    this.geometry.computeVertexNormals();
    this.geometry.computeBoundingSphere();
  }

  updateColors(mode: OverlayMode, fields: CellFields): void {
    const cellCol = new Float32Array(this.size * this.size * 3);
    const col = new THREE.Color();
    for (let c = 0; c < this.size * this.size; c++) {
      cellColor(mode, c, this.elevation[c], fields, col);
      cellCol[c * 3] = col.r;
      cellCol[c * 3 + 1] = col.g;
      cellCol[c * 3 + 2] = col.b;
    }
    const n = this.vertCell.length / 3;
    for (let t = 0; t < n; t++) {
      const a = this.vertCell[t * 3] * 3;
      const b = this.vertCell[t * 3 + 1] * 3;
      const d = this.vertCell[t * 3 + 2] * 3;
      const j = mode === 'natural' ? this.jitter[t] : 1;
      const r = ((cellCol[a] + cellCol[b] + cellCol[d]) / 3) * j;
      const g = ((cellCol[a + 1] + cellCol[b + 1] + cellCol[d + 1]) / 3) * j;
      const bl = ((cellCol[a + 2] + cellCol[b + 2] + cellCol[d + 2]) / 3) * j;
      for (let k = 0; k < 3; k++) {
        const o = (t * 3 + k) * 3;
        this.colors[o] = r;
        this.colors[o + 1] = g;
        this.colors[o + 2] = bl;
      }
    }
    (this.geometry.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
  }

  /** Terrain surface height at world position (x, z) in metres (bilinear on cell centres). */
  heightAt(x: number, z: number): number {
    const s = this.size;
    const gx = Math.min(s - 1.001, Math.max(0, x / this.cellSize - 0.5));
    const gz = Math.min(s - 1.001, Math.max(0, z / this.cellSize - 0.5));
    const x0 = Math.floor(gx);
    const z0 = Math.floor(gz);
    const fx = gx - x0;
    const fz = gz - z0;
    const h = this.heights;
    const i = z0 * s + x0;
    const top = h[i] * (1 - fx) + h[i + 1] * fx;
    const bottom = h[i + s] * (1 - fx) + h[i + s + 1] * fx;
    return top * (1 - fz) + bottom * fz;
  }
}
