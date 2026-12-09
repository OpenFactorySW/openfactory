import { ApiOptions, BadRequestException, NotFoundException, type Row } from '@openfactory/core';
import type { Routine } from '../types.ts';
import { SqlResource, dfEventTargets } from './table.ts';

/** Parámetros que no se pasan a la rutina. */
const RESERVED = new Set(['api_key', 'session_token', 'wrapper', 'returns', 'schema', 'refresh', 'as_list', 'fields', 'method']);

/**
 * _proc y _func: procedimientos almacenados y funciones (StoredProcedure / StoredFunction).
 * GET lista; GET o POST sobre un nombre lo ejecuta con parámetros del query o del cuerpo.
 */
abstract class RoutineResource extends SqlResource {
  protected abstract readonly kind: 'procedure' | 'function';

  protected eventTargets(): { name: string; resource: string }[] {
    const k = this.kind === 'procedure' ? ['_proc', '{procedure_name}'] : ['_func', '{function_name}'];
    return dfEventTargets(`${this.service.info.name}.${k[0]}`, this.resourceParts, k[1], null);
  }

  private async routines(): Promise<Routine[]> {
    const conn = await this.conn();
    if (!conn.driver.listRoutines) return [];
    return conn.driver.listRoutines(conn.db, conn.schemaName, this.kind);
  }

  private args(routine: Routine): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    const body = (this.request.payload ?? {}) as Row;
    const p = body.params;
    if (Array.isArray(p)) {
      // [{name, value}] o valores en orden.
      p.forEach((x, i) => {
        if (x && typeof x === 'object' && 'name' in (x as Row)) out[String((x as Row).name)] = (x as Row).value;
        else if (routine.params[i]) out[routine.params[i].name] = x;
      });
    } else if (p && typeof p === 'object') Object.assign(out, p);
    for (const prm of routine.params) {
      if (prm.name in out) continue;
      const q = this.request.param(prm.name);
      if (q !== undefined && !RESERVED.has(prm.name)) out[prm.name] = q;
      else if (prm.name in body && prm.name !== 'params') out[prm.name] = body[prm.name];
    }
    return out;
  }

  protected async handleGET(): Promise<unknown> {
    if (!this.resource) {
      const list = await this.routines();
      if (this.request.paramBool(ApiOptions.AS_LIST)) return { resource: list.map((r) => r.name) };
      return { resource: list.map((r) => ({ name: r.name })) };
    }
    return this.call();
  }

  protected async handlePOST(): Promise<unknown> {
    if (!this.resource) return false;
    return this.call();
  }

  private async call(): Promise<unknown> {
    const conn = await this.conn();
    const list = await this.routines();
    const name = this.resource;
    const routine = list.find((r) => r.name === name) ?? list.find((r) => r.name.toLowerCase() === name.toLowerCase());
    const label = this.kind === 'procedure' ? 'Procedure' : 'Function';
    if (!routine) throw new NotFoundException(`${label} '${name}' does not exist in the database.`);
    if (!conn.driver.callRoutine) throw new BadRequestException(`${label}s are not supported by this database.`);
    const raw = await conn.driver.callRoutine(conn.db, conn.schemaName, this.kind, routine, this.args(routine));
    let result: unknown = raw;
    if (this.kind === 'procedure' && raw && typeof raw === 'object' && 'sets' in (raw as Row)) {
      const { sets, out } = raw as { sets: Row[][]; out: Row };
      const data: unknown = sets.length === 0 ? [] : sets.length === 1 ? sets[0] : sets;
      result = out && Object.keys(out).length ? (sets.length ? { ...out, [this.request.param('wrapper') ?? 'resource']: data } : out) : data;
      if (!(out && Object.keys(out).length) && this.request.param('wrapper')) result = { [this.request.param('wrapper')!]: data };
    } else if (this.request.param('wrapper')) result = { [this.request.param('wrapper')!]: raw };
    return result;
  }
}

export class ProcResource extends RoutineResource { protected readonly kind = 'procedure' as const; }
export class FuncResource extends RoutineResource { protected readonly kind = 'function' as const; }
