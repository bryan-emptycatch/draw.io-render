<script setup lang="ts">
import { useNav, useSlideContext } from '@slidev/client'
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { canvasMeasurer, clickCount, createStepper, loadDiagram, type Stepper, uniqueIdPrefix } from '../src/index.ts'

const props = withDefaults(defineProps<{
  /** URL of a .drawio file, with the page after #: "/diagrams/arch.drawio#Overview". */
  src: string
  /** Page name or 0-based index; overrides the #page in src. */
  page?: string | number
  /** URL of a CSS stylesheet to apply (see @emptycatch/drawio-css). */
  css?: string
  /** Space around the diagram, in px. */
  padding?: number
  /** Scale the diagram to this height (px number or CSS length), keeping its proportions. */
  height?: number | string
  /** Scale the diagram to this width (px number or CSS length), keeping its proportions. */
  width?: number | string
  /** Reveal cells on clicks from their step properties. false: show the whole page. */
  steps?: boolean
  /** Animation for steps whose cells set no step-in: fade, zoom, rise, draw, none or an @keyframes name. */
  stepIn?: string
  /** Animation for steps whose cells set no step-out. Default: step-in played backwards. */
  stepOut?: string
}>(), { steps: true })

const length = (value: number | string | undefined) =>
  value === undefined || value === '' ? undefined : /^\d+(\.\d+)?$/.test(String(value)) ? `${value}px` : String(value)

const size = computed(() => {
  const height = length(props.height)
  const width = length(props.width)
  if (!height && !width) return undefined
  return {
    '--drawio-height': height ?? (width ? 'auto' : undefined),
    '--drawio-width': width ?? (height ? 'auto' : undefined),
  }
})

// --- Slidev clicks ----------------------------------------------------------
//
// The number of clicks is only known once the file is loaded, after the slide
// has mounted. Steps use absolute click numbers (like v-click="3"), so they add
// nothing to the offsets of relative v-clicks, and registering late only has
// to update the slide's total, which Slidev keeps reactive once mounted.
//
// One catch: when a slide mounts, Slidev clamps its click position to the
// total known then. Hence the totals remembered below, and showing the whole
// diagram ourselves where Slidev means "every click" (plain export, overview).

let slide: ReturnType<typeof useSlideContext> | undefined
let nav: ReturnType<typeof useNav> | undefined
try {
  slide = useSlideContext()
  nav = useNav()
}
catch {
  slide = undefined // Not inside a slide: show the whole page.
}
const clicksContext = slide?.$clicksContext
const renderContext = slide?.$renderContext
const clicksKey = `drawio-steps-${uniqueIdPrefix()}`

// Clicks per diagram seen this session, registered before mount next time.
const totalKey = computed(() => `drawio-slidev:${JSON.stringify([props.src, props.page])}`)
const memoryTotals: Map<string, number> = ((globalThis as any).__drawioSlidevTotals ??= new Map())
function knownTotal(): number {
  try {
    const stored = sessionStorage.getItem(totalKey.value)
    if (stored !== null) return Number(stored) || 0
  }
  catch {}
  return memoryTotals.get(totalKey.value) ?? 0
}
function rememberTotal(total: number) {
  memoryTotals.set(totalKey.value, total)
  try {
    sessionStorage.setItem(totalKey.value, String(total))
  }
  catch {}
}

function registerClicks(total: number) {
  if (!clicksContext) return
  if (!props.steps || total <= 0) {
    clicksContext.unregister(clicksKey)
    return
  }
  if (clicksContext.isMounted) clicksContext.maxMap.set(clicksKey, total)
  else clicksContext.register(clicksKey, { delta: 0, max: total })
}

const interactive = computed(() => !renderContext || ['slide', 'presenter'].includes(renderContext.value))
if (props.steps) {
  let initial = knownTotal()
  // First visit, opened at ?clicks=N on this slide: hold N until the file is in.
  if (!initial && interactive.value && nav && slide && nav.currentSlideNo.value === slide.$page.value)
    initial = Number(nav.queryClicksRaw.value) || 0
  registerClicks(initial)
}
onUnmounted(() => clicksContext?.unregister(clicksKey))

/** Where Slidev shows a slide with all its clicks done. */
const showsEverything = computed(() =>
  renderContext?.value === 'overview' || (!!nav?.isPrintMode.value && !nav.isPrintWithClicks.value))
/** Set once someone picks a click in such a view (the overview's click markers). */
const followsClicks = ref(false)

