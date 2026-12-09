import type { ServiceRequest, ServiceResponse } from './request.ts';
import type { SessionContext } from './session.ts';
import type { HandlerContext } from './service.ts';

/**
 * Bus de eventos de la API, con los mismos nombres que DreamFactory:
 *   {servicio}.{ruta.con.puntos}.{verbo}.pre_process
 *   {servicio}.{ruta.con.puntos}.{verbo}.post_process
 *   {servicio}.{ruta.con.puntos}.{verbo}        (evento final, no bloqueante)
 * Los listeners pueden cambiar request o response, o lanzar una excepción para cortar la petición.
 */
export interface ApiEvent {
  name: string;
  resource: string;
  request: ServiceRequest;
  response?: ServiceResponse;
  session: SessionContext;
  /** Contexto de la petición (plataforma, BD, URL base). */
  ctx?: HandlerContext;
  /** Evento final (sin sufijo), que se dispara después de responder. */
  final?: boolean;
}

export type EventListener = (event: ApiEvent) => void | Promise<void>;

export class EventBus {
  private listeners: { pattern: RegExp | string; fn: EventListener }[] = [];

  /** Suscribe por nombre exacto o por expresión regular. */
  on(pattern: RegExp | string, fn: EventListener): () => void {
    const entry = { pattern, fn };
    this.listeners.push(entry);
    return () => { this.listeners = this.listeners.filter((l) => l !== entry); };
  }

  async emit(event: ApiEvent): Promise<void> {
    for (const l of this.listeners) {
      const match = typeof l.pattern === 'string' ? l.pattern === event.name : l.pattern.test(event.name);
      if (match) await l.fn(event);
    }
  }

  /** Nombres registrados en el bus (útil para system/event). */
  hasListeners(): boolean { return this.listeners.length > 0; }
}

export function eventName(service: string, path: string, verb: string, suffix?: 'pre_process' | 'post_process'): string {
  const p = path ? '.' + path.replace(/^\/+|\/+$/g, '').replace(/\//g, '.') : '';
  const base = `${service}${p}.${verb}`.toLowerCase();
  return suffix ? `${base}.${suffix}` : base;
}
