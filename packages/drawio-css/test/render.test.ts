import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderAllPages, renderSvg } from '../src/index.ts';
import { tinyFont } from './font-fixture.ts';
import { drawio, edge, linePath, vertex } from './helpers.ts';

test('renders a standalone SVG sized to the drawing plus padding', () => {
  const svg = renderSvg(drawio(vertex('a', '', 100, 50, 80, 40, 'Box')));
  assert.match(svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="100" height="60" viewBox="90 40 100 60"/);
  assert.match(svg, /<rect class="shape" fill="#ffffff" stroke="#000000" stroke-width="1" x="100" y="50" width="80" height="40"\/>/);
  assert.match(svg, /<tspan[^>]*>Box<\/tspan>/);
});

test('gives cells classes and data attributes for CSS selectors', () => {
  const svg = renderSvg(
    drawio(
      `<UserObject id="u" label="x" tags="db" team="ops"><mxCell style="ellipse;" vertex="1" parent="1"><mxGeometry width="10" height="10" as="geometry"/></mxCell></UserObject>`,
    ),
  );
  assert.match(svg, /<g id="cell-u" class="cell vertex shape-ellipse tag-db" data-cell-id="u" data-team="ops">/);
});

test('applies CSS to the diagram before rendering', () => {
  const svg = renderSvg(drawio(vertex('a', '', 0, 0, 10, 10)), { css: '.vertex { fill: red; stroke-width: 3 }' });
  assert.match(svg, /<rect class="shape" fill="red" stroke="#000000" stroke-width="3"/);
  assert.doesNotMatch(svg, /<style/);
});

test('positions children of containers relative to the container', () => {
  const svg = renderSvg(drawio(vertex('p', 'swimlane;', 100, 100, 200, 200) + vertex('c', '', 10, 40, 20, 20, '', 'p')));
  assert.match(svg, /id="cell-c"[^>]*><rect class="shape"[^>]* x="110" y="140"/);
});

test('routes orthogonal edges between stacked boxes as one straight segment', () => {
  const svg = renderSvg(
    drawio(vertex('a', '', 0, 0, 100, 40) + vertex('b', '', 20, 100, 100, 40) + edge('e', 'a', 'b', 'edgeStyle=orthogonalEdgeStyle;endArrow=none;')),
  );
  assert.equal(linePath(svg, 'e'), 'M60,40 L60,100');
});

test('routes orthogonal edges between offset boxes with right angles only', () => {
  const svg = renderSvg(
    drawio(vertex('a', '', 0, 0, 40, 40) + vertex('b', '', 200, 100, 40, 40) + edge('e', 'a', 'b', 'edgeStyle=orthogonalEdgeStyle;endArrow=none;')),
  );
  assert.equal(linePath(svg, 'e'), 'M40,20 L120,20 L120,120 L200,120');
});

test('clips straight edges at the shape outline', () => {
  const svg = renderSvg(
    drawio(vertex('a', 'ellipse;', 0, 0, 40, 40) + vertex('b', 'ellipse;', 100, 0, 40, 40) + edge('e', 'a', 'b', 'endArrow=none;')),
  );
  assert.equal(linePath(svg, 'e'), 'M40,20 L100,20');
});

test('stops the line at the base of a filled arrowhead', () => {
  const svg = renderSvg(drawio(vertex('a', '', 0, 0, 40, 40) + vertex('b', '', 100, 0, 40, 40) + edge('e', 'a', 'b', 'endArrow=block;')));
  assert.equal(linePath(svg, 'e'), 'M40,20 L92.5,20');
  assert.match(svg, /<path class="marker marker-end filled"/);
});

test('places edge labels along the edge', () => {
  const cells =
    vertex('a', '', 0, 0, 40, 40) +
    vertex('b', '', 200, 0, 40, 40) +
    edge('e', 'a', 'b', 'endArrow=none;') +
    `<mxCell id="l" value="lbl" style="edgeLabel;" vertex="1" parent="e"><mxGeometry x="-0.5" relative="1" as="geometry"/></mxCell>`;
  const svg = renderSvg(drawio(cells));
  // A quarter of the way along 40..200.
  assert.match(svg, /id="cell-l"[\s\S]*?<tspan x="80"/);
});

