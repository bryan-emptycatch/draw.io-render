import { isKnownMarker, pathData, renderMarker, routeEdge, shorten, type Terminal } from './edges.ts';
import { boundsOfPoints, center, pointOnEdge, rectCorners, unionRect } from './geometry.ts';
import type { Cell, Page, Point, Rect } from './model.ts';
import { shapes, type ShapeDefinition } from './shapes.ts';
import { color, flag, num, resolveStyle, type Style } from './style.ts';
import { attrs, cssIdent, el, n, type Attrs } from './svg.ts';
import { fontFaceCss, fontMeasurer, type FontFile } from './fonts.ts';
import { labelLines, renderLabel, estimateTextWidth, type TextMeasurer } from './text.ts';

export interface RenderOptions {
  /** Space around the drawing, in pixels. Default 10. */
  padding?: number;
  /** Background color. Defaults to the page background, or none. */
  background?: string;
  /** Prefix for element ids, so several rendered pages can share one HTML document. Default `cell-`. */
  idPrefix?: string;
  /** Called for each thing that could not be drawn faithfully (unknown shapes, arrows, ...). */
  onWarning?: (message: string) => void;
  /**
   * Fonts to embed in the SVG as `@font-face` rules, so it looks the same where
   * they are not installed. Labels in these families are also measured with the
   * fonts' real character widths (TTF, OTF and WOFF; WOFF2 is embedded only).
   */
  fonts?: FontFile[];
  /**
   * Measure text yourself, for example with opentype.js or a canvas, for exact
   * wrapping and alignment. Takes precedence over the widths read from `fonts`.
   */
  measureText?: TextMeasurer;
  /**
   * Give each cell the custom properties (`data-*` attributes) of its groups and
   * containers, unless it sets them itself. `true` for all properties, or a list
   * of property names.
   */
  inheritAttributes?: boolean | string[];
}

const ZERO: Rect = { x: 0, y: 0, width: 0, height: 0 };

/** Render one page of a parsed document to an SVG string. */
export function renderPage(page: Page, options: RenderOptions = {}): string {
  return new PageRenderer(page, options).render();
}

class PageRenderer {
  private readonly styles = new Map<Cell, Style>();
  private readonly bounds = new Map<Cell, Rect>();
  private readonly routes = new Map<Cell, Point[]>();
  private readonly routing = new Set<Cell>();
  private readonly warned = new Set<string>();
  private readonly defs: string[] = [];
  private readonly idPrefix: string;
  private readonly page: Page;
  private readonly options: RenderOptions;
  private readonly measure: TextMeasurer;
  private extent: Rect | undefined;

  constructor(page: Page, options: RenderOptions) {
    this.page = page;
    this.options = options;
    this.idPrefix = options.idPrefix ?? 'cell-';
    this.measure = options.measureText ?? fontMeasurer(options.fonts ?? [], estimateTextWidth);
  }

  render(): string {
    const layers = this.page.root.children.map((layer) => this.renderLayer(layer)).join('');

    const padding = this.options.padding ?? 10;
    const e = this.extent ?? ZERO;
    const view = { x: e.x - padding, y: e.y - padding, width: e.width + 2 * padding, height: e.height + 2 * padding };

    const background = color(this.options.background ?? this.page.background, 'none');
    const backgroundRect =
      background === 'none' ? '' : el('rect', { class: 'background', ...view, fill: background });

    const fonts = this.options.fonts?.length ? fontFaceCss(this.options.fonts) : '';
    if (fonts) this.defs.unshift(`<style><![CDATA[\n${fonts}\n]]></style>`);
    const defs = this.defs.length > 0 ? `<defs>${this.defs.join('')}</defs>` : '';

    return (
      `<svg${attrs({
        xmlns: 'http://www.w3.org/2000/svg',
        width: view.width,
        height: view.height,
        viewBox: `${n(view.x)} ${n(view.y)} ${n(view.width)} ${n(view.height)}`,
        class: 'drawio-page',
        'data-page-id': this.page.id,
        'data-page-name': this.page.name,
      })}>` +
      defs +
      backgroundRect +
      layers +
      '</svg>'
    );
  }

