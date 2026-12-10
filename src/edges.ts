import { center, distance } from './geometry.ts';
import type { Point, Rect } from './model.ts';
import { perimeterPoint, type ShapeDefinition } from './shapes.ts';
import { flag, num, type Style } from './style.ts';
import { el, n, pointsAttr, type Attrs } from './svg.ts';

/** The cell an edge end is attached to. */
export interface Terminal {
  bounds: Rect;
  shape: ShapeDefinition;
  style: Style;
}

export interface EdgeEnds {
  source?: Terminal;
  target?: Terminal;
  /** Loose end points, used when an end is not attached to a cell. */
  sourcePoint?: Point;
  targetPoint?: Point;
  waypoints: Point[];
}

type Axis = 'h' | 'v';

const ORTHOGONAL_STYLES = new Set([
  'orthogonalEdgeStyle',
  'elbowEdgeStyle',
  'segmentEdgeStyle',
  'entityRelationEdgeStyle',
]);

/** Compute the polyline an edge is drawn along, in absolute coordinates. */
export function routeEdge(ends: EdgeEnds, style: Style): Point[] {
  const sourcePort = portPoint(ends.source, style, 'exit');
  const targetPort = portPoint(ends.target, style, 'entry');
  const edgeStyle = style.edgeStyle ?? '';

  if (ORTHOGONAL_STYLES.has(edgeStyle) && (ends.source || ends.target)) {
    let forced: Axis | undefined;
    if (edgeStyle === 'elbowEdgeStyle') forced = style.elbow === 'vertical' ? 'v' : 'h';
    if (edgeStyle === 'entityRelationEdgeStyle') forced = 'h';
    return simplify(routeOrthogonal(ends, sourcePort, targetPort, forced));
  }
  return simplify(routeStraight(ends, sourcePort, targetPort));
}

interface Port {
  point: Point;
  axis: Axis;
}

/** A fixed connection point from `exitX`/`exitY` (or `entryX`/`entryY`), if the style sets one. */
function portPoint(terminal: Terminal | undefined, style: Style, prefix: 'exit' | 'entry'): Port | undefined {
  if (!terminal || style[`${prefix}X`] === undefined || style[`${prefix}Y`] === undefined) return undefined;
  const fx = num(style, `${prefix}X`, 0.5);
  const fy = num(style, `${prefix}Y`, 0.5);
  const b = terminal.bounds;
  const point = {
    x: b.x + fx * b.width + num(style, `${prefix}Dx`, 0),
    y: b.y + fy * b.height + num(style, `${prefix}Dy`, 0),
  };
  // Leave along the axis of the nearest side.
  const distX = Math.min(fx, 1 - fx) * b.width;
  const distY = Math.min(fy, 1 - fy) * b.height;
  return { point, axis: distX <= distY ? 'h' : 'v' };
}

function terminalCenter(terminal: Terminal | undefined, loose: Point | undefined): Point {
  if (terminal) return center(terminal.bounds);
  return loose ?? { x: 0, y: 0 };
}

function routeStraight(ends: EdgeEnds, sourcePort?: Port, targetPort?: Port): Point[] {
  const { source, target, waypoints } = ends;
  const sourceRef = sourcePort?.point ?? terminalCenter(source, ends.sourcePoint);
  const targetRef = targetPort?.point ?? terminalCenter(target, ends.targetPoint);

  const start =
    sourcePort?.point ??
    (source
      ? perimeterPoint(source.shape, source.bounds, source.style, waypoints[0] ?? targetRef)
      : sourceRef);
  const end =
    targetPort?.point ??
    (target
      ? perimeterPoint(target.shape, target.bounds, target.style, waypoints[waypoints.length - 1] ?? sourceRef)
      : targetRef);
  return [start, ...waypoints, end];
}

