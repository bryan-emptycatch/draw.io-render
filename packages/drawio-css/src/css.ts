import { parse as parseSelector, type Selector } from 'css-what';
import postcss from 'postcss';

/** One selector of a rule, with everything needed to order it in the cascade. */
export interface StyleRule {
  selector: string;
  specificity: [number, number, number];
  /** Position in the stylesheet; later wins on equal specificity. */
  order: number;
  declarations: Declaration[];
}

export interface Declaration {
  property: string;
  value: string;
  important: boolean;
}

/**
 * Parse CSS into rules, one per selector. At-rules and nested rules are not
 * supported and are reported through `warn`.
 */
export function parseStylesheet(css: string | string[], warn: (message: string) => void): StyleRule[] {
  const rules: StyleRule[] = [];
  let order = 0;
  for (const source of [css].flat()) {
    const root = postcss.parse(source);
    for (const node of root.nodes) {
      if (node.type === 'atrule') {
        warn(`@${node.name} rules are not supported and were ignored`);
        continue;
      }
      if (node.type !== 'rule') continue;
      const declarations: Declaration[] = [];
      for (const child of node.nodes) {
        if (child.type === 'decl') {
          const property = child.prop.startsWith('--') ? child.prop : child.prop.toLowerCase();
          declarations.push({ property, value: child.value.trim(), important: child.important ?? false });
        } else if (child.type === 'rule' || child.type === 'atrule') {
          warn('Nested rules are not supported and were ignored');
        }
      }
      for (const selector of node.selectors) {
        let specificity: [number, number, number];
        try {
          specificity = selectorSpecificity(parseSelector(selector));
        } catch {
          warn(`Invalid selector "${selector}" ignored`);
          continue;
        }
        rules.push({ selector, specificity, order: order++, declarations });
      }
    }
  }
  return rules;
}

/** Specificity of a selector list: the highest of its members, as [ids, classes, types]. */
function selectorSpecificity(list: Selector[][]): [number, number, number] {
  let best: [number, number, number] = [0, 0, 0];
  for (const tokens of list) {
    const s: [number, number, number] = [0, 0, 0];
    for (const token of tokens) {
      switch (token.type) {
        case 'attribute':
          if (token.name === 'id' && token.action === 'equals') s[0]++;
          else s[1]++;
          break;
        case 'pseudo':
          if (token.name === 'where') break;
          if (Array.isArray(token.data)) addTo(s, selectorSpecificity(token.data));
          else s[1]++;
          break;
        case 'tag':
        case 'pseudo-element':
          s[2]++;
          break;
      }
    }
    if (compare(s, best) > 0) best = s;
  }
  return best;
}

function addTo(target: [number, number, number], add: [number, number, number]): void {
  target[0] += add[0];
  target[1] += add[1];
  target[2] += add[2];
}

