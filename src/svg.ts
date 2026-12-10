/** Small helpers for building SVG markup as strings. */

export type Attrs = Record<string, string | number | undefined | null | false>;

export function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Format a number for output: at most 2 decimals, no trailing zeros. */
export function n(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

export function attrs(values: Attrs): string {
  let out = '';
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === null || value === false) continue;
    const text = typeof value === 'number' ? n(value) : value;
    out += ` ${key}="${escapeXml(text)}"`;
  }
  return out;
}

/** Build an element. `children` is raw markup; pass nothing for a self-closing element. */
export function el(tag: string, values: Attrs, children?: string | string[]): string {
  const inner = Array.isArray(children) ? children.join('') : children;
  return inner === undefined || inner === ''
    ? `<${tag}${attrs(values)}/>`
    : `<${tag}${attrs(values)}>${inner}</${tag}>`;
}

export function pointsAttr(points: readonly { x: number; y: number }[]): string {
  return points.map((p) => `${n(p.x)},${n(p.y)}`).join(' ');
}

/** Make a string safe to use as (part of) a CSS class name. */
export function cssIdent(text: string): string {
  return text.replace(/[^A-Za-z0-9_-]/g, '_');
}
