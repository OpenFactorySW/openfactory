import { BadRequestException } from '@openfactory/core';

/** Dirección para nodemailer: texto simple o { name, address }. */
export type Address = string | { name: string; address: string };

const EMAIL_RE = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

/** FILTER_SANITIZE_EMAIL de PHP: quita lo que no puede ir en una dirección. */
function sanitize(v: unknown): string {
  return String(v ?? '').replace(/[^A-Za-z0-9!#$%&'*+\-=?^_`{|}~@.[\]]/g, '');
}

function validate(v: unknown): string {
  const email = sanitize(v);
  if (!EMAIL_RE.test(email) || email.length > 254) throw new BadRequestException(`Invalid email - '${email}'.`);
  return email;
}

function pair(info: Record<string, unknown>): Address {
  const raw = sanitize(info.email);
  if (!EMAIL_RE.test(raw)) throw new BadRequestException(`Invalid email - '${raw}'.`);
  if (!raw) throw new BadRequestException('Email can not be empty.');
  const name = info.name;
  return name ? { name: String(name), address: raw } : raw;
}

/**
 * EmailUtilities::sanitizeAndValidateEmails de df-email: acepta "a@b.c", {email, name} o una lista
 * de cualquiera de ellos, y falla con "Invalid email - 'x'." si alguna no es válida.
 */
export function sanitizeAndValidateEmails(emails: unknown): Address[] {
  if (Array.isArray(emails)) {
    return emails.map((e) => (e && typeof e === 'object' ? pair(e as Record<string, unknown>) : validate(e)));
  }
  if (emails && typeof emails === 'object') {
    const o = emails as Record<string, unknown>;
    // Un objeto con claves numéricas ("0", "1") viene de un arreglo PHP serializado.
    if ('0' in o) return sanitizeAndValidateEmails(Object.values(o));
    return [pair(o)];
  }
  return [validate(emails)];
}

/** EmailUtilities::applyDataToView: reemplaza {campo} por los valores de texto de los datos. */
export function applyDataToView(view: string, data: Record<string, unknown>): string {
  let out = view;
  for (const [name, value] of Object.entries(data ?? {})) {
    if (typeof value === 'string') out = out.split(`{${name}}`).join(value);
  }
  return out;
}
