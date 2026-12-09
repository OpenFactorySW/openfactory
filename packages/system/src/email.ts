import {
  InternalServerErrorException, ServiceUnavailableException, type HandlerContext, type Row,
} from '@openfactory/core';

/**
 * Lo que el sistema necesita de un servicio de email (EmailServiceInterface de df-core). Lo
 * implementan los servicios de @openfactory/email; aquí solo se usa por contrato para no depender
 * de ese paquete.
 */
export interface EmailSender {
  sendEmail(ctx: HandlerContext, data: Row, text?: string | null, html?: string | null): Promise<number>;
}

function isSender(v: unknown): v is EmailSender {
  return !!v && typeof (v as EmailSender).sendEmail === 'function';
}

/** ServiceManager::getServiceById para un servicio de email. */
export async function getEmailService(ctx: HandlerContext, id: unknown): Promise<EmailSender> {
  const name = await ctx.platform.services.getServiceNameById(Number(id));
  if (!name) throw new ServiceUnavailableException('Bad email service identifier.');
  const svc = await ctx.platform.services.getService(name, ctx);
  if (!isSender(svc)) throw new ServiceUnavailableException('Bad email service identifier.');
  return svc;
}

/** Configuración de correo del servicio system (system_config) o user (user_config). */
export async function emailSettings(ctx: HandlerContext, service: 'system' | 'user'): Promise<Row> {
  const id = await ctx.platform.services.getServiceIdByName(service);
  if (!id) return {};
  return ((await ctx.db(service === 'system' ? 'system_config' : 'user_config').where('service_id', id).first()) as Row | undefined) ?? {};
}

/** EmailTemplate::toArray. */
export async function getEmailTemplate(ctx: HandlerContext, id: unknown): Promise<Row | undefined> {
  if (id === null || id === undefined || id === '') return undefined;
  const row = (await ctx.db('email_template').where('id', Number(id)).first()) as Row | undefined;
  if (!row) return undefined;
  const out: Row = { ...row, id: Number(row.id) };
  for (const f of ['to', 'cc', 'bcc', 'attachment']) {
    const v = out[f];
    if (typeof v === 'string' && /^\s*[[{]/.test(v)) { try { out[f] = JSON.parse(v); } catch { /* texto */ } }
  }
  return out;
}

/** strip_tags + preg_replace('/ +/', ' '): texto plano a partir del HTML de una plantilla. */
export function textFromHtml(html: unknown): string {
  return String(html ?? '').replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]*>/g, '').replace(/ +/g, ' ');
}

/** Registrar::generateConfirmationCode de df-core. */
export function generateConfirmationCode(length = Number(process.env.DF_CONFIRM_CODE_LENGTH || 32)): string {
  const len = length < 5 ? 5 : length > 32 ? 32 : length;
  const range = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let code = '';
  for (let i = 0; i < len; i++) code += range[Math.floor(Math.random() * range.length)];
  return code;
}

/** url() de Laravel: ruta absoluta con el host de la petición actual. */
export function absoluteUrl(ctx: HandlerContext, path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const origin = ctx.baseUrl ? new URL(ctx.baseUrl).origin : (process.env.APP_URL || 'http://localhost');
  return origin.replace(/\/+$/, '') + '/' + path.replace(/^\/+/, '');
}

export const CONFIRM_URLS = {
  reset: () => process.env.DF_CONFIRM_RESET_URL || '/dreamfactory/dist/#/reset-password',
  invite: () => process.env.DF_CONFIRM_INVITE_URL || '/dreamfactory/dist/#/user-invite',
  register: () => process.env.DF_CONFIRM_REGISTER_URL || '/dreamfactory/dist/#/register-confirm',
};

export function appName(): string { return process.env.APP_NAME || 'DreamFactory'; }

/**
 * Correo de confirmación con plantilla (BaseUserResource::sendInvite y Registrar::sendConfirmation):
 * genera el código, lo guarda en el usuario y manda la plantilla con los datos del usuario.
 * Devuelve el código. Los errores se informan con el prefijo de quien llama.
 */
export async function sendConfirmationEmail(
  ctx: HandlerContext, user: Row, emailServiceId: unknown, templateId: unknown,
  opts: { kind: 'invite' | 'register'; defaultHeader: string; missingService: string },
): Promise<string> {
  if (!emailServiceId) throw new InternalServerErrorException(opts.missingService);
  if (!templateId) throw new InternalServerErrorException('No default email template for user invite.');
  const service = await getEmailService(ctx, emailServiceId);
  const template = await getEmailTemplate(ctx, templateId);
  if (!template) throw new InternalServerErrorException('No data found in default email template for user invite.');

  const code = generateConfirmationCode();
  await ctx.db('user').where('id', Number(user.id)).update({ confirm_code: code });
  const email = String(user.email ?? '');
  let link = `${absoluteUrl(ctx, CONFIRM_URLS[opts.kind]())}?code=${code}&email=${email}&username=${user.username ?? ''}`;
  if (opts.kind === 'invite') link += `&admin=${toPhpBool(user.is_sys_admin)}`;
  const data: Row = {
    ...template,
    to: email, confirm_code: code, link,
    first_name: user.first_name ?? null, last_name: user.last_name ?? null, name: user.name ?? null,
    ...(opts.kind === 'invite' ? { display_name: user.name ?? null } : {}),
    email, phone: user.phone ?? null,
    content_header: template.subject ?? opts.defaultHeader,
    app_name: appName(), instance_name: appName(),
  };
  const bodyText = template.body_text ? String(template.body_text) : textFromHtml(template.body_html);
  await service.sendEmail(ctx, data, bodyText, (template.body_html as string | null) ?? null);
  return code;
}

/** Así imprime PHP un booleano dentro de un texto: "1" o "". */
function toPhpBool(v: unknown): string {
  return v === true || v === 1 || v === '1' || v === 't' || v === 'true' ? '1' : '';
}
