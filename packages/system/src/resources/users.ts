import {
  BadRequestException, InternalServerErrorException, NotFoundException, ServiceResponse, type Row,
} from '@openfactory/core';
import { emailSettings, sendConfirmationEmail } from '../email.ts';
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
  /** De qué servicio salen el email y la plantilla de invitación: system para admins, user para usuarios. */
  protected abstract inviteFrom: 'system' | 'user';

  protected async processRequest(): Promise<unknown> {
    const result = await super.processRequest();
    if (['POST', 'PUT', 'PATCH'].includes(this.action) && this.request.paramBool('send_invite')) {
      return this.handleInvitation(result, this.action === 'POST');
    }
    return result;
  }

  /** BaseUserResource::handleInvitation de df-system. */
  private async handleInvitation(result: unknown, deleteOnError: boolean): Promise<unknown> {
    const response = result instanceof ServiceResponse ? result : new ServiceResponse(result);
    if (response.status >= 300) return response;
    let records = response.content as Row | Row[];
    if (!records || typeof records !== 'object') return response;
    let wrapped = false;
    if (!Array.isArray(records) && 'resource' in records) { wrapped = true; records = records.resource as Row[]; }
    if (Array.isArray(records)) {
      let passed = true;
      for (const rec of records) {
        try {
          const code = await this.sendInvite(rec?.id, deleteOnError);
          if ('confirm_code' in rec) rec.confirm_code = code;
          if ('confirmed' in rec) rec.confirmed = false;
        } catch (e) {
          if (records.length === 1) throw e;
          passed = false;
          console.error(`Error processing invitation for user id ${rec?.id}: ${(e as Error).message}`);
        }
      }
      if (!passed) throw new InternalServerErrorException('Not all users were created successfully. Check log for more details.');
    } else {
      if (!records.id) throw new InternalServerErrorException('Invalid user id in response.');
      const code = await this.sendInvite(records.id, deleteOnError);
      if ('confirm_code' in records) records.confirm_code = code;
      if ('confirmed' in records) records.confirmed = false;
    }
    response.content = wrapped ? { resource: records } : records;
    return response;
  }

  /** BaseUserResource::sendInvite: manda la invitación y devuelve el código de confirmación. */
  private async sendInvite(userId: unknown, deleteOnError: boolean): Promise<string> {
    const user = (await this.ctx.db('user').where('id', Number(userId)).first()) as Row | undefined;
    if (!user || toBoolish(user.is_sys_admin) !== (this.inviteFrom === 'system')) throw new NotFoundException(`User not found with id ${userId}.`);
    if (String(user.confirm_code ?? '').toLowerCase() === 'y') {
      throw new BadRequestException('User with this identifier has already confirmed this account.');
    }
    try {
      const cfg = await emailSettings(this.ctx, this.inviteFrom);
      return await sendConfirmationEmail(this.ctx, user, cfg.invite_email_service_id, cfg.invite_email_template_id, {
        kind: 'invite', defaultHeader: 'You are invited to try DreamFactory.',
        missingService: 'No email service configured for user invite.',
      });
    } catch (e) {
      if (deleteOnError) await this.ctx.db('user').where('id', Number(user.id)).delete().catch(() => undefined);
      const err = e as { message?: string; code?: number };
      throw new InternalServerErrorException(`Error processing user invite. ${err.message ?? ''}`);
    }
  }

  protected prepareRecords(records: Row[]): Row[] {
    return this.action === 'POST' ? removeEmpty(records) : records;
  }
}

/** system/admin: usuarios administradores. */
export class AdminResource extends BaseUserResource { readonly model = adminModel; protected inviteFrom = 'system' as const; }

/** system/user: usuarios que no son administradores. */
export class UserResource extends BaseUserResource { readonly model = userModelNonAdmin; protected inviteFrom = 'user' as const; }

function toBoolish(v: unknown): boolean { return v === true || v === 1 || v === '1' || v === 't' || v === 'true'; }
