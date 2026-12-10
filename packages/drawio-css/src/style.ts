import type { Cell, ParsedStyle } from './model.ts';

/** A fully resolved draw.io style: defaults, then named styles, then the cell's own keys. */
export type Style = Readonly<Record<string, string>>;

export function parseStyle(style: string): ParsedStyle {
  const names: string[] = [];
  const props: Record<string, string> = {};
  for (const token of style.split(';')) {
    const part = token.trim();
    if (!part) continue;
    const eq = part.indexOf('=');
    if (eq === -1) names.push(part);
    else props[part.slice(0, eq)] = part.slice(eq + 1);
  }
  return { names, props };
}

const DEFAULT_VERTEX: Style = {
  shape: 'rectangle',
  fillColor: '#ffffff',
  strokeColor: '#000000',
  strokeWidth: '1',
  fontColor: '#000000',
  fontSize: '12',
  fontFamily: 'Helvetica',
  align: 'center',
  verticalAlign: 'middle',
  spacing: '2',
};

const DEFAULT_EDGE: Style = {
  shape: 'connector',
  strokeColor: '#000000',
  strokeWidth: '1',
  endArrow: 'classic',
  startArrow: 'none',
  fontColor: '#000000',
  fontSize: '11',
  fontFamily: 'Helvetica',
  align: 'center',
  verticalAlign: 'middle',
  labelBackgroundColor: '#ffffff',
};

/**
 * The subset of draw.io's default stylesheet that bare style tokens refer to,
 * e.g. the `ellipse` in `ellipse;whiteSpace=wrap;html=1;`.
 */
const NAMED_STYLES: Record<string, Style> = {
  ellipse: { shape: 'ellipse' },
  doubleEllipse: { shape: 'doubleEllipse' },
  rhombus: { shape: 'rhombus' },
  triangle: { shape: 'triangle' },
  hexagon: { shape: 'hexagon' },
  line: { shape: 'line', strokeWidth: '4', verticalAlign: 'bottom' },
  image: { shape: 'image', verticalLabelPosition: 'bottom', verticalAlign: 'top' },
  text: { fillColor: 'none', strokeColor: 'none' },
  group: { shape: 'group', fillColor: 'none', strokeColor: 'none' },
  swimlane: { shape: 'swimlane', startSize: '23', fontStyle: '1' },
  edgeLabel: { fillColor: 'none', strokeColor: 'none', fontSize: '11', labelBackgroundColor: '#ffffff' },
};

export function resolveStyle(cell: Cell): Style {
  const style: Record<string, string> = { ...(cell.edge ? DEFAULT_EDGE : DEFAULT_VERTEX) };
  for (const name of cell.style.names) Object.assign(style, NAMED_STYLES[name]);
  Object.assign(style, cell.style.props);
  return style;
}

/**
 * Turn a draw.io color into an SVG color. `none` stays `none`; `default` and a
 * missing value fall back; `light-dark(a,b)` resolves to its light value.
 */
export function color(value: string | undefined, fallback: string): string {
  if (value === undefined || value === '' || value === 'default') return fallback;
  const lightDark = /^light-dark\(\s*([^,]+?)\s*,/.exec(value);
  if (lightDark?.[1]) return color(lightDark[1], fallback);
  return value;
}

export function num(style: Style, key: string, fallback: number): number {
  const n = Number.parseFloat(style[key] ?? '');
  return Number.isFinite(n) ? n : fallback;
}

export function flag(style: Style, key: string, fallback = false): boolean {
  const v = style[key];
  if (v === undefined) return fallback;
  return v === '1' || v === 'true';
}
