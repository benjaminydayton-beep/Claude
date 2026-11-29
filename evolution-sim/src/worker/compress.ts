/**
 * gzip compression for save files and bookmarks, using the browser's built-in CompressionStream
 * (also available in Node 18+, so the tests use the same code).
 */
async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const input = new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(input).arrayBuffer());
}

export function gzip(bytes: Uint8Array): Promise<Uint8Array> {
  return pipe(bytes, new CompressionStream('gzip'));
}

/** Unzip if the bytes are gzip-compressed; otherwise return them unchanged. */
export function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  if (bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) return pipe(bytes, new DecompressionStream('gzip'));
  return Promise.resolve(bytes);
}