  // --- layout -------------------------------------------------------------

  private style(cell: Cell): Style {
    let style = this.styles.get(cell);
    if (!style) {
      style = resolveStyle(cell);
      this.styles.set(cell, style);
    }
    return style;
  }

  private shape(cell: Cell): ShapeDefinition {
    const name = this.style(cell).shape ?? 'rectangle';
    const shape = shapes.get(name);
    if (shape) return shape;
    this.warn(`Unsupported shape "${name}" drawn as a rectangle`);
    return shapes.get('rectangle')!;
  }

  /** True for cells whose geometry is relative to their parent's (vertices and groups, not layers). */
  private isContainer(cell: Cell | undefined): cell is Cell {
    return !!cell && !!cell.parent?.parent && !cell.edge;
  }

  /** Absolute bounds of a vertex. */
  private boundsOf(cell: Cell): Rect {
    const cached = this.bounds.get(cell);
    if (cached) return cached;
    const g = cell.geometry;
    let result: Rect;
    if (!g) {
      result = ZERO;
    } else if (cell.parent?.edge && g.relative) {
      const p = pointOnEdge(this.routeOf(cell.parent), g.x, g.y, g.offset);
      result = { x: p.x, y: p.y, width: g.width, height: g.height };
    } else if (this.isContainer(cell.parent)) {
      const pb = this.boundsOf(cell.parent);
      const x = g.relative ? pb.x + g.x * pb.width + (g.offset?.x ?? 0) : pb.x + g.x;
      const y = g.relative ? pb.y + g.y * pb.height + (g.offset?.y ?? 0) : pb.y + g.y;
      result = { x, y, width: g.width, height: g.height };
    } else {
      result = { x: g.x, y: g.y, width: g.width, height: g.height };
    }
    this.bounds.set(cell, result);
    return result;
  }

  /** Offset that an edge's own points (waypoints, loose ends) are relative to. */
  private originOf(edge: Cell): Point {
    if (!this.isContainer(edge.parent)) return { x: 0, y: 0 };
    const b = this.boundsOf(edge.parent);
    return { x: b.x, y: b.y };
  }

  private terminal(id: string | undefined): Terminal | undefined {
    const cell = id !== undefined ? this.page.cells.get(id) : undefined;
    if (!cell) return undefined;
    if (cell.edge) {
      // Edge-to-edge connection: attach to the middle of the other edge.
      const route = this.routing.has(cell) ? [] : this.routeOf(cell);
      const mid = pointOnEdge(route, 0, 0);
      return { bounds: { ...mid, width: 0, height: 0 }, shape: shapes.get('rectangle')!, style: {} };
    }
    return { bounds: this.boundsOf(cell), shape: this.shape(cell), style: this.style(cell) };
  }

  private routeOf(edge: Cell): Point[] {
    const cached = this.routes.get(edge);
    if (cached) return cached;
    this.routing.add(edge);
    const o = this.originOf(edge);
    const shift = (p: Point): Point => ({ x: p.x + o.x, y: p.y + o.y });
    const g = edge.geometry;
    const route = routeEdge(
      {
        source: this.terminal(edge.sourceId),
        target: this.terminal(edge.targetId),
        sourcePoint: g?.sourcePoint && shift(g.sourcePoint),
        targetPoint: g?.targetPoint && shift(g.targetPoint),
        waypoints: (g?.points ?? []).map(shift),
      },
      this.style(edge),
    );
    this.routing.delete(edge);
    this.routes.set(edge, route);
    return route;
  }

  // --- drawing ------------------------------------------------------------

  private renderLayer(layer: Cell): string {
    if (!layer.visible) return '';
    return el(
      'g',
      { class: 'layer', id: this.idPrefix + layer.id, 'data-cell-id': layer.id, 'data-layer': layer.value || undefined },
      layer.children.map((c) => this.renderCell(c)),
    );
  }

  private renderCell(cell: Cell): string {
    if (!cell.visible) return '';
    if (cell.edge) return this.renderEdge(cell);
    return this.renderVertex(cell);
  }

  private renderChildren(cell: Cell): string {
    return cell.collapsed ? '' : cell.children.map((c) => this.renderCell(c)).join('');
  }

