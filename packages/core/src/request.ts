import { RequestorTypes } from './enums.ts';

/** Petición interna, independiente de HTTP (equivale a ServiceRequestInterface). */
export class ServiceRequest {
  constructor(
    public method: string,
    public params: Record<string, string> = {},
    public payload: unknown = undefined,
    public headers: Record<string, string> = {},
    public requestor: number = RequestorTypes.API,
  ) {
    this.method = method.toUpperCase();
  }

  param(name: string, def?: string): string | undefined {
    const v = this.params[name];
    return v === undefined || v === '' ? def : v;
  }

  paramBool(name: string, def = false): boolean {
    const v = this.params[name];
    if (v === undefined) return def;
    if (v === '') return true; // ?include_count  (sin valor) cuenta como true
    return ['1', 'true', 'yes', 'on'].includes(String(v).toLowerCase());
  }

  paramInt(name: string, def?: number): number | undefined {
    const v = this.params[name];
    if (v === undefined || v === '') return def;
    const n = Number.parseInt(v, 10);
    return Number.isNaN(n) ? def : n;
  }

  /** Datos del cuerpo; si es un objeto plano también acepta parámetros allí (DreamFactory lo permite). */
  data<T = unknown>(): T { return this.payload as T; }

  toArray(): Record<string, unknown> {
    return { method: this.method, parameters: this.params, headers: this.headers, payload: this.payload };
  }
}

/** Respuesta interna (equivale a ServiceResponseInterface). */
export class ServiceResponse {
  constructor(
    public content: unknown,
    public status = 200,
    public contentType = 'application/json',
    public headers: Record<string, string> = {},
  ) {}
}

export function isResponse(v: unknown): v is ServiceResponse { return v instanceof ServiceResponse; }
