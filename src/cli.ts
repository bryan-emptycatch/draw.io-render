#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { applyCss, renderSvg, resetCss, type FontFile, type StyleChange } from './index.ts';

const usage = `Usage:
  drawio-css apply <file.drawio> --css <file.css> [options]
      Apply CSS to the diagram's cell styles and save the file, so the
      styling shows when the file is opened in draw.io.

      Styling from an earlier run that the CSS no longer gives a cell is
      removed. Values you changed by hand in draw.io since are kept.

      -o, --output <file>   Save to this file instead of overwriting the input
          --dry-run         List the changes without saving anything

  drawio-css reset <file.drawio> [-o <file>] [--dry-run]
      Remove all styling added by "apply", restoring the original values.

  drawio-css svg <file.drawio> [options]
      Render a page to SVG.

      -c, --css <file>      Apply this CSS first (as "apply" would)
      -p, --page <i|name>   Page to render (default: the first)
      -o, --output <file>   Write the SVG here instead of to stdout
          --padding <px>    Space around the drawing (default: 10)
          --font <spec>     Embed a font and measure labels with it. <spec> is
                            Family=path, or Family:bold, Family:italic or
                            Family:bold:italic=path. Repeat for each file.
          --inherit-data    Give cells the custom properties (data-*) of their
                            groups and containers

  --css can be given more than once; later files win, as in a browser.
  -v, --version prints the version.`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    css: { type: 'string', short: 'c', multiple: true },
    output: { type: 'string', short: 'o' },
    'dry-run': { type: 'boolean' },
    page: { type: 'string', short: 'p' },
    padding: { type: 'string' },
    font: { type: 'string', multiple: true },
    'inherit-data': { type: 'boolean' },
    help: { type: 'boolean', short: 'h' },
    version: { type: 'boolean', short: 'v' },
  },
});

if (values.version) {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
  console.log(pkg.version);
  process.exit(0);
}

const [command, input] = positionals;
if (values.help || !command || !input || !['apply', 'reset', 'svg'].includes(command)) {
  console.log(usage);
  process.exit(values.help ? 0 : 1);
}

const onWarning = (message: string) => console.error(`warning: ${message}`);
const css = (values.css ?? []).map((file) => readFileSync(file, 'utf8'));

try {
  const source = readFileSync(input, 'utf8');
  if (command === 'apply' || command === 'reset') {
    if (command === 'apply' && css.length === 0) throw new Error('apply needs at least one --css file');
    const { xml, changes } = command === 'apply' ? applyCss(source, css, { onWarning }) : resetCss(source, { onWarning });
    for (const change of changes) console.log(describe(change));
    const cells = new Set(changes.map((c) => `${c.pageId}/${c.cellId}`)).size;
    if (values['dry-run']) {
      console.error(`Would change ${changes.length} style values on ${cells} cells.`);
    } else if (xml === source) {
      console.error('Nothing to change.');
    } else {
      const output = values.output ?? input;
      writeFileSync(output, xml);
      console.error(`Changed ${changes.length} style values on ${cells} cells; saved ${output}.`);
    }
  } else {
    const page = values.page === undefined ? 0 : /^\d+$/.test(values.page) ? Number(values.page) : values.page;
    const svg = renderSvg(source, {
      page,
      css,
      padding: values.padding === undefined ? undefined : Number(values.padding),
      fonts: (values.font ?? []).map(parseFontSpec),
      inheritAttributes: values['inherit-data'],
      onWarning,
    });
    if (values.output) writeFileSync(values.output, svg);
    else process.stdout.write(`${svg}\n`);
  }
} catch (error) {
  console.error(`error: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}

function parseFontSpec(spec: string): FontFile {
  const eq = spec.indexOf('=');
  if (eq <= 0) throw new Error(`--font expects Family=path, got "${spec}"`);
  const [family, ...flags] = spec.slice(0, eq).split(':');
  const unknown = flags.filter((f) => f !== 'bold' && f !== 'italic');
  if (!family || unknown.length > 0) throw new Error(`--font: unknown "${unknown.join(':')}" in "${spec}"`);
  return {
    family,
    data: readFileSync(spec.slice(eq + 1)),
    bold: flags.includes('bold'),
    italic: flags.includes('italic'),
  };
}

function describe(c: StyleChange): string {
  const where = `${c.page} › ${c.cellId}`;
  if (c.after === undefined) return `${where}: removed ${c.key} (was ${c.before})`;
  return `${where}: ${c.key} ${c.before ?? '(unset)'} → ${c.after}`;
}
