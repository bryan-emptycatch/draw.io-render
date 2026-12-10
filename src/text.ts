import { toColor } from './css.ts';
import { center } from './geometry.ts';
import type { Rect } from './model.ts';
import { color, flag, num, type Style } from './style.ts';
import { el, escapeXml, n, type Attrs } from './svg.ts';

const LINE_HEIGHT = 1.2;

// --- rich text model ---------------------------------------------------------

/** A stretch of label text with one style. Unset fields inherit the cell's font. */
export interface TextRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  color?: string;
  family?: string;
  /** Whitespace is kept as written and the line is never wrapped (`<pre>`). */
  pre?: boolean;
}

export type TextLine = TextRun[];

export interface FontSpec {
  family: string;
  size: number;
  bold: boolean;
  italic: boolean;
}

/** Returns the width in pixels of `text` set in `font`. */
export type TextMeasurer = (text: string, font: FontSpec) => number;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (whole, code: string) => {
    if (code[0] === '#') {
      const cp = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : whole;
    }
    return ENTITIES[code.toLowerCase()] ?? whole;
  });
}

/** Tags that start and end a line of their own. */
const BLOCK_TAGS = new Set([
  'div', 'p', 'li', 'ul', 'ol', 'dl', 'dt', 'dd', 'pre', 'blockquote', 'table', 'tr',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'section', 'article', 'header', 'footer',
]);
const VOID_TAGS = new Set(['br', 'hr', 'img', 'input', 'wbr', 'meta', 'link', 'col', 'area', 'source', 'track', 'embed']);
const MONOSPACE = 'monospace';

type RunStyle = Omit<TextRun, 'text'>;

function tagStyle(tag: string, attributes: Record<string, string>): RunStyle {
  const s: RunStyle = {};
  switch (tag) {
    case 'b': case 'strong': case 'th': case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6':
      s.bold = true;
      break;
    case 'i': case 'em': case 'cite': case 'var': case 'dfn':
      s.italic = true;
      break;
    case 'u': case 'ins':
      s.underline = true;
      break;
    case 's': case 'strike': case 'del':
      s.strike = true;
      break;
    case 'code': case 'tt': case 'kbd': case 'samp':
      s.family = MONOSPACE;
      break;
    case 'pre':
      s.family = MONOSPACE;
      s.pre = true;
      break;
    case 'font':
      if (attributes.color) s.color = toColor(attributes.color) ?? s.color;
      if (attributes.face) s.family = firstFamily(attributes.face);
      break;
  }
  if (attributes.style) Object.assign(s, inlineStyle(attributes.style));
  return s;
}

/** The parts of an inline `style="..."` attribute that affect text runs. */
function inlineStyle(css: string): RunStyle {
  const s: RunStyle = {};
  for (const declaration of css.split(';')) {
    const colon = declaration.indexOf(':');
    if (colon === -1) continue;
    const property = declaration.slice(0, colon).trim().toLowerCase();
    const value = declaration.slice(colon + 1).trim().replace(/\s*!important$/i, '');
    const lower = value.toLowerCase();
    switch (property) {
      case 'color': {
        const c = toColor(value);
        if (c && c !== 'none') s.color = c;
        break;
      }
      case 'font-weight': {
        const weight = Number(lower);
        s.bold = lower === 'bold' || lower === 'bolder' || (Number.isFinite(weight) && weight >= 600);
        break;
      }
      case 'font-style':
        s.italic = lower === 'italic' || lower.startsWith('oblique');
        break;
      case 'text-decoration':
      case 'text-decoration-line':
        s.underline = lower.includes('underline');
        s.strike = lower.includes('line-through');
        break;
      case 'font-family':
        s.family = firstFamily(value);
        break;
      case 'white-space':
        s.pre = lower === 'pre' || lower === 'pre-wrap';
        break;
    }
  }
  return s;
}

