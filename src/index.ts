import type { DrawioDocument, Page } from './model.ts';
import { loadDrawio, parseDrawio, serializeStyle } from './parse.ts';
import { renderPage, type RenderOptions } from './render.ts';
import { restyleDocument, type RestyleOptions, type StyleChange } from './restyle.ts';

export type { Cell, DrawioDocument, Geometry, Page, ParsedStyle, Point, Rect } from './model.ts';
export type { FontFile } from './fonts.ts';
export type { RenderOptions } from './render.ts';
export type { FontSpec, TextMeasurer } from './text.ts';
export { estimateTextWidth } from './text.ts';
export type { RestyleOptions, StyleChange } from './restyle.ts';
export { parseDrawio } from './parse.ts';

export interface ApplyResult {
  /** The updated draw.io file. Identical to the input when nothing changed. */
  xml: string;
  /** Every style key that changed, cell by cell. */
  changes: StyleChange[];
}

/**
 * Apply CSS to a draw.io file by rewriting the `style` of each cell it matches.
 * Open the result in draw.io to see the styling. Each changed cell records what
 * CSS changed in its `cssApplied` style key, so the next run first undoes it:
 * styling that no longer matches is removed. Only the changed `style`
 * attributes are rewritten (compressed pages are re-compressed), so the rest of
 * the file stays byte-for-byte the same.
 */
export function applyCss(xml: string, css: string | string[], options: RestyleOptions = {}): ApplyResult {
  const loaded = loadDrawio(xml);
  const cells = [...loaded.elements.keys()];
  const before = new Map(cells.map((cell) => [cell, serializeStyle(cell)]));
  const changes = restyleDocument(loaded.document, css, options);
  // Compare whole style strings: a cell can change only in its ledger.
  const changed = cells.filter((cell) => serializeStyle(cell) !== before.get(cell));
  return { xml: changed.length > 0 ? loaded.serialize(changed) : xml, changes };
}

/** Remove all styling that {@link applyCss} added, restoring the original values. */
export function resetCss(xml: string, options: RestyleOptions = {}): ApplyResult {
  return applyCss(xml, [], options);
}

export interface SvgOptions extends RenderOptions {
  /** Which page to render: index (default 0) or name. */
  page?: number | string;
  /** CSS to apply to the diagram before rendering, exactly as {@link applyCss} would. */
  css?: string | string[];
}

export interface RenderedPage {
  id: string;
  name: string;
  svg: string;
}

/**
 * Render one page of a draw.io document to a standalone SVG string.
 *
 * @param input The contents of a `.drawio` file, or a parsed document (which is not modified).
 */
export function renderSvg(input: string | DrawioDocument, options: SvgOptions = {}): string {
  const doc = prepare(input, options);
  return renderPage(selectPage(doc, options.page ?? 0), options);
}

/** Render every page of a draw.io document. */
export function renderAllPages(input: string | DrawioDocument, options: SvgOptions = {}): RenderedPage[] {
  const doc = prepare(input, options);
  return doc.pages.map((page) => ({ id: page.id, name: page.name, svg: renderPage(page, options) }));
}

function prepare(input: string | DrawioDocument, options: SvgOptions): DrawioDocument {
  if (!options.css) return typeof input === 'string' ? parseDrawio(input) : input;
  const doc = typeof input === 'string' ? parseDrawio(input) : structuredClone(input);
  restyleDocument(doc, options.css, { onWarning: options.onWarning });
  return doc;
}

function selectPage(doc: DrawioDocument, page: number | string): Page {
  const found = typeof page === 'number' ? doc.pages[page] : doc.pages.find((p) => p.name === page || p.id === page);
  if (!found) {
    const names = doc.pages.map((p) => `"${p.name}"`).join(', ');
    throw new Error(`No page ${typeof page === 'number' ? `at index ${page}` : `"${page}"`}; pages are ${names}`);
  }
  return found;
}
