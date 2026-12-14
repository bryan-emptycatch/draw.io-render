import { type CellStep, clickCount, isShown } from './steps.ts';

/** Animations that ship with the addon (see style.css). Others are @keyframes names. */
export const BUILT_IN_ANIMATIONS = ['fade', 'zoom', 'rise', 'draw', 'none'] as const;

const BUILT_IN = new Set<string>(BUILT_IN_ANIMATIONS);
const HIDDEN = 'drawio-step-hidden';
const ANIMATING = 'drawio-step-animating';
const DRAWING = 'drawio-step-draw';
const GEOMETRY = 'path, rect, ellipse, circle, polygon, polyline, line';

export interface Stepper {
  /** Clicks the diagram needs. */
  readonly total: number;
  /**
   * Show the diagram as it is after `clicks` clicks. With `animate`, cells
   * that change play their step-in / step-out animation; otherwise they
   * change at once.
   */
  show(clicks: number, options?: { animate?: boolean }): void;
}

interface Target {
  step: CellStep;
  element: SVGGElement;
  shown: boolean | undefined;
  run: number;
}

/**
 * Drive the step-by-step reveal of a rendered diagram. `idPrefix` must be the
 * one the SVG was rendered with.
 */
export function createStepper(svg: Element, steps: readonly CellStep[], idPrefix: string): Stepper {
  const targets: Target[] = [];
  for (const step of steps) {
    const element = svg.querySelector<SVGGElement>(`[id="${cssString(idPrefix + step.cellId)}"]`);
    if (element) targets.push({ step, element, shown: undefined, run: 0 });
  }
  return {
    total: clickCount(steps),
    show(clicks, options = {}) {
      for (const target of targets) {
        const shown = isShown(target.step, clicks);
        if (shown === target.shown) continue;
        const first = target.shown === undefined;
        target.shown = shown;
        if (first || !options.animate) set(target, shown);
        else void animate(target, shown);
      }
    },
  };
}

function cssString(value: string): string {
  return value.replace(/["\\]/g, '\\$&');
}

function reset(target: Target): void {
  const { element } = target;
  element.classList.remove(ANIMATING, DRAWING);
  element.style.removeProperty('--drawio-step-name');
  element.style.removeProperty('--drawio-step-direction');
  element.style.removeProperty('--drawio-step-duration');
  for (const shape of element.querySelectorAll('[data-drawio-path-length]')) {
    shape.removeAttribute('pathLength');
    shape.removeAttribute('data-drawio-path-length');
  }
}

function set(target: Target, shown: boolean): void {
  target.run++;
  reset(target);
  target.element.classList.toggle(HIDDEN, !shown);
}

async function animate(target: Target, shown: boolean): Promise<void> {
  const run = ++target.run;
  const { element, step } = target;
  reset(target);

  // Built-in animations are written as entrances and run backwards to exit;
  // a custom step-out is played as written.
  const name = shown ? step.enter : (step.exit ?? step.enter);
  const backwards = !shown && (step.exit === undefined || BUILT_IN.has(step.exit));
  if (name === 'none') {
    element.classList.toggle(HIDDEN, !shown);
    return;
  }

  element.style.setProperty('--drawio-step-direction', backwards ? 'reverse' : 'normal');
  if (step.duration) element.style.setProperty('--drawio-step-duration', step.duration);
  if (name === 'draw') {
    // Trace every outline: pathLength=1 makes a dash of length 1 cover it.
    for (const shape of element.querySelectorAll(GEOMETRY)) {
      if (shape.closest('.marker')) continue;
      shape.setAttribute('pathLength', '1');
      shape.setAttribute('data-drawio-path-length', '');
    }
    element.classList.add(DRAWING);
  } else {
    element.style.setProperty('--drawio-step-name', BUILT_IN.has(name) ? `drawio-step-${name}` : name);
    element.classList.add(ANIMATING);
  }
  element.classList.remove(HIDDEN);

  // Unknown @keyframes names and reduced motion give no animations: finish at once.
  const animations = element.getAnimations({ subtree: true });
  await Promise.allSettled(animations.map((a) => a.finished));
  if (run !== target.run) return; // Another click took over.
  element.classList.toggle(HIDDEN, !shown);
  reset(target);
}
