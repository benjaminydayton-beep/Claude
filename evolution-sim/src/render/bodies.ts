import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RENDER_STRIDE, RB } from '../sim/protocol';
import { WATER_LEVEL, type TerrainMesh } from './terrain';
import { speciesColor } from './colors';

/**
 * Procedural low-poly creature bodies, built from each creature's genes.
 *
 * Every body part is one InstancedMesh (one draw call for that part across all creatures):
 * body, head (with eyes and ears), snout, teeth, legs, tail, tail fluke, back fin, spikes, fur tufts,
 * plus a single-blob mesh for distant creatures (level of detail). Part sizes and placement are
 * smooth functions of the genes, so related creatures look related and differences appear gradually:
 *   speed      → longer legs, longer slimmer body
 *   swimming   → shorter legs, back fin, tail fluke, lower slung body
 *   armour     → spikes along the back
 *   insulation → fur tufts, stockier body
 *   diet       → longer, pointier snout; teeth on meat-eaters
 *   senses     → bigger head and eyes
 *   colour     → body colour (genes, or one colour per species)
 */

/** Gene-derived proportions of one creature (in body units; the whole creature is then scaled). */
export interface BodyPlan {
  scale: number;
  bodyL: number;
  bodyW: number;
  bodyH: number;
  bodyY: number;
  legLen: number;
  head: number;
  snout: number;
  teeth: number;
  tailLen: number;
  fin: number;
  spike: number;
  fur: number;
}

/** Visual traits, normalised to 0..1 where useful. */
export interface VisualGenes {
  mass: number;
  adultMass: number;
  speed: number;
  diet: number;
  defense: number;
  insulation: number;
  sensory: number;
  swimming: number;
}

export function bodyPlan(g: VisualGenes, out: BodyPlan): BodyPlan {
  const sp = Math.min(1, Math.max(0, (g.speed - 0.3) / 2.2));
  const se = Math.min(1, Math.max(0, (g.sensory - 2) / 18));
  const sw = g.swimming;
  const ins = g.insulation;
  // juveniles: smaller, with relatively larger heads
  const youth = Math.min(1, Math.max(0, 1 - g.mass / Math.max(0.05, g.adultMass)));
  out.scale = 1.15 * Math.cbrt(Math.max(0.03, g.mass));
  out.legLen = (0.3 + 0.45 * sp) * (1 - 0.65 * sw);
  out.bodyL = 0.95 + 0.4 * sp + 0.3 * sw;
  out.bodyW = 0.72 - 0.14 * sp + 0.22 * ins;
  out.bodyH = 0.66 + 0.12 * ins - 0.12 * sw;
  out.bodyY = out.legLen + out.bodyH * 0.42;
  out.head = (0.4 + 0.22 * se) * (1 + 0.35 * youth);
  out.snout = 0.12 + 0.6 * g.diet;
  out.teeth = g.diet > 0.4 ? 0.3 + 0.7 * ((g.diet - 0.4) / 0.6) : 0;
  out.tailLen = 0.3 + 0.25 * (1 - sw);
  out.fin = sw > 0.25 ? (sw - 0.25) / 0.75 : 0;
  // the founders' 0.2 armour shows no spikes; spikes grow as armour evolves beyond that
  out.spike = g.defense > 0.28 ? (g.defense - 0.28) / 0.72 : 0;
  out.fur = ins > 0.25 ? (ins - 0.25) / 0.75 : 0;
  return out;
}

// ---------------------------------------------------------------------------------------------
// Part geometry. Each part is built around its attachment point and painted with a grey "shade"
// that multiplies the per-instance colour (so legs come out darker than the body, eyes black, etc.).

function painted(g: THREE.BufferGeometry, shade: number | [number, number, number]): THREE.BufferGeometry {
  const ng = g.index ? g.toNonIndexed() : g;
  const n = ng.getAttribute('position').count;
  const [r, gg, b] = typeof shade === 'number' ? [shade, shade, shade] : shade;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    col[i * 3] = r;
    col[i * 3 + 1] = gg;
    col[i * 3 + 2] = b;
  }
  ng.setAttribute('color', new THREE.BufferAttribute(col, 3));
  ng.deleteAttribute('uv');
  ng.deleteAttribute('normal');
  return ng;
}

