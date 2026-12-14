import { parseDrawio, renderSvg } from '@emptycatch/drawio-css';
import type { DrawioDocument, FontSpec, Page, RenderOptions, TextMeasurer } from '@emptycatch/drawio-css';
import { type CellStep, readSteps, type StepOptions } from './steps.ts';
import { createStepper, type Stepper } from './stepper.ts';

export { type CellStep, clickCount, isShown, readSteps, type StepOptions } from './steps.ts';
export { BUILT_IN_ANIMATIONS, createStepper, type Stepper } from './stepper.ts';

export interface DiagramOptions extends Omit<RenderOptions, 'onWarning'> {
  /**
   * Page to show: a page name or id, or a 0-based index. Overrides the
   * `#page` part of the URL. Without either, the first page is shown.
   */
  page?: string | number;
  /** URL of a CSS stylesheet to apply before rendering (see drawio-css). */
  cssUrl?: string;
  /** Stylesheet text to apply before rendering; used after `cssUrl`. */
  css?: string;
  /**
   * Base path for root-relative URLs ("/diagrams/a.drawio"), such as Vite's
   * `import.meta.env.BASE_URL`, so decks deployed under a sub-path still find
   * files in `public/`. Default "/".
   */
  base?: string;
  /** The fetch to use. Default: the global fetch. */
  fetch?: typeof fetch;
  /** Called with warnings about CSS that could not be applied, and about bad step properties. */
  onWarning?: (message: string) => void;
  /** Default animations for steps: `{ enter: 'fade' }` unless cells say otherwise. */
  steps?: Omit<StepOptions, 'onWarning'>;
}

export interface LoadedDiagram {
  /** The page as an SVG string. */
  svg: string;
  /** The page that was drawn. */
  page: Page;
  /** Cells that appear or disappear with clicks (see readSteps). */
  steps: CellStep[];
}

/** Split "file.drawio#Page%20name" into the file URL and the decoded page name. */
export function splitPageRef(src: string): { url: string; page?: string } {
  const hash = src.indexOf('#');
  if (hash < 0) return { url: src };
  const url = src.slice(0, hash);
  const raw = src.slice(hash + 1);
  if (!raw) return { url };
  let page = raw;
  try {
    page = decodeURIComponent(raw);
  } catch {
    // Keep the raw text when it is not valid percent-encoding.
  }
  return { url, page };
}

/** Prefix root-relative paths with the base path ("/a.drawio" → "/talk/a.drawio"). */
export function withBase(url: string, base = '/'): string {
  if (!url.startsWith('/') || url.startsWith('//') || base === '/' || base === '') return url;
  const prefix = base.endsWith('/') ? base.slice(0, -1) : base;
  return url.startsWith(`${prefix}/`) ? url : prefix + url;
}

/**
 * Find a page by name, then id, then (for digits) 0-based index. Returns the
 * value to pass to renderSvg, or throws listing the pages that exist.
 */
export function resolvePage(doc: DrawioDocument, page: string | number | undefined): number | string {
  if (page === undefined) return 0;
  if (typeof page === 'number') {
    if (doc.pages[page]) return page;
  } else {
    if (doc.pages.some((p) => p.name === page || p.id === page)) return page;
    if (/^\d+$/.test(page) && doc.pages[Number(page)]) return Number(page);
  }
  const names = doc.pages.map((p) => `"${p.name}"`).join(', ');
  throw new Error(`No page "${page}" in this diagram; pages are ${names}`);
}

async function fetchText(url: string, fetcher: typeof fetch): Promise<string> {
  const response = await fetcher(url);
  if (!response.ok) throw new Error(`Could not load ${url}: HTTP ${response.status}`);
  return response.text();
}

/**
 * Fetch a draw.io file and render one page, also reading its click steps.
 *
 *   const { svg, steps } = await loadDiagram('/diagrams/arch.drawio#Overview')
 */
export async function loadDiagram(src: string, options: DiagramOptions = {}): Promise<LoadedDiagram> {
  const fetcher = options.fetch ?? globalThis.fetch.bind(globalThis);
  const { url, page: hashPage } = splitPageRef(src);
  if (!url) throw new Error('No diagram URL given');
  const base = options.base ?? '/';

  const [xml, sheet] = await Promise.all([
    fetchText(withBase(url, base), fetcher),
    options.cssUrl ? fetchText(withBase(options.cssUrl, base), fetcher) : Promise.resolve(''),
  ]);
  const css = [sheet, options.css ?? ''].filter(Boolean).join('\n');

  const doc = parseDrawio(xml);
  const ref = resolvePage(doc, options.page ?? hashPage);
  const page = (typeof ref === 'number' ? doc.pages[ref] : doc.pages.find((p) => p.name === ref || p.id === ref))!;
  const steps = readSteps(page, { ...options.steps, onWarning: options.onWarning });
  const { page: _page, cssUrl: _cssUrl, css: _css, base: _base, fetch: _fetch, steps: _steps, ...render } = options;
  const svg = renderSvg(doc, { ...render, page: ref, css: css || undefined });
  return { svg, page, steps };
}

/**
 * Fetch a draw.io file and render one page as an SVG string, fully built up
 * (every step shown).
 *
 *   await diagramSvg('/diagrams/arch.drawio#Overview')
 */
export async function diagramSvg(src: string, options: DiagramOptions = {}): Promise<string> {
  return (await loadDiagram(src, options)).svg;
}

/**
 * Measure text with the browser's own fonts, as draw.io does, so labels wrap
 * where they do in draw.io. Returns undefined outside a browser.
 */
export function canvasMeasurer(): TextMeasurer | undefined {
  if (typeof document === 'undefined') return undefined;
  const context = document.createElement('canvas').getContext('2d');
  if (!context) return undefined;
  return (text: string, font: FontSpec) => {
    const family = font.family
      .split(',')
      .map((name) => {
        const trimmed = name.trim();
        return /^[\w-]+$/.test(trimmed) ? trimmed : `"${trimmed.replace(/["']/g, '')}"`;
      })
      .join(', ');
    context.font = `${font.italic ? 'italic ' : ''}${font.bold ? 'bold ' : ''}${font.size}px ${family}, Helvetica, Arial, sans-serif`;
    return context.measureText(text).width;
  };
}

let instances = 0;

/** A prefix for element ids, unique on the page, so inline SVGs don't clash. */
export function uniqueIdPrefix(): string {
  instances += 1;
  return `drawio-${instances}-`;
}

/**
 * Render a draw.io page into an element, replacing its contents. Returns a
 * stepper for pages with click steps: `stepper.show(n, { animate: true })`
 * shows the diagram as after n clicks. Until then every step is shown.
 *
 *   const stepper = await renderInto(document.querySelector('#diagram'), '/arch.drawio#Overview')
 */
export async function renderInto(element: Element, src: string, options: DiagramOptions = {}): Promise<Stepper> {
  if (typeof document !== 'undefined' && document.fonts) await document.fonts.ready;
  const idPrefix = options.idPrefix ?? uniqueIdPrefix();
  const { svg, steps } = await loadDiagram(src, { measureText: canvasMeasurer(), ...options, idPrefix });
  element.innerHTML = svg;
  return createStepper(element, steps, idPrefix);
}