function firstFamily(list: string): string {
  const first = (list.split(',')[0] ?? '').trim().replace(/^(['"])(.*)\1$/, '$2');
  return first.toLowerCase() === 'monospace' ? MONOSPACE : first;
}

function parseAttributes(source: string): Record<string, string> {
  const attributes: Record<string, string> = {};
  for (const m of source.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
    attributes[m[1]!.toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? '');
  }
  return attributes;
}

function sameStyle(a: RunStyle, b: RunStyle): boolean {
  return (
    a.bold === b.bold && a.italic === b.italic && a.underline === b.underline && a.strike === b.strike &&
    a.color === b.color && a.family === b.family && a.pre === b.pre
  );
}

/**
 * Read an HTML label into lines of styled runs: line breaks from `<br>` and
 * block elements, whitespace collapsed as a browser would (kept inside `<pre>`),
 * and color, weight, style, decoration and font from tags and inline styles.
 */
export function parseHtmlLabel(html: string): TextLine[] {
  const lines: TextLine[] = [[]];
  const stack: { tag: string; style: RunStyle }[] = [];
  const line = () => lines[lines.length - 1]!;
  const lineText = () => line().map((r) => r.text).join('');
  const current = (): RunStyle => Object.assign({}, ...stack.map((f) => f.style));
  const newline = () => lines.push([]);
  const softBreak = () => {
    if (lineText() !== '') newline();
  };

  const append = (text: string, style: RunStyle) => {
    if (text === '') return;
    const runs = line();
    const last = runs[runs.length - 1];
    if (last && sameStyle(last, style)) last.text += text;
    else runs.push({ ...style, text });
  };

  const addText = (raw: string) => {
    const style = current();
    const text = decodeEntities(raw);
    if (style.pre) {
      text.replace(/\r/g, '').split('\n').forEach((part, i) => {
        if (i > 0) newline();
        // Expand tabs to the next multiple of 8 columns, as browsers do.
        let expanded = '';
        for (const ch of part) {
          if (ch === '\t') {
            const col = lineText().length + expanded.length;
            expanded += ' '.repeat(8 - (col % 8));
          } else {
            expanded += ch;
          }
        }
        append(expanded, style);
      });
      return;
    }
    let collapsed = text.replace(/[ \t\r\n\f]+/g, ' ');
    const before = lineText();
    if (collapsed.startsWith(' ') && (before === '' || before.endsWith(' '))) collapsed = collapsed.slice(1);
    append(collapsed, style);
  };

  for (const m of html.matchAll(/<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w-]*)([^>]*)>|([^<]+|<)/g)) {
    if (m[4] !== undefined) {
      addText(m[4]);
      continue;
    }
    const tag = m[2]?.toLowerCase();
    if (!tag) continue;
    const closing = m[1] === '/';
    if (tag === 'br') {
      newline();
      continue;
    }
    if (BLOCK_TAGS.has(tag) || tag === 'hr') softBreak();
    if (VOID_TAGS.has(tag)) continue;
    if (closing) {
      const at = stack.map((f) => f.tag).lastIndexOf(tag);
      if (at !== -1) stack.length = at;
    } else if (!/\/\s*$/.test(m[3] ?? '')) {
      stack.push({ tag, style: tagStyle(tag, parseAttributes(m[3] ?? '')) });
    }
  }

  // Trailing spaces outside <pre> are not shown; a final empty line is not either.
  for (const runs of lines) {
    const last = runs[runs.length - 1];
    if (last && !last.pre) last.text = last.text.replace(/ +$/, '');
    for (let i = runs.length - 1; i >= 0; i--) if (runs[i]!.text === '') runs.splice(i, 1);
  }
  if (lines.length > 1 && lines[lines.length - 1]!.length === 0) lines.pop();
  return lines.length === 1 && lines[0]!.length === 0 ? [] : lines;
}

/** Flatten an HTML label to plain text, one line per row. */
export function htmlToText(html: string): string {
  return parseHtmlLabel(html)
    .map((line) => line.map((r) => r.text).join(''))
    .join('\n');
}

export function labelLines(value: string, style: Style): TextLine[] {
  if (flag(style, 'html')) return parseHtmlLabel(value);
  if (value === '') return [];
  return value.split('\n').map((text) => (text === '' ? [] : [{ text }]));
}

// --- measuring ---------------------------------------------------------------

/** Helvetica advance widths (1/1000 em) for ASCII 32–126, from its AFM metrics. */
const HELVETICA = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556,
  556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833,
  722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556,
  556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334,
  260, 334, 584,
];

export function isMonospace(family: string): boolean {
  return /mono|courier|consolas|menlo|monaco/i.test(family);
}

