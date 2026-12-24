import { internalRequest, type HandlerContext, type Row } from '@openfactory/core';
import { catalogEntry } from '@openfactory/system';

/**
 * Asistente de scripts: arma el contexto (lenguaje, evento, objetos `event` y `platform`, esquema de la tabla,
 * servicios y conectores creados)
 * y las instrucciones para generar, corregir o explicar un script de evento con el modelo de un servicio de IA.
 */

export type AssistAction = 'generate' | 'fix' | 'explain';
export const ASSIST_ACTIONS: AssistAction[] = ['generate', 'fix', 'explain'];

export interface AssistInput {
  action: AssistAction;
  /** Nombre del evento del script, p. ej. "db._table.contacts.get.post_process". */
  event: string | null;
  /** Lenguaje del script: nodejs, typescript, v8js, php, python, go, rust. */
  type: string;
  code: string;
  prompt: string;
  error: string | null;
  /** Idioma de la administración (en, es, pt-BR...), para la explicación. */
  locale: string | null;
  /** Mandar la estructura de todas las tablas del servicio, no solo la del evento y sus relacionadas. */
  allTables?: boolean;
  /** Script de un servicio tipo script (no de un evento): su nombre, descripción y documento OpenAPI. */
  service?: ScriptServiceInfo | null;
}

export interface ScriptServiceInfo { name: string; description?: string | null; doc?: string | null }

/** Límite del documento OpenAPI del servicio que se manda (unos 5 mil tokens). */
const MAX_DOC_CHARS = 20_000;

const STAGES = ['pre_process', 'post_process', 'queued'];

const COMMON_EVENT = `The script receives two objects:
- event.request: { method, parameters (query string), headers, payload (parsed body), content (raw body), content_type, uri, service, resource }
- event.response (post_process and queued only): { status_code, content (parsed body), content_type, headers }
- event.resource: the id or remaining path of the call, if any.
- platform.api: calls this instance's REST API with the caller's session (paths like "db/_table/contacts" without /api/v2) or external http(s) URLs.
- platform.config: instance settings; platform.session: the caller (user, role, app); platform.store: key/value storage that persists between runs of this script.
To change the request or response the script must have "Allow event modification" on. If the script returns a value, that value replaces the response. Throwing an error (or returning {error}) fails the call.`;

const SERVICE_SCRIPT = `This is the script of a SCRIPT SERVICE (not an event script): it runs every time a client calls the service's endpoint, and what it returns is the API response.
- event.request: { method, parameters (query string), headers, payload (parsed body), content (raw body), content_type, uri, service, resource }
- event.resource: the rest of the path after the service name (e.g. "orders/5" for /api/v2/{service}/orders/5), empty for the root. Use it together with event.request.method to route the call.
- platform.api: calls this instance's REST API with the caller's session (paths like "db/_table/contacts" without /api/v2) or external http(s) URLs.
- platform.config: instance settings; platform.session: the caller (user, role, app); platform.store: key/value storage that persists between runs of this script.
- The value the script returns is the response body (status 200). To choose the status or content type, return { content, status_code, content_type } or set event.response.content / event.response.status_code. Throwing an error (or returning {error}) fails the call with status 500.`;

