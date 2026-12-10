import { deflateRawSync } from 'node:zlib';

/** Wrap cell XML in a one-page draw.io file. */
export function drawio(cells: string, { name = 'Page-1', compressed = false } = {}): string {
  const model = `<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>${cells}</root></mxGraphModel>`;
  const body = compressed ? deflateRawSync(Buffer.from(encodeURIComponent(model))).toString('base64') : model;
  return `<mxfile><diagram id="d1" name="${name}">${body}</diagram></mxfile>`;
}

export function vertex(id: string, style: string, x: number, y: number, w: number, h: number, value = '', parent = '1'): string {
  return `<mxCell id="${id}" value="${value}" style="${style}" vertex="1" parent="${parent}"><mxGeometry x="${x}" y="${y}" width="${w}" height="${h}" as="geometry"/></mxCell>`;
}

export function edge(id: string, source: string, target: string, style = '', extra = ''): string {
  return `<mxCell id="${id}" style="${style}" edge="1" parent="1" source="${source}" target="${target}"><mxGeometry relative="1" as="geometry">${extra}</mxGeometry></mxCell>`;
}

/** Pull the `d` attribute of the edge with the given id. */
export function linePath(svg: string, id: string): string {
  const match = new RegExp(`id="cell-${id}"[^>]*><path class="line" d="([^"]+)"`).exec(svg);
  if (!match?.[1]) throw new Error(`no line for edge ${id}`);
  return match[1];
}
