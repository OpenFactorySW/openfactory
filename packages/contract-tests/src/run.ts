/**
 * Runner de pruebas de contrato.
 *
 * Ejecuta la misma lista de peticiones contra dos instancias (la PHP de referencia y OpenFactory)
 * y compara status y JSON normalizado.
 *
 *   pnpm contract --a http://127.0.0.1:8080 --b http://127.0.0.1:3000 --cases fase1
 *   pnpm contract --a http://127.0.0.1:8080 --record ./snapshots   (solo graba A)
 *   pnpm contract --a-file ./snapshots/fase2.json --b http://127.0.0.1:3000 --cases fase2   (A grabado)
 *
 * Variables de entorno: CONTRACT_EMAIL, CONTRACT_PASSWORD (admin en ambas instancias).
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';
import { normalize, diff } from './normalize.ts';

interface Case {
  name: string;
  method: string;
  path: string;
  auth?: string;
  query?: Record<string, string>;
  body?: unknown;
  headers?: Record<string, string>;
  compare?: 'full' | 'status' | 'error';
  /** Cuerpo de texto tal cual (con contentType) o binario en base64. */
  raw?: string;
  rawBase64?: string;
  contentType?: string;
  /** Encabezados de la respuesta que también se comparan. */
  checkHeaders?: string[];
  /** No seguir redirecciones (para ver el 302 y su Location). */
  noFollow?: boolean;
  /** Diferencia aceptada y su motivo. */
  known?: string;
}

interface Result { status: number; body: unknown; headers?: Record<string, string> }

const args = new Map<string, string>();
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i].replace(/^--/, ''), process.argv[i + 1] ?? '');

const here = dirname(fileURLToPath(import.meta.url));
const casesName = args.get('cases') ?? 'fase1';
const cases: Case[] = JSON.parse(readFileSync(join(here, '..', 'cases', `${casesName}.json`), 'utf8'));
const email = process.env.CONTRACT_EMAIL ?? 'admin@local.test';
const password = process.env.CONTRACT_PASSWORD ?? 'Passw0rd!123';

class Target {
  token = '';
  apiKeys = new Map<string, string>();
  constructor(readonly base: string) {}

