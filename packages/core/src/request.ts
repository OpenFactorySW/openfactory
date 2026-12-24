import { RequestorTypes } from './enums.ts';

/** Archivo subido en un formulario multipart (equivale a una entrada de $_FILES). */
export interface UploadedFile { name: string; type: string; size: number; data: Buffer; error: number }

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

  /** Cuerpo original de un formulario (application/x-www-form-urlencoded), para validar firmas. */
  formBody?: Buffer;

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

  /** Servicio y recurso de la petición, y la URI original (para los scripts). */
  service = '';
  resource = '';
  uri = '';
  apiVersion = 'v2';
  /** Cuerpo sin procesar (para subir archivos con X-File-Name) y su tipo. */
  content?: Buffer;
  contentType?: string;
  /** Archivos de un formulario multipart, por nombre de campo. */
  files?: Record<string, UploadedFile[]>;

  header(name: string): string | undefined {
    const v = this.headers[name.toLowerCase()];
    return v === undefined || v === '' ? undefined : v;
  }

  /** getFile de DreamFactory: archivos de un campo ("files" o "files[]"). */
  getFiles(field: string): UploadedFile[] | undefined {
    return this.files?.[field] ?? this.files?.[`${field}[]`];
  }

  /** El cuerpo como Buffer: el original o el payload serializado. */
  rawContent(): Buffer {
    if (this.content) return this.content;
    if (this.payload === undefined || this.payload === null) return Buffer.alloc(0);
    if (Buffer.isBuffer(this.payload)) return this.payload;
    return Buffer.from(typeof this.payload === 'string' ? this.payload : JSON.stringify(this.payload));
  }

  /** Datos del cuerpo; si es un objeto plano también acepta parámetros allí (DreamFactory lo permite). */
  data<T = unknown>(): T { return this.payload as T; }

  /** InternalServiceRequest::toArray de DreamFactory: lo que reciben los scripts en event.request. */
  toArray(): Record<string, unknown> {
    const contentType = this.headers['content-type'] ?? (this.payload !== undefined ? 'application/json' : null);
    return {
      api_version: this.apiVersion,
      method: this.method,
      parameters: this.params,
      headers: this.headers,
      payload: this.payload ?? [],
      content: this.payload === undefined ? '' : typeof this.payload === 'string' ? this.payload : JSON.stringify(this.payload),
      content_type: contentType ? String(contentType).split(';')[0] : null,
      uri: this.uri,
      service: this.service,
      resource: this.resource,
    };
  }

  /** mergeFromArray: aplica los cambios que devuelve un script de pre_process. */
  mergeFromArray(data: Record<string, unknown>): void {
    if ('method' in data && data.method) this.method = String(data.method).toUpperCase();
    if ('parameters' in data) this.params = toStringMap(data.parameters);
    if ('headers' in data) this.headers = toStringMap(data.headers);
    if ('payload' in data) this.payload = Array.isArray(data.payload) && data.payload.length === 0 ? undefined : data.payload;
  }
}

function toStringMap(v: unknown): Record<string, string> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const out: Record<string, string> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    if (x === null || x === undefined) continue;
    out[k] = typeof x === 'boolean' ? (x ? 'true' : 'false') : typeof x === 'object' ? JSON.stringify(x) : String(x);
  }
  return out;
}

/** Respuesta interna (equivale a ServiceResponseInterface). */
export class ServiceResponse {
  constructor(
    public content: unknown,
    public status = 200,
    public contentType = 'application/json',
    public headers: Record<string, string> = {},
  ) {}

  /**
   * Respuesta de un servicio remoto con su propio tipo de contenido: se negocia contra Accept como en
   * ResponseFactory::sendResponse (XML y CSV se convierten; lo que no se puede convertir responde 400).
   */
  negotiate = false;

  /** ServiceResponse::toArray de DreamFactory (event.response en los scripts). */
  toArray(): Record<string, unknown> {
    return { status_code: this.status, content_type: this.contentType, content: this.content, format: null, headers: this.headers };
  }

  /** mergeFromArray: aplica los cambios que devuelve un script de post_process. */
  mergeFromArray(data: Record<string, unknown>): void {
    if ('status_code' in data && data.status_code != null) this.status = Number(data.status_code) || 200;
    if ('content' in data) {
      this.content = data.content;
      if (data.content_type) this.contentType = String(data.content_type);
      else if (typeof data.content !== 'string') this.contentType = 'application/json';
    }
    if (data.headers && typeof data.headers === 'object' && !Array.isArray(data.headers)) {
      this.headers = { ...this.headers, ...(data.headers as Record<string, string>) };
    }
  }
}

export function isResponse(v: unknown): v is ServiceResponse { return v instanceof ServiceResponse; }