const LANGUAGE_GUIDES: Record<string, string> = {
  nodejs: `Language: Node.js (CommonJS, run with "node"). The script is the BODY of function (event, platform) { ... }: do not declare that function or export anything.
- platform.api.get(path, options?) / post(path, payload, options?) / put / patch / delete return a Promise of { status_code, content (parsed JSON), headers }; options can be { parameters: {...}, headers: {...} }. If the script uses await, it is wrapped as an async function automatically.
- Modify: event.request.payload.x = 1; event.response.content.x = 1; event.setResponse(content, status, contentType).
- require() works for Node built-ins and libraries installed on the server.`,
  typescript: `Language: TypeScript, compiled with esbuild and run with Node. Same API as Node.js: the script is the BODY of function (event, platform); \`event\` and \`platform\` are already typed (OfRequest, OfResponse, OfApi). Await platform.api calls: they return Promises of { status_code, content, headers }.`,
  v8js: `Language: V8js-compatible JavaScript (DreamFactory V8js). The script is the BODY of a function with \`event\` and \`platform\`. platform.api.get/post/put/patch/delete(path, payload?, options?) are SYNCHRONOUS and return { status_code, content (parsed JSON), content_type, headers }. No require(), no async/await. var_dump(x) prints to the log.`,
  php: `Language: PHP (CLI). The script is the BODY of a closure: start with "<?php" only if the current code does. $event and $platform are ARRAYS: $event['request']['payload'], $event['response']['content'], $platform['api']->get($path, $payload = null, $options = []) / post / put / patch / delete return ['status_code', 'content', 'content_type', 'headers']. To modify the response: $event['response']['content']['x'] = 1; return a value to replace it.`,
  python: `Language: Python 3. The script is the BODY of def my_closure(event, platform): write it WITHOUT extra indentation (it is indented automatically). event and platform allow attribute access (event.request.payload, event.response.content). platform.api.get(path, options='') / post(path, payload='', options='') / put / patch / delete return an http.client.HTTPResponse: use json.loads(r.read()) (json is imported). platform.store.get(key, default) / set(key, value).`,
  go: `Language: Go (compiled on save). The script is the BODY of func run(event Event, platform *Platform) any — do not write package, imports or the function signature. fmt, strings, strconv, time, math, sort and errors are available without importing.
- event.Get("request.parameters.id") returns any (JSON numbers are float64); event.Set("response.content.x", v); event.SetResponse(content, 200, "").
- platform.Api.Get(path) / Post(path, payload) / Put(path, payload) / Patch(path, payload) / Delete(path) return (*Response, error) with resp.StatusCode and resp.Content (any). platform.Store.Get(key) / Set(key, value); platform.Config; platform.Session.
- return nil to keep the response, or a value to replace it.`,
  rust: `Language: Rust (compiled on save, crate serde_json available). The script is the BODY of fn run(event: &mut Value, platform: &mut Platform) -> Value — do not write the signature, use statements or main. Value and json! are already in scope.
- event["request"]["parameters"]["id"], event["response"]["content"]["x"] = json!(1); event.set_response(json!({...}), 200, "").
- platform.api.get(path) / post(path, payload) / put / patch / delete(path) return Result<ApiResponse, String> with .status_code and .content (Value); internal paths and http:// URLs only. platform.store.get(key) / set(key, value).
- Use \`return value;\` to replace the response; the default return is Value::Null.`,
};

const LANG_NAMES: Record<string, string> = {
  en: 'English', es: 'Spanish', 'pt-BR': 'Brazilian Portuguese', fr: 'French', de: 'German', 'zh-CN': 'Simplified Chinese', ja: 'Japanese',
};

/** "db._table.contacts.get.post_process" → servicio, ruta, verbo y etapa. */
export function parseEventName(name: string): { service: string; path: string[]; verb: string | null; stage: string | null } {
  const parts = name.split('.');
  const stage = STAGES.includes(parts[parts.length - 1]) ? parts.pop()! : null;
  const verbs = ['get', 'post', 'put', 'patch', 'delete'];
  const verb = verbs.includes(parts[parts.length - 1]) ? parts.pop()! : null;
  return { service: parts[0] ?? '', path: parts.slice(1), verb, stage };
}

function describeStage(stage: string | null, verb: string | null): string {
  const v = verb ? verb.toUpperCase() : 'the';
  switch (stage) {
    case 'pre_process': return `It runs BEFORE the ${v} call is handled: it can validate or change event.request (parameters, payload) or stop the call by throwing an error or setting a response. event.response is not available yet.`;
    case 'post_process': return `It runs AFTER the ${v} call was handled and before the response is sent: it can read or change event.response (status_code, content).`;
    case 'queued': return `It runs in the background AFTER the ${v} call (it cannot change the response): use it for notifications, logging or follow-up API calls.`;
    default: return 'It runs when this event is fired; there is no request/response to modify.';
  }
}