  async raw(method: string, path: string, opts: { query?: Record<string, string>; body?: unknown; headers?: Record<string, string>; c?: Case } = {}): Promise<Result> {
    const url = new URL(this.base + path);
    for (const [k, v] of Object.entries(opts.query ?? {})) url.searchParams.set(k, v);
    const headers: Record<string, string> = { Accept: 'application/json', ...(opts.headers ?? {}) };
    let body: string | Buffer | undefined;
    const c = opts.c;
    if (c?.raw !== undefined || c?.rawBase64 !== undefined) {
      body = c.rawBase64 !== undefined ? Buffer.from(c.rawBase64, 'base64') : c.raw;
      if (c.contentType) headers['Content-Type'] = c.contentType;
    } else if (opts.body !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(opts.body); }
    const res = await fetch(url, { method, headers, body, redirect: c?.noFollow ? 'manual' : 'follow' });
    const buf = Buffer.from(await res.arrayBuffer());
    const ct = res.headers.get('content-type') ?? '';
    const text = buf.toString('utf8');
    let parsed: unknown = text;
    if (/zip|octet-stream|image\//.test(ct)) parsed = { binary: buf.length };
    else { try { parsed = text ? JSON.parse(text) : null; } catch { /* no JSON */ } }
    const out: Result = { status: res.status, body: parsed };
    if (c?.checkHeaders) {
      out.headers = {};
      for (const h of c.checkHeaders) out.headers[h] = (res.headers.get(h) ?? '').replace(/;\s*charset=utf-8/i, '');
    }
    return out;
  }

  async login(): Promise<void> {
    const r = await this.raw('POST', '/api/v2/system/admin/session', { body: { email, password } });
    const tok = (r.body as { session_token?: string })?.session_token;
    if (!tok) throw new Error(`No se pudo iniciar sesión en ${this.base}: ${JSON.stringify(r.body)}`);
    this.token = tok;
  }

  async authHeaders(auth: string | undefined): Promise<Record<string, string>> {
    switch (auth ?? 'admin') {
      case 'none': return {};
      case 'admin': return { 'X-DreamFactory-Session-Token': this.token };
      case 'badtoken': return { 'X-DreamFactory-Session-Token': 'eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9.e30.x' };
      case 'badkey': return { 'X-DreamFactory-API-Key': 'no-existe' };
      default: {
        const m = /^app(\d+)$/.exec(auth!);
        if (!m) throw new Error(`auth desconocido: ${auth}`);
        if (!this.apiKeys.has(m[1])) {
          const r = await this.raw('GET', `/api/v2/system/app/${m[1]}`, { query: { fields: 'api_key' }, headers: { 'X-DreamFactory-Session-Token': this.token } });
          this.apiKeys.set(m[1], (r.body as { api_key: string }).api_key);
        }
        return { 'X-DreamFactory-API-Key': this.apiKeys.get(m[1])! };
      }
    }
  }

  async run(c: Case): Promise<Result> {
    const headers = { ...(await this.authHeaders(c.auth)), ...(c.headers ?? {}) };
    return this.raw(c.method, c.path, { query: c.query, body: c.body, headers, c });
  }
}

async function main(): Promise<void> {
  for (const key of ['reset-a', 'reset-b']) if (args.get(key)) execSync(args.get(key)!, { stdio: 'inherit' });
  // --a-file: las respuestas de referencia salen de una grabación previa (--record) en vez de una instancia viva.
  const aFile = args.get('a-file');
  const recorded = aFile ? new Map((JSON.parse(readFileSync(aFile, 'utf8')) as { case: Case; response: Result }[]).map((r) => [r.case.name, r.response])) : null;
  const a = new Target(args.get('a') ?? 'http://127.0.0.1:8080');
  if (!recorded) await a.login();
  const record = args.get('record');
  const b = record ? null : new Target(args.get('b') ?? 'http://127.0.0.1:3000');
  if (b) await b.login();
  const only = args.get('only');
  let pass = 0, fail = 0, known = 0;
  const report: unknown[] = [];
  for (const c of cases) {
    if (only && !c.name.includes(only)) continue;
    let ra: Result;
    if (recorded) {
      const r = recorded.get(c.name);
      if (!r) { console.log(`SIN GRABACION ${c.name}`); continue; }
      ra = r;
    } else {
      ra = await a.run(c);
      if (c.method === 'DELETE' && c.path.endsWith('/admin/session') && c.auth === 'admin') { await a.login(); }
    }
    if (!b) { report.push({ case: c, response: ra }); continue; }
    const rb = await b.run(c);
    if (c.method === 'DELETE' && c.path.endsWith('/admin/session') && c.auth === 'admin') { await b.login(); }
    const na = normalize(ra.body), nb = normalize(rb.body);
    // compare: "status" solo compara el código HTTP; "error" compara status, error.code y error.message
    // del primer nivel (útil cuando el detalle depende del motor de BD).
    let diffs: string[];
    if (c.compare === 'status') diffs = [];
    else if (c.compare === 'error') diffs = diff(errorShape(na), errorShape(nb));
    else diffs = diff(na, nb);
    if (c.checkHeaders) diffs.push(...diff(normalize(ra.headers ?? {}), normalize(rb.headers ?? {}), "headers"));
    const ok = ra.status === rb.status && diffs.length === 0;
    // known: diferencia aceptada (p. ej. un error de DreamFactory 2.14 sobre PHP 8); no cuenta como falla.
    if (!ok && c.known) {
      known++;
      console.log(`CONOC ${c.method.padEnd(6)} ${c.path} — ${c.name} (${c.known})`);
      continue;
    }
    if (ok) pass++; else fail++;
    console.log(`${ok ? 'OK  ' : 'FALLA'} ${c.method.padEnd(6)} ${c.path} — ${c.name}`);
    if (!ok) {
      if (ra.status !== rb.status) console.log(`      status: referencia ${ra.status}, openfactory ${rb.status}`);
      for (const d of diffs.slice(0, 8)) console.log(`      ${d}`);
      report.push({ case: c.name, a: ra, b: rb, diffs });
    }
  }
  if (record) {
    mkdirSync(record, { recursive: true });
    writeFileSync(join(record, `${casesName}.json`), JSON.stringify(report, null, 2));
    console.log(`Grabadas ${report.length} respuestas en ${record}`);
    return;
  }
  const out = args.get('report');
  if (out) writeFileSync(out, JSON.stringify(report, null, 2));
  console.log(`\n${pass} iguales, ${fail} distintas, ${known} diferencias conocidas, de ${pass + fail + known}`);
  if (fail) process.exitCode = 1;
}

function errorShape(body: unknown): unknown {
  const e = (body as { error?: { code?: unknown; message?: unknown; status_code?: unknown; context?: { error?: unknown; resource?: { code?: unknown }[] } } })?.error;
  if (!e) return body;
  const ctx = e.context && Array.isArray(e.context.resource)
    ? { error: e.context.error, resource: e.context.resource.map((r) => (r && typeof r === 'object' && 'code' in r ? { code: r.code } : r)) }
    : null;
  return { code: e.code, message: e.message, status_code: e.status_code, context: ctx };
}

main().catch((e) => { console.error(e); process.exitCode = 2; });
