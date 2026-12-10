import { ellipsePerimeter, polygonPerimeter, rectCorners, center } from './geometry.ts';
import type { Point, Rect } from './model.ts';
import { color, flag, num, type Style } from './style.ts';
import { el, n, pointsAttr, type Attrs } from './svg.ts';

export interface ShapeContext {
  bounds: Rect;
  style: Style;
  /** Fill, stroke, dash and opacity attributes, plus `class="shape"`. */
  paint: Attrs;
}

/**
 * How one draw.io `shape=` value is drawn. Register more in {@link shapes} to
 * support more of draw.io's shape library.
 */
export interface ShapeDefinition {
  /** SVG markup for the shape itself (not its label). */
  render(ctx: ShapeContext): string;
  /** Point on the outline that a line from the center toward `toward` meets. Defaults to the bounding box. */
  perimeter?(bounds: Rect, style: Style, toward: Point): Point;
  /** Area the label is laid out in. Defaults to the bounds. */
  labelBounds?(bounds: Rect, style: Style): Rect;
}

function polygonShape(outline: (b: Rect, style: Style) => Point[]): ShapeDefinition {
  return {
    render: ({ bounds, style, paint }) => el('polygon', { ...paint, points: pointsAttr(outline(bounds, style)) }),
    perimeter: (bounds, style, toward) => polygonPerimeter(outline(bounds, style), center(bounds), toward),
  };
}

function rectangle({ bounds: b, style, paint }: ShapeContext): string {
  let r = 0;
  if (flag(style, 'rounded')) {
    r = flag(style, 'absoluteArcSize')
      ? Math.min(b.width / 2, b.height / 2, num(style, 'arcSize', 20) / 2)
      : Math.min(b.width, b.height) * (num(style, 'arcSize', 15) / 100);
  }
  return el('rect', { ...paint, x: b.x, y: b.y, width: b.width, height: b.height, rx: r || undefined });
}

const rectangleShape: ShapeDefinition = { render: rectangle };

const ellipseShape: ShapeDefinition = {
  render: ({ bounds: b, paint }) =>
    el('ellipse', { ...paint, cx: b.x + b.width / 2, cy: b.y + b.height / 2, rx: b.width / 2, ry: b.height / 2 }),
  perimeter: (bounds, _style, toward) => ellipsePerimeter(bounds, toward),
};

function triangleOutline(b: Rect, style: Style): Point[] {
  const { x, y, width: w, height: h } = b;
  switch (style.direction) {
    case 'north':
      return [{ x, y: y + h }, { x: x + w / 2, y }, { x: x + w, y: y + h }];
    case 'south':
      return [{ x, y }, { x: x + w, y }, { x: x + w / 2, y: y + h }];
    case 'west':
      return [{ x: x + w, y }, { x, y: y + h / 2 }, { x: x + w, y: y + h }];
    default:
      return [{ x, y }, { x: x + w, y: y + h / 2 }, { x, y: y + h }];
  }
}

function cylinder({ bounds: b, style, paint }: ShapeContext): string {
  const dy = Math.min(num(style, 'size', 15), b.height / 2);
  const rx = b.width / 2;
  const { x, y, width: w, height: h } = b;
  const body =
    `M${n(x)},${n(y + dy)} A${n(rx)},${n(dy)} 0 0 1 ${n(x + w)},${n(y + dy)} ` +
    `V${n(y + h - dy)} A${n(rx)},${n(dy)} 0 0 1 ${n(x)},${n(y + h - dy)} Z`;
  const rim = `M${n(x)},${n(y + dy)} A${n(rx)},${n(dy)} 0 0 0 ${n(x + w)},${n(y + dy)}`;
  return el('path', { ...paint, d: body }) + el('path', { ...paint, fill: 'none', d: rim });
}

function swimlaneHeader(b: Rect, style: Style): Rect {
  const size = num(style, 'startSize', 23);
  return flag(style, 'horizontal', true)
    ? { x: b.x, y: b.y, width: b.width, height: Math.min(size, b.height) }
    : { x: b.x, y: b.y, width: Math.min(size, b.width), height: b.height };
}