async function callJson(ctx: HandlerContext, path: string, params: Record<string, unknown> = {}): Promise<Row | null> {
  try {
    const r = await internalRequest(ctx, 'GET', path, null, { parameters: params });
    if (r.status >= 400) return null;
    const c = r.content;
    if (Buffer.isBuffer(c)) return JSON.parse(c.toString('utf8')) as Row;
    if (typeof c === 'string') return JSON.parse(c) as Row;
    return (c ?? null) as Row | null;
  } catch { return null; }
}

const MAX_RELATED = 25;
const MAX_ALL_TABLES = 300;
/** Límite de texto de esquema que se manda (unos 25 mil tokens), para no pasarse del contexto del modelo. */
const MAX_SCHEMA_CHARS = 100_000;

type Fetcher = (table: string) => Promise<Row | null>;

/** Lee el esquema de las tablas con la sesión del usuario; cada tabla se pide una sola vez por petición. */
function schemaFetcher(ctx: HandlerContext, service: string): Fetcher {
  const seen = new Map<string, Promise<Row | null>>();
  return (table) => {
    const k = table.toLowerCase();
    if (!seen.has(k)) seen.set(k, callJson(ctx, `${service}/_schema/${encodeURIComponent(table)}`));
    return seen.get(k)!;
  };
}

const hasFields = (s: Row | null): s is Row => Array.isArray(s?.field) && (s.field as unknown[]).length > 0;

function fieldLine(f: Row, compact: boolean): string {
  const flags = [
    f.is_primary_key ? 'primary key' : null, compact ? null : f.auto_increment ? 'auto increment' : null,
    f.allow_null === false && !f.auto_increment && !f.is_primary_key ? 'required' : null, compact ? null : f.is_unique ? 'unique' : null,
    f.ref_table ? `references ${f.ref_table}.${f.ref_field}` : null,
  ].filter(Boolean);
  return `- ${f.name}: ${f.type}${!compact && f.db_type && f.db_type !== f.type ? ` (${f.db_type})` : ''}${flags.length ? ` [${flags.join(', ')}]` : ''}`;
}

function describeTable(name: string, s: Row, compact: boolean): string {
  const fields = ((s.field ?? []) as Row[]).slice(0, 150);
  const rel = ((s.related ?? []) as Row[]).slice(0, 50).map((r) => `- ${r.name} (${r.type} → ${r.ref_table}${r.junction_table ? ` via ${r.junction_table}` : ''})`);
  return `Table "${name}":\n${fields.map((f) => fieldLine(f, compact)).join('\n')}${rel.length ? `\nRelationships (use ?related=name):\n${rel.join('\n')}` : ''}`;
}

/** Tablas a las que apunta una tabla: llaves foráneas, relaciones y tablas intermedias. */
function relatedTables(s: Row): string[] {
  const out = new Set<string>();
  for (const f of (s.field ?? []) as Row[]) if (f.ref_table) out.add(String(f.ref_table));
  for (const r of (s.related ?? []) as Row[]) {
    if (r.ref_table) out.add(String(r.ref_table));
    if (r.junction_table) out.add(String(r.junction_table));
  }
  return [...out];
}

/** Hace las llamadas de a pocas para no saturar la base de datos. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) { const n = i++; out[n] = await fn(items[n]); }
  }));
  return out;
}

/** Junta descripciones de tablas hasta el límite de texto; avisa cuáles quedaron fuera. */
function joinWithinLimit(blocks: { name: string; text: string }[], used: number, max = MAX_SCHEMA_CHARS): { text: string; omitted: string[] } {
  const kept: string[] = [];
  const omitted: string[] = [];
  let size = used;
  for (const b of blocks) {
    if (size + b.text.length > max) { omitted.push(b.name); continue; }
    kept.push(b.text);
    size += b.text.length;
  }
  return { text: kept.join('\n\n'), omitted };
}

/**
 * Esquema para el contexto, leído con los permisos del usuario: la tabla del evento completa y las columnas de
 * sus tablas relacionadas; con `allTables`, además la estructura de todas las tablas del servicio.
 */
