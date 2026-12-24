import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ServiceRequest } from '@openfactory/core';
import { decodeValue, encodeValue, verifySignature } from '../src/index.ts';

const hex = (secret: string, data: string) => createHmac('sha256', secret).update(data).digest('hex');

function req(body: string, headers: Record<string, string>, params: Record<string, string> = {}, form = false): ServiceRequest {
  const r = new ServiceRequest('POST', params, form ? Object.fromEntries(new URLSearchParams(body)) : JSON.parse(body || '{}'), headers);
  if (form) r.formBody = Buffer.from(body); else r.content = Buffer.from(body);
  return r;
}

describe('webhooks: firmas', () => {
  const body = '{"action":"opened","n":1}';

  it('GitHub (X-Hub-Signature-256)', () => {
    const cfg = { secret: 's3cret' };
    expect(() => verifySignature('github', cfg, req(body, { 'x-hub-signature-256': `sha256=${hex('s3cret', body)}` }))).not.toThrow();
    expect(() => verifySignature('github', cfg, req(body, { 'x-hub-signature-256': `sha256=${hex('otro', body)}` }))).toThrow(/Invalid webhook signature/);
    // La firma es sobre los bytes originales: el mismo JSON con otros espacios no pasa.
    expect(() => verifySignature('github', cfg, req('{"action": "opened","n":1}', { 'x-hub-signature-256': `sha256=${hex('s3cret', body)}` }))).toThrow();
  });

  it('Stripe (Stripe-Signature con tiempo)', () => {
    const t = Math.floor(Date.now() / 1000);
    const cfg = { secret: 'whsec_x', tolerance: 300 };
    expect(() => verifySignature('stripe', cfg, req(body, { 'stripe-signature': `t=${t},v1=${hex('whsec_x', `${t}.${body}`)}` }))).not.toThrow();
    const old = t - 1000;
    expect(() => verifySignature('stripe', cfg, req(body, { 'stripe-signature': `t=${old},v1=${hex('whsec_x', `${old}.${body}`)}` }))).toThrow(/too old/);
  });

  it('Slack (formulario)', () => {
    const t = String(Math.floor(Date.now() / 1000));
    const form = 'token=a&text=hola+mundo';
    const r = req(form, { 'x-slack-request-timestamp': t, 'x-slack-signature': `v0=${hex('slk', `v0:${t}:${form}`)}` }, {}, true);
    expect(() => verifySignature('slack', { secret: 'slk' }, r)).not.toThrow();
  });

  it('HMAC genérico en hex o base64, y token', () => {
    const b64 = createHmac('sha256', 'k').update(body).digest('base64');
    expect(() => verifySignature('hmac_sha256', { secret: 'k' }, req(body, { 'x-signature-256': hex('k', body) }))).not.toThrow();
    expect(() => verifySignature('hmac_sha256', { secret: 'k', signature_header: 'X-Shopify-Hmac-Sha256' }, req(body, { 'x-shopify-hmac-sha256': b64 }))).not.toThrow();
    expect(() => verifySignature('hmac_sha256', { secret: 'k' }, req(body, {}))).toThrow(/Missing/);
    expect(() => verifySignature('token', { secret: 'tok' }, req(body, {}, { token: 'tok' }))).not.toThrow();
    expect(() => verifySignature('token', { secret: 'tok' }, req(body, { 'x-webhook-token': 'no' }))).toThrow();
  });
});

describe('mensajes', () => {
  it('JSON de ida y vuelta; el texto queda como texto', () => {
    expect(decodeValue(encodeValue({ a: 1 }))).toEqual({ a: 1 });
    expect(decodeValue(encodeValue('hola'))).toBe('hola');
    expect(decodeValue('{no es json')).toBe('{no es json');
    expect(decodeValue('42')).toBe(42);
  });
});
