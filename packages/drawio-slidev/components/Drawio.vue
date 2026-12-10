<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { canvasMeasurer, diagramSvg, uniqueIdPrefix } from '../src/index.ts'

const props = defineProps<{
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
}>()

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

const svg = ref('')
const error = ref('')
const idPrefix = uniqueIdPrefix()
let request = 0

async function load() {
  const current = ++request
  try {
    if (typeof document !== 'undefined' && document.fonts) await document.fonts.ready
    const result = await diagramSvg(props.src, {
      page: props.page,
      cssUrl: props.css,
      padding: props.padding,
      base: import.meta.env.BASE_URL,
      idPrefix,
      measureText: canvasMeasurer(),
      onWarning: (message) => console.warn(`[drawio] ${props.src}: ${message}`),
    })
    if (current !== request) return
    svg.value = result
    error.value = ''
  } catch (e) {
    if (current !== request) return
    svg.value = ''
    error.value = e instanceof Error ? e.message : String(e)
  }
}

onMounted(load)
watch(() => [props.src, props.page, props.css, props.padding], load)
</script>

<template>
  <div v-if="error" class="drawio drawio-error">{{ error }}</div>
  <div v-else :class="['drawio', { 'drawio-sized': size }]" :style="size" v-html="svg" />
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
</style>
