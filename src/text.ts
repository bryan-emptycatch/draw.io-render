import { center } from './geometry.ts';
import type { Rect } from './model.ts';
import { color, flag, num, type Style } from './style.ts';
import { el, escapeXml, n } from './svg.ts';

/** Rough average glyph width as a fraction of font size, for wrapping and backgrounds. */
const CHAR_WIDTH = 0.55;
const LINE_HEIGHT = 1.2;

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

/** Flatten an HTML label to text lines. Inline formatting is dropped. */
export function htmlToText(html: string): string {
  const text = html
    .replace(/\r?\n/g, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(div|p|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<(div|p|li|h[1-6]|tr)(\s[^>]*)?>/gi, '\n')
    .replace(/<[^>]*>/g, '');
  return decodeEntities(text)
    .replace(/[ \t]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

export function labelLines(value: string, style: Style): string[] {
  const text = flag(style, 'html') ? htmlToText(value) : value;
  return text === '' ? [] : text.split('\n');
}

export function estimateWidth(text: string, fontSize: number): number {
  return text.length * fontSize * CHAR_WIDTH;
}

/** Greedy word wrap using an estimated glyph width. */
export function wrapLines(lines: string[], width: number, fontSize: number): string[] {
  const maxChars = Math.max(1, Math.floor(width / (fontSize * CHAR_WIDTH)));
  const out: string[] = [];
  for (const line of lines) {
    let current = '';
    for (const word of line.split(' ')) {
      const candidate = current ? `${current} ${word}` : word;
      if (candidate.length > maxChars && current) {
        out.push(current);
        current = word;
      } else {
        current = candidate;
      }
    }
    out.push(current);
  }
  return out;
}

export interface LabelOptions {
  /** Area to align the text in. A zero-size box centers text on a point. */
  box: Rect;
  style: Style;
  /** Wrap to the box width when the style says `whiteSpace=wrap`. */
  wrap: boolean;
}

export interface RenderedLabel {
  svg: string;
  /** Approximate area the label covers, for computing the drawing's extent. */
  bounds: Rect;
}

/** Lay out and draw a label. Returns undefined when there is no text. */
export function renderLabel(lines: string[], { box, style, wrap }: LabelOptions): RenderedLabel | undefined {
  if (lines.length === 0 || flag(style, 'noLabel')) return undefined;

  const fontSize = num(style, 'fontSize', 12);
  const fontStyle = num(style, 'fontStyle', 0);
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

  const text = wrap && inner.width > 0 ? wrapLines(lines, inner.width, fontSize) : lines;
  const lineHeight = fontSize * LINE_HEIGHT;
  const blockHeight = text.length * lineHeight;
  const blockWidth = Math.max(...text.map((l) => estimateWidth(l, fontSize)));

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

  const decorations = [(fontStyle & 4) !== 0 && 'underline', (fontStyle & 8) !== 0 && 'line-through'].filter(Boolean);
  const tspans = text
    .map((line, i) => {
      const baseline = top + i * lineHeight + (lineHeight - fontSize) / 2 + fontSize * 0.85;
      return `<tspan x="${n(anchorX)}" y="${n(baseline)}">${escapeXml(line) || ' '}</tspan>`;
    })
    .join('');
  parts.push(
    el(
      'text',
      {
        'font-family': style.fontFamily ?? 'Helvetica',
        'font-size': fontSize,
        'font-weight': (fontStyle & 1) !== 0 ? 'bold' : undefined,
        'font-style': (fontStyle & 2) !== 0 ? 'italic' : undefined,
        'text-decoration': decorations.length > 0 ? decorations.join(' ') : undefined,
        'text-anchor': anchor,
        fill: color(style.fontColor, '#000000'),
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