  private groupAttrs(cell: Cell, kind: 'vertex' | 'edge', typeClass: string): Attrs {
    const classes = ['cell', kind, cssIdent(typeClass), ...cell.tags.map((t) => `tag-${cssIdent(t)}`)];
    const data: Attrs = {};
    for (const [key, value] of Object.entries(this.attributesOf(cell))) {
      data[`data-${key.replace(/[^A-Za-z0-9_.-]/g, '-')}`] = value;
    }
    return { id: this.idPrefix + cell.id, class: classes.join(' '), 'data-cell-id': cell.id, ...data };
  }

  /** A cell's custom properties, plus those it inherits when `inheritAttributes` is on. */
  private attributesOf(cell: Cell): Record<string, string> {
    const inherit = this.options.inheritAttributes;
    if (!inherit) return cell.attributes;
    const merged: Record<string, string> = {};
    const chain: Cell[] = [];
    for (let c: Cell | undefined = cell.parent; c; c = c.parent) chain.unshift(c);
    for (const ancestor of chain) {
      for (const [key, value] of Object.entries(ancestor.attributes)) {
        if (inherit === true || inherit.includes(key)) merged[key] = value;
      }
    }
    return { ...merged, ...cell.attributes };
  }

  private renderVertex(cell: Cell): string {
    const style = this.style(cell);
    const shape = this.shape(cell);
    const b = this.boundsOf(cell);
    const shapeName = style.shape ?? 'rectangle';

    // Nothing to paint (text, groups): leave the shape out so CSS for shapes does not reveal it.
    const paint = this.paint(style);
    const body = paint.fill === 'none' && paint.stroke === 'none' ? '' : shape.render({ bounds: b, style, paint, measure: this.measure });
    const label = this.vertexLabel(cell, style, shape, b);

    const rotation = num(style, 'rotation', 0) % 360;
    const c = center(b);
    const rotate = (p: Point): Point => {
      const rad = (rotation * Math.PI) / 180;
      const dx = p.x - c.x;
      const dy = p.y - c.y;
      return { x: c.x + dx * Math.cos(rad) - dy * Math.sin(rad), y: c.y + dx * Math.sin(rad) + dy * Math.cos(rad) };
    };
    if (body) this.grow(rotation ? boundsOfPoints(rectCorners(b).map(rotate)) : b);
    if (label) this.grow(rotation ? boundsOfPoints(rectCorners(label.bounds).map(rotate)) : label.bounds);

    let content = body + (label?.svg ?? '');
    if (rotation && content) content = el('g', { transform: `rotate(${n(rotation)} ${n(c.x)} ${n(c.y)})` }, content);

    return el('g', this.groupAttrs(cell, 'vertex', `shape-${shapeName}`), content + this.renderChildren(cell));
  }

  private vertexLabel(cell: Cell, style: Style, shape: ShapeDefinition, b: Rect) {
    const lines = labelLines(cell.value, style);
    if (lines.length === 0) return undefined;
    const box = { ...(shape.labelBounds ? shape.labelBounds(b, style) : b) };
    if (style.labelPosition === 'left') box.x -= b.width;
    if (style.labelPosition === 'right') box.x += b.width;
    if (style.verticalLabelPosition === 'top') box.y -= b.height;
    if (style.verticalLabelPosition === 'bottom') box.y += b.height;
    const labelStyle = shape.labelBounds ? { ...style, verticalAlign: 'middle' } : style;
    return renderLabel(lines, { box, style: labelStyle, wrap: style.whiteSpace === 'wrap', measure: this.measure });
  }