function merged(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const g = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  g.computeVertexNormals();
  return g;
}

/** Unit body: an ellipsoid of length 1, width 1, height 1 centred on the origin. */
function bodyGeometry(): THREE.BufferGeometry {
  return merged([painted(new THREE.IcosahedronGeometry(0.5, 1), 1)]);
}

/** Unit head (diameter 1) with eyes and ears, attachment point = head centre, facing +x. */
function headGeometry(): THREE.BufferGeometry {
  return merged([
    painted(new THREE.IcosahedronGeometry(0.5, 0), 1),
    painted(new THREE.IcosahedronGeometry(0.11, 0).translate(0.36, 0.14, 0.2), 0.06),
    painted(new THREE.IcosahedronGeometry(0.11, 0).translate(0.36, 0.14, -0.2), 0.06),
    painted(new THREE.ConeGeometry(0.12, 0.32, 3).translate(-0.05, 0.55, 0.2), 0.8),
    painted(new THREE.ConeGeometry(0.12, 0.32, 3).translate(-0.05, 0.55, -0.2), 0.8),
  ]);
}

/** Unit snout: a 4-sided cone of length 1 pointing +x from the origin. */
function snoutGeometry(): THREE.BufferGeometry {
  return merged([painted(new THREE.ConeGeometry(0.5, 1, 4).rotateZ(-Math.PI / 2).translate(0.5, 0, 0), 0.82)]);
}

/** Two fangs pointing down, unit size. */
function teethGeometry(): THREE.BufferGeometry {
  return merged([
    painted(new THREE.ConeGeometry(0.18, 0.6, 3).rotateX(Math.PI).translate(0.2, -0.3, 0.22), [0.95, 0.93, 0.85]),
    painted(new THREE.ConeGeometry(0.18, 0.6, 3).rotateX(Math.PI).translate(0.2, -0.3, -0.22), [0.95, 0.93, 0.85]),
  ]);
}

/** Unit leg: length 1 hanging down from the origin (hip). */
function legGeometry(): THREE.BufferGeometry {
  return merged([
    painted(new THREE.CylinderGeometry(0.5, 0.38, 1, 5).translate(0, -0.5, 0), 0.62),
    painted(new THREE.CylinderGeometry(0.5, 0.5, 0.12, 5).translate(0.15, -0.97, 0), 0.4),
  ]);
}

/** Unit tail: cone of length 1 pointing −x from the origin (base). */
function tailGeometry(): THREE.BufferGeometry {
  return merged([painted(new THREE.ConeGeometry(0.5, 1, 4).rotateZ(Math.PI / 2).translate(-0.5, 0, 0), 0.85)]);
}

/** Tail fluke: a flat horizontal fan at the origin, unit span. */
function flukeGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.lineTo(-0.5, 0.5);
  shape.lineTo(-0.35, 0);
  shape.lineTo(-0.5, -0.5);
  shape.lineTo(0, 0);
  return merged([painted(new THREE.ExtrudeGeometry(shape, { depth: 0.06, bevelEnabled: false }).rotateX(Math.PI / 2), 0.75)]);
}

/** Back fin: a triangle standing up from the origin, unit height. */
function finGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.5, 0);
  shape.lineTo(0.25, 0);
  shape.lineTo(-0.35, 1);
  shape.lineTo(-0.5, 0);
  return merged([painted(new THREE.ExtrudeGeometry(shape, { depth: 0.08, bevelEnabled: false }).translate(0, 0, -0.04), 0.75)]);
}

/** Spike: a 4-sided cone of height 1 standing on the origin. */
function spikeGeometry(): THREE.BufferGeometry {
  return merged([painted(new THREE.ConeGeometry(0.5, 1, 4).translate(0, 0.5, 0), [0.92, 0.88, 0.78])]);
}

