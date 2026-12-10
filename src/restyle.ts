import { compile, type Options } from 'css-select';
import { compare, isSupportedProperty, parseStylesheet, translate, type Declaration, type FontBits, type StyleEdits } from './css.ts';
import type { Cell, DrawioDocument, Page } from './model.ts';
import { num, resolveStyle } from './style.ts';
import { cssIdent } from './svg.ts';
import { htmlToText } from './text.ts';

/** One draw.io style key that CSS changed on one cell. */
export interface StyleChange {
  /** Page name. */
  page: string;
  pageId: string;
  cellId: string;
  key: string;
  /** Value before; undefined if the key was not set. */
  before?: string;
  /** Value after; undefined if the key was removed. */
  after?: string;
}

export interface RestyleOptions {
  /** Called for CSS that cannot be applied (unsupported properties, selectors, values). */
  onWarning?: (message: string) => void;
}

/**
 * The style key where each cell records what CSS changed, so the next run can
 * undo it. Its value lists `key:original:applied` entries separated by commas;
 * an empty original or applied value means the key was unset.
 */
export const LEDGER_KEY = 'cssApplied';

/**
 * Apply CSS to every page of a parsed document by rewriting cell styles in place.
 *
 * Earlier CSS changes recorded in each cell's {@link LEDGER_KEY} are undone first,
 * so styling that no longer matches is removed, and selectors see the diagram
 * as it was before any CSS, as in a browser. A value that was changed by hand
 * since the last run is kept. Applying an empty stylesheet removes all CSS styling.
 */
export function restyleDocument(doc: DrawioDocument, css: string | string[], options: RestyleOptions = {}): StyleChange[] {
  const warned = new Set<string>();
  const warn = (message: string) => {
    if (warned.has(message)) return;
    warned.add(message);
    options.onWarning?.(message);
  };

  const rules = parseStylesheet(css, warn).flatMap((rule) => {
    try {
      return [{ ...rule, matches: compile<Cell, Cell>(rule.selector, { adapter, xmlMode: true }) }];
    } catch (error) {
      warn(`Unsupported selector "${rule.selector}": ${error instanceof Error ? error.message : String(error)}`);
      return [];
    }
  });
  for (const rule of rules) {
    for (const d of rule.declarations) {
      if (!isSupportedProperty(d.property)) warn(`Unsupported property "${d.property}" ignored`);
    }
  }

  return doc.pages.flatMap((page) => {
    const cells = [...page.cells.values()].filter((cell) => cell.vertex || cell.edge);
    const before = new Map(cells.map((cell) => [cell, { ...cell.style.props }]));
    for (const cell of cells) revert(page, cell, warn);
    // Match everything first, so earlier edits cannot change what later selectors see.
    const plans = cells.map((cell) => ({ cell, winners: cascade(cell, rules) }));
    for (const { cell, winners } of plans) applyWinners(cell, winners, warn);
    return cells.flatMap((cell) => diff(page, cell, before.get(cell)!, cell.style.props));
  });
}

interface LedgerEntry {
  original?: string;
  applied?: string;
}

/** Read a cell's record of CSS changes. */
export function readLedger(props: Record<string, string>): Map<string, LedgerEntry> {
  const ledger = new Map<string, LedgerEntry>();
  for (const entry of (props[LEDGER_KEY] ?? '').split(',')) {
    const [key, original, applied] = entry.split(':').map(unescapeLedger);
    if (!key || original === undefined || applied === undefined) continue;
    ledger.set(key, { original: original || undefined, applied: applied || undefined });
  }
  return ledger;
}

function writeLedger(props: Record<string, string>, ledger: Map<string, LedgerEntry>): void {
  delete props[LEDGER_KEY];
  if (ledger.size === 0) return;
  props[LEDGER_KEY] = [...ledger]
    .map(([key, { original, applied }]) => [key, original ?? '', applied ?? ''].map(escapeLedger).join(':'))
    .join(',');
}

