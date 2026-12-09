import {
  BadRequestException, BaseRestService, ForbiddenException, InternalServerErrorException, NotFoundException,
  RequestorTypes, ServiceRequest, VerbsMask, type HandlerContext, type Row, type ServiceInfo,
} from '@openfactory/core';
import type Mail from 'nodemailer/lib/mailer';
import type { SendFn } from './transports.ts';
import { applyDataToView, sanitizeAndValidateEmails, type Address } from './utils.ts';

export type TransportFactory = (cfg: Row, info: ServiceInfo) => Promise<SendFn> | SendFn;

interface Attachment { filename: string; content: Buffer }

/** BaseService de df-email: POST con los datos del correo, opcionalmente desde una plantilla. */
export class EmailService extends BaseRestService {
  constructor(info: ServiceInfo, private readConfig: (info: ServiceInfo, ctx: HandlerContext) => Promise<Row>, private transport: TransportFactory) {
    super(info);
  }

  /** Parámetros del servicio (email_parameters_config): {nombre: valor} de los activos. */
  private parameters(cfg: Row): Row {
    const out: Row = {};
    for (const p of (cfg.parameters as Row[] | undefined) ?? []) out[String(p.name)] = p.value ?? null;
    return out;
  }

  protected async handleGET(): Promise<unknown> { return false; }

  /** input() de Laravel: el cuerpo y luego la query. */
  private input(name: string): unknown {
    const p = this.request.payload;
    if (p && typeof p === 'object' && !Array.isArray(p) && name in (p as Row)) return (p as Row)[name];
    return this.request.params[name];
  }

  protected async handlePOST(): Promise<unknown> {
    let data = this.getPayload<Row>();
    if (!data || typeof data !== 'object' || Array.isArray(data) || !Object.keys(data).length) {
      data = { ...this.request.params };
    }
    const templateName = this.input('template');
    const templateId = this.input('template_id');
    let templateData: Row = {};
    if (templateName) {
      const t = await this.ctx.db('email_template').where('name', String(templateName)).first();
      if (!t) throw new NotFoundException(`Email Template '${templateName}' not found`);
      templateData = templateArray(t);
    } else if (templateId) {
      const t = await this.ctx.db('email_template').where('id', Number(templateId)).first();
      if (!t) throw new NotFoundException(`Email Template id '${templateId}' not found`);
      templateData = templateArray(t);
    }
    if (!Object.keys(templateData).length && !Object.keys(data).length) throw new BadRequestException('No valid data in request.');

    const defaults = templateData.defaults && typeof templateData.defaults === 'object' ? templateData.defaults as Row : {};
    data = { ...defaults, ...data };
    const cfg = await this.readConfig(this.info, this.ctx);
    data = { ...this.parameters(cfg), ...templateData, ...data };
    await this.sendEmail(this.ctx, data, (data.body_text as string) ?? null, (data.body_html as string) ?? null, true);
    // El Mailer de Laravel no devuelve un entero, así que DreamFactory siempre responde 1.
    return { count: 1 };
  }

  /** EmailServiceInterface::sendEmail: arma el mensaje y lo manda por el transporte del servicio. */
  async sendEmail(ctx: HandlerContext, data: Row, textView?: string | null, htmlView?: string | null, fromRequest = false): Promise<number> {
    const cfg = await this.readConfig(this.info, ctx);
    const send = await this.transport(cfg, this.info);
    const lookups = (v: string) => ctx.session.replaceLookups(v, true) as string;
    const view = (v: string | null | undefined) => (v === null || v === undefined ? undefined : applyDataToView(lookups(String(v)), data));

    let attachments = fromRequest ? await this.getAttachments(ctx, undefined) : [];
    if (!attachments.length && data.attachment !== undefined && data.attachment !== null && data.attachment !== '') {
      attachments = await this.getAttachments(ctx, data.attachment, false);
    }

    let fromEmail = data.from_email as unknown;
    let fromName = data.from_name as unknown;
    if (!fromEmail) {
      fromEmail = process.env.MAIL_FROM_ADDRESS || 'hello@example.com';
      if (!fromName) fromName = process.env.MAIL_FROM_NAME || 'Example';
    }
    const to = sanitizeAndValidateEmails(data.to);
    const cc = data.cc ? sanitizeAndValidateEmails(data.cc) : undefined;
    const bcc = data.bcc ? sanitizeAndValidateEmails(data.bcc) : undefined;
    const from = first(sanitizeAndValidateEmails(fromEmail));
    const reply = data.reply_to_email ? first(sanitizeAndValidateEmails(data.reply_to_email)) : undefined;

    const msg: Mail.Options = {
      to, cc, bcc,
      from: withName(from, fromName),
      replyTo: reply ? withName(reply, data.reply_to_name) : undefined,
      subject: data.subject ? applyDataToView(lookups(String(data.subject)), data) : undefined,
      html: view(htmlView),
      text: view(textView),
      attachments: attachments.map((a) => ({ filename: a.filename, content: a.content })),
    };
    try {
      await send(msg);
    } catch (e) {
      if (e instanceof Error && 'statusCode' in e) throw e;
      throw new InternalServerErrorException((e as Error).message);
    }
    return to.length + (cc?.length ?? 0) + (bcc?.length ?? 0);
  }

