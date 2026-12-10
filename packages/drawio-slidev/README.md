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

`.drawio` and editable `.drawio.svg` files work, compressed or not. Paths starting with `/` are
resolved against the deck's base path, so they keep working when the deck is deployed under a
sub-path. Files on other sites must allow cross-origin requests (CORS).

If the file or page can't be found, the slide shows the error in place of the diagram, including the
names of the pages that do exist.

Label text is measured with the browser's fonts, so labels wrap where they do in draw.io. A label
whose font the browser doesn't have uses a fallback font, as it would in draw.io.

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

`diagramSvg(src, options)` returns the SVG as a string instead.

## License

[MIT](LICENSE). Not affiliated with JGraph or Slidev.
