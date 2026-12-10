import {
  InternalServerErrorException, PlainException, RestException, ServiceUnavailableException,
  type HandlerContext, type Row,
} from '@openfactory/core';
import type { Engine } from './engines/common.ts';
import { v8Engine } from './engines/v8.ts';
import { nodejsEngine, phpEngine, pythonEngine, typescriptEngine } from './engines/external.ts';
import { goEngine, rustEngine } from './engines/compiled.ts';

/** Motores por tipo de script (los mismos nombres que system/script_type). */
export const ENGINES: Record<string, Engine> = {
  v8js: v8Engine,
  nodejs: nodejsEngine,
  typescript: typescriptEngine,
  php: phpEngine,
  python: pythonEngine,
  go: goEngine,
  rust: rustEngine,
};

/** "empty" de PHP: null, false, 0, "", "0", [] y {} cuentan como vacíos. */
export function isEmpty(v: unknown): boolean {
  if (v === null || v === undefined || v === false || v === 0 || v === '' || v === '0') return true;
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === 'object') return Object.keys(v as object).length === 0;
  return false;
}

function isObject(v: unknown): v is Row {
  return !!v && typeof v === 'object';
}

function translate(v: unknown, ctx: HandlerContext): unknown {
  if (typeof v === 'string') return ctx.session.replaceLookups(v, true);
  if (Array.isArray(v)) return v.map((x) => translate(x, ctx));
  if (isObject(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, translate(x, ctx)]));
  return v;
}

/** Lo que ve el script en platform.session (Session::all() de DreamFactory). */
function sessionData(ctx: HandlerContext): Row {
  const s = ctx.session;
  const u = s.user;
  return {
    api_key: s.apiKey,
    session_token: s.token,
    app: { id: s.appId },
    user: u ? {
      id: u.id, name: u.name, display_name: u.name, first_name: u.first_name, last_name: u.last_name,
      email: u.email, is_sys_admin: u.is_sys_admin, last_login_date: u.last_login_date,
    } : null,
    role: s.role ? { id: s.role.id, name: s.role.name } : null,
    lookup: { ...s.lookups },
    requestor: s.requestor,
  };
}

/** Lo que ve el script en platform.config (un subconjunto seguro de config('df')). */
function configData(ctx: HandlerContext): Row {
  const c = ctx.platform.config;
  return {
    api_version: '2.0',
    version: c.version,
    api_route_prefix: c.apiRoutePrefix,
    always_wrap_resources: c.alwaysWrapResources,
    resource_wrapper: c.resourcesWrapper,
    host: ctx.platform.host,
    base_url: ctx.baseUrl,
  };
}

function storeKey(identifier: string): string { return `script-store:${identifier}`; }

function disabled(type: string): void {
  const d = (process.env.DF_SCRIPTING_DISABLE ?? '').toLowerCase().trim();
  if (!d) return;
  if (d === 'all') throw new ServiceUnavailableException('All scripting is disabled for this instance.');
  if (d.includes(type.toLowerCase())) throw new ServiceUnavailableException(`Scripting with ${type} is disabled for this instance.`);
}

/**
 * handleScript de df-script (ScriptHandler): ejecuta el script y aplica las mismas reglas
 * sobre el resultado (exception, script_result o el evento completo).
 */
export async function handleScript(
  identifier: string, content: string, type: string, config: unknown, data: Row, ctx: HandlerContext,
): Promise<unknown> {
  disabled(type);
  const engine = ENGINES[type];
  if (!engine) throw new ServiceUnavailableException(`Failed to create script engine of type '${type}'.`);
  const script = ctx.session.replaceLookups(content ?? '', true);
  const cfg = translate(config, ctx);
  const conf = isObject(cfg) && !Array.isArray(cfg) ? cfg : {};
  const store = (await ctx.platform.cache.get<Row>(storeKey(identifier))) ?? {};
  const platform = { config: configData(ctx), session: sessionData(ctx), store };

  const { result, output, store: after } = await engine.run({ identifier, script, data, platform, config: conf, ctx });
  if (output.length) console.info(`Script '${identifier}' output:\n${output.join('\n')}`);
  if (after && JSON.stringify(after) !== JSON.stringify(store)) await ctx.platform.cache.put(storeKey(identifier), after, 0);

  if (!isObject(result)) {
    throw new InternalServerErrorException(`Script '${identifier}' did not return an array: ${String(result ?? '')}`);
  }
  const res = result as Row;
  delete res.__store;
  const ex = res.exception;
  if (!isEmpty(ex)) {
    if (isObject(ex)) {
      const message = String(ex.message ?? 'Unknown scripting error.');
      const code = (ex.code ?? 500) as number | string;
      if (ex.status_code !== undefined) throw new RestException(message, Number(ex.status_code) || 500, code);
      // Una excepción lanzada dentro del script: DreamFactory la publica solo con code y message.
      throw new PlainException(message, code, 500);
    }
    throw new InternalServerErrorException(String(ex));
  }
  const sr = res.script_result;
  if (!isEmpty(sr)) {
    if (isObject(sr) && sr.error !== undefined && sr.error !== null) {
      const err = sr.error;
      throw new InternalServerErrorException(String(isObject(err) ? err.message ?? '' : err));
    }
    return sr;
  }
  return res;
}
