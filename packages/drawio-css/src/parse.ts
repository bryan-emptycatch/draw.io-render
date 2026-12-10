import { deflateSync, inflateSync, strFromU8, strToU8 } from 'fflate';
import { fromBase64, toBase64 } from './bytes.ts';
import { DOMParser, XMLSerializer, type Element } from '@xmldom/xmldom';
import type { Cell, DrawioDocument, Geometry, Page, Point } from './model.ts';
import { parseStyle } from './style.ts';

/** Wrapper element names draw.io uses to attach custom properties to a cell. */
const WRAPPERS = new Set(['UserObject', 'object']);
/** Wrapper attributes that are not custom properties. */
const WRAPPER_RESERVED = new Set(['id', 'label', 'tags', 'placeholders']);

/**
 * Parse a draw.io document. Accepts:
 * - an `<mxfile>` with one or more `<diagram>` pages, compressed or not
 * - a bare `<mxGraphModel>`
 * - an editable `.drawio.svg` (an `<svg>` whose `content` attribute holds the `<mxfile>`)
 */
export function parseDrawio(xml: string): DrawioDocument {
  return loadDrawio(xml).document;
}

/** A parsed document that remembers its XML, so changes to cell styles can be written back. */
export interface LoadedDrawio {
  document: DrawioDocument;
  /** The `<mxCell>` element each cell came from. */
  elements: Map<Cell, Element>;
  /** The file's XML with the current `style` of every cell in `changed` written back. */
  serialize(changed: Iterable<Cell>): string;
}

export function loadDrawio(xml: string): LoadedDrawio {
  const root = parseXml(xml);
  const ownerDocument = root.ownerDocument!;
  const elements = new Map<Cell, Element>();

  if (root.tagName === 'svg') {
    const content = root.getAttribute('content');
    if (!content) throw new Error('SVG has no embedded draw.io content');
    const inner = loadDrawio(content);
    return {
      ...inner,
      serialize: () => {
        throw new Error('Writing styles back into a .drawio.svg is not supported; use a .drawio file');
      },
    };
  }

  /** Compressed pages, which are re-compressed on save. */
  const compressed: { diagram: Element; model: Element }[] = [];
  let pages: Page[];

  if (root.tagName === 'mxGraphModel') {
    pages = [parseModel(root, 'page-1', 'Page-1', elements)];
  } else if (root.tagName === 'mxfile') {
    pages = childElements(root, 'diagram').map((diagram, i) => {
      const id = diagram.getAttribute('id') || `page-${i + 1}`;
      const name = diagram.getAttribute('name') || `Page-${i + 1}`;
      let model = childElements(diagram, 'mxGraphModel')[0];
      if (!model) {
        const text = (diagram.textContent ?? '').trim();
        if (!text) throw new Error(`Page "${name}" is empty`);
        model = parseXml(decompressDiagram(text));
        compressed.push({ diagram, model });
      }
      return parseModel(model, id, name, elements);
    });
  } else {
    throw new Error(`Not a draw.io document: unexpected root <${root.tagName}>`);
  }

  return {
    document: { pages },
    elements,
    serialize(changed) {
      const cells = [...changed];
      for (const cell of cells) elements.get(cell)?.setAttribute('style', serializeStyle(cell));
      return editSource(xml, cells, elements, compressed) ?? reserialize(ownerDocument, compressed);
    },
  };
}

type CompressedPage = { diagram: Element; model: Element };

/**
 * Write changes into the original text, touching only the edited attributes and
 * compressed pages, so the file's formatting survives. Undefined if an element
 * cannot be located in the source.
 */
function editSource(
  xml: string,
  cells: Cell[],
  elements: Map<Cell, Element>,
  compressed: CompressedPage[],
): string | undefined {
  const lineStarts = [0];
  for (let i = xml.indexOf('\n'); i !== -1; i = xml.indexOf('\n', i + 1)) lineStarts.push(i + 1);
  const locate = (el: Element): StartTag | undefined => {
    const line = lineStarts[(el.lineNumber ?? 0) - 1];
    if (line === undefined || !el.columnNumber) return undefined;
    return startTag(xml, line + el.columnNumber - 1, el.tagName);
  };

  const edits: { start: number; end: number; text: string }[] = [];
  const compressedModels = new Set(compressed.map((c) => c.model));
  for (const cell of cells) {
    const el = elements.get(cell);
    if (!el) continue;
    if (compressedModels.has(el.ownerDocument!.documentElement!)) continue;
    const tag = locate(el);
    if (!tag) return undefined;
    const value = escapeAttribute(serializeStyle(cell), tag.styleQuote ?? '"');
    edits.push(
      tag.style
        ? { ...tag.style, text: value }
        : { start: tag.insertAt, end: tag.insertAt, text: ` style="${value}"` },
    );
  }

  const serializer = new XMLSerializer();
  for (const { diagram, model } of compressed) {
    const tag = locate(diagram);
    if (!tag) return undefined;
    const close = xml.indexOf('</diagram>', tag.end);
    if (close === -1) return undefined;
    edits.push({ start: tag.end, end: close, text: compressDiagram(serializer.serializeToString(model)) });
  }

  edits.sort((a, b) => b.start - a.start);
  let out = xml;
  for (const edit of edits) out = out.slice(0, edit.start) + edit.text + out.slice(edit.end);
  return out;
}

