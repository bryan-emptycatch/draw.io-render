import { deflateSync } from 'node:zlib';

/**
 * A minimal TrueType font with only the tables used for measuring: 1000 units
 * per em, "A" 600 units wide, "B" 700, anything else the .notdef width of 500.
 */
export function tinyFont(): Uint8Array {
  return sfnt(fontTables());
}

/** The same font as a WOFF file. */
export function tinyWoff(): Uint8Array {
  const tables = fontTables();
  // As the WOFF format requires, a table is stored uncompressed unless compressing makes it smaller.
  const entries = Object.entries(tables).map(([tag, data]) => {
    const deflated = deflateSync(data);
    return { tag, data, compressed: deflated.length < data.length ? new Uint8Array(deflated) : data };
  });
  const headerSize = 44 + entries.length * 20;
  let offset = headerSize;
  const placed = entries.map((e) => {
    const at = offset;
    offset += pad4(e.compressed.length);
    return { ...e, at };
  });
  const out = new DataView(new ArrayBuffer(offset));
  const bytes = new Uint8Array(out.buffer);
  writeTag(bytes, 0, 'wOFF');
  out.setUint32(4, 0x00010000);
  out.setUint32(8, offset);
  out.setUint16(12, entries.length);
  placed.forEach((e, i) => {
    const record = 44 + i * 20;
    writeTag(bytes, record, e.tag);
    out.setUint32(record + 4, e.at);
    out.setUint32(record + 8, e.compressed.length);
    out.setUint32(record + 12, e.data.length);
    bytes.set(e.compressed, e.at);
  });
  return bytes;
}

function fontTables(): Record<string, Uint8Array> {
  const head = new DataView(new ArrayBuffer(54));
  head.setUint32(0, 0x00010000);
  head.setUint16(18, 1000); // unitsPerEm

  const hhea = new DataView(new ArrayBuffer(36));
  hhea.setUint32(0, 0x00010000);
  hhea.setUint16(34, 3); // numberOfHMetrics

  const hmtx = new DataView(new ArrayBuffer(12));
  [500, 600, 700].forEach((advance, glyph) => hmtx.setUint16(glyph * 4, advance));

  // cmap with one format 4 subtable: "A"–"B" map to glyphs 1–2.
  const segments = [
    { start: 0x41, end: 0x42, delta: 1 - 0x41 },
    { start: 0xffff, end: 0xffff, delta: 1 },
  ];
  const subtableLength = 16 + segments.length * 8;
  const cmap = new DataView(new ArrayBuffer(12 + subtableLength));
  cmap.setUint16(2, 1); // one encoding record
  cmap.setUint16(4, 3); // platform: Windows
  cmap.setUint16(6, 1); // encoding: Unicode BMP
  cmap.setUint32(8, 12);
  const s = 12;
  cmap.setUint16(s, 4);
  cmap.setUint16(s + 2, subtableLength);
  cmap.setUint16(s + 6, segments.length * 2);
  const ends = s + 14;
  const starts = ends + segments.length * 2 + 2;
  const deltas = starts + segments.length * 2;
  segments.forEach((seg, i) => {
    cmap.setUint16(ends + i * 2, seg.end);
    cmap.setUint16(starts + i * 2, seg.start);
    cmap.setInt16(deltas + i * 2, seg.delta);
  });

  const bytes = (v: DataView) => new Uint8Array(v.buffer);
  return { cmap: bytes(cmap), head: bytes(head), hhea: bytes(hhea), hmtx: bytes(hmtx) };
}

function sfnt(tables: Record<string, Uint8Array>): Uint8Array {
  const entries = Object.entries(tables);
  let offset = 12 + entries.length * 16;
  const placed = entries.map(([tag, data]) => {
    const at = offset;
    offset += pad4(data.length);
    return { tag, data, at };
  });
  const out = new DataView(new ArrayBuffer(offset));
  const bytes = new Uint8Array(out.buffer);
  out.setUint32(0, 0x00010000);
  out.setUint16(4, entries.length);
  placed.forEach((e, i) => {
    const record = 12 + i * 16;
    writeTag(bytes, record, e.tag);
    out.setUint32(record + 8, e.at);
    out.setUint32(record + 12, e.data.length);
    bytes.set(e.data, e.at);
  });
  return bytes;
}

function writeTag(bytes: Uint8Array, at: number, tag: string): void {
  for (let i = 0; i < 4; i++) bytes[at + i] = tag.charCodeAt(i);
}

function pad4(n: number): number {
  return (n + 3) & ~3;
}
