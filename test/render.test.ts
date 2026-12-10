import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderAllPages, renderSvg } from '../src/index.ts';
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

test('turns HTML labels into text lines', () => {
  const svg = renderSvg(drawio(vertex('a', 'html=1;', 0, 0, 100, 60, 'One &lt;b&gt;two&lt;/b&gt;&lt;br&gt;three &amp;amp; four')));
  assert.match(svg, />One two<\/tspan><tspan[^>]*>three &amp; four<\/tspan>/);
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
