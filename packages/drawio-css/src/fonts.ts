import { unzlibSync } from 'fflate';
import { toBase64 } from './bytes.ts';
import { estimateTextWidth, type FontSpec, type TextMeasurer } from './text.ts';

/** A font file to embed in the SVG and, for TTF, OTF and WOFF, to measure text with. */
export interface FontFile {
  /** The family name labels use, e.g. `Raleway` for `fontFamily=Raleway`. */
  family: string;
  /** The font file's bytes. */
  data: Uint8Array;
  bold?: boolean;
  italic?: boolean;
}

type FontFormat = 'truetype' | 'opentype' | 'woff' | 'woff2';

const MIME: Record<FontFormat, string> = {
  truetype: 'font/ttf',
  opentype: 'font/otf',
  woff: 'font/woff',
  woff2: 'font/woff2',
};

export function fontFormat(data: Uint8Array): FontFormat | undefined {
  const tag = String.fromCharCode(...data.subarray(0, 4));
  if (tag === 'wOFF') return 'woff';
  if (tag === 'wOF2') return 'woff2';
  if (tag === 'OTTO') return 'opentype';
  if (tag === 'true' || (data[0] === 0 && data[1] === 1 && data[2] === 0 && data[3] === 0)) return 'truetype';
  return undefined;
}

/** `@font-face` rules that embed the fonts as data URLs. */
export function fontFaceCss(fonts: readonly FontFile[]): string {
  return fonts
    .map((font) => {
      const format = fontFormat(font.data);
      if (!format) throw new Error(`Font for "${font.family}" is not a TTF, OTF, WOFF or WOFF2 file`);
      const url = `data:${MIME[format]};base64,${toBase64(font.data)}`;
      return (
        `@font-face { font-family: "${font.family.replace(/"/g, '')}"; ` +
        `src: url(${url}) format("${format}"); ` +
        `font-weight: ${font.bold ? 'bold' : 'normal'}; font-style: ${font.italic ? 'italic' : 'normal'}; }`
      );
    })
    .join('\n');
}

/**
 * A measurer that uses the advance widths in the given fonts for their families,
 * and the built-in estimate for everything else. Kerning is not applied.
 * WOFF2 fonts are embedded but cannot be measured.
 */
export function fontMeasurer(fonts: readonly FontFile[], fallback: TextMeasurer = estimateTextWidth): TextMeasurer {
  const loaded = fonts.flatMap((font) => {
    const metrics = readMetrics(font.data);
    return metrics ? [{ ...font, metrics }] : [];
  });
  if (loaded.length === 0) return fallback;
  return (text: string, spec: FontSpec) => {
    const family = spec.family.toLowerCase();
    const candidates = loaded.filter((f) => f.family.toLowerCase() === family);
    if (candidates.length === 0) return fallback(text, spec);
    const best =
      candidates.find((f) => !!f.bold === spec.bold && !!f.italic === spec.italic) ??
      candidates.find((f) => !!f.bold === spec.bold) ??
      candidates[0]!;
    let units = 0;
    for (const ch of text) units += best.metrics.advance(ch.codePointAt(0)!);
    return (units / best.metrics.unitsPerEm) * spec.size;
  };
}

/** Whether `fontMeasurer` can read widths from this file. */
export function canMeasure(data: Uint8Array): boolean {
  return readMetrics(data) !== undefined;
}

interface Metrics {
  unitsPerEm: number;
  advance(codePoint: number): number;
}

/** Read the tables needed for advance widths from a TTF, OTF or WOFF file. */
function readMetrics(data: Uint8Array): Metrics | undefined {
  try {
    const tables = readTables(data);
    if (!tables) return undefined;
    const head = tables.get('head');
    const hhea = tables.get('hhea');
    const hmtx = tables.get('hmtx');
    const cmap = tables.get('cmap');
    if (!head || !hhea || !hmtx || !cmap) return undefined;

    const unitsPerEm = head.getUint16(18);
    const metricCount = hhea.getUint16(34);
    const widthOf = (glyph: number) => hmtx.getUint16(4 * Math.min(glyph, metricCount - 1));
    const glyphOf = readCmap(cmap);
    if (!glyphOf || unitsPerEm === 0 || metricCount === 0) return undefined;
    return { unitsPerEm, advance: (cp) => widthOf(glyphOf(cp)) };
  } catch {
    return undefined;
  }
}

function readTables(data: Uint8Array): Map<string, DataView> | undefined {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const tag = (offset: number) => String.fromCharCode(...data.subarray(offset, offset + 4));
  const tables = new Map<string, DataView>();
  const format = fontFormat(data);

  if (format === 'truetype' || format === 'opentype') {
    const count = view.getUint16(4);
    for (let i = 0; i < count; i++) {
      const record = 12 + i * 16;
      const offset = view.getUint32(record + 8);
      const length = view.getUint32(record + 12);
      tables.set(tag(record), new DataView(data.buffer, data.byteOffset + offset, length));
    }
    return tables;
  }

  if (format === 'woff') {
    const count = view.getUint16(12);
    for (let i = 0; i < count; i++) {
      const record = 44 + i * 20;
      const offset = view.getUint32(record + 4);
      const compressed = view.getUint32(record + 8);
      const original = view.getUint32(record + 12);
      let bytes = data.subarray(offset, offset + compressed);
      if (compressed < original) bytes = unzlibSync(bytes);
      tables.set(tag(record), new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    }
    return tables;
  }

  return undefined;
}

/** A code point to glyph lookup from a cmap table's Unicode subtable (format 12 or 4). */
function readCmap(cmap: DataView): ((cp: number) => number) | undefined {
  const count = cmap.getUint16(2);
  let format4: number | undefined;
  let format12: number | undefined;
  for (let i = 0; i < count; i++) {
    const platform = cmap.getUint16(4 + i * 8);
    const encoding = cmap.getUint16(6 + i * 8);
    const offset = cmap.getUint32(8 + i * 8);
    const unicode = platform === 0 || (platform === 3 && (encoding === 1 || encoding === 10));
    if (!unicode) continue;
    const format = cmap.getUint16(offset);
    if (format === 12) format12 ??= offset;
    if (format === 4) format4 ??= offset;
  }

  if (format12 !== undefined) {
    const base = format12;
    const groups = cmap.getUint32(base + 12);
    return (cp) => {
      for (let g = 0; g < groups; g++) {
        const at = base + 16 + g * 12;
        const start = cmap.getUint32(at);
        const end = cmap.getUint32(at + 4);
        if (cp >= start && cp <= end) return cmap.getUint32(at + 8) + (cp - start);
      }
      return 0;
    };
  }

  if (format4 !== undefined) {
    const base = format4;
    const segments = cmap.getUint16(base + 6) / 2;
    const ends = base + 14;
    const starts = ends + segments * 2 + 2;
    const deltas = starts + segments * 2;
    const rangeOffsets = deltas + segments * 2;
    return (cp) => {
      if (cp > 0xffff) return 0;
      for (let s = 0; s < segments; s++) {
        if (cp > cmap.getUint16(ends + s * 2)) continue;
        const start = cmap.getUint16(starts + s * 2);
        if (cp < start) return 0;
        const delta = cmap.getInt16(deltas + s * 2);
        const rangeOffset = cmap.getUint16(rangeOffsets + s * 2);
        if (rangeOffset === 0) return (cp + delta) & 0xffff;
        const glyph = cmap.getUint16(rangeOffsets + s * 2 + rangeOffset + (cp - start) * 2);
        return glyph === 0 ? 0 : (glyph + delta) & 0xffff;
      }
      return 0;
    };
  }
  return undefined;
}
