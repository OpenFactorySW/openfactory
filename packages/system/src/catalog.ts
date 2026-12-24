import { readFileSync } from 'node:fs';
import { NotImplementedException, type RestService, type ServiceInfo, type ServiceTypeDef } from '@openfactory/core';

/**
 * Catálogo de tipos de servicio de DreamFactory 2.14 (nombre, grupo, descripción y config_schema),
 * tomado de la respuesta de GET system/service_type de la instancia de referencia.
 * Sirve para listar los tipos y para responder 501 en los que aún no se implementan.
 */
export interface CatalogEntry {
  name: string;
  label: string;
  description: string;
  group: string;
  singleton: boolean;
  dependencies_required: unknown;
  subscription_required: unknown;
  service_definition_editable: boolean;
  config_schema: unknown[] | null;
}

let cache: CatalogEntry[] | null = null;
export function catalog(): CatalogEntry[] {
  if (!cache) {
    const read = (f: string) => JSON.parse(readFileSync(new URL(`./catalog/${f}`, import.meta.url), 'utf8')) as CatalogEntry[];
    // service_types_extra.json: motores que la instancia de referencia no tenía instalados (escritos para OpenFactory).
    // Si un tipo está en los dos, gana el de OpenFactory (p. ej. aws_sns, implementado con más opciones).
    const extra = read('service_types_extra.json');
    const own = new Set(extra.map((e) => e.name));
    cache = [...read('service_types.json').filter((e) => !own.has(e.name)), ...extra].sort((a, b) => a.name.localeCompare(b.name));
  }
  return cache;
}

export function catalogEntry(name: string): CatalogEntry | undefined {
  return catalog().find((t) => t.name === name);
}

/** Tipo registrado solo para el catálogo: existe en la API pero aún no tiene implementación. */
export function pendingType(e: CatalogEntry): ServiceTypeDef {
  return {
    name: e.name, label: e.label, description: e.description, group: e.group, singleton: e.singleton,
    dependenciesRequired: e.dependencies_required, subscriptionRequired: e.subscription_required,
    serviceDefinitionEditable: e.service_definition_editable,
    factory(info: ServiceInfo): RestService {
      return {
        info,
        async handle() {
          throw new NotImplementedException(`Service type '${e.name}' is not available yet in OpenFactory.`);
        },
      };
    },
  };
}
