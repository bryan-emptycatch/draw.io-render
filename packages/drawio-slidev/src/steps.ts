import type { Cell, Page } from '@emptycatch/drawio-css';

/**
 * When a cell appears and disappears as the presenter clicks, from its custom
 * properties (Edit Data in draw.io):
 *
 *   step=N        appears on click N
 *   step-end=M    disappears again on click M
 *   step-in=…     how it appears: fade (default), zoom, rise, draw, none, or
 *                 the name of an @keyframes rule in your own CSS
 *   step-out=…    how it disappears; default: step-in played backwards
 *   step-duration=…  animation length, as "600ms", "0.6s" or 600
 *
 * camelCase names (stepEnd, stepIn, stepOut, stepDuration) work too.
 */
export interface CellStep {
  cellId: string;
  /** First click on which the cell is shown; undefined: shown from the start. */
  start?: number;
  /** First click on which the cell is hidden again; undefined: never. */
  end?: number;
  /** Animation when it appears (own or inherited step-in, else the default). */
  enter: string;
  /** Animation when it disappears; undefined: `enter`, reversed. */
  exit?: string;
  /** CSS time, such as "400ms"; undefined: the stylesheet's default. */
  duration?: string;
}

export interface StepOptions {
  /** Animation for cells that set no step-in, and whose groups set none. Default "fade". */
  enter?: string;
  /** Animation for cells that set no step-out, and whose groups set none. */
  exit?: string;
  onWarning?: (message: string) => void;
}

const NAMES = {
  start: ['step'],
  end: ['step-end', 'stepEnd'],
  enter: ['step-in', 'stepIn'],
  exit: ['step-out', 'stepOut'],
  duration: ['step-duration', 'stepDuration'],
} as const;

function prop(cell: Cell, names: readonly string[]): string | undefined {
  for (const name of names) {
    const value = cell.attributes[name]?.trim();
    if (value) return value;
  }
  return undefined;
}

/** The nearest value on the cell or one of its ancestors. */
function inherited(cell: Cell, names: readonly string[]): string | undefined {
  for (let c: Cell | undefined = cell; c; c = c.parent) {
    const value = prop(c, names);
    if (value) return value;
  }
  return undefined;
}

function click(cell: Cell, names: readonly string[], warn: (m: string) => void): number | undefined {
  const raw = prop(cell, names);
  if (raw === undefined) return undefined;
  const value = Number(raw);
  if (Number.isInteger(value) && value >= 1) return value;
  warn(`cell ${cell.id}: ${names[0]}="${raw}" is not a click number (1, 2, 3…); ignoring it`);
  return undefined;
}

function duration(raw: string | undefined, cell: Cell, warn: (m: string) => void): string | undefined {
  if (raw === undefined) return undefined;
  if (/^\d+(\.\d+)?$/.test(raw)) return `${raw}ms`;
  if (/^\d+(\.\d+)?m?s$/.test(raw)) return raw;
  warn(`cell ${cell.id}: step-duration="${raw}" is not a time such as 600ms or 0.6s; ignoring it`);
  return undefined;
}

/**
 * The cells of a page that come and go with clicks. Cells without step or
 * step-end are not listed: they are always shown, unless a group or container
 * they are in is hidden (children are drawn inside their parent's group).
 */
export function readSteps(page: Page, options: StepOptions = {}): CellStep[] {
  const warn = options.onWarning ?? (() => {});
  const steps: CellStep[] = [];
  for (const cell of page.cells.values()) {
    const start = click(cell, NAMES.start, warn);
    let end = click(cell, NAMES.end, warn);
    if (start === undefined && end === undefined) continue;
    if (start !== undefined && end !== undefined && end <= start) {
      warn(`cell ${cell.id}: step-end=${end} is not after step=${start}; ignoring step-end`);
      end = undefined;
    }
    steps.push({
      cellId: cell.id,
      start,
      end,
      enter: inherited(cell, NAMES.enter) ?? options.enter ?? 'fade',
      exit: inherited(cell, NAMES.exit) ?? options.exit,
      duration: duration(inherited(cell, NAMES.duration), cell, warn),
    });
  }
  return steps;
}

/** How many clicks the steps need: the highest step or step-end. */
export function clickCount(steps: readonly CellStep[]): number {
  let total = 0;
  for (const step of steps) total = Math.max(total, step.start ?? 0, step.end ?? 0);
  return total;
}

/** Whether a cell is shown after `clicks` clicks. */
export function isShown(step: CellStep, clicks: number): boolean {
  return (step.start === undefined || clicks >= step.start) && (step.end === undefined || clicks < step.end);
}
