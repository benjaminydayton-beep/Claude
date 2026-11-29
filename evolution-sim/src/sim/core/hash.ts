/**
 * Deterministic state hashing (two independent FNV-1a 32-bit lanes = 64-bit result).
 * Used by the determinism test: same seed + same commands must give the same hash.
 */
export class StateHasher {
  private h1 = 0x811c9dc5;
  private h2 = 0x01000193 ^ 0x9747b28c;

  bytes(view: Uint8Array): this {
    let h1 = this.h1;
    let h2 = this.h2;
    for (let i = 0; i < view.length; i++) {
      const b = view[i];
      h1 = Math.imul(h1 ^ b, 0x01000193);
      h2 = Math.imul(h2 ^ b, 0x5bd1e995);
      h2 ^= h2 >>> 15;
    }
    this.h1 = h1;
    this.h2 = h2;
    return this;
  }

  array(a: ArrayBufferView): this {
    return this.bytes(new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
  }

  number(n: number): this {
    return this.array(new Float64Array([n]));
  }

  hex(): string {
    return (this.h1 >>> 0).toString(16).padStart(8, '0') + (this.h2 >>> 0).toString(16).padStart(8, '0');
  }
}