  /** getAttachments: archivos subidos, URLs y archivos de servicios de almacenamiento. */
  private async getAttachments(ctx: HandlerContext, path: unknown, useRequest = true): Promise<Attachment[]> {
    const out: Attachment[] = [];
    // Subidos en el formulario: campos "file" o "attachment".
    if (useRequest && this.request) {
      const files = this.request.getFiles('file') ?? this.request.getFiles('attachment') ?? [];
      for (const f of files) if (f.name) out.push({ filename: f.name, content: f.data });
    }
    const spec = useRequest && this.request ? (this.input('import_url') ?? this.input('attachment') ?? path) : path;
    if (spec && (typeof spec === 'string' || Array.isArray(spec))) {
      const list = typeof spec === 'string' ? spec.split(',') : spec;
      try {
        for (const f of list) {
          if (typeof f !== 'string') continue;
          const url = decodeURIComponent(ctx.session.replaceLookups(f, true) as string);
          const res = await fetch(url);
          if (!res.ok) throw new Error(`Failed to import file from url '${url}' (${res.status}).`);
          out.push({ filename: url.split('?')[0].split('/').pop() || 'attachment', content: Buffer.from(await res.arrayBuffer()) });
        }
      } catch (e) {
        throw new InternalServerErrorException(`Failed to import attachment file from url. ${(e as Error).message}`);
      }
    }
    if (spec && typeof spec === 'object') {
      const list = Array.isArray(spec) ? spec : 'service' in (spec as Row) ? [spec] : Object.values(spec as Row);
      try {
        for (const f of list) {
          if (!f || typeof f !== 'object') continue;
          const service = ctx.session.replaceLookups(String((f as Row).service ?? ''), true) as string;
          const p = ctx.session.replaceLookups(String((f as Row).path ?? (f as Row).file_path ?? ''), true) as string;
          if (!service || !p) throw new BadRequestException('No service name and file path provided in request.');
          if (!(ctx.session.getServicePermissions(service, p) & VerbsMask.GET)) {
            throw new ForbiddenException(`You do not have enough privileges to access file: ${p} in service ${service}`);
          }
          const svc = await ctx.platform.services.getService(service, ctx);
          const req = new ServiceRequest('GET', { include_properties: '1', content: '1', is_base64: '1' }, undefined, {}, RequestorTypes.API);
          const res = await svc.handle(req, p, ctx);
          if (res.status !== 200) throw new InternalServerErrorException(`Could to retrieve attachment file: ${p} from storage service: ${service}`);
          out.push({ filename: p.split('/').pop() || p, content: Buffer.from(String((res.content as Row)?.content ?? ''), 'base64') });
        }
      } catch (e) {
        throw new InternalServerErrorException(`Failed to get attachment file from storage service. ${(e as Error).message}`);
      }
    }
    return out;
  }
}

function first(a: Address[]): Address { return a[0]; }

function withName(a: Address, name: unknown): Address {
  if (typeof a === 'string' && name) return { name: String(name), address: a };
  return a;
}

/** EmailTemplate::toArray: to, cc, bcc y attachment pueden venir como JSON. */
export function templateArray(row: Row): Row {
  const out: Row = { ...row, id: Number(row.id) };
  for (const f of ['to', 'cc', 'bcc', 'attachment', 'defaults']) {
    const v = out[f];
    if (typeof v === 'string' && /^\s*[[{]/.test(v)) { try { out[f] = JSON.parse(v); } catch { /* texto */ } }
  }
  return out;
}