function escapeLedger(text: string): string {
  return text.replace(/[%,:;=]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

function unescapeLedger(text: string): string {
  return text.replace(/%([0-9A-F]{2})/gi, (_m, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}

/** Undo the CSS changes recorded on a cell, keeping any value changed by hand since. */
function revert(page: Page, cell: Cell, warn: (m: string) => void): void {
  const props = cell.style.props;
  const ledger = readLedger(props);
  delete props[LEDGER_KEY];
  for (const [key, { original, applied }] of ledger) {
    const current = props[key];
    if (current !== applied) {
      warn(`${page.name} › ${cell.id}: ${key} was changed by hand; keeping ${current ?? '(unset)'}`);
      continue;
    }
    if (original === undefined) delete props[key];
    else props[key] = original;
  }
}

/** Style changes between two versions of a cell's style, ignoring the ledger. */
function diff(page: Page, cell: Cell, before: Record<string, string>, after: Record<string, string>): StyleChange[] {
  const changes: StyleChange[] = [];
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (key === LEDGER_KEY || before[key] === after[key]) continue;
    changes.push({ page: page.name, pageId: page.id, cellId: cell.id, key, before: before[key], after: after[key] });
  }
  return changes;
}

interface Candidate {
  declaration: Declaration;
  rank: number[];
}

/** The winning declaration for each property, in cascade order (lowest first). */
function cascade(
  cell: Cell,
  rules: { specificity: number[]; order: number; declarations: Declaration[]; matches: (cell: Cell) => boolean }[],
): Candidate[] {
  const winners = new Map<string, Candidate>();
  for (const rule of rules) {
    if (!rule.matches(cell)) continue;
    rule.declarations.forEach((declaration, i) => {
      if (!isSupportedProperty(declaration.property)) return;
      const rank = [declaration.important ? 1 : 0, ...rule.specificity, rule.order, i];
      const current = winners.get(declaration.property);
      if (!current || compare(rank, current.rank) >= 0) winners.set(declaration.property, { declaration, rank });
    });
  }
  return [...winners.values()].sort((a, b) => compare(a.rank, b.rank));
}

function applyWinners(cell: Cell, winners: Candidate[], warn: (m: string) => void): void {
  if (winners.length === 0) return;
  const edits: StyleEdits = new Map();
  const font: FontBits = { set: 0, clear: 0 };
  for (const { declaration } of winners) {
    const problem = translate(declaration.property, declaration.value, edits, font);
    if (problem) warn(problem);
  }
  if (font.set || font.clear) {
    const current = num(resolveStyle(cell), 'fontStyle', 0);
    edits.set('fontStyle', String((current & ~font.clear) | font.set));
  }
  if (edits.delete(LEDGER_KEY)) warn(`--drawio-${LEDGER_KEY} is reserved and was ignored`);

  const props = cell.style.props;
  const ledger = new Map<string, LedgerEntry>();
  for (const [key, value] of edits) {
    const original = props[key];
    const applied = value ?? undefined;
    if (original === applied) continue;
    if (applied === undefined) delete props[key];
    else props[key] = applied;
    ledger.set(key, { original, applied });
  }
  writeLedger(props, ledger);
}

// --- selector matching over the cell tree ------------------------------------

/**
 * Classes a cell can be selected by: `vertex`, `edge` or `layer`; `shape-<shape>`;
 * `edge-style-<edgeStyle>`; its bare style names (`text`, `swimlane`, `edgeLabel`, ...);
 * and `tag-<tag>` for each draw.io tag.
 */
export function cellClasses(cell: Cell): string {
  const list: string[] = [];
  if (cell.parent && !cell.parent.parent) list.push('layer');
  if (cell.vertex) list.push('vertex', `shape-${cssIdent(resolveStyle(cell).shape ?? 'rectangle')}`);
  if (cell.edge) list.push('edge', `edge-style-${cssIdent(cell.style.props.edgeStyle ?? 'straight')}`);
  list.push(...cell.style.names.map(cssIdent), ...cell.tags.map((t) => `tag-${cssIdent(t)}`));
  return [...new Set(list)].join(' ');
}

function label(cell: Cell): string {
  return cell.style.props.html === '1' ? htmlToText(cell.value) : cell.value;
}

function attribute(cell: Cell, name: string): string | undefined {
  if (name === 'id') return cell.id;
  if (name === 'class') return cellClasses(cell);
  if (name === 'label') return label(cell);
  if (name.startsWith('data-')) return cell.attributes[name.slice(5)];
  return cell.style.props[name];
}

const adapter: NonNullable<Options<Cell, Cell>['adapter']> = {
  isTag: (_node): _node is Cell => true,
  getName: () => 'cell',
  getAttributeValue: attribute,
  hasAttrib: (cell, name) => attribute(cell, name) !== undefined,
  getChildren: (cell) => cell.children,
  getParent: (cell) => cell.parent ?? null,
  getSiblings: (cell) => cell.parent?.children ?? [cell],
  getText: label,
  equals: (a, b) => a === b,
  removeSubsets: (nodes) =>
    nodes.filter((node, i) => {
      if (nodes.indexOf(node) !== i) return false;
      for (let p = node.parent; p; p = p.parent) if (nodes.includes(p)) return false;
      return true;
    }),
};