function routeOrthogonal(ends: EdgeEnds, sourcePort?: Port, targetPort?: Port, forced?: Axis): Point[] {
  const { source, target, waypoints } = ends;
  const sb = source?.bounds ?? pointRect(ends.sourcePoint);
  const tb = target?.bounds ?? pointRect(ends.targetPoint);

  if (waypoints.length > 0) {
    const first = waypoints[0]!;
    const last = waypoints[waypoints.length - 1]!;
    const start = sourcePort ?? sideFacing(sb, first, forced);
    const end = targetPort ?? sideFacing(tb, last, forced);
    const points: Point[] = [start.point];
    let axis = start.axis;
    for (const next of [...waypoints, end.point]) {
      const prev = points[points.length - 1]!;
      if (prev.x !== next.x && prev.y !== next.y) {
        points.push(axis === 'v' ? { x: prev.x, y: next.y } : { x: next.x, y: prev.y });
        axis = axis === 'v' ? 'h' : 'v';
      } else {
        axis = prev.x === next.x ? 'v' : 'h';
      }
      points.push(next);
    }
    return points;
  }

  if (!sourcePort && !targetPort) {
    const straight = straightBetween(sb, tb, forced);
    if (straight) return straight;
  }

  const tc = center(tb);
  const sc = center(sb);
  const start = sourcePort ?? sideFacing(sb, targetPort?.point ?? tc, forced);
  const end = targetPort ?? sideFacing(tb, start.point, forced ?? start.axis);
  return connect(start, end);
}

/** A single straight segment when the two boxes overlap along one axis. */
function straightBetween(a: Rect, b: Rect, forced?: Axis): Point[] | undefined {
  const overlapX = [Math.max(a.x, b.x), Math.min(a.x + a.width, b.x + b.width)] as const;
  const overlapY = [Math.max(a.y, b.y), Math.min(a.y + a.height, b.y + b.height)] as const;
  if (forced !== 'h' && overlapX[0] <= overlapX[1]) {
    const x = (overlapX[0] + overlapX[1]) / 2;
    if (a.y + a.height <= b.y) return [{ x, y: a.y + a.height }, { x, y: b.y }];
    if (b.y + b.height <= a.y) return [{ x, y: a.y }, { x, y: b.y + b.height }];
  }
  if (forced !== 'v' && overlapY[0] <= overlapY[1]) {
    const y = (overlapY[0] + overlapY[1]) / 2;
    if (a.x + a.width <= b.x) return [{ x: a.x + a.width, y }, { x: b.x, y }];
    if (b.x + b.width <= a.x) return [{ x: a.x, y }, { x: b.x + b.width, y }];
  }
  return undefined;
}

/** The middle of the side of `r` that faces `toward`. */
function sideFacing(r: Rect, toward: Point, forced?: Axis): Port {
  const c = center(r);
  const dx = toward.x - c.x;
  const dy = toward.y - c.y;
  const axis = forced ?? (Math.abs(dx) * r.height >= Math.abs(dy) * r.width ? 'h' : 'v');
  if (axis === 'h') return { axis, point: { x: dx >= 0 ? r.x + r.width : r.x, y: c.y } };
  return { axis, point: { x: c.x, y: dy >= 0 ? r.y + r.height : r.y } };
}

/** Join two ports with horizontal and vertical segments only. */
function connect(a: Port, b: Port): Point[] {
  const p = a.point;
  const q = b.point;
  if (a.axis === 'h' && b.axis === 'h') {
    const mx = (p.x + q.x) / 2;
    return [p, { x: mx, y: p.y }, { x: mx, y: q.y }, q];
  }
  if (a.axis === 'v' && b.axis === 'v') {
    const my = (p.y + q.y) / 2;
    return [p, { x: p.x, y: my }, { x: q.x, y: my }, q];
  }
  return a.axis === 'h' ? [p, { x: q.x, y: p.y }, q] : [p, { x: p.x, y: q.y }, q];
}

function pointRect(p: Point | undefined): Rect {
  return { x: p?.x ?? 0, y: p?.y ?? 0, width: 0, height: 0 };
}

/** Drop repeated points and points in the middle of a straight run. */
function simplify(points: Point[]): Point[] {
  const out: Point[] = [];
  for (const p of points) {
    const prev = out[out.length - 1];
    if (prev && distance(prev, p) < 0.01) continue;
    const before = out[out.length - 2];
    if (prev && before && Math.abs((prev.x - before.x) * (p.y - prev.y) - (prev.y - before.y) * (p.x - prev.x)) < 0.01) {
      const dot = (prev.x - before.x) * (p.x - prev.x) + (prev.y - before.y) * (p.y - prev.y);
      if (dot >= 0) out.pop();
    }
    out.push(p);
  }
  return out;
}