async function tableContext(ctx: HandlerContext, service: string, path: string[], allTables: boolean): Promise<string | null> {
  if (path[0] !== '_table' && path[0] !== '_schema') return null;
  const fetch = schemaFetcher(ctx, service);
  const table = path[1] && !/^\{.*\}$/.test(path[1]) ? path[1] : null;
  const parts: string[] = [];
  const included = new Set<string>();
  let used = 0;
  const intro = `Database service "${service}". Records are under {"resource": [...]} for GET without an id and in POST/PATCH bodies.`;
  parts.push(intro);
  used += intro.length;
  if (table) {
    const s = await fetch(table);
    if (hasFields(s)) {
      const main = `Event table:\n${describeTable(table, s, false)}`;
      parts.push(main);
      used += main.length;
      included.add(table.toLowerCase());
      const rel = relatedTables(s).filter((t) => !included.has(t.toLowerCase())).slice(0, MAX_RELATED);
      const blocks = (await mapLimit(rel, 5, async (t) => ({ name: t, s: await fetch(t) })))
        .filter((b) => hasFields(b.s)).map((b) => ({ name: b.name, text: describeTable(b.name, b.s!, true) }));
      const { text, omitted } = joinWithinLimit(blocks, used);
      if (text) { parts.push(`Related tables:\n${text}`); used += text.length; }
      for (const b of blocks) if (!omitted.includes(b.name)) included.add(b.name.toLowerCase());
    }
  }
  const list = await callJson(ctx, `${service}/_schema`, { as_list: true });
  const names = ((list?.resource ?? []) as unknown[]).map(String);
  if (allTables) {
    const rest = names.filter((n) => !included.has(n.toLowerCase())).slice(0, MAX_ALL_TABLES);
    const blocks = (await mapLimit(rest, 5, async (t) => ({ name: t, s: await fetch(t) })))
      .filter((b) => hasFields(b.s)).map((b) => ({ name: b.name, text: describeTable(b.name, b.s!, true) }));
    const { text, omitted } = joinWithinLimit(blocks, used);
    if (text) parts.push(`${table ? 'Other tables' : 'Tables'} in "${service}":\n${text}`);
    if (omitted.length) parts.push(`Tables left out for size (names only): ${omitted.join(', ')}.`);
  } else if (names.length) {
    parts.push(`All tables in "${service}" (names only): ${names.slice(0, 300).join(', ')}.${table ? '' : ' The event applies to whichever table is named in {table_name}.'}`);
  }
  return parts.length > 1 ? parts.join('\n\n') : null;
}

/** Tipos que no se le ofrecen a la IA: autenticación, documentación y la administración (rutas que ya conoce). */
const SKIP_SERVICE_TYPES = new Set(['system', 'swagger', 'user', 'ldap', 'adldap']);
const MAX_SERVICES = 60;
const MAX_ENDPOINTS = 20;
/** Límite de texto de la lista de servicios (unos 10 mil tokens). */
const MAX_SERVICES_CHARS = 40_000;
const VERBS = ['get', 'post', 'put', 'patch', 'delete'];

