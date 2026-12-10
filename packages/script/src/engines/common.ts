import { resolve } from 'node:path';
import type { HandlerContext, Row } from '@openfactory/core';

/** Lo que recibe un motor para ejecutar un script. */
export interface EngineRun {
  identifier: string;
  script: string;
  /** Datos del evento (event): request, response, resource... */
  data: Row;
  /** Datos de plataforma serializables (config, session, store). */
  platform: Row;
  /** Configuración adicional del script (event_script.config / script_config.config). */
  config: Row;
  ctx: HandlerContext;
}

export interface EngineResult {
  /** El evento devuelto por el script (con script_result, exception, response...). */
  result: unknown;
  /** Lo que el script escribió en consola. */
  output: string[];
  /** Valores de platform.store al terminar. */
  store?: Row;
}

export interface Engine {
  run(r: EngineRun): Promise<EngineResult>;
  /** Motores compilados: compila (o toma de la caché) el script; lanza el error de compilación. */
  prepare?(script: string, commandPath?: string): Promise<unknown>;
}

/** Marca de las líneas de salida que traen el evento en JSON (los motores externos). */
export const MARK = '__OPENFACTORY_EVENT__';

/** Tiempo máximo de un script, en milisegundos (DF_SCRIPT_TIMEOUT en segundos, 60 por defecto). */
export function scriptTimeout(): number {
  const s = Number.parseInt(process.env.DF_SCRIPT_TIMEOUT ?? '', 10);
  return (Number.isNaN(s) || s <= 0 ? 60 : s) * 1000;
}

/** Carpetas de librerías de scripts (storage/scripting y DF_SCRIPTING_PATHS separadas por ":"). */
export function libraryPaths(): string[] {
  const extra = (process.env.DF_SCRIPTING_PATHS ?? '').split(/[:;]/).map((s) => s.trim()).filter(Boolean);
  return [resolve(process.env.DF_SCRIPTING_STORAGE || './storage/scripting'), ...extra.map((p) => resolve(p))];
}

/** Respuesta de una llamada interna en el formato que ven los scripts (sendScriptResponse). */
export function scriptResponse(r: { status: number; content: unknown; contentType: string; headers: Record<string, string> }): Row {
  return { status_code: r.status, content: r.content, content_type: r.contentType, format: null, headers: r.headers };
}
