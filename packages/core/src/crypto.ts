import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Cifrado de campos sensibles (lookups privados, contraseñas en configs) con APP_KEY.
 * Usa el mismo formato que Laravel 5.5 (AES-256-CBC, payload JSON {iv,value,mac} en base64),
 * así más adelante se puede importar una instalación PHP sin re-cifrar.
 */
function key(appKey: string): Buffer {
  if (!appKey) throw new Error('APP_KEY no está configurada. Genérala con: pnpm cli key:generate');
  return appKey.startsWith('base64:') ? Buffer.from(appKey.slice(7), 'base64') : Buffer.from(appKey, 'utf8');
}

export function generateAppKey(): string {
  return 'base64:' + randomBytes(32).toString('base64');
}

export function encrypt(value: string, appKey: string): string {
  const k = key(appKey);
  const iv = randomBytes(16);
  const cipher = createCipheriv('aes-256-cbc', k, iv);
  // Laravel serializa el valor con serialize() de PHP: s:<len>:"<valor>";
  const plain = `s:${Buffer.byteLength(value)}:"${value}";`;
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]).toString('base64');
  const ivB64 = iv.toString('base64');
  const mac = createHmac('sha256', k).update(ivB64 + enc).digest('hex');
  return Buffer.from(JSON.stringify({ iv: ivB64, value: enc, mac })).toString('base64');
}

export function decrypt(payload: string, appKey: string): string {
  const k = key(appKey);
  const p = JSON.parse(Buffer.from(payload, 'base64').toString('utf8')) as { iv: string; value: string; mac: string };
  const mac = createHmac('sha256', k).update(p.iv + p.value).digest();
  if (!timingSafeEqual(mac, Buffer.from(p.mac, 'hex'))) throw new Error('The MAC is invalid.');
  const decipher = createDecipheriv('aes-256-cbc', k, Buffer.from(p.iv, 'base64'));
  const plain = Buffer.concat([decipher.update(Buffer.from(p.value, 'base64')), decipher.final()]).toString('utf8');
  const m = /^s:\d+:"([\s\S]*)";$/.exec(plain);
  return m ? m[1] : plain;
}
