import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyCss, parseDrawio, resetCss } from '../src/index.ts';
import { decompressDiagram } from '../src/parse.ts';
import { LEDGER_KEY } from '../src/restyle.ts';
import { drawio, edge, vertex } from './helpers.ts';

/** The style string of each named cell, without the ledger unless asked for. */
function read(xml: string, ids: string[], withLedger = false): string[] {
  const page = parseDrawio(xml).pages[0]!;
  return ids.map((id) => {
    const cell = page.cells.get(id)!;
    const props = Object.entries(cell.style.props).filter(([k]) => withLedger || k !== LEDGER_KEY);
    return [...cell.style.names, ...props.map(([k, v]) => `${k}=${v}`)].join(';');
  });
}

/** Apply CSS and return the resulting style string of each named cell. */
function styles(xml: string, css: string, ...ids: string[]): string[] {
  return read(applyCss(xml, css).xml, ids);
}

test('translates CSS properties to draw.io style keys', () => {
  const css = `.vertex {
    fill: rgb(255, 0, 0); stroke: #0a0; color: transparent; stroke-width: 1.5pt;
    font-size: 14px; font-family: "Fira Sans", sans-serif; text-align: start; vertical-align: top;
    opacity: 0.5; border-radius: 4px; stroke-dasharray: 4 2; box-shadow: 0 1px 2px #000;
    white-space: normal; padding: 6px;
  }`;
  assert.deepEqual(styles(drawio(vertex('a', '', 0, 0, 10, 10)), css, 'a'), [
    'fillColor=#ff0000;strokeColor=#00aa00;fontColor=none;strokeWidth=2;fontSize=14;fontFamily=Fira Sans;' +
      'align=left;verticalAlign=top;opacity=50;rounded=1;absoluteArcSize=1;arcSize=8;dashed=1;dashPattern=4 2;' +
      'fixDash=1;shadow=1;whiteSpace=wrap;spacing=6',
  ]);
});

test('merges font properties into the existing fontStyle bits', () => {
  // swimlane is bold by default (fontStyle=1); italic adds bit 2.
  const xml = drawio(vertex('s', 'swimlane;', 0, 0, 10, 10) + vertex('u', 'fontStyle=5;', 0, 0, 10, 10));
  assert.deepEqual(styles(xml, '.swimlane { font-style: italic } #u { font-weight: normal; text-decoration: none }', 's', 'u'), [
    'swimlane;fontStyle=3',
    'fontStyle=0',
  ]);
});

test('sets any draw.io key through --drawio-* custom properties', () => {
  const xml = drawio(vertex('a', 'shadow=1;', 0, 0, 10, 10));
  assert.deepEqual(styles(xml, '.vertex { --drawio-shape: ellipse; --drawio-perimeter: "ellipsePerimeter"; --drawio-shadow: unset }', 'a'), [
    'shape=ellipse;perimeter=ellipsePerimeter',
  ]);
});

test('follows the cascade: !important, then specificity, then source order', () => {
  const xml = drawio(vertex('a', '', 0, 0, 10, 10) + vertex('b', '', 0, 0, 10, 10));
  const css = `
    #a { fill: #000001 }
    .vertex { fill: #000002 }
    .vertex { fill: #000003; stroke: #000004 !important }
    #b { stroke: #000005 }
  `;
  assert.deepEqual(styles(xml, css, 'a', 'b'), [
    'fillColor=#000001;strokeColor=#000004',
    'fillColor=#000003;strokeColor=#000004',
  ]);
});

