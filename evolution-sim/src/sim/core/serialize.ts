/**
 * Exact binary save format for simulation state (save files and bookmarks).
 *
 * It walks the object graph like core/snapshot.ts and writes:
 *   "EVOSIM01" | u32 length of the description | description (JSON, UTF-8) | padding | raw array data
 * The description lists every object once (so shared references stay shared). Typed-array contents
 * go into the raw data block byte for byte, so every number comes back bit-identical (the tests
 * check that a loaded world has the same state hash and continues exactly like the original).
 *
 * Classes are stored by a stable name from the registry the caller passes in (not by the
 * JavaScript class name, which the production build shortens). An object of a class that is not in
 * the registry is an error, so a new class can never be silently saved as a plain object.
 */
export const MAGIC = 'EVOSIM01';

type Classes = Record<string, { prototype: object }>;

type Enc = number | string | boolean | null | { '#r': number } | { '#n': string } | { '#u': 1 };

interface Entry {
  t: 'A' | 'O' | 'M' | 'S' | 'B' | 'V';
  c?: string | null;
  v?: unknown;
  /** Buffer: offset and byte length in the data block. View: buffer ref, byte offset, length. */
  o?: number;
  n?: number;
  b?: number;
}

const VIEWS: Record<string, new (b: ArrayBuffer, o: number, n: number) => ArrayBufferView> = {
  Float64Array, Float32Array, Int32Array, Uint32Array, Int16Array, Uint16Array, Int8Array, Uint8Array, Uint8ClampedArray,
};

function viewName(v: ArrayBufferView): string {
  for (const [name, Ctor] of Object.entries(VIEWS)) if (v instanceof Ctor) return name;
  throw new Error(`cannot save a ${v.constructor.name}`);
}

export function serialize(root: unknown, classes: Classes): Uint8Array {
  const nameOf = new Map<object, string>();
  for (const [name, C] of Object.entries(classes)) nameOf.set(C.prototype, name);
  const ids = new Map<unknown, number>();
  const entries: Entry[] = [];
  const blobs: Uint8Array[] = [];
  let dataLength = 0;

  const enc = (v: unknown, path: string): Enc => {
    if (v === undefined) return { '#u': 1 };
    if (v === null || typeof v === 'string' || typeof v === 'boolean') return v as Enc;
    if (typeof v === 'number') {
      if (Number.isFinite(v) && !Object.is(v, -0)) return v;
      return { '#n': Object.is(v, -0) ? '-0' : String(v) };
    }
    if (typeof v !== 'object') throw new Error(`cannot save a ${typeof v} at ${path}`);
    const known = ids.get(v);
    if (known !== undefined) return { '#r': known };
    const id = entries.length;
    ids.set(v, id);
    const e: Entry = { t: 'O' };
    entries.push(e);
    if (v instanceof ArrayBuffer) {
      e.t = 'B';
      e.o = dataLength;
      e.n = v.byteLength;
      blobs.push(new Uint8Array(v));
      dataLength += Math.ceil(v.byteLength / 8) * 8;
    } else if (ArrayBuffer.isView(v)) {
      e.t = 'V';
      e.c = viewName(v);
      const b = enc(v.buffer, path) as { '#r': number };
      e.b = b['#r'];
      e.o = v.byteOffset;
      e.n = v.byteLength / ((v as unknown as { BYTES_PER_ELEMENT: number }).BYTES_PER_ELEMENT);
    } else if (Array.isArray(v)) {
      e.t = 'A';
      e.v = v.map((x, i) => enc(x, `${path}[${i}]`));
    } else if (v instanceof Map) {
      e.t = 'M';
      e.v = [...v].map(([k, x]) => [enc(k, `${path}.key`), enc(x, `${path}.value`)]);
    } else if (v instanceof Set) {
      e.t = 'S';
      e.v = [...v].map((x) => enc(x, `${path}.item`));
    } else {
      const proto = Object.getPrototypeOf(v);
      if (proto === Object.prototype || proto === null) e.c = null;
      else {
        const name = nameOf.get(proto);
        if (!name) throw new Error(`cannot save an object of class ${(v as object).constructor?.name} at ${path}: add it to the save registry`);
        e.c = name;
      }
      const out: Record<string, Enc> = {};
      for (const k of Object.keys(v)) out[k] = enc((v as Record<string, unknown>)[k], `${path}.${k}`);
      e.v = out;
    }
    return { '#r': id };
  };

  const top = enc(root, 'root');
  const json = new TextEncoder().encode(JSON.stringify({ root: top, entries, dataLength }));
  const head = 8 + 4 + json.length;
  const dataStart = Math.ceil(head / 8) * 8;
  const bytes = new Uint8Array(dataStart + dataLength);
  for (let i = 0; i < 8; i++) bytes[i] = MAGIC.charCodeAt(i);
  new DataView(bytes.buffer).setUint32(8, json.length, true);
  bytes.set(json, 12);
  let o = dataStart;
  for (const b of blobs) {
    bytes.set(b, o);
    o += Math.ceil(b.byteLength / 8) * 8;
  }
  return bytes;
}

export function deserialize(bytes: Uint8Array, classes: Classes): unknown {
  let magic = '';
  for (let i = 0; i < 8; i++) magic += String.fromCharCode(bytes[i]);
  if (magic !== MAGIC) throw new Error('This is not a saved Evolution Simulator world (or it is from a newer version).');
  const jsonLength = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(8, true);
  const desc = JSON.parse(new TextDecoder().decode(bytes.subarray(12, 12 + jsonLength))) as { root: Enc; entries: Entry[]; dataLength: number };
  const dataStart = Math.ceil((12 + jsonLength) / 8) * 8;
  if (bytes.length < dataStart + desc.dataLength) throw new Error('The save file is incomplete.');
  const made: unknown[] = new Array(desc.entries.length);

  const dec = (v: Enc): unknown => {
    if (v === null || typeof v !== 'object') return v;
    if ('#u' in v) return undefined;
    if ('#n' in v) return v['#n'] === '-0' ? -0 : Number(v['#n']);
    return build(v['#r']);
  };

  const build = (id: number): unknown => {
    if (made[id] !== undefined) return made[id];
    const e = desc.entries[id];
    switch (e.t) {
      case 'B': {
        const buf = bytes.slice(dataStart + e.o!, dataStart + e.o! + e.n!).buffer;
        made[id] = buf;
        return buf;
      }
      case 'V': {
        const Ctor = VIEWS[e.c!];
        if (!Ctor) throw new Error(`unknown array type ${e.c}`);
        const view = new Ctor(build(e.b!) as ArrayBuffer, e.o!, e.n!);
        made[id] = view;
        return view;
      }
      case 'A': {
        const arr: unknown[] = [];
        made[id] = arr;
        for (const x of e.v as Enc[]) arr.push(dec(x));
        return arr;
      }
      case 'M': {
        const m = new Map();
        made[id] = m;
        for (const [k, x] of e.v as [Enc, Enc][]) m.set(dec(k), dec(x));
        return m;
      }
      case 'S': {
        const s = new Set();
        made[id] = s;
        for (const x of e.v as Enc[]) s.add(dec(x));
        return s;
      }
      default: {
        let proto: object | null = Object.prototype;
        if (e.c) {
          const C = classes[e.c];
          if (!C) throw new Error(`The save file contains an unknown kind of object (${e.c}).`);
          proto = C.prototype;
        }
        const o = Object.create(proto) as Record<string, unknown>;
        made[id] = o;
        for (const [k, x] of Object.entries(e.v as Record<string, Enc>)) o[k] = dec(x);
        return o;
      }
    }
  };

  return dec(desc.root);
}