/** Fur tuft: a fluffy clump of three rounded lumps on the origin, unit size. */
function tuftGeometry(): THREE.BufferGeometry {
  return merged([
    painted(new THREE.IcosahedronGeometry(0.42, 0).scale(1, 0.7, 1).translate(-0.18, 0.2, 0.05), 1.2),
    painted(new THREE.IcosahedronGeometry(0.46, 0).scale(1, 0.75, 1).translate(0.12, 0.28, -0.08), 1.3),
    painted(new THREE.IcosahedronGeometry(0.36, 0).scale(1, 0.7, 1).translate(0.02, 0.18, 0.25), 1.15),
  ]);
}

/** Distant creatures: one blob with a head bump. */
function blobGeometry(): THREE.BufferGeometry {
  return merged([
    painted(new THREE.IcosahedronGeometry(0.5, 0).scale(1.3, 0.8, 0.85).translate(0, 0.7, 0), 1),
    painted(new THREE.IcosahedronGeometry(0.28, 0).translate(0.68, 0.95, 0), 1),
  ]);
}

// ---------------------------------------------------------------------------------------------

/** One instanced mesh for one body part, with `perCreature` instances per creature. */
class Part {
  mesh: THREE.InstancedMesh;
  readonly perCreature: number;
  count = 0;

  constructor(geometry: THREE.BufferGeometry, material: THREE.Material, perCreature: number, capacity: number) {
    this.perCreature = perCreature;
    this.mesh = Part.make(geometry, material, capacity * perCreature);
  }

  static make(geometry: THREE.BufferGeometry, material: THREE.Material, n: number): THREE.InstancedMesh {
    const m = new THREE.InstancedMesh(geometry, material, Math.max(1, n));
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.setColorAt(0, new THREE.Color(1, 1, 1));
    m.instanceColor!.setUsage(THREE.DynamicDrawUsage);
    m.count = 0;
    m.frustumCulled = false;
    return m;
  }

  ensure(creatures: number, group: THREE.Group): void {
    const need = creatures * this.perCreature;
    if (need <= this.mesh.instanceMatrix.count) return;
    group.remove(this.mesh);
    const next = Part.make(this.mesh.geometry, this.mesh.material as THREE.Material, Math.ceil(need * 1.5));
    this.mesh.dispose();
    this.mesh = next;
    group.add(next);
  }
}

const tmpM = new THREE.Matrix4();
const tmpQ = new THREE.Quaternion();
const tmpQ2 = new THREE.Quaternion();
const tmpP = new THREE.Vector3();
const tmpS = new THREE.Vector3();
const tmpV = new THREE.Vector3();
const tmpC = new THREE.Color();
const tmpC2 = new THREE.Color();
const AXIS_Y = new THREE.Vector3(0, 1, 0);
const AXIS_Z = new THREE.Vector3(0, 0, 1);
const AXIS_X = new THREE.Vector3(1, 0, 0);
const BONE = new THREE.Color(0.9, 0.85, 0.75);

/** Beyond this distance from the camera (metres) creatures are drawn as a single blob. */
export const LOD_DISTANCE = 75;

/**
 * Draws all creatures. Positions are interpolated between the two most recent snapshots from the
 * simulation, so movement looks smooth even though the simulation updates at its own rate.
 */
const SICK = new THREE.Color(0xb5c934);

