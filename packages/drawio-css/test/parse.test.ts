import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDrawio } from '../src/index.ts';
import { drawio, vertex } from './helpers.ts';

test('reads uncompressed and compressed pages alike', () => {
  const cells = vertex('a', 'ellipse;fillColor=#ff0000;', 10, 20, 30, 40, 'Hi');
  for (const compressed of [false, true]) {
    const doc = parseDrawio(drawio(cells, { compressed }));
    const cell = doc.pages[0]!.cells.get('a')!;
    assert.equal(cell.value, 'Hi');
    assert.deepEqual(cell.style.names, ['ellipse']);
    assert.equal(cell.style.props.fillColor, '#ff0000');
    assert.deepEqual(
      { x: cell.geometry!.x, y: cell.geometry!.y, w: cell.geometry!.width, h: cell.geometry!.height },
      { x: 10, y: 20, w: 30, h: 40 },
    );
  }
});

test('reads a bare mxGraphModel and an editable .drawio.svg', () => {
  const model = '<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/></root></mxGraphModel>';
  assert.equal(parseDrawio(model).pages.length, 1);
  const file = drawio(vertex('a', '', 0, 0, 10, 10));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" content="${file.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}"></svg>`;
  assert.ok(parseDrawio(svg).pages[0]!.cells.has('a'));
});

test('builds the cell tree in document order', () => {
  const doc = parseDrawio(
    drawio(vertex('p', 'swimlane;', 0, 0, 100, 100) + vertex('c1', '', 10, 30, 10, 10, '', 'p') + vertex('c2', '', 30, 30, 10, 10, '', 'p')),
  );
  const page = doc.pages[0]!;
  assert.equal(page.root.id, '0');
  assert.deepEqual(page.cells.get('p')!.children.map((c) => c.id), ['c1', 'c2']);
});

test('reads UserObject tags, properties and placeholders', () => {
  const doc = parseDrawio(
    drawio(
      `<UserObject id="u" label="Owner: %owner%" tags="db  critical" owner="ops" placeholders="1"><mxCell style="" vertex="1" parent="1"><mxGeometry width="10" height="10" as="geometry"/></mxCell></UserObject>`,
    ),
  );
  const cell = doc.pages[0]!.cells.get('u')!;
  assert.deepEqual(cell.tags, ['db', 'critical']);
  assert.deepEqual(cell.attributes, { owner: 'ops' });
  assert.equal(cell.value, 'Owner: ops');
});

test('rejects things that are not draw.io files', () => {
  assert.throws(() => parseDrawio('<html></html>'), /Not a draw.io document/);
  assert.throws(() => parseDrawio('not xml'), /Invalid XML|Not a draw.io/);
});
