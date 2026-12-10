import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDrawio } from '@emptycatch/drawio-css';
import { diagramSvg, resolvePage, splitPageRef, withBase } from '../src/index.ts';

const page = (id: string, name: string, label: string) => `
  <diagram id="${id}" name="${name}">
    <mxGraphModel><root>
      <mxCell id="0"/><mxCell id="1" parent="0"/>
      <mxCell id="${id}-box" value="${label}" style="rounded=0;" vertex="1" parent="1">
        <mxGeometry x="10" y="10" width="120" height="60" as="geometry"/>
      </mxCell>
    </root></mxGraphModel>
  </diagram>`;

const FILE = `<mxfile>${page('p1', 'Overview', 'First')}${page('p2', 'Data flow', 'Second')}</mxfile>`;

/** A fetch that serves a fixed set of URLs and records what was asked for. */
function fakeFetch(files: Record<string, string>) {
  const requested: string[] = [];
  const fetcher = (async (input: string | URL | Request) => {
    const url = String(input);
    requested.push(url);
    const body = files[url];
    return body === undefined ? new Response('missing', { status: 404 }) : new Response(body);
  }) as typeof fetch;
  return { fetcher, requested };
}

test('splits the page name off the URL and decodes it', () => {
  assert.deepEqual(splitPageRef('/a.drawio#Data%20flow'), { url: '/a.drawio', page: 'Data flow' });
  assert.deepEqual(splitPageRef('/a.drawio#Data flow'), { url: '/a.drawio', page: 'Data flow' });
  assert.deepEqual(splitPageRef('/a.drawio'), { url: '/a.drawio' });
  assert.deepEqual(splitPageRef('/a.drawio#'), { url: '/a.drawio' });
  assert.deepEqual(splitPageRef('/a.drawio#100%'), { url: '/a.drawio', page: '100%' });
});

test('prefixes root-relative URLs with the base path once', () => {
  assert.equal(withBase('/d/a.drawio', '/'), '/d/a.drawio');
  assert.equal(withBase('/d/a.drawio', '/talk/'), '/talk/d/a.drawio');
  assert.equal(withBase('/talk/d/a.drawio', '/talk/'), '/talk/d/a.drawio');
  assert.equal(withBase('d/a.drawio', '/talk/'), 'd/a.drawio');
  assert.equal(withBase('https://x.test/a.drawio', '/talk/'), 'https://x.test/a.drawio');
  assert.equal(withBase('//x.test/a.drawio', '/talk/'), '//x.test/a.drawio');
});

test('finds pages by name, id or index and lists them when missing', () => {
  const doc = parseDrawio(FILE);
  assert.equal(resolvePage(doc, undefined), 0);
  assert.equal(resolvePage(doc, 'Data flow'), 'Data flow');
  assert.equal(resolvePage(doc, 'p2'), 'p2');
  assert.equal(resolvePage(doc, '1'), 1);
  assert.equal(resolvePage(doc, 1), 1);
  assert.throws(() => resolvePage(doc, 'Nope'), /No page "Nope" in this diagram; pages are "Overview", "Data flow"/);
  assert.throws(() => resolvePage(doc, 5), /No page "5"/);
});

test('renders the page named in the URL', async () => {
  const { fetcher } = fakeFetch({ '/d/a.drawio': FILE });
  const svg = await diagramSvg('/d/a.drawio#Data%20flow', { fetch: fetcher });
  assert.match(svg, /^<svg /);
  assert.match(svg, />Second</);
  assert.doesNotMatch(svg, />First</);
});

test('renders the first page without a #page, and the page option wins over the URL', async () => {
  const { fetcher } = fakeFetch({ '/d/a.drawio': FILE });
  assert.match(await diagramSvg('/d/a.drawio', { fetch: fetcher }), />First</);
  assert.match(await diagramSvg('/d/a.drawio#Overview', { fetch: fetcher, page: 1 }), />Second</);
});

test('applies a stylesheet from a URL and inline CSS, under the base path', async () => {
  const { fetcher, requested } = fakeFetch({
    '/talk/d/a.drawio': FILE,
    '/talk/theme.css': '.vertex { fill: #123456; }',
  });
  const svg = await diagramSvg('/d/a.drawio#Overview', {
    fetch: fetcher,
    base: '/talk/',
    cssUrl: '/theme.css',
    css: '.vertex { stroke: #abcdef; }',
  });
  assert.deepEqual(requested.sort(), ['/talk/d/a.drawio', '/talk/theme.css']);
  assert.match(svg, /fill="#123456"/);
  assert.match(svg, /stroke="#abcdef"/);
});

test('uses the id prefix so several diagrams can share a document', async () => {
  const { fetcher } = fakeFetch({ '/a.drawio': FILE });
  const svg = await diagramSvg('/a.drawio', { fetch: fetcher, idPrefix: 'drawio-7-' });
  assert.match(svg, /id="drawio-7-p1-box"/);
});

test('reports HTTP errors and missing pages', async () => {
  const { fetcher } = fakeFetch({ '/a.drawio': FILE });
  await assert.rejects(diagramSvg('/missing.drawio', { fetch: fetcher }), /Could not load \/missing.drawio: HTTP 404/);
  await assert.rejects(diagramSvg('/a.drawio#Nope', { fetch: fetcher }), /No page "Nope"/);
});
