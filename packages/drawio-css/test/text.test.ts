import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canMeasure, fontFaceCss, fontFormat, fontMeasurer } from '../src/fonts.ts';
import { estimateTextWidth, parseHtmlLabel } from '../src/text.ts';
import { tinyFont, tinyWoff } from './font-fixture.ts';

const plain = { family: 'Helvetica', size: 12, bold: false, italic: false };

test('reads inline colors, weight, style and decoration from HTML labels', () => {
  assert.deepEqual(
    parseHtmlLabel(
      'a <span style="color: rgb(255, 0, 0); font-weight: bold">b</span> <i>c <u>d</u></i> <font color="#0a0">e</font> <s>f</s>',
    ),
    [
      [
        { text: 'a ' },
        { text: 'b', color: '#ff0000', bold: true },
        { text: ' ' },
        { text: 'c ', italic: true },
        { text: 'd', italic: true, underline: true },
        { text: ' ' },
        { text: 'e', color: '#00aa00' },
        { text: ' ' },
        { text: 'f', strike: true },
      ],
    ],
  );
});

test('keeps whitespace and uses monospace inside <pre>', () => {
  assert.deepEqual(parseHtmlLabel('<pre>  {<br>\t"id":  1<br>  }</pre>'), [
    [{ text: '  {', family: 'monospace', pre: true }],
    [{ text: '        "id":  1', family: 'monospace', pre: true }],
    [{ text: '  }', family: 'monospace', pre: true }],
  ]);
  assert.deepEqual(parseHtmlLabel('<code>x()</code> and <span style="white-space: pre">a  b</span>'), [
    [{ text: 'x()', family: 'monospace' }, { text: ' and ' }, { text: 'a  b', pre: true }],
  ]);
});

test('breaks lines like a browser and collapses whitespace outside <pre>', () => {
  const lines = (html: string) => parseHtmlLabel(html).map((l) => l.map((r) => r.text).join(''));
  assert.deepEqual(lines('one\n   two<br>three'), ['one two', 'three']);
  assert.deepEqual(lines('<div>a</div><div><br></div><div>b</div>'), ['a', '', 'b']);
  assert.deepEqual(lines('a<br>'), ['a']);
  assert.deepEqual(lines('a<br><br>'), ['a', '']);
  assert.deepEqual(lines('&lt;x&gt; &amp;&nbsp;&#65;&#x42;'), ['<x> & AB']);
  assert.deepEqual(lines(''), []);
});

test('estimates widths with Helvetica metrics and monospace at 0.6 em', () => {
  assert.equal(Math.round(estimateTextWidth('Hello World', plain) * 1000) / 1000, 62.004);
  assert.equal(estimateTextWidth('abcd', { ...plain, family: 'Courier New' }), 4 * 0.6 * 12);
  assert.ok(estimateTextWidth('ab', { ...plain, bold: true }) > estimateTextWidth('ab', plain));
});

test('measures text with the widths in TTF and WOFF fonts', () => {
  for (const data of [tinyFont(), tinyWoff()]) {
    assert.ok(canMeasure(data));
    const measure = fontMeasurer([{ family: 'Tiny', data }]);
    // A = 600, B = 700, ? = .notdef 500, in 1000 units per em, at 10px.
    assert.equal(measure('AB?', { ...plain, family: 'tiny', size: 10 }), 18);
    assert.equal(measure('AB', plain), estimateTextWidth('AB', plain), 'other families use the estimate');
  }
});

test('embeds fonts as @font-face data URLs', () => {
  assert.equal(fontFormat(tinyFont()), 'truetype');
  assert.equal(fontFormat(tinyWoff()), 'woff');
  const css = fontFaceCss([{ family: 'Tiny', data: tinyWoff(), bold: true }]);
  assert.match(css, /^@font-face \{ font-family: "Tiny"; src: url\(data:font\/woff;base64,[A-Za-z0-9+/=]+\) format\("woff"\); font-weight: bold; font-style: normal; \}$/);
  assert.throws(() => fontFaceCss([{ family: 'X', data: new Uint8Array([1, 2, 3, 4]) }]), /not a TTF/);
});
