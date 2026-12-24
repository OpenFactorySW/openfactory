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

/** Clave de localStorage de la sesión, para escuchar cambios desde otras pestañas. */
export const SESSION_STORAGE_KEY = TOKEN_KEY;

/** iat/exp (segundos) del JWT de la sesión, sin verificar la firma. */
export function tokenTimes(token: string | undefined): { iat: number; exp: number } | null {
  try {
    const part = token?.split('.')[1];
    if (!part) return null;
    const json = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/')));
    return typeof json.exp === 'number' ? { iat: Number(json.iat ?? 0), exp: json.exp } : null;
  } catch { return null; }
}

/**
 * Respuesta que indica que la sesión ya no sirve: 401 (token vencido o inválido), 403 de token
 * revocado, o 400 "No session token" (la sesión se borró en otra pestaña mientras esta la tenía).
 */
function isSessionLost(status: number, data: any): boolean {
  const msg = String(data?.error?.message ?? '');
  if (status === 401) return true;
  if (status === 403) return msg.includes('Session terminated');
  if (status === 400) return msg.startsWith('No session token');
  return false;
}

let refreshing: Promise<Session | null> | null = null;
/** Renueva el token de la sesión (PUT system/admin/session). Devuelve la sesión nueva o null si falló. */
export function refreshSession(): Promise<Session | null> {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    const current = loadSession();
    if (!current?.session_token) return null;
    try {
      const fresh = await api<Session>('system/admin/session', { method: 'PUT' });
      // Otra pestaña pudo cerrar la sesión mientras tanto.
      if (!loadSession()) return null;
      const next = { ...current, ...fresh };
      saveSession(next);
      return next;
    } catch (e) {
      if (e instanceof ApiError && isSessionLost(e.status, e.body)) onUnauthorized?.();
      return null;
    }
  })().finally(() => { refreshing = null; });
  return refreshing;
}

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
    // Sin exigir sesión en localStorage: otra pestaña pudo borrarla y esta seguir mostrándose.
    if (!path.includes('session') && isSessionLost(res.status, data)) onUnauthorized?.();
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