/**
 * The built-in estimate: Helvetica's real character widths (a close stand-in for
 * most sans-serif fonts), a fixed 0.6 em for monospace fonts, 1 em for CJK.
 */
export const estimateTextWidth: TextMeasurer = (text, font) => {
  if (isMonospace(font.family)) return [...text].length * 0.6 * font.size;
  let units = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (cp >= 32 && cp <= 126) units += HELVETICA[cp - 32]!;
    else if (cp === 0xa0) units += 278;
    else if (cp >= 0x2e80) units += 1000;
    else units += 556;
  }
  return (units / 1000) * font.size * (font.bold ? 1.06 : 1);
};

// --- layout and drawing ------------------------------------------------------

export interface LabelOptions {
  /** Area to align the text in. A zero-size box centers text on a point. */
  box: Rect;
  style: Style;
  /** Wrap to the box width when the style says `whiteSpace=wrap`. */
  wrap: boolean;
  measure?: TextMeasurer;
}

export interface RenderedLabel {
  svg: string;
  /** Approximate area the label covers, for computing the drawing's extent. */
  bounds: Rect;
}

interface BaseFont extends FontSpec {
  underline: boolean;
  strike: boolean;
  color: string;
}

function runFont(run: TextRun, base: BaseFont): FontSpec {
  return { family: run.family ?? base.family, size: base.size, bold: run.bold ?? base.bold, italic: run.italic ?? base.italic };
}

/** Greedy word wrap across runs. Lines containing `<pre>` text are left alone. */
export function wrapLines(lines: TextLine[], width: number, base: BaseFont, measure: TextMeasurer): TextLine[] {
  const out: TextLine[] = [];
  for (const line of lines) {
    if (line.some((r) => r.pre)) {
      out.push(line);
      continue;
    }
    let current: TextLine = [];
    let currentWidth = 0;
    const push = (text: string, run: TextRun) => {
      const last = current[current.length - 1];
      if (last && sameStyle(last, run)) last.text += text;
      else current.push({ ...run, text });
    };
    const finish = () => {
      const last = current[current.length - 1];
      if (last) last.text = last.text.replace(/ +$/, '');
      out.push(current.filter((r) => r.text !== ''));
      current = [];
      currentWidth = 0;
    };
    for (const run of line) {
      for (const token of run.text.match(/ +|[^ ]+/g) ?? []) {
        const w = measure(token, runFont(run, base));
        if (token.startsWith(' ')) {
          if (current.length > 0) {
            push(token, run);
            currentWidth += w;
          }
        } else if (currentWidth + w > width && current.length > 0) {
          finish();
          push(token, run);
          currentWidth = w;
        } else {
          push(token, run);
          currentWidth += w;
        }
      }
    }
    finish();
  }
  return out;
}