interface StartTag {
  /** Where a new `style` attribute goes: after `value` or `id` if present, as draw.io writes it. */
  insertAt: number;
  /** Offset just after the closing `>`. */
  end: number;
  /** Span of the `style` attribute's value, without quotes. */
  style?: { start: number; end: number };
  styleQuote?: string;
}

/** Scan the start tag at `offset`, honoring quotes. */
function startTag(xml: string, offset: number, tagName: string): StartTag | undefined {
  if (!xml.startsWith(`<${tagName}`, offset)) return undefined;
  const nameEnd = offset + 1 + tagName.length;
  const result: StartTag = { insertAt: nameEnd, end: -1 };
  let afterId: number | undefined;
  let afterValue: number | undefined;
  let i = nameEnd;
  while (i < xml.length) {
    const ch = xml[i]!;
    if (ch === '>') {
      result.end = i + 1;
      result.insertAt = afterValue ?? afterId ?? nameEnd;
      return result;
    }
    const attr = /^\s*([^\s=/>]+)\s*=\s*(["'])/.exec(xml.slice(i, i + 200));
    if (attr) {
      const quote = attr[2]!;
      const valueStart = i + attr[0].length;
      const valueEnd = xml.indexOf(quote, valueStart);
      if (valueEnd === -1) return undefined;
      if (attr[1] === 'style') {
        result.style = { start: valueStart, end: valueEnd };
        result.styleQuote = quote;
      }
      if (attr[1] === 'id') afterId = valueEnd + 1;
      if (attr[1] === 'value') afterValue = valueEnd + 1;
      i = valueEnd + 1;
    } else {
      i++;
    }
  }
  return undefined;
}

function escapeAttribute(value: string, quote: string): string {
  const escaped = value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return quote === '"' ? escaped.replace(/"/g, '&quot;') : escaped.replace(/'/g, '&apos;');
}

function reserialize(ownerDocument: NonNullable<Element['ownerDocument']>, compressed: CompressedPage[]): string {
  const serializer = new XMLSerializer();
  for (const { diagram, model } of compressed) {
    while (diagram.firstChild) diagram.removeChild(diagram.firstChild);
    diagram.appendChild(ownerDocument.createTextNode(compressDiagram(serializer.serializeToString(model))));
  }
  return serializer.serializeToString(ownerDocument);
}

/** Write a cell's style back as a draw.io style string. */
export function serializeStyle(cell: Cell): string {
  const parts = [...cell.style.names, ...Object.entries(cell.style.props).map(([k, v]) => `${k}=${v}`)];
  return parts.length > 0 ? `${parts.join(';')};` : '';
}

/**
 * Undo draw.io's diagram compression: base64, then raw deflate, then URI encoding.
 */
export function decompressDiagram(data: string): string {
  const inflated = strFromU8(inflateSync(fromBase64(data)));
  try {
    return decodeURIComponent(inflated);
  } catch {
    return inflated;
  }
}

/** Apply draw.io's diagram compression. */
export function compressDiagram(xml: string): string {
  return toBase64(deflateSync(strToU8(encodeURIComponent(xml))));
}

function parseXml(xml: string): Element {
  const errors: string[] = [];
  let doc;
  try {
    doc = new DOMParser({
      onError: (level, message) => {
        if (level !== 'warning') errors.push(message);
      },
    }).parseFromString(xml, 'text/xml');
  } catch (error) {
    throw new Error(`Invalid XML: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (errors.length > 0 || !doc.documentElement) {
    throw new Error(`Invalid XML: ${errors[0] ?? 'no document element'}`);
  }
  return doc.documentElement;
}

function parseModel(model: Element, id: string, name: string, elements: Map<Cell, Element>): Page {
  const rootEl = childElements(model, 'root')[0];
  if (!rootEl) throw new Error(`Page "${name}" has no <root>`);

  const cells = new Map<string, Cell>();
  const order: Cell[] = [];
  for (const el of childElements(rootEl)) {
    const parsed = parseCell(el);
    if (!parsed) continue;
    const [cell, cellEl] = parsed;
    elements.set(cell, cellEl);
    cells.set(cell.id, cell);
    order.push(cell);
  }

  // Link parents and children, keeping document order (which is draw.io's z-order).
  let root: Cell | undefined;
  for (const cell of order) {
    const parent = cell.parentId !== undefined ? cells.get(cell.parentId) : undefined;
    if (parent) {
      cell.parent = parent;
      parent.children.push(cell);
    } else {
      root ??= cell;
    }
  }
  if (!root) throw new Error(`Page "${name}" has no root cell`);

  const background = model.getAttribute('background');
  return {
    id,
    name,
    root,
    cells,
    background: background && background !== 'none' ? background : undefined,
  };
}

function parseCell(el: Element): [Cell, Element] | undefined {
  let cellEl = el;
  let wrapper: Element | undefined;
  if (WRAPPERS.has(el.tagName)) {
    wrapper = el;
    const inner = childElements(el, 'mxCell')[0];
    if (!inner) return undefined;
    cellEl = inner;
  } else if (el.tagName !== 'mxCell') {
    return undefined;
  }

  const id = wrapper?.getAttribute('id') || cellEl.getAttribute('id');
  if (!id) return undefined;

  const attributes: Record<string, string> = {};
  let tags: string[] = [];
  let value = cellEl.getAttribute('value') ?? '';
  if (wrapper) {
    value = wrapper.getAttribute('label') ?? '';
    tags = (wrapper.getAttribute('tags') ?? '').split(/\s+/).filter(Boolean);
    for (let i = 0; i < wrapper.attributes.length; i++) {
      const attr = wrapper.attributes.item(i);
      if (attr && !WRAPPER_RESERVED.has(attr.name)) attributes[attr.name] = attr.value;
    }
    if (wrapper.getAttribute('placeholders') === '1') {
      value = value.replace(/%([\w-]+)%/g, (whole, key: string) =>
        key === 'id' ? id : (attributes[key] ?? whole),
      );
    }
  }

  const geometryEl = childElements(cellEl, 'mxGeometry')[0];
  const cell: Cell = {
    id,
    parentId: cellEl.getAttribute('parent') ?? undefined,
    children: [],
    value,
    style: parseStyle(cellEl.getAttribute('style') ?? ''),
    vertex: cellEl.getAttribute('vertex') === '1',
    edge: cellEl.getAttribute('edge') === '1',
    sourceId: cellEl.getAttribute('source') ?? undefined,
    targetId: cellEl.getAttribute('target') ?? undefined,
    visible: cellEl.getAttribute('visible') !== '0',
    collapsed: cellEl.getAttribute('collapsed') === '1',
    geometry: geometryEl ? parseGeometry(geometryEl) : undefined,
    tags,
    attributes,
  };
  return [cell, cellEl];
}

function parseGeometry(el: Element): Geometry {
  const geometry: Geometry = {
    x: num(el, 'x'),
    y: num(el, 'y'),
    width: num(el, 'width'),
    height: num(el, 'height'),
    relative: el.getAttribute('relative') === '1',
    points: [],
  };
  for (const child of childElements(el)) {
    const as = child.getAttribute('as');
    if (child.tagName === 'mxPoint') {
      if (as === 'sourcePoint') geometry.sourcePoint = point(child);
      else if (as === 'targetPoint') geometry.targetPoint = point(child);
      else if (as === 'offset') geometry.offset = point(child);
    } else if (child.tagName === 'Array' && as === 'points') {
      geometry.points = childElements(child, 'mxPoint').map(point);
    }
  }
  return geometry;
}

function point(el: Element): Point {
  return { x: num(el, 'x'), y: num(el, 'y') };
}

function num(el: Element, name: string): number {
  const n = Number.parseFloat(el.getAttribute(name) ?? '');
  return Number.isFinite(n) ? n : 0;
}

function childElements(el: Element, tagName?: string): Element[] {
  const out: Element[] = [];
  for (let node = el.firstChild; node; node = node.nextSibling) {
    if (node.nodeType === 1 && (!tagName || (node as Element).tagName === tagName)) {
      out.push(node as Element);
    }
  }
  return out;
}