const clicks = computed(() => {
  if (!props.steps || !clicksContext) return Number.POSITIVE_INFINITY
  if (showsEverything.value && !followsClicks.value) return Number.POSITIVE_INFINITY
  return clicksContext.current
})
/** Animate only while someone is clicking through the deck, not in overview, export or previews. */
const animates = computed(() => interactive.value)

// --- loading ----------------------------------------------------------------

const root = ref<HTMLElement>()
const svg = ref('')
const error = ref('')
const loading = ref(true)
const idPrefix = uniqueIdPrefix()
let stepper: Stepper | undefined
let request = 0

async function load() {
  const current = ++request
  loading.value = true
  try {
    if (typeof document !== 'undefined' && document.fonts) await document.fonts.ready
    const result = await loadDiagram(props.src, {
      page: props.page,
      cssUrl: props.css,
      padding: props.padding,
      base: import.meta.env.BASE_URL,
      idPrefix,
      measureText: canvasMeasurer(),
      steps: { enter: props.stepIn, exit: props.stepOut },
      onWarning: (message) => console.warn(`[drawio] ${props.src}: ${message}`),
    })
    if (current !== request) return
    const total = clickCount(result.steps)
    rememberTotal(total)
    registerClicks(total)
    error.value = ''
    svg.value = result.svg
    await nextTick()
    stepper = props.steps && root.value ? createStepper(root.value, result.steps, idPrefix) : undefined
    stepper?.show(clicks.value)
  }
  catch (e) {
    if (current !== request) return
    registerClicks(0)
    stepper = undefined
    svg.value = ''
    error.value = e instanceof Error ? e.message : String(e)
  }
  finally {
    if (current === request) loading.value = false
  }
}

onMounted(load)
watch(() => [props.src, props.page, props.css, props.padding, props.steps, props.stepIn, props.stepOut], load)
watch(clicks, (now) => stepper?.show(now, { animate: animates.value }))
watch(() => clicksContext?.current, () => {
  if (showsEverything.value && !loading.value) followsClicks.value = true
})
</script>

<template>
  <div v-if="error" class="drawio drawio-error">{{ error }}</div>
  <!-- data-waitfor makes `slidev export` wait until the SVG is in place. -->
  <div
    v-else
    ref="root"
    :class="['drawio', { 'drawio-sized': size }]"
    :style="size"
    :data-waitfor="loading ? 'svg' : undefined"
    v-html="svg"
  />
</template>

<style>
.drawio {
  display: flex;
  justify-content: center;
}
.drawio > svg {
  max-width: 100%;
  height: auto;
}
.drawio-sized > svg {
  width: var(--drawio-width);
  height: var(--drawio-height);
}
.drawio-error {
  color: #b91c1c;
  font-family: ui-monospace, monospace;
  font-size: 0.8em;
  white-space: pre-wrap;
}

/* --- Steps --------------------------------------------------------------- */
/* Override per deck: .drawio { --drawio-step-duration: 600ms; --drawio-step-easing: ease-out; } */

.drawio .drawio-step-hidden {
  opacity: 0;
  pointer-events: none;
}
.drawio .drawio-step-animating {
  animation: var(--drawio-step-name) var(--drawio-step-duration, 400ms) var(--drawio-step-easing, ease) both;
  animation-direction: var(--drawio-step-direction, normal);
  transform-box: fill-box;
  transform-origin: center;
}
/* "draw": outlines trace themselves (pathLength=1 is set while it runs); text and arrowheads fade. */
.drawio .drawio-step-draw [data-drawio-path-length] {
  stroke-dasharray: 1 1;
  animation: drawio-step-draw var(--drawio-step-duration, 600ms) var(--drawio-step-easing, ease) both;
  animation-direction: var(--drawio-step-direction, normal);
}
.drawio .drawio-step-draw :is(text, image, foreignObject, .marker) {
  animation: drawio-step-fade var(--drawio-step-duration, 600ms) var(--drawio-step-easing, ease) both;
  animation-direction: var(--drawio-step-direction, normal);
}
/* Only "from" frames: each animation ends on the cell's own opacity and fill. */
@keyframes drawio-step-fade {
  from { opacity: 0; }
}
@keyframes drawio-step-zoom {
  from { opacity: 0; transform: scale(0.6); }
}
@keyframes drawio-step-rise {
  from { opacity: 0; transform: translateY(16px); }
}
@keyframes drawio-step-draw {
  from { stroke-dashoffset: 1; fill-opacity: 0; }
}
@media (prefers-reduced-motion: reduce) {
  .drawio .drawio-step-animating,
  .drawio .drawio-step-draw * {
    animation: none !important;
  }
}
</style>
