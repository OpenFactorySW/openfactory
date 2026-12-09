import { createRequire } from 'node:module';
import type { RawAdapter, RawResult } from './custom-client.ts';

/**
 * Adaptador común de IBM DB2 e Informix sobre ibm_db (CLI de IBM). Informix se conecta por DRDA.
 *
 * ibm_db es opcional: no se instala con OpenFactory porque descarga el IBM Data Server Driver
 * (clidriver) de IBM. Para usar DB2 o Informix: pnpm --filter @openfactory/sqldb add ibm_db
 */

type Row = Record<string, unknown>;
type Cb<T> = (err: IbmError | null, v: T) => void;

export interface IbmError extends Error { sqlstate?: string; sqlcode?: number; state?: string; sqlState?: string }

interface IbmStmt {
  executeNonQuery(params: unknown[], cb: Cb<number>): void;
  closeSync?(): void;
}
export interface IbmConn {
  query(sql: string, params: unknown[], cb: Cb<Row[]>): void;
  prepare(sql: string, cb: Cb<IbmStmt>): void;
  beginTransaction(cb: (e: IbmError | null) => void): void;
  commitTransaction(cb: (e: IbmError | null) => void): void;
  rollbackTransaction(cb: (e: IbmError | null) => void): void;
  close(cb: (e: IbmError | null) => void): void;
  __broken?: boolean;
}

const localRequire = createRequire(import.meta.url);
let mod: { open(cs: string, cb: Cb<IbmConn>): void } | null = null;
export function ibmDb(): { open(cs: string, cb: Cb<IbmConn>): void } {
  if (!mod) {
    try {
      mod = localRequire('ibm_db') as typeof mod;
    } catch (e) {
      throw new Error(`The ibm_db package is required for DB2 and Informix services. Install it with "pnpm --filter @openfactory/sqldb add ibm_db". ${(e as Error).message}`);
    }
  }
  return mod!;
}

/** Pasa el SQLSTATE de ibm_db al formato que entiende toRestException. */
function wrap(e: IbmError): IbmError {
  const state = e.sqlstate ?? e.state;
  if (state && /^[0-9A-Z]{5}$/.test(state)) e.sqlState = state;
  // Quita el prefijo "[IBM][CLI Driver][DB2/LINUXX8664]" del mensaje.
  e.message = e.message.replace(/^(\[[^\]]+\])+\s*/, '');
  return e;
}

const STAMP = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.0+$/;
const READS = /^\s*(select|with|values|call|execute\s+(procedure|function))\b/i;

/** Texto con espacios a la derecha (CHAR de Informix y DB2) se devuelve sin ellos solo en el catálogo. */
export function ibmAdapter(connString: (s: Row) => string): RawAdapter<IbmConn> {
  return {
    packageName: 'ibm_db',
    connect(s) {
      return new Promise((res, rej) => ibmDb().open(connString(s), (e, c) => (e ? rej(wrap(e)) : res(c))));
    },
    close(c) { return new Promise((res) => c.close(() => res())); },
    async query(c, sql, bindings): Promise<RawResult> {
      const params = bindings.map((b) => (b instanceof Date ? b.toISOString().slice(0, 19).replace('T', ' ') : b));
      if (READS.test(sql)) {
        const rows = await new Promise<Row[]>((res, rej) => c.query(sql, params, (e, r) => (e ? rej(wrap(e)) : res(r))));
        const list = Array.isArray(rows) ? rows : [];
        // DATETIME y TIMESTAMP llegan con fracción de segundo en cero: se publica como en MySQL.
        for (const r of list) {
          if (!r || typeof r !== 'object') continue;
          for (const [k, v] of Object.entries(r)) if (typeof v === 'string' && STAMP.test(v)) r[k] = v.replace(/\.0+$/, '');
        }
        return { rows: list };
      }
      // INSERT, UPDATE, DELETE y DDL: executeNonQuery informa las filas afectadas.
      const stmt = await new Promise<IbmStmt>((res, rej) => c.prepare(sql, (e, st) => (e ? rej(wrap(e)) : res(st))));
      try {
        const n = await new Promise<number>((res, rej) => stmt.executeNonQuery(params, (e, r) => (e ? rej(wrap(e)) : res(r))));
        return { rows: [], affected: Number(n) || 0 };
      } finally {
        stmt.closeSync?.();
      }
    },
    begin(c) { return new Promise((res, rej) => c.beginTransaction((e) => (e ? rej(wrap(e)) : res()))); },
    commit(c) { return new Promise((res, rej) => c.commitTransaction((e) => (e ? rej(wrap(e)) : res()))); },
    rollback(c) { return new Promise((res, rej) => c.rollbackTransaction((e) => (e ? rej(wrap(e)) : res()))); },
  };
}

/** Cadena de conexión CLI: DATABASE=...;HOSTNAME=...;PORT=...;PROTOCOL=TCPIP;UID=...;PWD=... */
export function cliConnString(s: Row, defaults: Row = {}): string {
  const esc = (v: unknown) => String(v).replace(/;/g, '');
  const parts: Record<string, unknown> = {
    DATABASE: s.database, HOSTNAME: s.host, PORT: s.port ?? defaults.port, PROTOCOL: s.protocol || 'TCPIP',
    UID: s.user, PWD: s.password, ...(s.security ? { SECURITY: s.security } : {}),
    ...((s.options as Row) ?? {}),
  };
  return Object.entries(parts).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => `${k}=${k === 'PWD' && /[;{}]/.test(String(v)) ? `{${String(v)}}` : k === 'PWD' ? String(v) : esc(v)}`).join(';') + ';';
}
