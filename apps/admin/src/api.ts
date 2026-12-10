import { t } from './i18n';
/** Cliente de la API REST de OpenFactory (/api/v2) con el token de sesión del administrador. */

export type Row = Record<string, any>;

const TOKEN_KEY = 'openfactory.session';

export interface Session {
  session_token: string;
  id: number;
  name: string;
  email: string;
  first_name?: string;
  last_name?: string;
  is_sys_admin?: boolean;
  host?: string;
}

export function loadSession(): Session | null {
  try { return JSON.parse(localStorage.getItem(TOKEN_KEY) ?? 'null') as Session | null; } catch { return null; }
}
export function saveSession(s: Session | null): void {
  if (s) localStorage.setItem(TOKEN_KEY, JSON.stringify(s)); else localStorage.removeItem(TOKEN_KEY);
}

export class ApiError extends Error {
  constructor(message: string, public status: number, public body: unknown) { super(message); }
}

let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(fn: () => void): void { onUnauthorized = fn; }

/** Mensaje legible de un error de DreamFactory/OpenFactory (incluye errores de lote). */
export function errorMessage(body: any, status: number): string {
  const err = body?.error;
  if (!err) return t("Error {0}", status);
  let msg = String(err.message ?? t("Error {0}", status));
  const ctx = err.context;
  if (ctx && typeof ctx === 'object' && !Array.isArray(ctx)) {
    if (Array.isArray(ctx.resource)) {
      const inner = ctx.resource.filter((r: any) => r && r.message).map((r: any) => r.message);
      if (inner.length) msg += ' ' + inner.join(' ');
    } else {
      const details = Object.values(ctx).flat().filter((v) => typeof v === 'string');
      if (details.length && !msg.includes(String(details[0]))) msg += ' ' + details.join(' ');
    }
  }
  return msg;
}

export interface RequestOptions {
  method?: string;
  query?: Record<string, string | number | boolean | undefined | null>;
  body?: unknown;
  raw?: boolean;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

export function apiUrl(path: string, query?: RequestOptions['query']): string {
  const url = new URL(`/api/v2/${path.replace(/^\//, '')}`, window.location.origin);
  for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  return url.pathname + url.search;
}

export async function api<T = any>(path: string, opts: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json', ...(opts.headers ?? {}) };
  const s = loadSession();
  if (s?.session_token) headers['X-DreamFactory-Session-Token'] = s.session_token;
  let body: BodyInit | undefined;
  if (opts.body instanceof FormData || opts.body instanceof Blob) body = opts.body;
  else if (opts.body !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(opts.body); }
  const res = await fetch(apiUrl(path, opts.query), { method: opts.method ?? 'GET', headers, body, signal: opts.signal });
  if (opts.raw && res.ok) return res as unknown as T;
  const text = await res.text();
  let data: any = text;
  try { data = text ? JSON.parse(text) : null; } catch { /* texto plano */ }
  if (!res.ok) {
    if (res.status === 401 && s && !path.includes('session')) onUnauthorized?.();
    throw new ApiError(errorMessage(data, res.status), res.status, data);
  }
  return data as T;
}

/** Lista "resource" de una respuesta (o la respuesta si ya es lista). */
export function resources<T = Row>(data: any): T[] {
  if (Array.isArray(data)) return data as T[];
  return (data?.resource ?? []) as T[];
}

export const get = <T = any>(path: string, query?: RequestOptions['query']) => api<T>(path, { query });
export const post = <T = any>(path: string, body?: unknown, query?: RequestOptions['query']) => api<T>(path, { method: 'POST', body, query });
export const put = <T = any>(path: string, body?: unknown, query?: RequestOptions['query']) => api<T>(path, { method: 'PUT', body, query });
export const patch = <T = any>(path: string, body?: unknown, query?: RequestOptions['query']) => api<T>(path, { method: 'PATCH', body, query });
export const del = <T = any>(path: string, query?: RequestOptions['query'], body?: unknown) => api<T>(path, { method: 'DELETE', query, body });
