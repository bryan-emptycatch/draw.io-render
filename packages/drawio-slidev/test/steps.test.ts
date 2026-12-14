import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDrawio } from '@emptycatch/drawio-css';
import { clickCount, isShown, loadDiagram, readSteps } from '../src/index.ts';

/** A UserObject cell with custom properties (draw.io's Edit Data). */
function cell(id: string, props: Record<string, string>, extra = '', parent = '1'): string {
  const attrs = Object.entries(props)
    .map(([k, v]) => ` ${k}="${v}"`)
    .join('');
  return `<UserObject id="${id}" label="${id}"${attrs}>
    <mxCell style="rounded=0;${extra}" vertex="1" parent="${parent}">
      <mxGeometry x="0" y="0" width="80" height="40" as="geometry"/>
    </mxCell>
  </UserObject>`;
}

function file(cells: string): string {
  return `<mxfile><diagram id="p" name="Steps"><mxGraphModel><root>
    <mxCell id="0"/><mxCell id="1" parent="0"/>${cells}
  </root></mxGraphModel></diagram></mxfile>`;
}

const pageOf = (xml: string) => parseDrawio(xml).pages[0]!;

test('reads step, step-end and animations, and skips cells without steps', () => {
  const page = pageOf(
    file(
      cell('a', { step: '1' }) +
        cell('b', { step: '2', 'step-end': '4', 'step-in': 'draw', 'step-out': 'drop' }) +
        cell('c', { stepEnd: '3', stepDuration: '700' }) +
        cell('plain', {}),
    ),
  );
  assert.deepEqual(readSteps(page), [
    { cellId: 'a', start: 1, end: undefined, enter: 'fade', exit: undefined, duration: undefined },
    { cellId: 'b', start: 2, end: 4, enter: 'draw', exit: 'drop', duration: undefined },
    { cellId: 'c', start: undefined, end: 3, enter: 'fade', exit: undefined, duration: '700ms' },
  ]);
});

test('counts clicks up to the last step or step-end, and works out what is shown', () => {
  const page = pageOf(file(cell('a', { step: '1' }) + cell('b', { step: '2', 'step-end': '5' })));
  const steps = readSteps(page);
  assert.equal(clickCount(steps), 5);
  assert.equal(clickCount([]), 0);
  const [a, b] = steps as [(typeof steps)[0], (typeof steps)[0]];
  assert.deepEqual([0, 1, 2, 4, 5].map((n) => isShown(a, n)), [false, true, true, true, true]);
  assert.deepEqual([0, 1, 2, 4, 5].map((n) => isShown(b, n)), [false, false, true, true, false]);
});

test('cells inherit step-in, step-out and step-duration from their groups', () => {
  const page = pageOf(
    file(
      cell('group', { step: '1', 'step-in': 'draw', 'step-duration': '1s' }, 'container=1;') +
        cell('child', { step: '2' }, '', 'group') +
        cell('own', { step: '3', 'step-in': 'zoom' }, '', 'group'),
    ),
  );
  const byId = Object.fromEntries(readSteps(page).map((s) => [s.cellId, s]));
  assert.equal(byId.child?.enter, 'draw');
  assert.equal(byId.child?.duration, '1s');
  assert.equal(byId.own?.enter, 'zoom');
});

test('uses the default animations given, and warns about values it cannot use', () => {
  const warnings: string[] = [];
  const page = pageOf(
    file(
      cell('a', { step: '1' }) +
        cell('bad', { step: 'two' }) +
        cell('zero', { step: '0' }) +
        cell('backwards', { step: '3', 'step-end': '2' }) +
        cell('slow', { step: '1', 'step-duration': 'slowly' }),
    ),
  );
  const steps = readSteps(page, { enter: 'rise', exit: 'none', onWarning: (m) => warnings.push(m) });
  assert.deepEqual(
    steps.map((s) => [s.cellId, s.start, s.end, s.enter, s.exit, s.duration]),
    [
      ['a', 1, undefined, 'rise', 'none', undefined],
      ['backwards', 3, undefined, 'rise', 'none', undefined],
      ['slow', 1, undefined, 'rise', 'none', undefined],
    ],
  );
  assert.deepEqual(warnings, [
    'cell bad: step="two" is not a click number (1, 2, 3…); ignoring it',
    'cell zero: step="0" is not a click number (1, 2, 3…); ignoring it',
    'cell backwards: step-end=2 is not after step=3; ignoring step-end',
    'cell slow: step-duration="slowly" is not a time such as 600ms or 0.6s; ignoring it',
  ]);
});

test('loadDiagram returns the SVG and the steps of the page it drew', async () => {
  const xml = file(cell('a', { step: '1' }) + cell('b', { step: '2' }));
  const fetcher = (async () => new Response(xml)) as unknown as typeof fetch;
  const { svg, page, steps } = await loadDiagram('/d.drawio#Steps', { fetch: fetcher, idPrefix: 'x-' });
  assert.equal(page.name, 'Steps');
  assert.equal(clickCount(steps), 2);
  // The SVG holds every cell: the stepper hides them in the browser.
  assert.match(svg, /id="x-a"/);
  assert.match(svg, /id="x-b"/);
});
