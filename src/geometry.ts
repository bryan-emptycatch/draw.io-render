import type { Point, Rect } from './model.ts';

export function center(r: Rect): Point {
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
}

export function rectCorners(r: Rect): Point[] {
  return [
    { x: r.x, y: r.y },
    { x: r.x + r.width, y: r.y },
    { x: r.x + r.width, y: r.y + r.height },
    { x: r.x, y: r.y + r.height },
  ];
}

export function distance(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/** Where a ray from the center of `r` toward `toward` leaves the ellipse inscribed in `r`. */
export function ellipsePerimeter(r: Rect, toward: Point): Point {
  const c = center(r);
  const dx = toward.x - c.x;
  const dy = toward.y - c.y;
  const a = r.width / 2;
  const b = r.height / 2;
  if ((dx === 0 && dy === 0) || a === 0 || b === 0) return c;
  const t = 1 / Math.sqrt((dx * dx) / (a * a) + (dy * dy) / (b * b));
  return { x: c.x + dx * t, y: c.y + dy * t };
}

/** Where a ray from `from` toward `toward` first crosses the closed polygon `polygon`. */
export function polygonPerimeter(polygon: readonly Point[], from: Point, toward: Point): Point {
  const dx = toward.x - from.x;
  const dy = toward.y - from.y;
  if (dx === 0 && dy === 0) return from;
  let best = Infinity;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i]!;
    const b = polygon[(i + 1) % polygon.length]!;
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const denom = dx * ey - dy * ex;
    if (denom === 0) continue;
    const t = ((a.x - from.x) * ey - (a.y - from.y) * ex) / denom;
    const u = ((a.x - from.x) * dy - (a.y - from.y) * dx) / denom;
    if (t >= 0 && u >= 0 && u <= 1 && t < best) best = t;
  }
  return best === Infinity ? from : { x: from.x + dx * best, y: from.y + dy * best };
}

export function polylineLength(points: readonly Point[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += distance(points[i - 1]!, points[i]!);
  return total;
}

/**
 * The point draw.io places a relative child (label) of an edge at: `x` in -1..1
 * runs along the edge, `y` is a perpendicular offset, `offset` an absolute shift.
 * Mirrors mxGraphView.getPoint.
 */
export function pointOnEdge(points: readonly Point[], x: number, y: number, offset?: Point): Point {
  const ox = offset?.x ?? 0;
  const oy = offset?.y ?? 0;
  if (points.length === 0) return { x: ox, y: oy };
  const total = polylineLength(points);
  const target = ((x + 1) / 2) * total;

  let walked = 0;
  for (let i = 1; i < points.length; i++) {
    const p0 = points[i - 1]!;
    const p1 = points[i]!;
    const segment = distance(p0, p1);
    if (walked + segment >= target || i === points.length - 1) {
      const factor = segment === 0 ? 0 : Math.min(1, Math.max(0, (target - walked) / segment));
      const dx = p1.x - p0.x;
      const dy = p1.y - p0.y;
      const nx = segment === 0 ? 0 : dy / segment;
      const ny = segment === 0 ? 0 : dx / segment;
      return { x: p0.x + dx * factor + nx * y + ox, y: p0.y + dy * factor - ny * y + oy };
    }
    walked += segment;
  }
  const only = points[0]!;
  return { x: only.x + ox, y: only.y + oy };
}

export function unionRect(a: Rect | undefined, b: Rect): Rect {
  if (!a) return { ...b };
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
}

export function boundsOfPoints(points: readonly Point[]): Rect | undefined {
  let r: Rect | undefined;
  for (const p of points) r = unionRect(r, { x: p.x, y: p.y, width: 0, height: 0 });
  return r;
}