export function compare(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < a.length; i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

// --- translating CSS properties to draw.io style keys ----------------------

/** Changes to a draw.io style: `null` removes a key. */
export type StyleEdits = Map<string, string | null>;

/** The fontStyle bits that CSS font properties control. */
export interface FontBits {
  set: number;
  clear: number;
}

/** CSS-wide keywords that undo a property: the draw.io key is removed. */
const RESET = new Set(['initial', 'unset', 'revert', 'revert-layer']);

const FONT_BOLD = 1;
const FONT_ITALIC = 2;
const FONT_UNDERLINE = 4;
const FONT_STRIKETHROUGH = 8;

/** CSS properties that can be applied, mapped to the draw.io keys they write. */
const SIMPLE: Record<string, { key: string; kind: 'color' | 'length' | 'opacity' | 'raw' }> = {
  fill: { key: 'fillColor', kind: 'color' },
  'background-color': { key: 'fillColor', kind: 'color' },
  background: { key: 'fillColor', kind: 'color' },
  stroke: { key: 'strokeColor', kind: 'color' },
  'border-color': { key: 'strokeColor', kind: 'color' },
  color: { key: 'fontColor', kind: 'color' },
  'stroke-width': { key: 'strokeWidth', kind: 'length' },
  'border-width': { key: 'strokeWidth', kind: 'length' },
  'font-size': { key: 'fontSize', kind: 'length' },
  padding: { key: 'spacing', kind: 'length' },
  opacity: { key: 'opacity', kind: 'opacity' },
  'fill-opacity': { key: 'fillOpacity', kind: 'opacity' },
  'stroke-opacity': { key: 'strokeOpacity', kind: 'opacity' },
};

/** CSS properties this module understands. */
export function isSupportedProperty(property: string): boolean {
  return (
    property in SIMPLE ||
    property.startsWith('--drawio-') ||
    [
      'font-family',
      'font-weight',
      'font-style',
      'text-decoration',
      'text-decoration-line',
      'text-align',
      'vertical-align',
      'border-radius',
      'stroke-dasharray',
      'border-style',
      'box-shadow',
      'white-space',
    ].includes(property)
  );
}

/**
 * Turn one winning CSS declaration into draw.io style edits. Returns a message
 * instead when the value cannot be used.
 */
export function translate(property: string, value: string, edits: StyleEdits, font: FontBits): string | undefined {
  const v = value.trim();
  if (/\bvar\(/.test(v)) return `var() is not supported (${property}: ${v})`;

  if (property.startsWith('--drawio-')) {
    const key = property.slice('--drawio-'.length);
    if (!/^[\w.-]+$/.test(key)) return `Invalid draw.io style key "${key}"`;
    const raw = unquote(v);
    if (/[;=]/.test(raw) && key !== 'image') return `Value for ${key} cannot contain ";" or "=": ${raw}`;
    edits.set(key, RESET.has(raw) || raw === '' ? null : raw);
    return undefined;
  }

  const lower = v.toLowerCase();
  const simple = SIMPLE[property];
  if (simple) {
    if (RESET.has(lower)) {
      edits.set(simple.key, null);
      return undefined;
    }
    const converted =
      simple.kind === 'color' ? toColor(v) : simple.kind === 'length' ? toPixels(v) : simple.kind === 'opacity' ? toPercent(v) : v;
    if (converted === undefined) return `Cannot use "${v}" for ${property}`;
    edits.set(simple.key, converted);
    return undefined;
  }

  switch (property) {
    case 'font-family': {
      const first = v.split(',')[0];
      edits.set('fontFamily', RESET.has(lower) || !first ? null : unquote(first.trim()));
      return undefined;
    }
    case 'font-weight': {
      const weight = Number(lower);
      const bold = lower === 'bold' || lower === 'bolder' || (Number.isFinite(weight) && weight >= 600);
      setBit(font, FONT_BOLD, bold);
      return undefined;
    }
    case 'font-style':
      setBit(font, FONT_ITALIC, lower === 'italic' || lower.startsWith('oblique'));
      return undefined;
    case 'text-decoration':
    case 'text-decoration-line': {
      const words = lower.split(/\s+/);
      setBit(font, FONT_UNDERLINE, words.includes('underline'));
      setBit(font, FONT_STRIKETHROUGH, words.includes('line-through'));
      return undefined;
    }
    case 'text-align': {
      const align = { left: 'left', start: 'left', center: 'center', right: 'right', end: 'right' }[lower];
      if (!align) return `Cannot use "${v}" for text-align`;
      edits.set('align', align);
      return undefined;
    }
    case 'vertical-align': {
      const align = { top: 'top', 'text-top': 'top', middle: 'middle', bottom: 'bottom', 'text-bottom': 'bottom' }[lower];
      if (!align) return `Cannot use "${v}" for vertical-align`;
      edits.set('verticalAlign', align);
      return undefined;
    }
    case 'border-radius': {
      const px = toPixels(v);
      if (px === undefined) return `Cannot use "${v}" for border-radius`;
      if (Number(px) === 0) {
        edits.set('rounded', '0');
      } else {
        edits.set('rounded', '1');
        edits.set('absoluteArcSize', '1');
        edits.set('arcSize', String(Number(px) * 2));
      }
      return undefined;
    }
    case 'stroke-dasharray': {
      if (lower === 'none' || RESET.has(lower)) {
        edits.set('dashed', '0');
        return undefined;
      }
      const parts = v.split(/[\s,]+/).map(toPixels);
      if (parts.some((p) => p === undefined)) return `Cannot use "${v}" for stroke-dasharray`;
      edits.set('dashed', '1');
      edits.set('dashPattern', parts.join(' '));
      edits.set('fixDash', '1');
      return undefined;
    }
    case 'border-style':
      if (lower === 'solid') edits.set('dashed', '0');
      else if (lower === 'dashed') {
        edits.set('dashed', '1');
        edits.set('dashPattern', null);
        edits.set('fixDash', null);
      } else if (lower === 'dotted') {
        edits.set('dashed', '1');
        edits.set('dashPattern', '1 2');
        edits.set('fixDash', null);
      } else if (lower === 'none' || lower === 'hidden') edits.set('strokeColor', 'none');
      else return `Cannot use "${v}" for border-style`;
      return undefined;
    case 'box-shadow':
      edits.set('shadow', lower === 'none' ? '0' : '1');
      return undefined;
    case 'white-space':
      edits.set('whiteSpace', lower === 'normal' || lower === 'pre-wrap' || lower === 'pre-line' ? 'wrap' : null);
      return undefined;
  }
  return `Unsupported property "${property}"`;
}

function setBit(font: FontBits, bit: number, on: boolean): void {
  if (on) {
    font.set |= bit;
    font.clear &= ~bit;
  } else {
    font.clear |= bit;
    font.set &= ~bit;
  }
}

function unquote(text: string): string {
  return text.replace(/^(['"])(.*)\1$/, '$2');
}

/** A CSS color as draw.io writes colors: `#rrggbb`, `none`, or a CSS color keyword. */
export function toColor(value: string): string | undefined {
  const v = value.trim().toLowerCase();
  if (v === 'none' || v === 'transparent') return 'none';
  if (/^#[0-9a-f]{6}$/.test(v)) return v;
  if (/^#[0-9a-f]{3}$/.test(v)) return `#${[...v.slice(1)].map((c) => c + c).join('')}`;
  if (/^#[0-9a-f]{8}$/.test(v)) return v.slice(0, 7);
  if (/^#[0-9a-f]{4}$/.test(v)) return `#${[...v.slice(1, 4)].map((c) => c + c).join('')}`;
  const rgb = /^rgba?\(\s*([\d.]+%?)[\s,]+([\d.]+%?)[\s,]+([\d.]+%?)/.exec(v);
  if (rgb) {
    const channels = rgb.slice(1, 4).map((c) => {
      const num = Number.parseFloat(c!);
      const byte = c!.endsWith('%') ? (num / 100) * 255 : num;
      return Math.round(Math.min(255, Math.max(0, byte)));
    });
    return `#${channels.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
  }
  if (/^[a-z]+$/.test(v) && v !== 'currentcolor' && v !== 'inherit') return v;
  return undefined;
}

/** A CSS length as draw.io pixels (unitless numbers are taken as pixels). */
function toPixels(value: string): string | undefined {
  const m = /^(-?[\d.]+)(px|pt)?$/.exec(value.trim().toLowerCase());
  if (!m) return undefined;
  const n = Number.parseFloat(m[1]!) * (m[2] === 'pt' ? 4 / 3 : 1);
  return Number.isFinite(n) ? String(Math.round(n * 100) / 100) : undefined;
}

/** A CSS opacity (0–1 or a percentage) as draw.io's 0–100. */
function toPercent(value: string): string | undefined {
  const v = value.trim();
  const n = Number.parseFloat(v);
  if (!Number.isFinite(n)) return undefined;
  const pct = v.endsWith('%') ? n : n * 100;
  return String(Math.round(Math.min(100, Math.max(0, pct))));
}