export class CreatureBodies {
  readonly group = new THREE.Group();
  private material = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.85 });
  private parts: Record<string, Part>;
  private blob: Part;
  private terrain: TerrainMesh | null = null;
  private prev: Float32Array = new Float32Array(0);
  private prevCount = 0;
  private prevIndex = new Map<number, number>();
  private cur: Float32Array = new Float32Array(0);
  private curCount = 0;
  private curTime = 0;
  private interval = 50;
  private plan: BodyPlan = { scale: 1, bodyL: 1, bodyW: 1, bodyH: 1, bodyY: 1, legLen: 1, head: 1, snout: 1, teeth: 0, tailLen: 1, fin: 0, spike: 0, fur: 0 };
  private genes: VisualGenes = { mass: 1, adultMass: 1, speed: 1, diet: 0, defense: 0, insulation: 0, sensory: 8, swimming: 0 };
  /** Interpolated world position per drawn creature and its id, for selection and following. */
  private positions = new Float32Array(0);
  private ids = new Float32Array(0);
  /** Which creature (row in the snapshot) each near/far instance belongs to, for picking. */
  private nearRows = new Int32Array(0);
  private farRows = new Int32Array(0);
  private marker: THREE.Mesh;
  selectedId = -1;
  colorMode: 'genes' | 'species' = 'genes';
  /** Pinned species (0 = none): every other species is drawn dimmed. */
  pinnedSpecies = 0;

  constructor(capacity = 1024) {
    const m = this.material;
    this.parts = {
      body: new Part(bodyGeometry(), m, 1, capacity),
      head: new Part(headGeometry(), m, 1, capacity),
      snout: new Part(snoutGeometry(), m, 1, capacity),
      teeth: new Part(teethGeometry(), m, 1, capacity),
      legs: new Part(legGeometry(), m, 4, capacity),
      tail: new Part(tailGeometry(), m, 1, capacity),
      fluke: new Part(flukeGeometry(), m, 1, capacity),
      fin: new Part(finGeometry(), m, 1, capacity),
      spikes: new Part(spikeGeometry(), m, 5, capacity),
      tufts: new Part(tuftGeometry(), m, 4, capacity),
    };
    this.blob = new Part(blobGeometry(), m, 1, capacity);
    for (const p of Object.values(this.parts)) this.group.add(p.mesh);
    this.group.add(this.blob.mesh);
    this.marker = new THREE.Mesh(new THREE.TorusGeometry(0.9, 0.08, 4, 16).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffe14d }));
    this.marker.visible = false;
    this.group.add(this.marker);
  }

  setTerrain(t: TerrainMesh | null): void {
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
    for (const p of Object.values(this.parts)) p.ensure(count, this.group);
    this.blob.ensure(count, this.group);
  }

  /** Write one part instance: creature at (p, yaw, scale s); part at local offset o, rotations, size. */
  private put(part: Part, colour: THREE.Color, px: number, py: number, pz: number, yaw: number, s: number,
    ox: number, oy: number, oz: number, rotZ: number, rotX: number, sx: number, sy: number, sz: number): void {
    tmpQ.setFromAxisAngle(AXIS_Y, yaw);
    tmpV.set(ox * s, oy * s, oz * s).applyQuaternion(tmpQ);
    tmpP.set(px + tmpV.x, py + tmpV.y, pz + tmpV.z);
    if (rotZ !== 0) tmpQ.multiply(tmpQ2.setFromAxisAngle(AXIS_Z, rotZ));
    if (rotX !== 0) tmpQ.multiply(tmpQ2.setFromAxisAngle(AXIS_X, rotX));
    tmpS.set(Math.max(1e-4, sx * s), Math.max(1e-4, sy * s), Math.max(1e-4, sz * s));
    tmpM.compose(tmpP, tmpQ, tmpS);
    const i = part.count++;
    part.mesh.setMatrixAt(i, tmpM);
    part.mesh.setColorAt(i, colour);
  }

  /** Draw at the current moment (call every frame). `time` in seconds. */
  frame(time: number, camera: THREE.Camera): void {
    const t = this.terrain;
    if (!t) return;
    const n = this.curCount;
    const alpha = Math.min(1, (performance.now() - this.curTime) / this.interval);
    if (this.positions.length < n * 3) {
      this.positions = new Float32Array(n * 6);
      this.ids = new Float32Array(n * 2);
      this.nearRows = new Int32Array(n * 2);
      this.farRows = new Int32Array(n * 2);
    }
    for (const p of Object.values(this.parts)) p.count = 0;
    this.blob.count = 0;
    const S = RENDER_STRIDE;
    const cam = camera.position;
    const lod2 = LOD_DISTANCE * LOD_DISTANCE;
    let markerSet = false;
    const P = this.parts;
    const g = this.genes;
    for (let i = 0; i < n; i++) {
      const o = i * S;
      const id = this.cur[o + RB.id];
      let x = this.cur[o + RB.x];
      let z = this.cur[o + RB.y];
      let heading = this.cur[o + RB.heading];
      const pi = this.prevIndex.get(id);
      if (pi !== undefined) {
        const po = pi * S;
        x = this.prev[po + RB.x] + (x - this.prev[po + RB.x]) * alpha;
        z = this.prev[po + RB.y] + (z - this.prev[po + RB.y]) * alpha;
        let dh = heading - this.prev[po + RB.heading];
        if (dh > Math.PI) dh -= Math.PI * 2;
        if (dh < -Math.PI) dh += Math.PI * 2;
        heading = this.prev[po + RB.heading] + dh * alpha;
      }
      g.mass = this.cur[o + RB.mass];
      g.adultMass = this.cur[o + RB.adultMass];
      g.speed = this.cur[o + RB.speed];
      g.diet = this.cur[o + RB.diet];
      g.defense = this.cur[o + RB.defense];
      g.insulation = this.cur[o + RB.insulation];
      g.sensory = this.cur[o + RB.sensory];
      g.swimming = this.cur[o + RB.swimming];
      const b = bodyPlan(g, this.plan);
      const s = b.scale;
      const moving = (this.cur[o + RB.flags] & 8) !== 0;
      const ground = t.heightAt(x, z);
      const inWater = ground < WATER_LEVEL;
      // swimmers float with the body at the surface; waders stand in the shallows
      let y = inWater ? WATER_LEVEL - (b.bodyY - 0.15 + 0.35 * g.swimming) * s : ground;
      const phase = time * (6 + 4 * Math.min(2, g.speed)) + id * 1.7;
      if (moving && !inWater) y += Math.abs(Math.sin(phase)) * 0.06 * s;
      const yaw = -heading;
      const sp = this.cur[o + RB.species];
      tmpC.setHex(this.colorMode === 'species' ? speciesColor(sp) : this.cur[o + RB.color]);
      // plague: sick animals look sickly yellow-green
      if ((this.cur[o + RB.flags] & 16) !== 0) tmpC.lerp(SICK, 0.6);
      if (this.pinnedSpecies && sp !== this.pinnedSpecies) tmpC.multiplyScalar(0.28);
      this.positions[i * 3] = x;
      this.positions[i * 3 + 1] = y;
      this.positions[i * 3 + 2] = z;
      this.ids[i] = id;
      if (id === this.selectedId) {
        this.marker.position.set(x, Math.max(y, ground) + 0.05, z);
        this.marker.scale.setScalar(s * (0.8 + b.bodyL * 0.5));
        markerSet = true;
      }
      const dx = x - cam.x;
      const dy = y - cam.y;
      const dz = z - cam.z;
      if (dx * dx + dy * dy + dz * dz > lod2) {
        this.farRows[this.blob.count] = i;
        this.put(this.blob, tmpC, x, y, z, yaw, s, 0, 0, 0, 0, 0, b.bodyL * 0.85, 0.6 + b.bodyY * 0.6, b.bodyW * 1.1);
        continue;
      }
      this.nearRows[P.body.count] = i;
      const swing = moving ? Math.sin(phase) * 0.55 : 0;
      const wag = Math.sin(time * 3 + id) * (moving ? 0.35 : 0.12);
      // body
      this.put(P.body, tmpC, x, y, z, yaw, s, 0, b.bodyY, 0, 0, 0, b.bodyL, b.bodyH, b.bodyW);
      // head, snout, teeth
      const hx = b.bodyL * 0.5 + b.head * 0.32;
      const hy = b.bodyY + b.bodyH * 0.28;
      this.put(P.head, tmpC, x, y, z, yaw, s, hx, hy, 0, 0, 0, b.head, b.head, b.head * 0.9);
      tmpC2.copy(tmpC).multiplyScalar(0.85);
      this.put(P.snout, tmpC2, x, y, z, yaw, s, hx + b.head * 0.38, hy - b.head * 0.1, 0, -0.1 * g.diet, 0, b.snout, b.head * (0.42 - 0.12 * g.diet), b.head * (0.42 - 0.1 * g.diet));
      tmpC2.setRGB(1, 1, 1);
      const tsz = b.teeth * b.head * 0.7;
      this.put(P.teeth, tmpC2, x, y, z, yaw, s, hx + b.head * 0.38 + b.snout * 0.35, hy - b.head * 0.18, 0, 0, 0, tsz, tsz, tsz);
      // legs: front pair and back pair swing in opposite phase
      for (let k = 0; k < 4; k++) {
        const front = k < 2 ? 1 : -1;
        const side = k % 2 === 0 ? 1 : -1;
        const sw = (front === side ? 1 : -1) * swing;
        this.put(P.legs, tmpC, x, y, z, yaw, s, front * b.bodyL * 0.28, b.legLen + 0.02, side * b.bodyW * 0.32, sw, 0, 0.17, b.legLen, 0.17);
      }
      // tail (wags), fluke and fin for swimmers
      const tx = -b.bodyL * 0.48;
      const ty = b.bodyY + b.bodyH * 0.05;
      this.put(P.tail, tmpC, x, y, z, yaw + wag * 0.4, s, tx, ty, 0, 0.25 * (1 - g.swimming), 0, b.tailLen, 0.22 + 0.1 * b.fin, 0.22);
      tmpC2.copy(tmpC).multiplyScalar(0.8);
      const fl = b.fin * 0.7;
      this.put(P.fluke, tmpC2, x, y, z, yaw + wag * 0.4, s, tx - b.tailLen * 0.95, ty - 0.05, 0, 0, 0, fl, fl, fl);
      const fh = b.fin * 0.55;
      this.put(P.fin, tmpC2, x, y, z, yaw, s, 0, b.bodyY + b.bodyH * 0.45, 0, 0, 0, b.bodyL * 0.45 * b.fin + 1e-3, fh, 1);
      // spikes along the back
      tmpC2.copy(tmpC).lerp(BONE, 0.6);
      const sh = 0.08 + 0.42 * b.spike;
      for (let k = 0; k < 5; k++) {
        const f = (k - 2) / 2.5;
        const on = b.spike > 0 ? 1 : 0;
        this.put(P.spikes, tmpC2, x, y, z, yaw, s, f * b.bodyL * 0.38, b.bodyY + b.bodyH * (0.42 - 0.08 * f * f), 0, -0.25 * f, 0,
          0.16 * on, sh * on * (1 - 0.25 * Math.abs(f)), 0.16 * on);
      }
      // fur tufts: on the shoulders and haunches
      tmpC2.copy(tmpC).multiplyScalar(1.15);
      const fz = b.fur * 0.55;
      for (let k = 0; k < 4; k++) {
        const front = k < 2 ? 1 : -1;
        const side = k % 2 === 0 ? 1 : -1;
        this.put(P.tufts, tmpC2, x, y, z, yaw, s, front * b.bodyL * 0.22, b.bodyY + b.bodyH * 0.3, side * b.bodyW * 0.38, 0, side * 0.5, fz, fz, fz);
      }
    }
    this.marker.visible = markerSet;
    for (const p of [...Object.values(this.parts), this.blob]) {
      p.mesh.count = p.count;
      p.mesh.instanceMatrix.needsUpdate = true;
      if (p.mesh.instanceColor) p.mesh.instanceColor.needsUpdate = true;
    }
  }

  /** Id of the creature under the ray, or -1. */
  pick(ray: THREE.Raycaster): number {
    let best = Infinity;
    let id = -1;
    const test = (mesh: THREE.InstancedMesh, rows: Int32Array): void => {
      if (mesh.count === 0) return;
      mesh.computeBoundingSphere();
      for (const h of ray.intersectObject(mesh, false)) {
        if (h.instanceId !== undefined && h.instanceId < mesh.count && h.distance < best) {
          best = h.distance;
          id = this.ids[rows[h.instanceId]];
        }
      }
    };
    test(this.parts.body.mesh, this.nearRows);
    test(this.blob.mesh, this.farRows);
    return id;
  }

  /** Current interpolated position of a creature by id, or null. */
  positionOf(id: number): THREE.Vector3 | null {
    for (let i = 0; i < this.curCount; i++) if (this.ids[i] === id) return new THREE.Vector3(this.positions[i * 3], this.positions[i * 3 + 1], this.positions[i * 3 + 2]);
    return null;
  }

  count(): number {
    return this.curCount;
  }

  /** Draw calls used by creatures this frame (for the performance report). */
  drawCalls(): number {
    return [...Object.values(this.parts), this.blob].filter((p) => p.mesh.count > 0).length;
  }
}
