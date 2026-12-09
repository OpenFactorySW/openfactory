import { InternalServerErrorException, type Row } from '@openfactory/core';
import type { Transporter } from 'nodemailer';
import type Mail from 'nodemailer/lib/mailer';

/** Envía un mensaje ya armado. Devuelve cuántos destinatarios lo recibieron. */
export type SendFn = (msg: Mail.Options) => Promise<void>;

function recipients(msg: Mail.Options): string[] {
  const out: string[] = [];
  for (const list of [msg.to, msg.cc, msg.bcc]) {
    for (const a of ([] as unknown[]).concat(list ?? [])) {
      if (typeof a === 'string') out.push(a);
      else if (a && typeof a === 'object' && 'address' in a) out.push(String((a as { address: string }).address));
    }
  }
  return out;
}

/** El mensaje MIME completo (Swift_Message::toString). */
async function mime(msg: Mail.Options, keepBcc = false): Promise<Buffer> {
  const { default: MailComposer } = await import('nodemailer/lib/mail-composer');
  const node = new MailComposer({ ...msg }).compile();
  if (keepBcc) node.keepBcc = true;
  return node.build();
}

async function nodemailerSend(make: () => Promise<Transporter>): Promise<SendFn> {
  const t = await make();
  return async (msg) => { try { await t.sendMail(msg); } finally { t.close(); } };
}

/** Smtp::getTransport. encryption: tls (STARTTLS) o ssl (TLS directo). */
export function smtpTransport(host: unknown, port: unknown, encryption: unknown, username: unknown, password: unknown): Promise<SendFn> {
  if (!host) throw new InternalServerErrorException('Missing SMTP host. Check service configuration.');
  if (!port) throw new InternalServerErrorException('Missing SMTP port. Check service configuration.');
  const enc = String(encryption ?? '').toLowerCase();
  return nodemailerSend(async () => {
    const { createTransport } = await import('nodemailer');
    return createTransport({
      host: String(host), port: Number(port),
      secure: enc === 'ssl',
      requireTLS: enc === 'tls',
      ignoreTLS: !enc,
      auth: username && password ? { user: String(username), pass: String(password) } : undefined,
    });
  });
}

/**
 * Local::getTransport: sendmail con el comando configurado (SENDMAIL_DEFAULT_COMMAND o
 * /usr/sbin/sendmail -bs). Como en Laravel, si mail.driver es smtp y no hay comando se usan
 * los MAIL_* del entorno.
 */
export function localTransport(command: unknown): Promise<SendFn> {
  let cmd = String(command ?? '').trim();
  if (!cmd && (process.env.MAIL_DRIVER || 'sendmail') === 'smtp') {
    return smtpTransport(process.env.MAIL_HOST || 'smtp.mailgun.org', process.env.MAIL_PORT || 587,
      process.env.MAIL_ENCRYPTION ?? 'tls', process.env.MAIL_USERNAME, process.env.MAIL_PASSWORD);
  }
  if (!cmd) cmd = process.env.SENDMAIL_DEFAULT_COMMAND || '/usr/sbin/sendmail -bs';
  const [path, ...rest] = cmd.split(/\s+/);
  // "-bs" habla SMTP por la entrada estándar; nodemailer usa el modo "-i -t" de sendmail.
  const args = rest.filter((a) => a !== '-bs');
  const send = nodemailerSend(async () => {
    const { createTransport } = await import('nodemailer');
    return createTransport({ sendmail: true, newline: 'unix', path, args: args.length ? [...args, '-i', '-t'] : undefined });
  });
  // Sin sendmail instalado, Swift Mailer falla así al no recibir el saludo SMTP del proceso.
  return send.then((fn) => async (msg) => {
    try { await fn(msg); } catch (e) {
      if ((e as { code?: string }).code === 'ENOENT') throw new InternalServerErrorException('Expected response code 220 but got an empty response');
      throw e;
    }
  });
}

async function post(url: string, init: RequestInit, what: string): Promise<void> {
  const res = await fetch(url, init);
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new InternalServerErrorException(`${what} request failed (${res.status}): ${body.slice(0, 500)}`);
  }
}

/** MailgunTransport de Laravel: POST del MIME a /v3/{dominio}/messages.mime. */
export function mailgunTransport(domain: unknown, key: unknown): SendFn {
  if (!domain || !key) throw new InternalServerErrorException('Missing one or more configuration for MailGun service.');
  const endpoint = process.env.MAILGUN_ENDPOINT || 'api.mailgun.net';
  return async (msg) => {
    const form = new FormData();
    form.append('to', recipients(msg).join(','));
    form.append('message', new Blob([await mime({ ...msg, bcc: undefined })]), 'message.mime');
    await post(`https://${endpoint}/v3/${domain}/messages.mime`, {
      method: 'POST', body: form,
      headers: { Authorization: 'Basic ' + Buffer.from(`api:${key}`).toString('base64') },
    }, 'Mailgun');
  };
}

/** MandrillTransport de Laravel: messages/send-raw.json. */
export function mandrillTransport(key: unknown): SendFn {
  if (!key) throw new InternalServerErrorException('Missing one or more configuration for Mandrill service.');
  return async (msg) => {
    const form = new URLSearchParams();
    form.append('key', String(key));
    recipients(msg).forEach((r, i) => form.append(`to[${i}]`, r));
    form.append('raw_message', (await mime(msg)).toString());
    form.append('async', '1');
    await post('https://mandrillapp.com/api/1.0/messages/send-raw.json', { method: 'POST', body: form }, 'Mandrill');
  };
}

/** SparkPostTransport de Laravel: transmissions con email_rfc822. */
export function sparkpostTransport(key: unknown): SendFn {
  if (!key) throw new InternalServerErrorException('Missing one or more configuration for SparkPost service.');
  return async (msg) => {
    const list: Row[] = [];
    for (const [field, l] of [['to', msg.to], ['cc', msg.cc], ['bcc', msg.bcc]] as const) {
      void field;
      for (const a of ([] as unknown[]).concat(l ?? [])) {
        if (typeof a === 'string') list.push({ address: { name: null, email: a } });
        else if (a && typeof a === 'object') list.push({ address: { name: (a as Row).name ?? null, email: (a as Row).address } });
      }
    }
    await post('https://api.sparkpost.com/api/v1/transmissions', {
      method: 'POST',
      headers: { Authorization: String(key), 'Content-Type': 'application/json' },
      body: JSON.stringify({ recipients: list, content: { email_rfc822: (await mime({ ...msg, bcc: undefined })).toString() } }),
    }, 'SparkPost');
  };
}

/** SesTransport de Laravel: SendRawEmail. */
export function sesTransport(cfg: Row): SendFn {
  return async (msg) => {
    const { SESClient, SendRawEmailCommand } = await import('@aws-sdk/client-ses');
    const client = new SESClient({
      region: String(cfg.region || 'us-east-1'),
      ...(cfg.key && cfg.secret ? { credentials: { accessKeyId: String(cfg.key), secretAccessKey: String(cfg.secret) } } : {}),
      ...(process.env.AWS_ENDPOINT_URL_SES ? { endpoint: process.env.AWS_ENDPOINT_URL_SES } : {}),
    });
    try {
      await client.send(new SendRawEmailCommand({ RawMessage: { Data: await mime(msg, true) } }));
    } finally { client.destroy(); }
  };
}
