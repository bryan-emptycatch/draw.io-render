# drawio-css

Style [draw.io](https://www.drawio.com) diagrams with CSS. Write a stylesheet and apply it to a `.drawio`
file. Each cell's draw.io style is updated, so the styling shows when you open the file in draw.io.
You can re-apply as the CSS changes, remove all CSS styling again, and preview pages as SVG.

## Install

Requires Node.js 22 or later. The library (not the CLI) also runs in browsers through a bundler such
as Vite. To show diagrams in [Slidev](https://sli.dev) slides, see
[drawio-slidev](https://github.com/bryan-emptycatch/draw.io-render/tree/main/packages/drawio-slidev#readme).

```sh
npx @emptycatch/drawio-css apply diagram.drawio --css theme.css   # run once, no install
npm install --save-dev @emptycatch/drawio-css                      # or add it to a project
```

## Command line

```sh
drawio-css apply diagram.drawio --css theme.css            # updates diagram.drawio
drawio-css apply diagram.drawio --css theme.css --dry-run  # lists the changes only
drawio-css apply diagram.drawio --css theme.css -o themed.drawio
drawio-css reset diagram.drawio                            # removes all CSS styling
drawio-css svg diagram.drawio --css theme.css -o diagram.svg
drawio-css svg diagram.drawio --font Raleway=fonts/Raleway.ttf --inherit-data -o diagram.svg
```

## Library

```js
import { readFileSync, writeFileSync } from 'node:fs';
import { applyCss } from '@emptycatch/drawio-css';

const { xml, changes } = applyCss(readFileSync('diagram.drawio', 'utf8'), readFileSync('theme.css', 'utf8'));
writeFileSync('diagram.drawio', xml);
```

### Tracking and removing CSS styling

Each cell CSS changes records what was changed in an extra style key, `cssApplied`. draw.io keeps
style keys it doesn't use, so the record survives editing:

```
fillColor=#fde68a;strokeWidth=2;cssApplied=fillColor:#dae8fc:#fde68a,strokeWidth::2
```

Each entry is `key:original:applied`; an empty part means the key was not set. Every `apply` first
undoes the recorded changes, then applies the CSS again, which has these effects:

- **Styling that no longer matches is removed.** Remove a tag, change a property, or delete a rule,
  then re-apply, and the affected values return to what they were before CSS.
- **Re-applying the same CSS changes nothing**, and selectors such as `[fillColor="…"]` keep
  matching the original colors.
- **Edits made by hand win.** If a recorded value was changed in draw.io since the last run, it is
  kept and no longer tracked, and you get a warning.
- **`drawio-css reset diagram.drawio`** (or `resetCss(xml)`) removes all CSS styling and restores
  the original values.

Styling applied before tracking existed, or copied to another cell with draw.io's Paste Style, is not
tracked reliably.

Only the `style` attributes that change are rewritten. Everything else in the file stays
byte-for-byte the same, so diffs stay small. Compressed pages stay compressed.

## Selecting cells

Selectors match the diagram's cells as if each cell were an element nested inside its container.

| Selector                         | Matches                                                        |
| -------------------------------- | -------------------------------------------------------------- |
| `.vertex`, `.edge`, `.layer`     | shapes, connectors, layers                                     |
| `.shape-ellipse`, `.shape-rhombus`, … | vertices by draw.io `shape`                               |
| `.edge-style-orthogonalEdgeStyle`, … | edges by draw.io `edgeStyle` (`.edge-style-straight` if none) |
| `.text`, `.swimlane`, `.edgeLabel`, … | the bare names at the start of a style (`text;html=1;…`)  |
| `.tag-<name>`                    | draw.io tags (Edit Data → Tags)                                |
| `[data-<property>="…"]`          | custom properties (Edit Data)                                  |
| `[fillColor="#dae8fc"]`, …       | any key already in the cell's style                            |
| `[label^="Step"]`                | the label text                                                 |
| `#<id>`                          | one cell by its draw.io id                                     |
| `.shape-swimlane .vertex`        | cells inside a container (also `>`, `:not()`, `:has()`, …)     |

Selectors see the diagram as it was before any change, as in a browser: one rule's output does not
affect what another rule matches. The cascade is standard CSS: `!important`, then specificity, then
source order. Wrap a broad base rule in `:where()` to give it zero specificity so specific rules override
it. There is no inheritance: a color set on a container does not pass to its children.

## Properties

| CSS                                         | draw.io                                       |
| ------------------------------------------- | --------------------------------------------- |
| `fill`, `background-color`, `background`    | `fillColor`                                   |
| `stroke`, `border-color`                    | `strokeColor`                                 |
| `stroke-width`, `border-width`              | `strokeWidth`                                 |
| `stroke-dasharray`, `border-style`          | `dashed`, `dashPattern`                       |
| `border-radius`                             | `rounded`, `arcSize`                          |
| `color`                                     | `fontColor`                                   |
| `font-family`, `font-size`                  | `fontFamily`, `fontSize`                      |
| `font-weight`, `font-style`, `text-decoration` | `fontStyle` bits (bold, italic, underline, strikethrough) |
| `text-align`, `vertical-align`              | `align`, `verticalAlign`                      |
| `opacity`, `fill-opacity`, `stroke-opacity` | `opacity`, `fillOpacity`, `strokeOpacity`     |
| `padding`                                   | `spacing`                                     |
| `box-shadow`                                | `shadow`                                      |
| `white-space`                               | `whiteSpace`                                  |
| `--drawio-<key>`                            | any draw.io style key, as is                  |

Colors are written as `#rrggbb` (from hex, `rgb()`, or `transparent`/`none`); named colors pass
through unchanged. Lengths are pixels (`pt` is converted). `initial` or `unset` removes the key.
The `--drawio-<key>` form covers everything CSS has no word for:

```css
.edge { --drawio-endArrow: block; --drawio-edgeStyle: orthogonalEdgeStyle; }
```

See [examples/theme.css](examples/theme.css). Anything that cannot be applied (other properties,
`var()`, `@media`, unknown pseudo-classes) produces a warning.

## API

- `applyCss(xml, css, { onWarning })` returns `{ xml, changes }`. `css` is a string or an array of
  strings. `changes` lists each style key that changed, cell by cell.
- `resetCss(xml, { onWarning })` removes all CSS styling and returns the same shape.
- `renderSvg(input, { page, css, padding, background, idPrefix, fonts, measureText, inheritAttributes, onWarning })`
  renders one page to SVG,
  applying `css` first. `renderAllPages` renders every page as `{ id, name, svg }`.
- `parseDrawio(xml)` returns the document model (pages and cell trees), which the render functions also
  accept.

Input can be a `.drawio` file (compressed or not, any number of pages) or a bare `<mxGraphModel>`.
An editable `.drawio.svg` can be rendered but not updated.

## SVG rendering

The SVG renderer needs no browser; it runs in Node or in a browser. Treat it as a preview.

- **Shapes:** rectangles, ellipses, rhombuses, triangles, hexagons, parallelograms, cylinders,
  swimlanes, lines, images, text, diagonal snip rectangles (`mxgraph.basic.diag_snip_rect`) and
  callouts (`mxgraph.mockup.text.callout`). Other shapes are drawn as rectangles, with a warning.
- **Structure:** containers, groups and layers.
- **Edges:** straight and orthogonal edges with arrowheads. Orthogonal routing is simpler than
  draw.io's and does not avoid other shapes.
- **Labels:** HTML labels keep inline color, bold, italic, underline, strikethrough and font changes.
  `<pre>` keeps its spacing and uses a monospace font, and so does `<code>`. Inline font sizes are
  not applied.

### Fonts and text width

In Node, text is not measured by a browser, so wrapping and alignment depend on an estimate. By default the
renderer uses Helvetica's character widths, which suit most sans-serif fonts, and 0.6 em per
character for monospace fonts. For a closer match:

- **`fonts`** (CLI: `--font Family=path`, or `Family:bold=path` and so on) embeds font files in the
  SVG as `@font-face` rules, so it looks right on machines without them. Labels in those families are
  also measured with the fonts' real character widths: TTF, OTF and WOFF are measured, WOFF2 is
  embedded only. The whole font file is embedded, which can add a few hundred KB or more.
- **`measureText(text, font)`** replaces measuring entirely, for example with opentype.js or a
  canvas `measureText`.

Labels wrap only when the cell has `whiteSpace=wrap`. Otherwise draw.io's own line breaks are kept.

### Custom properties

Custom properties (Edit Data) become `data-*` attributes on each cell's `<g>`. With
`inheritAttributes: true` (CLI: `--inherit-data`), cells also get the properties of their groups and
containers, unless they set them themselves. Pass a list of names to inherit only those.

## License

MIT. Not affiliated with or endorsed by JGraph Ltd; draw.io is a trademark of JGraph Ltd.
