/**
 * Excepciones REST con el mismo formato de salida que DreamFactory:
 *   {"error":{"code":404,"context":null,"message":"...","status_code":404}}
 * DreamFactory pasa el mensaje por htmlspecialchars, así que hacemos lo mismo.
 */
let escapeMessages = false;
/**
 * DreamFactory pasa los mensajes de error por htmlspecialchars (los apóstrofes salen como &#039;).
 * OpenFactory los devuelve sin escapar salvo que DF_ESCAPE_ERROR_MESSAGES=true.
 */
export function setErrorEscaping(on: boolean): void { escapeMessages = on; }

export class RestException extends Error {
  constructor(
    message: string,
    readonly statusCode = 500,
    readonly code: number | string = statusCode,
    public context: unknown = null,
  ) {
    super(message);
  }

  toJSON(): { error: { code: number | string; context: unknown; message: string; status_code: number } } {
    return { error: { code: this.code, context: this.context, message: escapeMessages ? escapeHtml(this.message) : this.message, status_code: this.statusCode } };
  }
}

export class BadRequestException extends RestException { constructor(m = 'Bad Request', ctx: unknown = null) { super(m, 400, 400, ctx); } }
export class UnauthorizedException extends RestException { constructor(m = 'Unauthorized') { super(m, 401); } }
export class ForbiddenException extends RestException { constructor(m = 'Forbidden') { super(m, 403); } }
export class NotFoundException extends RestException { constructor(m = 'Not Found') { super(m, 404); } }
export class MethodNotAllowedException extends RestException { constructor(m = 'Method Not Allowed') { super(m, 405); } }
export class ConflictException extends RestException { constructor(m = 'Conflict') { super(m, 409); } }
export class InternalServerErrorException extends RestException { constructor(m = 'Internal Server Error', ctx: unknown = null) { super(m, 500, 500, ctx); } }
export class NotImplementedException extends RestException { constructor(m = 'Not Implemented') { super(m, 501); } }
export class ServiceUnavailableException extends RestException { constructor(m = 'Service Unavailable') { super(m, 503); } }

/**
 * Error genérico (una \Exception de PHP que no es RestException): DreamFactory lo publica
 * solo con code y message, p. ej. el error lanzado por un script.
 */
export class PlainException extends RestException {
  constructor(message: string, code: number | string = 500, statusCode = 500) { super(message, statusCode, code); }
  toJSON(): { error: { code: number | string; context: unknown; message: string; status_code: number } } {
    return { error: { code: this.code, message: escapeMessages ? escapeHtml(this.message) : this.message } } as never;
  }
}

/** Error de lote: DreamFactory usa el código 1000 con status 500 y el detalle por registro en context. */
export class BatchException extends RestException {
  constructor(message: string, context: { error: number[]; resource: unknown[] }) {
    super(message, 500, 1000, context);
  }
}

/** Error de validación: 400 con el detalle por campo en context. */
export class ValidationException extends BadRequestException {
  constructor(errors: Record<string, string[]>) {
    const first = Object.values(errors).flat()[0] ?? 'Invalid data supplied.';
    super(`Invalid data supplied. ${first}`, errors);
  }
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
}

/** Convierte cualquier error en RestException, como ResponseFactory::sendException. */
export function toRestException(e: unknown): RestException {
  if (e instanceof RestException) return e;
  const err = e as { code?: string; message?: string; sqlState?: string };
  const msg = err?.message ?? String(e);
  // Errores de BD: DreamFactory devuelve el SQLSTATE como code.
  const dbErr = typeof err?.code === 'string' && /^SQLITE_|^ER_|^\d{5}$|^ORA-\d+$|^EREQUEST$/.test(err.code)
    || typeof (e as { gdscode?: unknown })?.gdscode === 'number' || (typeof err?.sqlState === 'string' && /^[0-9A-Z]{5}$/.test(err.sqlState));
  if (dbErr) {
    const state = sqlState(err);
    // Formato de Laravel: "SQLSTATE[23000]: Integrity constraint violation: ..." (sin repetir el SQL).
    const detail = msg.includes(' - ') ? msg.slice(msg.lastIndexOf(' - ') + 3) : msg;
    const label = state === '23000' ? 'Integrity constraint violation' : 'General error';
    return new RestException(`SQLSTATE[${state}]: ${label}: ${detail}`, 500, state, null);
  }
  return new InternalServerErrorException(msg);
}

/** Errores de motor que indican una restricción violada (llave única, foránea, NOT NULL). */
const ORA_CONSTRAINT = new Set(['ORA-00001', 'ORA-02291', 'ORA-02292', 'ORA-01400', 'ORA-02290']);
const MSSQL_CONSTRAINT = new Set([2627, 2601, 547, 515]);

function sqlState(err: { code?: string; sqlState?: string; number?: number; gdscode?: number }): string {
  if (err.sqlState) return err.sqlState;
  if (err.code?.startsWith('ORA-')) return ORA_CONSTRAINT.has(err.code) ? '23000' : 'HY000';
  if (err.code === 'EREQUEST') return MSSQL_CONSTRAINT.has(Number(err.number)) ? '23000' : '42000';
  // PDO_Firebird informa HY000 en todos los errores del motor.
  if (typeof err.gdscode === 'number') return 'HY000';
  if (err.code && /^\d{5}$/.test(err.code)) return err.code;
  if (err.code?.startsWith('SQLITE_CONSTRAINT')) return '23000';
  return 'HY000';
}