/** Lay out and draw a label. Returns undefined when there is no text. */
export function renderLabel(lines: TextLine[], { box, style, wrap, measure = estimateTextWidth }: LabelOptions): RenderedLabel | undefined {
  if (lines.length === 0 || flag(style, 'noLabel')) return undefined;

  const fontStyle = num(style, 'fontStyle', 0);
  const base: BaseFont = {
    family: style.fontFamily ?? 'Helvetica',
    size: num(style, 'fontSize', 12),
    bold: (fontStyle & 1) !== 0,
    italic: (fontStyle & 2) !== 0,
    underline: (fontStyle & 4) !== 0,
    strike: (fontStyle & 8) !== 0,
    color: color(style.fontColor, '#000000'),
  };
  const horizontal = flag(style, 'horizontal', true);

  // Vertical text is laid out in a box with swapped sides, then rotated into place.
  const c = center(box);
  const layoutBox: Rect = horizontal
    ? box
    : { x: c.x - box.height / 2, y: c.y - box.width / 2, width: box.height, height: box.width };

  const spacing = num(style, 'spacing', 2);
  const inner: Rect = {
    x: layoutBox.x + spacing + num(style, 'spacingLeft', 0),
    y: layoutBox.y + spacing + num(style, 'spacingTop', 0),
    width: Math.max(0, layoutBox.width - 2 * spacing - num(style, 'spacingLeft', 0) - num(style, 'spacingRight', 0)),
    height: Math.max(0, layoutBox.height - 2 * spacing - num(style, 'spacingTop', 0) - num(style, 'spacingBottom', 0)),
  };
  if (layoutBox.width === 0 && layoutBox.height === 0) Object.assign(inner, { x: c.x, y: c.y, width: 0, height: 0 });

  const text = wrap && inner.width > 0 ? wrapLines(lines, inner.width, base, measure) : lines;
  const lineHeight = base.size * LINE_HEIGHT;
  const blockHeight = text.length * lineHeight;
  const lineWidth = (line: TextLine) => line.reduce((sum, run) => sum + measure(run.text, runFont(run, base)), 0);
  const blockWidth = Math.max(...text.map(lineWidth));

  const align = style.align ?? 'center';
  const anchorX = align === 'left' ? inner.x : align === 'right' ? inner.x + inner.width : inner.x + inner.width / 2;
  const anchor = align === 'left' ? 'start' : align === 'right' ? 'end' : 'middle';

  const valign = style.verticalAlign ?? 'middle';
  const top =
    valign === 'top' ? inner.y : valign === 'bottom' ? inner.y + inner.height - blockHeight : inner.y + (inner.height - blockHeight) / 2;

  const blockLeft = anchor === 'start' ? anchorX : anchor === 'end' ? anchorX - blockWidth : anchorX - blockWidth / 2;
  const textBounds: Rect = { x: blockLeft, y: top, width: blockWidth, height: blockHeight };

  const parts: string[] = [];
  const background = color(style.labelBackgroundColor, 'none');
  const border = color(style.labelBorderColor, 'none');
  if (background !== 'none' || border !== 'none') {
    parts.push(
      el('rect', {
        class: 'label-background',
        x: textBounds.x - 2,
        y: textBounds.y,
        width: textBounds.width + 4,
        height: textBounds.height,
        fill: background,
        stroke: border,
      }),
    );
  }

  const tspans = text
    .map((line, i) => {
      const baseline = top + i * lineHeight + (lineHeight - base.size) / 2 + base.size * 0.85;
      const position = { x: anchorX, y: baseline };
      if (line.length === 0) return el('tspan', position, ' ');
      return line.map((run, j) => el('tspan', { ...(j === 0 ? position : {}), ...runAttrs(run, base) }, escapeXml(run.text))).join('');
    })
    .join('');
  parts.push(
    el(
      'text',
      {
        'font-family': base.family,
        'font-size': base.size,
        'font-weight': base.bold ? 'bold' : undefined,
        'font-style': base.italic ? 'italic' : undefined,
        'text-decoration': decoration(base.underline, base.strike),
        'text-anchor': anchor,
        fill: base.color,
        'xml:space': 'preserve',
      },
      tspans,
    ),
  );

  const transform = horizontal ? undefined : `rotate(-90 ${n(c.x)} ${n(c.y)})`;
  const bounds = horizontal
    ? textBounds
    : {
        x: c.x + (textBounds.y - c.y),
        y: c.y - (textBounds.x + textBounds.width - c.x),
        width: textBounds.height,
        height: textBounds.width,
      };
  return { svg: el('g', { class: 'label', transform }, parts), bounds };
}

function decoration(underline: boolean, strike: boolean): string | undefined {
  const parts = [underline && 'underline', strike && 'line-through'].filter(Boolean);
  return parts.length > 0 ? parts.join(' ') : undefined;
}

/** Attributes a run needs on top of the label's base font. */
function runAttrs(run: TextRun, base: BaseFont): Attrs {
  const bold = run.bold ?? base.bold;
  const italic = run.italic ?? base.italic;
  const underline = run.underline ?? base.underline;
  const strike = run.strike ?? base.strike;
  const decorationChanged = underline !== base.underline || strike !== base.strike;
  return {
    'font-family': run.family !== undefined && run.family !== base.family ? run.family : undefined,
    'font-weight': bold !== base.bold ? (bold ? 'bold' : 'normal') : undefined,
    'font-style': italic !== base.italic ? (italic ? 'italic' : 'normal') : undefined,
    'text-decoration': decorationChanged ? (decoration(underline, strike) ?? 'none') : undefined,
    fill: run.color !== undefined && run.color !== base.color ? run.color : undefined,
  };
}
