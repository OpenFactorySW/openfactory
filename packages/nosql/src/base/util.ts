import { BadRequestException, RestException, type Row, type ServiceRequest, type SessionContext } from '@openfactory/core';
import { labelize, pluralize } from '@openfactory/sqldb';

/**
 * Utilidades de BaseDbTableResource y ResourcesWrapper (df-database / df-core, Apache-2.0)
 * compartidas por los servicios NoSQL.
 */

export const WRAPPER = 'resource';
export const NO_RECORDS = `No record(s) detected in request. Please make sure record(s) are wrapped in a '${WRAPPER}' tag. Example: {"${WRAPPER}":[{"record":1},{"record":2}]}`;

/** Resultado de una lectura: registros y, si corresponde, meta (count, next). */
export interface RecordSet { rows: Row[]; meta?: Row }

export function isPlainObject(v: unknown): v is Row {
  return !!v && typeof v === 'object' && !Array.isArray(v) && !Buffer.isBuffer(v) && !(v instanceof Date);
}

/** empty() de PHP. */
export function phpEmpty(v: unknown): boolean {
  if (v === undefined || v === null || v === false || v === '' || v === '0' || v === 0) return true;
  if (Array.isArray(v)) return v.length === 0;
  if (isPlainObject(v)) return Object.keys(v).length === 0;
  return false;
}

/** explode(',', trim($v, ',')) con trim de cada elemento. */
export function splitComma(v: unknown): string[] {
  if (Array.isArray(v)) return v.map((x) => String(x));
  const s = String(v ?? '').replace(/^,+|,+$/g, '');
  return s === '' ? [] : s.split(',').map((x) => x.trim());
}

/** validateAsArray de DF: cadena separada → lista; con checkSingle un registro suelto se envuelve. */
export function validateAsArray(data: unknown, delimiter: string | null, checkSingle: boolean, msg: string): unknown {
  let d = data;
  if (typeof d === 'string' && d !== '' && delimiter) {
    d = d.replace(new RegExp(`^\\${delimiter}+|\\${delimiter}+$`, 'g'), '').split(delimiter).map((x) => x.trim());
  } else if (typeof d === 'number') d = [d];
  const isArr = Array.isArray(d) || isPlainObject(d);
  if (!isArr || phpEmpty(d)) throw new BadRequestException(msg);
  if (checkSingle && isPlainObject(d)) return [d];
  return d;
}

/** ResourcesWrapper::unwrapResources. */
export function unwrapResources(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  if (!isPlainObject(payload) || !Object.keys(payload).length) return [];
  const v = payload[WRAPPER];
  if (v === undefined) return [];
  if (Array.isArray(v)) return v;
  return isPlainObject(v) ? [v] : [];
}

/** print_r de PHP. */
export function printR(v: unknown, indent = 0): string {
  if (v !== null && typeof v === 'object' && !Buffer.isBuffer(v)) {
    const pad = ' '.repeat(indent);
    let out = `Array\n${pad}(\n`;
    for (const [k, x] of Object.entries(v as Row)) out += `${pad}    [${k}] => ${printR(x, indent + 8)}\n`;
    return out + `${pad})\n`;
  }
  if (v === true) return '1';
  if (v === false || v === null || v === undefined) return '';
  return String(v);
}

/** requireMoreFields: si además de los ids se piden otros campos. */
export function requireMoreFields(fields: unknown, idFields: string[] | null): boolean {
  if (fields === '*' || !idFields || !idFields.length) return true;
  if (fields === undefined || fields === null || fields === '') return false;
  const list = splitComma(fields).filter((f) => !idFields.includes(f));
  return list.length > 0;
}

/** cleanRecord: solo los campos pedidos (más los ids). */
export function cleanRecord(record: Row, include: unknown = '*', idField: string | string[] | null = null): Row {
  if (include === '*') return record;
  const ids = idField === null ? [] : Array.isArray(idField) ? idField : splitComma(idField);
  const inc = include === undefined || include === null || include === '' ? [] : splitComma(include);
  for (const id of ids) if (!inc.includes(id)) inc.push(id);
  const out: Row = {};
  for (const k of inc) out[k] = getPath(record, k) ?? null;
  return out;
}