/** SVG path data for a polyline, with optional rounded corners or curves. */
export function pathData(points: readonly Point[], style: Style): string {
  if (points.length === 0) return '';
  const first = points[0]!;
  let d = `M${n(first.x)},${n(first.y)}`;
  const curved = flag(style, 'curved');
  const rounded = flag(style, 'rounded');

  if (curved && points.length > 2) {
    for (let i = 1; i < points.length - 1; i++) {
      const p = points[i]!;
      const next = points[i + 1]!;
      const end = i === points.length - 2 ? next : { x: (p.x + next.x) / 2, y: (p.y + next.y) / 2 };
      d += ` Q${n(p.x)},${n(p.y)} ${n(end.x)},${n(end.y)}`;
    }
    return d;
  }

  const radius = num(style, 'arcSize', 20) / 2;
  for (let i = 1; i < points.length; i++) {
    const p = points[i]!;
    const next = points[i + 1];
    if (rounded && next) {
      const prev = points[i - 1]!;
      const r = Math.min(radius, distance(prev, p) / 2, distance(p, next) / 2);
      const a = toward(p, prev, r);
      const b = toward(p, next, r);
      d += ` L${n(a.x)},${n(a.y)} Q${n(p.x)},${n(p.y)} ${n(b.x)},${n(b.y)}`;
    } else {
      d += ` L${n(p.x)},${n(p.y)}`;
    }
  }
  return d;
}

function toward(from: Point, to: Point, dist: number): Point {
  const len = distance(from, to);
  if (len === 0) return from;
  return { x: from.x + ((to.x - from.x) / len) * dist, y: from.y + ((to.y - from.y) / len) * dist };
}

const MARKER_TYPES = new Set(['classic', 'block', 'open', 'diamond', 'oval']);

/** Whether {@link renderMarker} can draw this draw.io arrow type. */
export function isKnownMarker(type: string): boolean {
  return type === 'none' || MARKER_TYPES.has(type.replace(/Thin$/, ''));
}

export interface Marker {
  svg: string;
  /** How far the line should stop short of the tip so it does not poke through. */
  inset: number;
}

/**
 * Draw an arrowhead of draw.io type `type` with its tip at `tip`, pointing away from `from`.
 */
export function renderMarker(
  type: string,
  tip: Point,
  from: Point,
  size: number,
  filled: boolean,
  paint: { stroke: string; strokeWidth: number },
  position: 'start' | 'end',
): Marker | undefined {
  const len = distance(from, tip);
  if (type === 'none' || len === 0) return undefined;
  const ux = (tip.x - from.x) / len;
  const uy = (tip.y - from.y) / len;
  const sw = paint.strokeWidth;
  const thin = type.endsWith('Thin');
  const base = thin ? type.slice(0, -4) : type;
  const length = size + sw * 1.5;
  const half = (thin ? 0.33 : 0.5) * (size + sw);
  const at = (along: number, across: number): Point => ({
    x: tip.x - ux * along - uy * across,
    y: tip.y - uy * along + ux * across,
  });

  const hollow = !filled || base === 'open';
  const common: Attrs = {
    class: `marker marker-${position} ${hollow ? 'hollow' : 'filled'}`,
    stroke: paint.stroke,
    'stroke-width': sw,
    fill: filled ? paint.stroke : 'none',
  };

  switch (base) {
    case 'classic':
      return {
        svg: el('path', { ...common, d: `M${pts([tip, at(length, half), at(length * 0.75, 0), at(length, -half)])}Z` }),
        inset: length * 0.75,
      };
    case 'block':
      return { svg: el('path', { ...common, d: `M${pts([tip, at(length, half), at(length, -half)])}Z` }), inset: length };
    case 'open':
      return {
        svg: el('polyline', { ...common, fill: 'none', points: pointsAttr([at(length, half), tip, at(length, -half)]) }),
        inset: sw / 2,
      };
    case 'diamond':
      return {
        svg: el('path', { ...common, d: `M${pts([tip, at(length * 0.7, half), at(length * 1.4, 0), at(length * 0.7, -half)])}Z` }),
        inset: length * 1.4,
      };
    case 'oval': {
      const c = at(size / 2, 0);
      return { svg: el('circle', { ...common, cx: c.x, cy: c.y, r: size / 2 }), inset: size };
    }
    default:
      return undefined;
  }
}

function pts(points: Point[]): string {
  return points.map((p) => `${n(p.x)},${n(p.y)}`).join(' L');
}

/** Pull the end of a polyline back by `dist` along its final segment. */
export function shorten(points: Point[], atEnd: boolean, dist: number): Point[] {
  if (points.length < 2 || dist <= 0) return points;
  const out = [...points];
  const i = atEnd ? out.length - 1 : 0;
  const j = atEnd ? out.length - 2 : 1;
  const tip = out[i]!;
  const prev = out[j]!;
  out[i] = toward(tip, prev, Math.min(dist, distance(tip, prev)));
  return out;
}