/** Sigue un "$ref": "#/components/..." dentro del documento OpenAPI. */
function deref(doc: Row, node: unknown, depth = 0): Row | null {
  if (!node || typeof node !== 'object' || depth > 5) return null;
  const ref = (node as Row).$ref;
  if (typeof ref !== 'string') return node as Row;
  let cur: unknown = doc;
  for (const k of ref.replace(/^#\//, '').split('/')) cur = cur && typeof cur === 'object' ? (cur as Row)[k] : undefined;
  return deref(doc, cur, depth + 1);
}

/** Campos de primer nivel del cuerpo JSON de una operación (entrando en "resource" o en arreglos). */
function bodyFields(doc: Row, op: Row): string[] {
  const body = deref(doc, op.requestBody);
  const content = (body?.content ?? {}) as Row;
  let schema = deref(doc, (content['application/json'] as Row | undefined)?.schema);
  for (let i = 0; schema && i < 3; i++) {
    if (schema.type === 'array') { schema = deref(doc, schema.items); continue; }
    const props = (schema.properties ?? {}) as Row;
    const keys = Object.keys(props);
    if (keys.length === 1 && keys[0] === 'resource') { schema = deref(doc, props.resource); continue; }
    return keys.slice(0, 15);
  }
  return [];
}

/** "POST / - Send an email... body: {to, subject...}" por operación del documento OpenAPI del servicio. */
function describeEndpoints(doc: Row | null): string[] {
  const out: string[] = [];
  for (const [path, ops] of Object.entries((doc?.paths ?? {}) as Record<string, Row>)) {
    for (const verb of VERBS) {
      const op = ops?.[verb] as Row | undefined;
      if (!op || typeof op !== 'object') continue;
      const fields = verb === 'get' || verb === 'delete' ? [] : bodyFields(doc!, op);
      const summary = String(op.summary ?? '').replace(/\s+/g, ' ').trim().slice(0, 160);
      out.push(`  ${verb.toUpperCase()} ${path}${summary ? ` - ${summary}` : ''}${fields.length ? ` Body: {${fields.join(', ')}}` : ''}`);
    }
  }
  return out;
}

const isDatabase = (group: string) => /database/i.test(group);
const DB_API = 'GET "{service}/_table/{table}" lists records ({"resource": [...]}; parameters filter, fields, order, limit, related), GET "{service}/_table/{table}/{id}" reads one, POST creates ({"resource": [{...}]}), PATCH/PUT update and DELETE deletes (by id or with filter).';

/**
 * Servicios y conectores creados en la instancia, para que la IA sepa qué puede llamar con platform.api:
 * de las bases de datos, sus tablas; de los demás, sus rutas según el documento de API Docs.
 */
async function servicesContext(ctx: HandlerContext, eventService: string | null, eventTableShown: boolean, skip: string | null = null): Promise<string | null> {
  const list = await callJson(ctx, 'system/service', { fields: 'id,name,label,description,type,is_active', filter: 'is_active=true' });
  const services = ((list?.resource ?? []) as Row[])
    .filter((s) => s.is_active !== false && String(s.name).toLowerCase() !== skip?.toLowerCase() && !SKIP_SERVICE_TYPES.has(String(s.type)) && !String(s.type).startsWith('oauth_'))
    .slice(0, MAX_SERVICES);
  if (!services.length) return null;
  const blocks = await mapLimit(services, 5, async (s) => {
    const name = String(s.name);
    const type = String(s.type);
    const entry = catalogEntry(type);
    const group = String(entry?.group ?? '');
    const typeLabel = String(entry?.label ?? type);
    const desc = String(s.description ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
    const head = `- "${name}" (${typeLabel}${group ? `, ${group}` : ''})${s.label && s.label !== name ? `: ${s.label}` : ''}${desc ? `. ${desc}` : ''}`;
    if (isDatabase(group)) {
      if (eventTableShown && name.toLowerCase() === eventService?.toLowerCase()) return { name, text: `${head}\n  Database of this event (its tables are described above).` };
      const tables = await callJson(ctx, `${name}/_table`, { as_list: true });
      const names = ((tables?.resource ?? []) as unknown[]).map(String);
      return { name, text: `${head}\n  Database: ${DB_API.replaceAll('{service}', name)}${names.length ? `\n  Tables: ${names.slice(0, 100).join(', ')}${names.length > 100 ? ` and ${names.length - 100} more` : ''}.` : ''}` };
    }
    if (type === 'rws') {
      const full = await callJson(ctx, `system/service/${s.id}`);
      const base = (full?.config as Row | undefined)?.base_url;
      if (base) return { name, text: `${head}\n  HTTP proxy: "${name}/{path}" forwards the call (same verb, query and body) to ${String(base)}/{path}.` };
    }
    const lines = describeEndpoints(await callJson(ctx, `api_docs/${name}`));
    const shown = lines.slice(0, MAX_ENDPOINTS);
    const more = lines.length > shown.length ? `\n  ...and ${lines.length - shown.length} more endpoints.` : '';
    return { name, text: `${head}${shown.length ? `\n  Endpoints (path relative to "${name}/"):\n${shown.map((l) => `  ${l}`).join('\n')}${more}` : `\n  Call it at "${name}/...".`}` };
  });
  const intro = 'Services and connectors created in this instance. Scripts can call them with platform.api using the service name as the first part of the path (e.g. "email" or "mydb/_table/orders"); the call runs with the permissions of the caller of the event. Only use services from this list.';
  const { text, omitted } = joinWithinLimit(blocks, intro.length, MAX_SERVICES_CHARS);
  return `${intro}\n${text}${omitted.length ? `\nOther services (names only): ${omitted.join(', ')}.` : ''}`;
}

/** Prompt de sistema y mensaje del usuario para la acción pedida. */
export async function buildAssistPrompt(ctx: HandlerContext, input: AssistInput): Promise<{ system: string; user: string }> {
  const guide = LANGUAGE_GUIDES[input.type] ?? `Language: ${input.type}.`;
  const lang = LANG_NAMES[input.locale ?? ''] ?? 'English';
  const svc = input.service?.name ? input.service : null;
  const ev = !svc && input.event ? parseEventName(input.event) : null;
  const sections: string[] = [];
  let table: string | null = null;
  if (svc) {
    const desc = String(svc.description ?? '').replace(/\s+/g, ' ').trim().slice(0, 500);
    sections.push(`Script service: "${svc.name}", called at /api/v2/${svc.name} and /api/v2/${svc.name}/{resource} with any HTTP verb.${desc ? `\nDescription: ${desc}` : ''}`);
    const doc = String(svc.doc ?? '').trim();
    if (doc) sections.push(`Service definition (OpenAPI published in API Docs; the script should implement these paths):\n${doc.length > MAX_DOC_CHARS ? `${doc.slice(0, MAX_DOC_CHARS)}\n...(truncated)` : doc}`);
  } else if (ev && input.event) {
    sections.push(`Event: ${input.event}\nService: ${ev.service}${ev.path.length ? `, resource path: ${ev.path.join('/')}` : ''}${ev.verb ? `, HTTP verb: ${ev.verb.toUpperCase()}` : ''}.\n${describeStage(ev.stage, ev.verb)}`);
    table = await tableContext(ctx, ev.service, ev.path, !!input.allTables);
    if (table) sections.push(table);
  }
  const services = await servicesContext(ctx, ev?.service ?? null, !!table, svc?.name ?? null);
  if (services) sections.push(services);
  const system = [
    `You are an expert assistant for OpenFactory (a DreamFactory 2.x compatible REST API platform). You help administrators write server-side ${svc ? 'scripts for script services (custom API endpoints)' : 'event scripts'}.`,
    svc ? SERVICE_SCRIPT : COMMON_EVENT,
    guide,
    input.action === 'explain'
      ? `Answer in ${lang}, in plain prose with short bullet points where useful. Do not rewrite the script.`
      : `Reply with the COMPLETE script in a single fenced code block (\`\`\`), ready to save, followed by at most five short lines in ${lang} explaining what it does or what you changed. Keep the comments inside the code short and in ${lang}. Do not invent APIs or services that are not described above.`,
  ].join('\n\n');
  const code = input.code.trim() ? `Current script:\n\`\`\`\n${input.code}\n\`\`\`` : 'The script is currently empty.';
  let task: string;
  if (input.action === 'generate') task = `Write the script. What it must do:\n${input.prompt}`;
  else if (input.action === 'fix') task = `Fix the script.${input.error ? `\nError:\n${input.error}` : ''}${input.prompt ? `\nNotes from the administrator:\n${input.prompt}` : ''}`;
  else task = `Explain what this script does, step by step, and point out bugs or risks.${input.prompt ? `\nQuestion from the administrator:\n${input.prompt}` : ''}`;
  return { system, user: [...sections, code, task].join('\n\n') };
}

/** Separa el primer bloque de código del resto del texto (la explicación). */
export function splitAnswer(text: string, action: AssistAction): { code: string | null; explanation: string } {
  if (action === 'explain') return { code: null, explanation: text.trim() };
  const m = /```[\w+-]*[^\S\n]*\n([\s\S]*?)```/.exec(text);
  if (!m) return { code: text.trim(), explanation: '' };
  const explanation = (text.slice(0, m.index) + text.slice(m.index + m[0].length)).trim();
  return { code: m[1].replace(/\s+$/, '') + '\n', explanation };
}