  private renderEdge(edge: Cell): string {
    const style = this.style(edge);
    let points = this.routeOf(edge);
    if (points.length < 2) {
      this.warn(`Edge ${edge.id} has no endpoints and was skipped`);
      return '';
    }
    const stroke = color(style.strokeColor, '#000000');
    const strokeWidth = num(style, 'strokeWidth', 1);
    this.grow(boundsOfPoints(points)!);

    const markers: string[] = [];
    for (const position of ['start', 'end'] as const) {
      const type = style[`${position}Arrow`] ?? 'none';
      if (!isKnownMarker(type)) {
        this.warn(`Unsupported arrow "${type}" omitted`);
        continue;
      }
      const atEnd = position === 'end';
      const tip = atEnd ? points[points.length - 1]! : points[0]!;
      const from = atEnd ? points[points.length - 2]! : points[1]!;
      const marker = renderMarker(
        type,
        tip,
        from,
        num(style, `${position}Size`, 6),
        flag(style, `${position}Fill`, true),
        { stroke, strokeWidth },
        position,
      );
      if (!marker) continue;
      markers.push(marker.svg);
      points = shorten(points, atEnd, marker.inset);
      const r = num(style, `${position}Size`, 6) + strokeWidth;
      this.grow({ x: tip.x - r, y: tip.y - r, width: 2 * r, height: 2 * r });
    }

    const line = el('path', {
      class: 'line',
      d: pathData(points, style),
      fill: 'none',
      stroke,
      'stroke-width': strokeWidth,
      'stroke-dasharray': this.dash(style),
      opacity: this.opacity(style.opacity),
      'stroke-opacity': this.opacity(style.strokeOpacity),
    });

    const route = this.routeOf(edge);
    const g = edge.geometry;
    const anchor = pointOnEdge(route, g?.x ?? 0, g?.y ?? 0, g?.offset);
    const label = renderLabel(labelLines(edge.value, style), {
      box: { ...anchor, width: 0, height: 0 },
      style: { ...style, spacing: '0' },
      wrap: false,
      measure: this.measure,
    });
    if (label) this.grow(label.bounds);

    return el(
      'g',
      this.groupAttrs(edge, 'edge', `edge-style-${style.edgeStyle ?? 'straight'}`),
      line + markers.join('') + (label?.svg ?? '') + this.renderChildren(edge),
    );
  }

  private paint(style: Style): Attrs {
    let fill = color(style.fillColor, '#ffffff');
    const gradient = color(style.gradientColor, 'none');
    if (fill !== 'none' && gradient !== 'none') fill = this.gradient(fill, gradient, style.gradientDirection);
    return {
      class: 'shape',
      fill,
      stroke: color(style.strokeColor, '#000000'),
      'stroke-width': num(style, 'strokeWidth', 1),
      'stroke-dasharray': this.dash(style),
      opacity: this.opacity(style.opacity),
      'fill-opacity': this.opacity(style.fillOpacity),
      'stroke-opacity': this.opacity(style.strokeOpacity),
    };
  }

  private gradient(from: string, to: string, direction: string | undefined): string {
    const id = `${this.idPrefix}gradient-${this.defs.length}`;
    const vector =
      direction === 'north'
        ? { x1: 0, y1: 1, x2: 0, y2: 0 }
        : direction === 'east'
          ? { x1: 0, y1: 0, x2: 1, y2: 0 }
          : direction === 'west'
            ? { x1: 1, y1: 0, x2: 0, y2: 0 }
            : { x1: 0, y1: 0, x2: 0, y2: 1 };
    this.defs.push(
      el('linearGradient', { id, ...vector }, [
        el('stop', { offset: 0, 'stop-color': from }),
        el('stop', { offset: 1, 'stop-color': to }),
      ]),
    );
    return `url(#${id})`;
  }

  private dash(style: Style): string | undefined {
    if (!flag(style, 'dashed')) return undefined;
    const width = flag(style, 'fixDash') ? 1 : num(style, 'strokeWidth', 1);
    const pattern = (style.dashPattern ?? '3 3').split(/\s+/).map(Number).filter(Number.isFinite);
    return pattern.map((v) => n(v * width)).join(' ');
  }

  private opacity(value: string | undefined): number | undefined {
    if (value === undefined) return undefined;
    const o = Number.parseFloat(value);
    return Number.isFinite(o) && o < 100 ? Math.max(0, o) / 100 : undefined;
  }

  private grow(r: Rect | undefined): void {
    if (r) this.extent = unionRect(this.extent, r);
  }

  private warn(message: string): void {
    if (this.warned.has(message)) return;
    this.warned.add(message);
    this.options.onWarning?.(message);
  }
}