test('draws each styled part of an HTML label as its own tspan', () => {
  const label = '&lt;pre&gt;  {&lt;br&gt;    &lt;span style=&quot;color: rgb(255, 0, 0);&quot;&gt;&quot;id&quot;&lt;/span&gt;: &lt;b&gt;1&lt;/b&gt;&lt;/pre&gt;';
  const svg = renderSvg(drawio(vertex('a', 'text;html=1;align=left;verticalAlign=top;fontFamily=Raleway;', 0, 0, 200, 60, label)));
  assert.match(svg, /<text font-family="Raleway"[^>]*xml:space="preserve">/);
  assert.match(svg, /<tspan x="2" y="[\d.]+" font-family="monospace">  \{<\/tspan>/);
  assert.match(svg, /<tspan x="2" y="[\d.]+" font-family="monospace">    <\/tspan><tspan font-family="monospace" fill="#ff0000">&quot;id&quot;<\/tspan><tspan font-family="monospace">: <\/tspan><tspan font-family="monospace" font-weight="bold">1<\/tspan>/);
});

test('wraps styled text across runs and keeps <pre> lines whole', () => {
  const svg = renderSvg(
    drawio(vertex('a', 'html=1;whiteSpace=wrap;', 0, 0, 60, 80, 'aaa &lt;b&gt;bbb ccc&lt;/b&gt; ddd') + vertex('p', 'html=1;whiteSpace=wrap;', 0, 100, 30, 40, '&lt;pre&gt;a b c d e f&lt;/pre&gt;')),
  );
  assert.match(svg, />aaa <\/tspan><tspan font-weight="bold">bbb<\/tspan><tspan x="30" y="[\d.]+" font-weight="bold">ccc<\/tspan><tspan> ddd<\/tspan>/);
  assert.match(svg, />a b c d e f<\/tspan>/);
});

test('uses a custom text measurer for wrapping', () => {
  const svg = renderSvg(drawio(vertex('a', 'whiteSpace=wrap;', 0, 0, 500, 100, 'one two three')), {
    measureText: (text) => text.length * 100,
  });
  assert.equal(svg.match(/<tspan /g)?.length, 3);
});

test('embeds fonts in the SVG', () => {
  const svg = renderSvg(drawio(vertex('a', '', 0, 0, 10, 10, 'x')), { fonts: [{ family: 'Tiny', data: tinyFont() }] });
  assert.match(svg, /<defs><style><!\[CDATA\[\n@font-face \{ font-family: "Tiny"; src: url\(data:font\/ttf;base64,/);
});

test('draws diagonal snip rectangles', () => {
  const svg = renderSvg(drawio(vertex('a', 'shape=mxgraph.basic.diag_snip_rect;dx=6;', 0, 0, 100, 50)));
  assert.match(svg, /<polygon class="shape"[^>]* points="12,0 100,0 100,38 88,50 0,50 0,12"\/>/);
});

test('draws callouts as a leader line, or a box with a line, from their corner', () => {
  const measureText = () => 50; // label box = 60 wide
  const line = renderSvg(drawio(vertex('a', 'shape=mxgraph.mockup.text.callout;linkText=Hi;textSize=10;callDir=NW;callStyle=line;', 0, 0, 200, 100)), { measureText });
  assert.match(line, /<polyline class="shape" fill="none"[^>]* points="0,15 60,15 200,100"\/>/);
  assert.match(line, /<text class="shape-text" x="30"[^>]*>Hi<\/text>/);
  assert.doesNotMatch(line, /<rect/);

  const box = renderSvg(drawio(vertex('a', 'shape=mxgraph.mockup.text.callout;linkText=Hi;textSize=10;callDir=SE;callStyle=rect;', 0, 0, 200, 100)), { measureText });
  assert.match(box, /<rect class="shape"[^>]* x="140" y="85" width="60" height="15"\/>/);
  assert.match(box, /<line class="shape" fill="none"[^>]* x1="170" y1="85" x2="0" y2="0"\/>/);
});

test('can give cells the custom properties of their containers', () => {
  const cells =
    `<UserObject id="g" label="" step="2" owner="ops"><mxCell style="group;" vertex="1" parent="1"><mxGeometry width="100" height="100" as="geometry"/></mxCell></UserObject>` +
    `<UserObject id="c" label="x" owner="api"><mxCell style="" vertex="1" parent="g"><mxGeometry width="10" height="10" as="geometry"/></mxCell></UserObject>` +
    vertex('d', '', 20, 0, 10, 10, '', 'g');
  const file = drawio(cells);
  assert.match(renderSvg(file), /id="cell-d" class="cell vertex shape-rectangle" data-cell-id="d">/);
  const all = renderSvg(file, { inheritAttributes: true });
  assert.match(all, /id="cell-c"[^>]* data-step="2" data-owner="api">/);
  assert.match(all, /id="cell-d"[^>]* data-step="2" data-owner="ops">/);
  assert.match(renderSvg(file, { inheritAttributes: ['step'] }), /id="cell-d"[^>]* data-cell-id="d" data-step="2">/);
});

test('skips hidden cells and leaves out shapes with nothing to paint', () => {
  const hidden = '<mxCell id="h" style="" vertex="1" parent="1" visible="0"><mxGeometry width="10" height="10" as="geometry"/></mxCell>';
  const svg = renderSvg(drawio(hidden + vertex('t', 'text;', 0, 0, 50, 20, 'Note')));
  assert.doesNotMatch(svg, /cell-h/);
  assert.doesNotMatch(svg, /id="cell-t"[^>]*><rect/);
});

test('warns about shapes it cannot draw, once each', () => {
  const warnings: string[] = [];
  renderSvg(drawio(vertex('a', 'shape=mxgraph.aws.bucket;', 0, 0, 10, 10) + vertex('b', 'shape=mxgraph.aws.bucket;', 20, 0, 10, 10)), {
    onWarning: (m) => warnings.push(m),
  });
  assert.deepEqual(warnings, ['Unsupported shape "mxgraph.aws.bucket" drawn as a rectangle']);
});

test('selects pages by index or name', () => {
  const file = drawio(vertex('a', '', 0, 0, 10, 10), { name: 'Overview' });
  assert.match(renderSvg(file, { page: 'Overview' }), /data-page-name="Overview"/);
  assert.throws(() => renderSvg(file, { page: 3 }), /No page at index 3; pages are "Overview"/);
  assert.equal(renderAllPages(file).length, 1);
});