test('selects by tag, custom property, style value, container and label', () => {
  const xml = drawio(
    `<UserObject id="u" label="x" tags="db" team="ops"><mxCell style="fillColor=#111111;" vertex="1" parent="1"><mxGeometry width="10" height="10" as="geometry"/></mxCell></UserObject>` +
      vertex('lane', 'swimlane;', 0, 0, 100, 100) +
      vertex('inner', '', 10, 30, 10, 10, 'Hello world', 'lane') +
      vertex('t', 'text;', 0, 0, 10, 10, 'note') +
      edge('e', 'u', 'inner', 'edgeStyle=orthogonalEdgeStyle;'),
  );
  const css = `
    .tag-db { --drawio-a: 1 }
    [data-team="ops"] { --drawio-b: 1 }
    [fillColor="#111111"] { --drawio-c: 1 }
    .shape-swimlane > .vertex { --drawio-d: 1 }
    [label^="Hello"] { --drawio-e: 1 }
    .vertex:not(.text, .swimlane) { --drawio-f: 1 }
    .edge-style-orthogonalEdgeStyle { --drawio-g: 1 }
  `;
  assert.deepEqual(styles(xml, css, 'u', 'inner', 't', 'lane', 'e'), [
    'fillColor=#111111;a=1;b=1;c=1;f=1',
    // Applied in cascade order: [label^=…] has lower specificity than .shape-swimlane > .vertex.
    'e=1;d=1;f=1',
    'text',
    'swimlane',
    'edgeStyle=orthogonalEdgeStyle;g=1',
  ]);
});

test('matches selectors against the original styles, not earlier edits', () => {
  const xml = drawio(vertex('a', 'fillColor=#ffffff;', 0, 0, 10, 10));
  assert.deepEqual(styles(xml, '[fillColor="#ffffff"] { fill: #000000 } [fillColor="#000000"] { stroke: red }', 'a'), [
    'fillColor=#000000',
  ]);
});

test('rewrites only the style attributes that change', () => {
  const xml = `<mxfile>
  <diagram id="d" name="P">
    <mxGraphModel>
      <root>
        <mxCell id="0" />
        <mxCell id="1" parent="0" />
        <mxCell id="a" value="A &amp; B" style="rounded=1;fillColor=#fff;" vertex="1" parent="1">
          <mxGeometry x="0" y="0" width="10" height="10" as="geometry" />
        </mxCell>
        <mxCell id="b" value='single' vertex="1" parent="1">
          <mxGeometry x="0" y="0" width="10" height="10" as="geometry" />
        </mxCell>
        <mxCell id="c" value="untouched" style="text;" vertex="1" parent="1">
          <mxGeometry x="0" y="0" width="10" height="10" as="geometry" />
        </mxCell>
      </root>
    </mxGraphModel>
  </diagram>
</mxfile>
`;
  const { xml: out, changes } = applyCss(xml, ':not(.text) { fill: #abcdef }');
  const expected = xml
    .replace('style="rounded=1;fillColor=#fff;"', 'style="rounded=1;fillColor=#abcdef;cssApplied=fillColor:#fff:#abcdef;"')
    .replace("value='single'", `value='single' style="fillColor=#abcdef;cssApplied=fillColor::#abcdef;"`);
  assert.equal(out, expected);
  assert.deepEqual(
    changes.map((c) => [c.cellId, c.key, c.before, c.after]),
    [
      ['a', 'fillColor', '#fff', '#abcdef'],
      ['b', 'fillColor', undefined, '#abcdef'],
    ],
  );
});

test('leaves the file alone when nothing changes', () => {
  const xml = drawio(vertex('a', 'fillColor=#ff0000;', 0, 0, 10, 10));
  const result = applyCss(xml, '.vertex { fill: #ff0000 }');
  assert.equal(result.xml, xml);
  assert.deepEqual(result.changes, []);
});

test('keeps compressed pages compressed', () => {
  const xml = drawio(vertex('a', '', 0, 0, 10, 10), { compressed: true });
  const out = applyCss(xml, '.vertex { fill: #123456 }').xml;
  const data = /<diagram[^>]*>([^<]+)<\/diagram>/.exec(out)?.[1];
  assert.ok(data, 'page is still compressed');
  assert.match(decompressDiagram(data), /style="fillColor=#123456;cssApplied=fillColor::#123456;"/);
});

test('updates cells wrapped in UserObject', () => {
  const xml = drawio(
    `<UserObject id="u" label="x" tags="t"><mxCell style="rounded=1;" vertex="1" parent="1"><mxGeometry width="10" height="10" as="geometry"/></mxCell></UserObject>`,
  );
  assert.match(applyCss(xml, '.tag-t { stroke: #000000 }').xml, /<mxCell style="rounded=1;strokeColor=#000000;cssApplied=strokeColor::#000000;" vertex="1"/);
});

