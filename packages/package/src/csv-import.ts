import {
  BadRequestException, InternalServerErrorException, ServiceTypeGroups, type HandlerContext,
} from '@openfactory/core';
import { call, exceptionFromResponse } from './calls.ts';
import { extension } from './pkg.ts';

/** ResourceImport\CSV de df-core: crea una tabla con los encabezados del CSV y carga las filas. */
export async function importCsv(ctx: HandlerContext, file: { name: string; data: Buffer } | string, service: string, resource?: string): Promise<string> {
  const name = typeof file === 'string' ? file : file.name;
  const ext = extension(name);
  if (ext !== 'csv') throw new BadRequestException('Unsupported file type. Supported types are csv');
  let text: string;
  if (typeof file === 'string') {
    try {
      const res = await fetch(file);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      text = await res.text();
    } catch (e) {
      throw new InternalServerErrorException(`Failed to import file from ${file}. ${(e as Error).message}`);
    }
  } else text = file.data.toString('utf8');

  if (!service) throw new InternalServerErrorException('No target service name provided for CSV import.');
  const type = await ctx.platform.services.getServiceTypeByName(service.toLowerCase());
  const svcType = type ? ctx.platform.services.getServiceType(type) : undefined;
  if (!svcType) {
    // ServiceManager::getService falla igual que en DreamFactory.
    await ctx.platform.services.getService(service, ctx);
  }
  const group = svcType?.group;
  if (group !== ServiceTypeGroups.DATABASE) {
    throw new BadRequestException(`Importing resource(s) to service type group [${group}] is not currently supported.`);
  }
  const table = resource || `import_${Math.floor(Date.now() / 1000)}`;
  const rows = parseCsv(text);
  const header = rows[0] ?? [];
  for (const h of header) {
    if (h !== '' && !Number.isNaN(Number(h))) {
      throw new BadRequestException('First row in the uploaded CSV contains numeric value and cannot be used as field name. Please make sure first row of your CSV file is the header row.');
    }
  }
  const exists = await call(ctx, 'GET', service, `_schema/${table}`, {}, undefined, true);
  if (exists.status !== 404) throw new BadRequestException(`Importing CSV data into existing DB table [${table}] is not supported.`);
  const cap = table.charAt(0).toUpperCase() + table.slice(1);
  const schema = {
    name: table, label: cap, description: 'Table created from CSV data import', plural: plural(cap),
    field: header.map((h) => ({ name: h, type: 'string', default: null, required: false, allow_null: true })),
  };
  const created = await call(ctx, 'POST', service, '_schema', {}, { resource: [schema] }, true);
  if (![200, 201].includes(created.status)) {
    console.error('Failed to create table for importing CSV data:', JSON.stringify(created.content));
    throw new InternalServerErrorException('Failed to create table for importing CSV data. See log for details.');
  }
  try {
    const records = rows.slice(1).map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? null])));
    for (let i = 0; i < records.length; i += 500) {
      const res = await call(ctx, 'POST', service, `_table/${table}`, {}, { resource: records.slice(i, i + 500) }, true);
      if (res.status >= 300) throw exceptionFromResponse(res);
    }
  } catch (e) {
    const del = await call(ctx, 'DELETE', service, `_schema/${table}`, {}, undefined, true);
    if (del.status !== 200) throw new InternalServerErrorException('Failed to delete table on import failure. See log for details.');
    throw e;
  }
  return table;
}

/** fgetcsv: filas del CSV (las vacías se saltan). */
function parseCsv(text: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cur); cur = '';
      if (!(row.length === 1 && row[0] === '')) out.push(row);
      row = [];
    } else cur += c;
  }
  if (cur !== '' || row.length) { row.push(cur); if (!(row.length === 1 && row[0] === '')) out.push(row); }
  return out;
}

/** str_plural de Laravel para casos comunes. */
function plural(s: string): string {
  if (/(s|x|z|ch|sh)$/i.test(s)) return `${s}es`;
  if (/[^aeiou]y$/i.test(s)) return `${s.slice(0, -1)}ies`;
  return `${s}s`;
}
