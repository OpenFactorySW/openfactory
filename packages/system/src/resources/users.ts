import type { Row } from '@openfactory/core';
import { SystemResource } from '../resource.ts';
import { adminModel, userModelNonAdmin } from '../models.ts';

/**
 * BaseUserResource::removeEmptyAttributes: al crear se descartan los valores vacíos
 * y las cadenas "true"/"false"/"null" se convierten a su valor.
 */
function removeEmpty(records: Row[]): Row[] {
  return records.map((rec) => {
    const out: Row = {};
    for (const [k, v] of Object.entries(rec ?? {})) {
      if (v === null || v === undefined || v === '' || v === false || v === 0 || v === '0' || (Array.isArray(v) && !v.length)) continue;
      if (typeof v === 'string') {
        const l = v.toLowerCase();
        out[k] = l === 'true' ? true : l === 'false' ? false : l === 'null' ? null : v;
      } else out[k] = v;
    }
    return out;
  });
}

abstract class BaseUserResource extends SystemResource {
  protected async handlePOST(): Promise<unknown> {
    if (this.request.paramBool('send_invite')) {
      // Las invitaciones por correo llegan con el servicio de email (fase 3).
    }
    return super.handlePOST();
  }

  protected prepareRecords(records: Row[]): Row[] {
    return this.action === 'POST' ? removeEmpty(records) : records;
  }
}

/** system/admin: usuarios administradores. */
export class AdminResource extends BaseUserResource { readonly model = adminModel; }

/** system/user: usuarios que no son administradores. */
export class UserResource extends BaseUserResource { readonly model = userModelNonAdmin; }