function swimlane({ bounds: b, style, paint }: ShapeContext): string {
  const header = swimlaneHeader(b, style);
  const horizontal = flag(style, 'horizontal', true);
  const body: Rect = horizontal
    ? { x: b.x, y: header.y + header.height, width: b.width, height: b.height - header.height }
    : { x: header.x + header.width, y: b.y, width: b.width - header.width, height: b.height };
  const bodyFill = color(style.swimlaneFillColor, 'none');
  const divider = horizontal
    ? { x1: b.x, y1: body.y, x2: b.x + b.width, y2: body.y }
    : { x1: body.x, y1: b.y, x2: body.x, y2: b.y + b.height };
  return [
    el('rect', { ...paint, stroke: 'none', x: header.x, y: header.y, width: header.width, height: header.height }),
    bodyFill === 'none'
      ? ''
      : el('rect', { ...paint, stroke: 'none', fill: bodyFill, x: body.x, y: body.y, width: body.width, height: body.height }),
    el('rect', { ...paint, fill: 'none', x: b.x, y: b.y, width: b.width, height: b.height }),
    el('line', { ...paint, fill: 'none', ...divider }),
  ].join('');
}

function image({ bounds: b, style, paint }: ShapeContext): string {
  let href = style.image ?? '';
  // draw.io drops `;base64` from data URIs because `;` separates style keys.
  href = href.replace(/^data:([\w/+.-]+),(?!.*;base64)/, (_m, mime: string) => `data:${mime};base64,`);
  if (!href) return rectangle({ bounds: b, style, paint });
  const fit = flag(style, 'imageAspect', true) ? 'xMidYMid meet' : 'none';
  return el('image', { class: paint.class, x: b.x, y: b.y, width: b.width, height: b.height, href, preserveAspectRatio: fit });
}

/** The shapes this renderer can draw, keyed by draw.io's `shape=` value. */
export const shapes = new Map<string, ShapeDefinition>([
  ['rectangle', rectangleShape],
  ['rect', rectangleShape],
  ['label', rectangleShape],
  ['ellipse', ellipseShape],
  [
    'doubleEllipse',
    {
      render: ({ bounds: b, style, paint }) => {
        const inset = Math.max(4, num(style, 'strokeWidth', 1) + 3);
        const cx = b.x + b.width / 2;
        const cy = b.y + b.height / 2;
        return (
          el('ellipse', { ...paint, cx, cy, rx: b.width / 2, ry: b.height / 2 }) +
          el('ellipse', { ...paint, fill: 'none', cx, cy, rx: Math.max(0, b.width / 2 - inset), ry: Math.max(0, b.height / 2 - inset) })
        );
      },
      perimeter: (bounds, _style, toward) => ellipsePerimeter(bounds, toward),
    },
  ],
  [
    'rhombus',
    polygonShape(({ x, y, width: w, height: h }) => [
      { x: x + w / 2, y },
      { x: x + w, y: y + h / 2 },
      { x: x + w / 2, y: y + h },
      { x, y: y + h / 2 },
    ]),
  ],
  ['triangle', polygonShape(triangleOutline)],
  [
    'hexagon',
    polygonShape(({ x, y, width: w, height: h }, style) => {
      const s = w * num(style, 'size', 0.25);
      return [
        { x: x + s, y },
        { x: x + w - s, y },
        { x: x + w, y: y + h / 2 },
        { x: x + w - s, y: y + h },
        { x: x + s, y: y + h },
        { x, y: y + h / 2 },
      ];
    }),
  ],
  [
    'parallelogram',
    polygonShape(({ x, y, width: w, height: h }, style) => {
      const s = w * num(style, 'size', 0.2);
      return [{ x: x + s, y }, { x: x + w, y }, { x: x + w - s, y: y + h }, { x, y: y + h }];
    }),
  ],
  ['cylinder', { render: cylinder }],
  ['cylinder3', { render: cylinder }],
  ['swimlane', { render: swimlane, labelBounds: swimlaneHeader }],
  [
    'line',
    {
      render: ({ bounds: b, paint }) =>
        el('line', { ...paint, x1: b.x, y1: b.y + b.height / 2, x2: b.x + b.width, y2: b.y + b.height / 2 }),
    },
  ],
  ['image', { render: image }],
  ['group', { render: () => '' }],
]);

export function perimeterPoint(shape: ShapeDefinition, bounds: Rect, style: Style, toward: Point): Point {
  if (bounds.width === 0 && bounds.height === 0) return { x: bounds.x, y: bounds.y };
  return shape.perimeter
    ? shape.perimeter(bounds, style, toward)
    : polygonPerimeter(rectCorners(bounds), center(bounds), toward);
}