/** array_get con notación de puntos. */
export function getPath(o: unknown, path: string): unknown {
  if (!isPlainObject(o)) return undefined;
  if (path in o) return o[path];
  let cur: unknown = o;
  for (const part of path.split('.')) {
    if (!isPlainObject(cur) || !(part in cur)) return undefined;
    cur = cur[part];
  }
  return cur;
}

/** idsAsRecords. */
export function idsAsRecords(ids: unknown[], idField: string[]): Row[] {
  return ids.map((id) => {
    if (idField.length > 1 && isPlainObject(id)) {
      const r: Row = {};
      for (const f of idField) r[f] = id[f];
      return r;
    }
    return { [idField[0]]: id };
  });
}

/** removeIds. */
export function removeIds(record: Row, idFields: string[] | null): void {
  for (const f of idFields ?? []) delete record[f];
}

/** interpretFilterValue: comillas, true/false/null, números y lookups. */
export function interpretFilterValue(value: unknown, session?: SessionContext): unknown {
  if (typeof value !== 'string' || value === '') return value;
  const end = value.length - 1;
  if ((value[0] === '"' && value.lastIndexOf('"') === end && end > 0) || (value[0] === "'" && value.lastIndexOf("'") === end && end > 0)) {
    return value.slice(1, end);
  }
  switch (value.toLowerCase()) {
    case 'true': return true;
    case 'false': return false;
    case 'null': return null;
  }
  if (isNumeric(value)) return Number(value);
  return session ? session.replaceLookups(value) : value;
}

/** is_numeric de PHP (simplificado). */
export function isNumeric(v: unknown): boolean {
  if (typeof v === 'number') return Number.isFinite(v);
  if (typeof v !== 'string') return false;
  return /^\s*[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?\s*$/.test(v);
}

/** interpretRecordValues: reemplaza lookups en los valores de texto. */
export function interpretRecordValues(record: Row, session?: SessionContext): Row {
  if (!session) return record;
  const out: Row = {};
  for (const [k, v] of Object.entries(record)) out[k] = typeof v === 'string' ? session.replaceLookups(v) : v;
  return out;
}

/** Error de un registro dentro del lote: RestException completa o solo código y mensaje. */
export function batchEntry(e: unknown): unknown {
  if (e instanceof RestException) return e.toJSON().error;
  const err = e as { code?: unknown; message?: string };
  const code = typeof err.code === 'number' && err.code ? err.code : 500;
  return { code, message: err.message ?? String(e) };
}

/** Parámetros de reemplazo del filtro: params del cuerpo o params[...] del query. */
export function requestParams(req: ServiceRequest, options: Row): Row {
  const out: Row = {};
  const p = options.params;
  if (isPlainObject(p)) Object.assign(out, p);
  for (const [k, v] of Object.entries(req.params)) {
    const m = /^params\[(.*)\]$/.exec(k);
    if (m) out[m[1]] = v;
  }
  return out;
}

/** ResourcesWrapper::cleanResources (con always_wrap_resources). */
export function cleanResources(resources: unknown, asList: boolean, identifier: string, forceWrap: boolean): unknown {
  if (Array.isArray(resources)) {
    let list: unknown[] = resources;
    if (asList && list.length && isPlainObject(list[0])) {
      const ids = splitComma(identifier);
      if (ids.length === 1) list = list.filter((r) => isPlainObject(r) && ids[0] in r).map((r) => (r as Row)[ids[0]]);
      else list = list.map((r) => `(${ids.map((f) => String((r as Row)[f] ?? '')).join(',')})`);
    }
    return { [WRAPPER]: list };
  }
  return forceWrap ? { [WRAPPER]: resources } : resources;
}

/** Etiqueta de un campo como la arma DF (str_replace("_", " ") + ucwords): "_id" → " Id". */
export function fieldLabel(name: string): string {
  return (name.startsWith('_') ? ' ' : '') + labelize(name);
}

export { labelize, pluralize };
