import type { Rgb } from './bake';

/** A raster's bytes as whole texels, for runs of one colour and for copies: a texel's word stored to another is that texel, whatever the machine's byte order. */
export function texelsOf(data: Uint8Array): Uint32Array {
  return new Uint32Array(data.buffer, data.byteOffset, data.byteLength / 4);
}

const bytes = new Uint8Array(4);
const texel = texelsOf(bytes);

/** The whole texel of a colour's bytes. */
export function texelOf(color: Rgb, alpha = 255): number {
  bytes[0] = color[0];
  bytes[1] = color[1];
  bytes[2] = color[2];
  bytes[3] = alpha;
  return texel[0]!;
}
