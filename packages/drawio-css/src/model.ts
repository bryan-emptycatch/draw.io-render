export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A draw.io style string split into its parts. */
export interface ParsedStyle {
  /** Bare tokens such as `ellipse` or `text` that name a stylesheet entry. */
  names: string[];
  /** `key=value` pairs, in the order they appear. */
  props: Record<string, string>;
}

export interface Geometry {
  x: number;
  y: number;
  width: number;
  height: number;
  relative: boolean;
  /** Edge waypoints. */
  points: Point[];
  sourcePoint?: Point;
  targetPoint?: Point;
  offset?: Point;
}

export interface Cell {
  id: string;
  parentId?: string;
  parent?: Cell;
  children: Cell[];
  /** Label text: plain text, or HTML when the style has `html=1`. */
  value: string;
  style: ParsedStyle;
  vertex: boolean;
  edge: boolean;
  sourceId?: string;
  targetId?: string;
  visible: boolean;
  collapsed: boolean;
  geometry?: Geometry;
  /** Tags from a `<UserObject tags="...">` wrapper. */
  tags: string[];
  /** Custom properties from a `<UserObject>` / `<object>` wrapper. */
  attributes: Record<string, string>;
}

export interface Page {
  id: string;
  name: string;
  /** The root cell (usually id `0`). Its children are the layers. */
  root: Cell;
  cells: Map<string, Cell>;
  background?: string;
}

export interface DrawioDocument {
  pages: Page[];
}
