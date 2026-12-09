/**
 * Formatos de datos XML y CSV, con las mismas reglas que DataFormatter de df-core:
 * respuestas en XML (raíz "dfapi") o CSV según el encabezado Accept, y cuerpos de petición XML o CSV.
 */

type Any = unknown;

function isAssoc(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** htmlspecialchars con ENT_QUOTES. */
function xmlEscape(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
}

/** Un número con el formato de PHP (1.0 se escribe 1). */
function phpNumber(n: number): string {
  if (Number.isInteger(n)) return String(n);
  return String(Number(n.toPrecision(14)));
}

function arrayToXmlInternal(data: Any, root: string | null, level: number, format: boolean): string {
  let xml = '';
  const indent = format ? '\t'.repeat(level - 1) : '';
  const nl = format ? '\n' : '';
  if (Array.isArray(data)) {
    for (const v of data) xml += arrayToXmlInternal(v, root, level, format);
    return xml;
  }
  if (isAssoc(data)) {
    const keys = Object.keys(data);
    // Un objeto vacío en PHP es un array vacío: no genera nada.
    if (!keys.length) return xml;
    if (root) xml += `${indent}<${root}>${nl}`;
    for (const k of keys) xml += arrayToXmlInternal(data[k], k, level + 1, format);
    if (root) xml += `${indent}</${root}>${nl}`;
    return xml;
  }
  if (root) {
    xml += `${indent}<${root}>`;
    if (data !== null && data !== undefined) {
      if (typeof data === 'boolean') xml += data ? 'true' : 'false';
      else if (typeof data === 'number') xml += phpNumber(data);
      else if (typeof data === 'string') xml += xmlEscape(data);
    }
    xml += `</${root}>${nl}`;
  }
  return xml;
}

export function arrayToXml(data: Any, root = process.env.DF_XML_ROOT || 'dfapi'): string {
  return '<?xml version="1.0" ?>' + arrayToXmlInternal(data, root, 1, true);
}

/** Un campo con las reglas de fputcsv: comillas si tiene separador, comillas, \, saltos, tabulador o espacio. */
function csvField(v: unknown): string {
  let s: string;
  if (v === null || v === undefined || v === false) s = '';
  else if (v === true) s = '1';
  else if (typeof v === 'number') s = phpNumber(v);
  else s = String(v);
  if (/[,"\\\n\r\t ]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

export function arrayToCsv(input: Any, wrapper = 'resource'): string {
  if (!input || typeof input !== 'object') return '';
  if (Array.isArray(input) ? !input.length : !Object.keys(input).length) return '';
  let arr: Any = input;
  if (isAssoc(input)) arr = input[wrapper] ?? input.error ?? input;
  const data: Any[] = Array.isArray(arr) && arr.length ? arr : [arr];
  const first = data[0];
  const keys = isAssoc(first) ? Object.keys(first) : Array.isArray(first) ? first.map((_, i) => String(i)) : [];
  const lines = [keys.map(csvField).join(',')];
  for (const row of data) {
    const values = isAssoc(row) ? Object.values(row) : Array.isArray(row) ? row : [row];
    lines.push(values.map((v) => (v && typeof v === 'object' ? csvField(JSON.stringify(v)) : csvField(v))).join(','));
  }
  return lines.join('\n') + '\n';
}

/** Lee CSV como fgetcsv: la primera fila son los nombres de columna. */
export function csvToArray(csv: string): Record<string, string | null>[] {
  const rows = parseCsv(csv);
  if (!rows.length) return [];
  const headers = rows[0];
  const out: Record<string, string | null>[] = [];
  for (const r of rows.slice(1)) {
    if (r.length === 1 && r[0] === '') continue;
    const o: Record<string, string | null> = {};
    headers.forEach((h, i) => { o[h] = r[i] ?? null; });
    out.push(o);
  }
  return out;
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let i = 0;
  const s = text.replace(/^﻿/, '');
  while (i < s.length) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') { field += '"'; i += 2; continue; }
        quoted = false; i++; continue;
      }
      field += c; i++; continue;
    }
    if (c === '"' && field === '') { quoted = true; i++; continue; }
    if (c === ',') { row.push(field); field = ''; i++; continue; }
    if (c === '\r' || c === '\n') {
      row.push(field); rows.push(row); row = []; field = '';
      if (c === '\r' && s[i + 1] === '\n') i++;
      i++; continue;
    }
    field += c; i++;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

// ------------------------------------------------------------------ XML de entrada

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => {
    if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return ENTITIES[e] ?? m;
  });
}

interface XmlNode { tag: string; children: XmlNode[]; text: string }

function parseXmlTree(xml: string): XmlNode | null {
  const s = xml.trim();
  const rootNode: XmlNode = { tag: '#root', children: [], text: '' };
  const stack: XmlNode[] = [rootNode];
  let i = 0;
  while (i < s.length) {
    if (s.startsWith('<?', i)) { const e = s.indexOf('?>', i); if (e < 0) return null; i = e + 2; continue; }
    if (s.startsWith('<!--', i)) { const e = s.indexOf('-->', i); if (e < 0) return null; i = e + 3; continue; }
    if (s.startsWith('<![CDATA[', i)) {
      const e = s.indexOf(']]>', i); if (e < 0) return null;
      stack[stack.length - 1].text += s.slice(i + 9, e); i = e + 3; continue;
    }
    if (s.startsWith('<!', i)) { const e = s.indexOf('>', i); if (e < 0) return null; i = e + 1; continue; }
    if (s[i] === '<') {
      const e = s.indexOf('>', i); if (e < 0) return null;
      const inner = s.slice(i + 1, e).trim();
      i = e + 1;
      if (inner.startsWith('/')) {
        const name = inner.slice(1).trim();
        const top = stack.pop();
        if (!top || top.tag !== name || !stack.length) return null;
        continue;
      }
      const selfClose = inner.endsWith('/');
      const name = (selfClose ? inner.slice(0, -1) : inner).trim().split(/\s+/)[0];
      if (!name) return null;
      const node: XmlNode = { tag: name, children: [], text: '' };
      stack[stack.length - 1].children.push(node);
      if (!selfClose) stack.push(node);
      continue;
    }
    const e = s.indexOf('<', i);
    const text = s.slice(i, e < 0 ? s.length : e);
    stack[stack.length - 1].text += decodeEntities(text);
    i = e < 0 ? s.length : e;
  }
  if (stack.length !== 1 || rootNode.children.length !== 1) return null;
  return rootNode;
}

function nodeValue(n: XmlNode): unknown {
  if (!n.children.length) {
    const t = n.text;
    return t.trim() === '' ? '' : t;
  }
  const out: Record<string, unknown> = {};
  for (const c of n.children) {
    const v = nodeValue(c);
    if (c.tag in out) {
      const cur = out[c.tag];
      out[c.tag] = Array.isArray(cur) && (cur as unknown as { __multi?: boolean }).__multi ? [...cur, v] : multi([cur, v]);
    } else out[c.tag] = v;
  }
  for (const [k, v] of Object.entries(out)) if (Array.isArray(v)) out[k] = [...v];
  return out;
}

function multi(a: unknown[]): unknown[] {
  Object.defineProperty(a, '__multi', { value: true, enumerable: false });
  return a;
}

/** xmlToArray de df-core: etiquetas repetidas se vuelven listas; null si no es XML válido. */
export function xmlToArray(xml: string): Record<string, unknown> | null {
  if (!xml || !xml.trim()) return null;
  const tree = parseXmlTree(xml);
  if (!tree) return null;
  return nodeValue(tree) as Record<string, unknown>;
}

/** Cuerpo XML de una petición: se quita la raíz si no es el envoltorio de recursos. */
export function xmlPayload(xml: string, wrapper = 'resource'): unknown {
  let data: unknown = xmlToArray(xml);
  if (data && isAssoc(data)) {
    const keys = Object.keys(data);
    if (keys.length === 1 && !(wrapper in data)) data = data[keys[0]];
  }
  return data;
}

// ------------------------------------------------------------------ Negociación de la respuesta

const MIME_FORMAT: Record<string, 'json' | 'xml' | 'csv' | 'text' | 'other'> = {
  'application/json': 'json', 'application/xml': 'xml', 'text/xml': 'xml', 'text/csv': 'csv', 'text/plain': 'text',
  'text/html': 'other', 'application/xhtml+xml': 'other', 'text/tab-separated-values': 'other', 'text/pipe-separated-values': 'other',
  'application/rtf': 'other', 'application/atom+xml': 'other', 'application/rss+xml': 'other', 'text/yaml': 'other',
  'application/rdf+xml': 'other', 'application/soap+xml': 'other', 'application/x-www-form-urlencoded': 'other',
  'application/javascript': 'other', 'text/javascript': 'other', 'text/css': 'other',
};

export interface FormattedBody { body: string | Buffer; contentType: string; status: number; headers: Record<string, string> }

/**
 * sendResponse de ResponseFactory: convierte una respuesta con datos (JSON) al tipo aceptado.
 * accept: encabezado Accept o parámetro accept; file: parámetro file (descarga con nombre).
 */
export function formatResponse(
  content: unknown, status: number, accept: string | undefined, file: string | undefined, wrapper = 'resource',
): FormattedBody {
  const headers: Record<string, string> = {};
  let accepts = (accept ?? '').split(',').map((s) => s.trim());
  let asFile: string | null = null;
  if (file !== undefined) {
    let f = file;
    if (['1', 'true', 'yes', 'on'].includes(f.toLowerCase())) f = `${wrapper}.json`;
    const dot = f.lastIndexOf('.');
    if (dot > 0) {
      asFile = f;
      const ext = f.slice(dot + 1).toLowerCase();
      if (ext === 'csv') accepts = ['text/csv'];
      else if (ext === 'xml') accepts = ['application/xml'];
      else if (ext === 'json') accepts = ['application/json'];
    }
  }
  if (!accepts.length || !accepts[0]) accepts = [process.env.DF_CONTENT_TYPE || 'application/json'];
  let acceptsAny = false;
  let contentType = '';
  let reformatted: string | false = false;
  for (const a of accepts) {
    const mime = a.split(';')[0].trim().toLowerCase();
    const fmt = MIME_FORMAT[mime];
    if (!fmt) { if (mime === '*/*') acceptsAny = true; continue; }
    contentType = mime;
    if (fmt === 'json') reformatted = JSON.stringify(content ?? null);
    else if (fmt === 'xml') reformatted = arrayToXml(content);
    else if (fmt === 'csv') reformatted = arrayToCsv(content, wrapper);
    else if (fmt === 'text') reformatted = JSON.stringify(content ?? null);
    else reformatted = false;
  }
  if (asFile) headers['Content-Disposition'] = `attachment; filename="${asFile}";`;
  if (acceptsAny) {
    return { body: JSON.stringify(content ?? null), contentType: 'application/json', status, headers };
  }
  if (reformatted !== false) return { body: reformatted, contentType, status, headers };
  if (status >= 400) return { body: JSON.stringify(content ?? null), contentType: contentType || 'application/json', status, headers };
  return {
    body: 'Content in response can not be resolved to acceptable content type. Original content: ' + printR(content),
    contentType: contentType || 'text/plain', status: 400, headers,
  };
}

/** print_r de PHP (DreamFactory lo usa en el error de Accept no soportado). */
export function printR(v: unknown, indent = 0): string {
  if (v !== null && typeof v === 'object' && !Buffer.isBuffer(v)) {
    const pad = ' '.repeat(indent);
    let out = `Array\n${pad}(\n`;
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      const nested = x !== null && typeof x === 'object' && !Buffer.isBuffer(x);
      out += `${pad}    [${k}] => ${printR(x, indent + 8)}${nested ? '\n' : '\n'}`;
    }
    return out + `${pad})\n`;
  }
  if (v === true) return '1';
  if (v === false || v === null || v === undefined) return '';
  return Buffer.isBuffer(v) ? v.toString('utf8') : String(v);
}
