import { NotFoundException, ForbiddenException } from './errors.ts';
import type { HandlerContext, RestService, ServiceInfo, ServiceTypeDef } from './service.ts';
import type { Platform } from './platform.ts';
import { toBool } from './model.ts';
import { clusterPublish, clusterSubscribe } from './cluster.ts';

/** Catálogo de tipos de servicio e instancias, como ServiceManager de df-core. */
export class ServiceManager {
  private types = new Map<string, ServiceTypeDef>();
  private instances = new Map<string, RestService>();
  private purgeListeners: ((name?: string) => void)[] = [];

  /** Avisa cuando un servicio cambia o se borra (para cerrar conexiones, limpiar cachés...). */
  onPurge(cb: (name?: string) => void): void { this.purgeListeners.push(cb); }

  constructor(private platform: Platform) {
    // Otro proceso del cluster editó o borró un servicio.
    clusterSubscribe('service-purge', (name) => this.purgeLocal(typeof name === 'string' ? name : undefined));
  }

  addType(type: ServiceTypeDef): void { this.types.set(type.name, type); }
  getServiceType(name: string): ServiceTypeDef | undefined { return this.types.get(name); }
  getServiceTypes(group?: string): ServiceTypeDef[] {
    const all = [...this.types.values()].sort((a, b) => a.name.localeCompare(b.name));
    return group ? all.filter((t) => t.group.toLowerCase() === group.toLowerCase()) : all;
  }

  async listServices(onlyActive = false): Promise<{ id: number; name: string; label: string; description: string | null; type: string; is_active: boolean }[]> {
    const qb = this.platform.db('service').select('id', 'name', 'label', 'description', 'type', 'is_active');
    if (onlyActive) qb.where('is_active', 1);
    const rows = await qb;
    return rows.map((r: Record<string, unknown>) => ({ ...r, is_active: toBool(r.is_active) })) as never;
  }

  async getServiceTypeByName(name: string): Promise<string | undefined> {
    const row = await this.platform.db('service').select('type').where('name', name).first();
    return row?.type as string | undefined;
  }

  async getServiceNameById(id: number): Promise<string | undefined> {
    const row = await this.platform.db('service').select('name').where('id', id).first();
    return row?.name as string | undefined;
  }

  async getServiceIdByName(name: string): Promise<number | undefined> {
    const row = await this.platform.db('service').select('id').where('name', name).first();
    return row?.id as number | undefined;
  }

  /** Devuelve la instancia del servicio por nombre, creándola desde la BD si hace falta. */
  async getService(name: string, ctx: HandlerContext): Promise<RestService> {
    const key = name.toLowerCase();
    const cached = this.instances.get(key);
    if (cached) return cached;
    const row = await this.platform.db('service').where('name', key).first();
    if (!row) throw new NotFoundException(`Could not find a service for ${name}`);
    const type = this.types.get(row.type);
    if (!type) throw new NotFoundException(`Could not find a service type for ${row.type}`);
    if (!toBool(row.is_active)) throw new ForbiddenException(`Service '${name}' is not active.`);
    const config = type.config ? await type.config.load(row.id, ctx) : {};
    const info: ServiceInfo = {
      id: row.id, name: row.name, label: row.label, description: row.description, is_active: true, type: row.type,
      mutable: toBool(row.mutable), deletable: toBool(row.deletable), config,
    };
    // Las instancias se crean por petición: los servicios guardan estado de la petición en curso.
    return type.factory(info);
  }

  /** Olvida cualquier instancia o dato en caché del servicio (al editarlo o borrarlo). */
  purge(name?: string): void {
    this.purgeLocal(name);
    clusterPublish('service-purge', name ?? null);
  }

  private purgeLocal(name?: string): void {
    if (name) this.instances.delete(name.toLowerCase());
    else this.instances.clear();
    for (const cb of this.purgeListeners) { try { cb(name?.toLowerCase()); } catch { /* sin efecto */ } }
  }
}