test('warns about CSS it cannot apply', () => {
  const warnings: string[] = [];
  applyCss(
    drawio(vertex('a', '', 0, 0, 10, 10)),
    '@media print { .vertex { fill: red } } .vertex { margin: 4px; fill: var(--x); text-align: justify } .vertex:hover-ish { fill: red }',
    { onWarning: (m) => warnings.push(m) },
  );
  assert.deepEqual(warnings.map((w) => w.split(':')[0]), [
    '@media rules are not supported and were ignored',
    'Unsupported selector ".vertex',
    'Unsupported property "margin" ignored',
    'var() is not supported (fill',
    'Cannot use "justify" for text-align',
  ]);
});

test('refuses to write styles into a .drawio.svg', () => {
  const file = drawio(vertex('a', '', 0, 0, 10, 10));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" content="${file.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}"></svg>`;
  assert.throws(() => applyCss(svg, '.vertex { fill: red }'), /not supported/);
});

test('records what CSS changed in the cssApplied style key', () => {
  const xml = drawio(vertex('a', 'fillColor=#fff;shadow=1;', 0, 0, 10, 10));
  assert.deepEqual(read(applyCss(xml, '.vertex { fill: #000; stroke: red; --drawio-shadow: unset; --drawio-x: a:b,c }').xml, ['a'], true), [
    'fillColor=#000000;strokeColor=red;x=a:b,c;cssApplied=fillColor:#fff:#000000,strokeColor::red,shadow:1:,x::a%3Ab%2Cc',
  ]);
});

test('re-applying the same CSS changes nothing', () => {
  const css = '[fillColor="#fff"] { fill: #000 } .vertex { font-weight: bold }';
  const once = applyCss(drawio(vertex('a', 'fillColor=#fff;', 0, 0, 10, 10)), css).xml;
  const twice = applyCss(once, css);
  assert.equal(twice.xml, once);
  assert.deepEqual(twice.changes, []);
});

test('removes styling a rule no longer gives a cell', () => {
  const tagged = (tags: string) =>
    drawio(
      `<UserObject id="u" label="x" tags="${tags}"><mxCell style="fillColor=#fff;" vertex="1" parent="1"><mxGeometry width="10" height="10" as="geometry"/></mxCell></UserObject>`,
    );
  const css = '.tag-critical { fill: #f00; stroke-width: 3 }';
  const styled = applyCss(tagged('critical'), css).xml;
  assert.deepEqual(read(styled, ['u']), ['fillColor=#ff0000;strokeWidth=3']);

  // Someone removes the tag in draw.io, then CSS is applied again.
  const untagged = styled.replace('tags="critical"', 'tags=""');
  const { xml, changes } = applyCss(untagged, css);
  assert.deepEqual(read(xml, ['u'], true), ['fillColor=#fff']);
  assert.deepEqual(
    changes.map((c) => [c.key, c.before, c.after]),
    [
      ['fillColor', '#ff0000', '#fff'],
      ['strokeWidth', '3', undefined],
    ],
  );
});

test('keeps values changed by hand since the last run', () => {
  const warnings: string[] = [];
  const styled = applyCss(drawio(vertex('a', 'fillColor=#fff;', 0, 0, 10, 10)), '.vertex { fill: #000; stroke: red }').xml;
  const edited = styled.replace('fillColor=#000000;', 'fillColor=#00ff00;');
  const { xml } = resetCss(edited, { onWarning: (m) => warnings.push(m) });
  assert.deepEqual(read(xml, ['a'], true), ['fillColor=#00ff00']);
  assert.deepEqual(warnings, ['Page-1 › a: fillColor was changed by hand; keeping #00ff00']);
});

test('reset restores the original file', () => {
  const original = drawio(vertex('a', 'rounded=1;fillColor=#fff;', 0, 0, 10, 10) + vertex('b', '', 0, 0, 10, 10));
  const styled = applyCss(original, '.vertex { fill: #000; stroke: red; font-style: italic }').xml;
  assert.notEqual(styled, original);
  assert.equal(resetCss(styled).xml, original);
});
