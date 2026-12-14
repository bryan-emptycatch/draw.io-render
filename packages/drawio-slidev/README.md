# drawio-slidev

A [Slidev](https://sli.dev) addon that shows a page of a [draw.io](https://www.drawio.com) diagram on
a slide. Point it at a `.drawio` file and name the page after `#`:

```md
<Drawio src="/diagrams/architecture.drawio#Overview" />
```

The page is drawn as an inline SVG by [drawio-css](https://github.com/bryan-emptycatch/draw.io-render/tree/main/packages/drawio-css#readme), so it stays sharp at any size
and in PDF exports. You can restyle it with a CSS stylesheet.

## Install

```sh
npm install @emptycatch/drawio-slidev
```

Enable it in the headmatter of `slides.md`:

```yaml
---
addons:
  - '@emptycatch/drawio-slidev'
---
```

Put your diagrams in the deck's `public/` folder, for example `public/diagrams/architecture.drawio`.

## Usage

```md
<!-- A page by name; encode spaces as %20 or leave them as they are -->
<Drawio src="/diagrams/architecture.drawio#Data%20flow" />

<!-- The first page -->
<Drawio src="/diagrams/architecture.drawio" />

<!-- Scale to fit the slide, keeping proportions -->
<Drawio src="/diagrams/architecture.drawio#Overview" height="380" />

<!-- Restyle with CSS (see drawio-css for selectors and properties) -->
<Drawio src="/diagrams/architecture.drawio#Overview" css="/theme.css" />
```

| Prop      | Description                                                                         |
| --------- | ----------------------------------------------------------------------------------- |
| `src`     | URL of the `.drawio` file. The part after `#` is the page name or id.              |
| `page`    | Page name, id or 0-based index. Overrides the `#page` in `src`. Default: first page. |
| `css`     | URL of a CSS stylesheet to apply before drawing.                                    |
| `height`  | Scale to this height: a number of px or a CSS length.                               |
| `width`   | Scale to this width. Without `height` or `width`, the diagram keeps its own size, but never gets wider than the slide. |
| `padding` | Space around the diagram, in px.                                                    |
| `steps`   | Reveal cells click by click (see below). `:steps="false"` shows the whole page at once. Default: `true`. |
| `step-in` | Animation for steps whose cells set no `step-in`. Default: `fade`.                  |
| `step-out` | Animation for steps whose cells set no `step-out`. Default: `step-in` played backwards. |

`.drawio` and editable `.drawio.svg` files work, compressed or not. Paths starting with `/` are
resolved against the deck's base path, so they keep working when the deck is deployed under a
sub-path. Files on other sites must allow cross-origin requests (CORS).

If the file or page can't be found, the slide shows the error in place of the diagram, including the
names of the pages that do exist.

Label text is measured with the browser's fonts, so labels wrap where they do in draw.io. A label
whose font the browser doesn't have uses a fallback font, as it would in draw.io.

## Building a diagram up click by click

Give cells a `step` property in draw.io (select the shape, then Edit Data, or Ctrl/Cmd+M) and they
appear one click at a time:

| Property        | Meaning                                                                         |
| --------------- | ------------------------------------------------------------------------------- |
| `step`          | Appears on this click: 1, 2, 3…                                                 |
| `step-end`      | Disappears again on this click.                                                  |
| `step-in`       | How it appears: `fade` (default), `zoom`, `rise`, `draw`, `none`, or the name of your own `@keyframes`. |
| `step-out`      | How it disappears. Default: the `step-in` animation played backwards.            |
| `step-duration` | How long the animation takes: `600ms`, `0.6s` or `600`. Default: 400ms (600ms for `draw`). |

`stepEnd`, `stepIn`, `stepOut` and `stepDuration` work too. Cells without `step` or `step-end` are
always shown.

```md
<!-- Shapes with step 1 to 8 appear one per click -->
<Drawio src="/diagrams/evp.drawio#challenge" />
```

- **Clicks:** the diagram adds its clicks to the slide, so no `v-click` placeholders are needed. The
  click after the last step goes to the next slide, and going back hides the last step again. Steps
  count from the start of the slide, like `v-click="3"`, so step 3 and a `v-click="3"` on the same
  slide appear together.
- **Groups and containers:** everything inside a group or container appears with it. A shape inside
  can have its own, later `step`; it then animates with the group's `step-in`, `step-out` and
  `step-duration` unless it sets its own.
- **`draw`:** outlines and connectors trace themselves; labels and arrowheads fade in.
- **Export and overview:** `slidev export --with-clicks` gives one page per click. A plain export
  and the overview show the finished diagram.
- **Reduced motion:** with the system's "reduce motion" setting on, steps appear without
  animation.

### Your own animations

Any `@keyframes` name can be used as `step-in` or `step-out`. Define the keyframes in the deck's
global `style.css`. A slide's `<style>` is scoped, which renames its keyframes, so they wouldn't be
found. A `step-in` animation runs forwards; a `step-out` runs as written, so write it as an exit:

```css
/* style.css */
@keyframes pop {
  0% { opacity: 0; transform: scale(0.2) rotate(-20deg); }
  70% { transform: scale(1.2) rotate(5deg); }
}
@keyframes shrink-away {
  to { opacity: 0; transform: scale(0.2); }
}
```

With only a `from` (or `0%`) frame, an animation ends on the cell's own look. Transforms are
relative to the cell's own centre. An unknown name shows or hides the cell at once.

To change timing for every step, set `--drawio-step-duration` and `--drawio-step-easing` on
`.drawio`, for example `.drawio { --drawio-step-duration: 600ms; }` in `style.css`.

## Styling

The wrapper element has the class `drawio`, and the SVG keeps drawio-css's classes and
`data-cell-id` attributes. So you can also style a diagram with ordinary CSS in a slide's `<style>`:

```css
.drawio [data-cell-id="api"] rect { stroke-width: 3; }
```

## Outside Slidev

`src/index.ts` has no Slidev or Vue code. With a bundler such as Vite you can use it on any page:

```ts
import { renderInto } from '@emptycatch/drawio-slidev';

await renderInto(document.querySelector('#diagram')!, '/diagrams/architecture.drawio#Overview');
```

`renderInto` returns a stepper for pages with steps: `stepper.show(3, { animate: true })` shows the
diagram as it is after 3 clicks, and `stepper.total` is the number of clicks. Until you call it, every
step is shown. The animations need the CSS from `components/Drawio.vue`.

`diagramSvg(src, options)` returns the SVG as a string, and `loadDiagram` returns the SVG with the
page's steps.

## License

[MIT](LICENSE). Not affiliated with JGraph or Slidev.
