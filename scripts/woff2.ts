/**
 * A minimal WOFF2 reader: enough to list a font's tables, the code points its `cmap` maps and
 * its glyph count, so a test can check the committed font subset against the characters the
 * station name generator produces. It reads the WOFF2 table directory, brotli-decompresses
 * the table data (node:zlib) and parses the `cmap` (formats 4 and 12) and `maxp` tables,
 * which WOFF2 stores untransformed. Font collections are not supported.
 */
import { brotliDecompressSync } from 'node:zlib';

/** One table of the decoded font. `data` is as stored (transformed for glyf, loca, hmtx). */
export interface Woff2Table {
  readonly tag: string;
  readonly transformed: boolean;
  readonly data: Uint8Array;
}

export interface Woff2Font {
  /** The sfnt flavour: 0x00010000 for TrueType outlines, 'OTTO' for CFF. */
  readonly flavor: number;
  readonly tables: readonly Woff2Table[];
}

/** The WOFF2 known-table tags, indexed by the 6-bit tag index in a directory entry's flags. */
const KNOWN_TAGS = [
  'cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'cvt ', 'fpgm', 'glyf', 'loca',
  'prep', 'CFF ', 'VORG', 'EBDT', 'EBLC', 'gasp', 'hdmx', 'kern', 'LTSH', 'PCLT', 'VDMX', 'vhea',
  'vmtx', 'BASE', 'GDEF', 'GPOS', 'GSUB', 'EBSC', 'JSTF', 'MATH', 'CBDT', 'CBLC', 'COLR', 'CPAL',
  'SVG ', 'sbix', 'acnt', 'avar', 'bdat', 'bloc', 'bsln', 'cvar', 'fdsc', 'feat', 'fmtx', 'fvar',
  'gvar', 'hsty', 'just', 'lcar', 'mort', 'morx', 'opbd', 'prop', 'trak', 'Zapf', 'Silf', 'Glat',
  'Gloc', 'Feat', 'Sill',
];

const SIGNATURE = 0x774f4632; // 'wOF2'
const HEADER_SIZE = 48;

function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/** Decodes the table directory and the compressed table data of a WOFF2 file. */
export function readWoff2(bytes: Uint8Array): Woff2Font {
  const dv = view(bytes);
  if (bytes.byteLength < HEADER_SIZE || dv.getUint32(0) !== SIGNATURE) throw new Error('not a WOFF2 file');
  const flavor = dv.getUint32(4);
  if (flavor === 0x74746366) throw new Error('WOFF2 font collections are not supported');
  const numTables = dv.getUint16(12);
  const totalCompressedSize = dv.getUint32(20);

  let offset = HEADER_SIZE;
  const base128 = (): number => {
    let value = 0;
    for (let i = 0; i < 5; i++) {
      const byte = dv.getUint8(offset++);
      if (i === 0 && byte === 0x80) throw new Error('UIntBase128 with a leading zero');
      value = value * 128 + (byte & 0x7f);
      if ((byte & 0x80) === 0) return value;
    }
    throw new Error('UIntBase128 longer than 5 bytes');
  };

  const entries: Array<{ tag: string; transformed: boolean; length: number }> = [];
  for (let i = 0; i < numTables; i++) {
    const flags = dv.getUint8(offset++);
    let tag = KNOWN_TAGS[flags & 0x3f];
    if ((flags & 0x3f) === 0x3f) {
      tag = String.fromCharCode(...bytes.subarray(offset, offset + 4));
      offset += 4;
    }
    if (tag === undefined) throw new Error(`unknown table index ${flags & 0x3f}`);
    const version = (flags >> 6) & 3;
    const origLength = base128();
    // glyf and loca are transformed at version 0 (3 is the null transform); others at 1-3.
    const transformed = tag === 'glyf' || tag === 'loca' ? version === 0 : version !== 0;
    const length = transformed ? base128() : origLength;
    entries.push({ tag, transformed, length });
  }

  const data = new Uint8Array(brotliDecompressSync(bytes.subarray(offset, offset + totalCompressedSize)));
  let at = 0;
  const tables = entries.map(({ tag, transformed, length }) => {
    const table = { tag, transformed, data: data.subarray(at, at + length) };
    at += length;
    return table;
  });
  if (at !== data.byteLength) throw new Error(`table data is ${data.byteLength} bytes, the directory says ${at}`);
  return { flavor, tables };
}

function table(font: Woff2Font, tag: string): Uint8Array {
  const found = font.tables.find((t) => t.tag === tag);
  if (!found) throw new Error(`no ${tag} table`);
  return found.data;
}

/** Every code point mapped to a glyph other than .notdef by the font's Unicode cmap subtables. */
export function cmapCodePoints(font: Woff2Font): Set<number> {
  const bytes = table(font, 'cmap');
  const dv = view(bytes);
  const points = new Set<number>();
  const numTables = dv.getUint16(2);
  const seen = new Set<number>();
  for (let i = 0; i < numTables; i++) {
    const platform = dv.getUint16(4 + i * 8);
    const encoding = dv.getUint16(6 + i * 8);
    const offset = dv.getUint32(8 + i * 8);
    const unicode = platform === 0 || (platform === 3 && (encoding === 1 || encoding === 10));
    if (!unicode || seen.has(offset)) continue;
    seen.add(offset);
    const format = dv.getUint16(offset);
    if (format === 4) {
      const segCount = dv.getUint16(offset + 6) / 2;
      const ends = offset + 14;
      const starts = ends + segCount * 2 + 2;
      const deltas = starts + segCount * 2;
      const rangeOffsets = deltas + segCount * 2;
      for (let s = 0; s < segCount; s++) {
        const end = dv.getUint16(ends + s * 2);
        const start = dv.getUint16(starts + s * 2);
        const delta = dv.getUint16(deltas + s * 2);
        const rangeOffset = dv.getUint16(rangeOffsets + s * 2);
        for (let c = start; c <= end && c !== 0xffff; c++) {
          let glyph: number;
          if (rangeOffset === 0) {
            glyph = (c + delta) & 0xffff;
          } else {
            const at = rangeOffsets + s * 2 + rangeOffset + (c - start) * 2;
            glyph = dv.getUint16(at);
            if (glyph !== 0) glyph = (glyph + delta) & 0xffff;
          }
          if (glyph !== 0) points.add(c);
        }
      }
    } else if (format === 12) {
      const groups = dv.getUint32(offset + 12);
      for (let g = 0; g < groups; g++) {
        const start = dv.getUint32(offset + 16 + g * 12);
        const end = dv.getUint32(offset + 20 + g * 12);
        const startGlyph = dv.getUint32(offset + 24 + g * 12);
        for (let c = start; c <= end; c++) if (startGlyph + (c - start) !== 0) points.add(c);
      }
    } else if (format !== 14) {
      throw new Error(`unsupported cmap subtable format ${format}`);
    }
  }
  return points;
}

/** The font's glyph count, from `maxp`. */
export function glyphCount(font: Woff2Font): number {
  return view(table(font, 'maxp')).getUint16(4);
}
