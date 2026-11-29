/**
 * Exact in-memory copies of simulation state (used for undo).
 *
 * `deepClone` copies an object graph completely: typed arrays get their own memory, class instances
 * keep their class, and shared references stay shared inside the copy (two objects that pointed at
 * the same array still do, at the copy of that array). Running the copy can never change the
 * original, and vice versa. tests/unit/snapshot.test.ts checks this by running both and comparing
 * state hashes.
 *
 * Functions are not copied (they are kept by reference). The simulation stores no closures over its
 * own state, so this is safe; the test above would catch it if one were added.
 */
export function deepClone<T>(value: T): T {
  return clone(value, new Map()) as T;
}

function clone(v: unknown, memo: Map<unknown, unknown>): unknown {
  if (v === null || typeof v !== 'object') return v;
  const seen = memo.get(v);
  if (seen !== undefined) return seen;
  if (ArrayBuffer.isView(v)) {
    const buf = clone(v.buffer, memo) as ArrayBuffer;
    const Ctor = v.constructor as new (b: ArrayBuffer, offset: number, length: number) => ArrayBufferView;
    const per = (v as unknown as { BYTES_PER_ELEMENT?: number }).BYTES_PER_ELEMENT ?? 1;
    const out = v instanceof DataView ? new DataView(buf, v.byteOffset, v.byteLength) : new Ctor(buf, v.byteOffset, v.byteLength / per);
    memo.set(v, out);
    return out;
  }
  if (v instanceof ArrayBuffer) {
    const out = v.slice(0);
    memo.set(v, out);
    return out;
  }
  if (Array.isArray(v)) {
    const out: unknown[] = new Array(v.length);
    memo.set(v, out);
    for (let i = 0; i < v.length; i++) out[i] = clone(v[i], memo);
    return out;
  }
  if (v instanceof Map) {
    const out = new Map();
    memo.set(v, out);
    for (const [k, x] of v) out.set(clone(k, memo), clone(x, memo));
    return out;
  }
  if (v instanceof Set) {
    const out = new Set();
    memo.set(v, out);
    for (const x of v) out.add(clone(x, memo));
    return out;
  }
  const out = Object.create(Object.getPrototypeOf(v)) as Record<string, unknown>;
  memo.set(v, out);
  for (const key of Object.keys(v)) out[key] = clone((v as Record<string, unknown>)[key], memo);
  return out;
}
