import { createHash, randomBytes } from 'node:crypto';
import { SignJWT, jwtVerify, decodeJwt, errors as joseErrors } from 'jose';
import type { CacheStore } from './cache.ts';

/**
 * Sesiones JWT compatibles con tymon/jwt-auth 1.0 como lo configura DreamFactory:
 * HS256, claims sub=md5(email), iss, iat, exp, nbf, jti, user_id, forever.
 */
export interface JwtPayload {
  sub: string;
  iss: string;
  iat: number;
  exp: number;
  nbf: number;
  jti: string;
  user_id: number;
  forever: boolean;
  [k: string]: unknown;
}

export class TokenExpiredError extends Error { constructor() { super('Token has expired'); } }
export class TokenBlacklistedError extends Error { constructor() { super('The token has been blacklisted'); } }
export class TokenInvalidError extends Error {}

export interface JwtOptions { secret: string; ttlMinutes: number; refreshTtlMinutes: number; blacklist: CacheStore }

export function md5(s: string): string { return createHash('md5').update(s).digest('hex'); }

function jti(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  return Array.from(randomBytes(16), (b) => chars[b % chars.length]).join('');
}

export class JwtManager {
  private key: Uint8Array;
  constructor(private opts: JwtOptions) {
    if (!opts.secret) throw new Error('JWT_SECRET or APP_KEY is required to sign sessions.');
    this.key = new TextEncoder().encode(opts.secret);
  }

  async make(userId: number, email: string, forever: boolean, issuer: string, extra: Record<string, unknown> = {}): Promise<{ token: string; payload: JwtPayload }> {
    const now = Math.floor(Date.now() / 1000);
    const payload: JwtPayload = {
      sub: md5(email), iss: issuer, iat: now, exp: now + this.opts.ttlMinutes * 60, nbf: now, jti: jti(),
      user_id: userId, forever, ...extra,
    };
    const token = await new SignJWT(payload).setProtectedHeader({ typ: 'JWT', alg: 'HS256' }).sign(this.key);
    return { token, payload };
  }

  /** Verifica firma, expiración y lista negra. Con allowExpired se usa en el flujo de refresh. */
  async verify(token: string, allowExpired = false): Promise<JwtPayload> {
    if (token.split('.').length !== 3) throw new TokenInvalidError('Wrong number of segments');
    let payload: JwtPayload;
    try {
      const r = await jwtVerify(token, this.key, { algorithms: ['HS256'], clockTolerance: allowExpired ? 10 ** 9 : 0 });
      payload = r.payload as unknown as JwtPayload;
    } catch (e) {
      if (e instanceof joseErrors.JWTExpired) throw new TokenExpiredError();
      if (e instanceof joseErrors.JWSSignatureVerificationFailed || e instanceof joseErrors.JWSInvalid) throw new TokenInvalidError('Token Signature could not be verified.');
      if (e instanceof joseErrors.JWTClaimValidationFailed && e.claim === 'nbf') throw new TokenInvalidError('Not Before (nbf) timestamp cannot be in the future');
      throw new TokenInvalidError('Could not decode token: ' + (e as Error).message);
    }
    for (const c of ['iat', 'exp', 'sub', 'user_id']) {
      if (payload[c] === undefined) throw new TokenInvalidError(`JWT payload does not contain the required claims`);
    }
    if (allowExpired && payload.iat + this.opts.refreshTtlMinutes * 60 < Math.floor(Date.now() / 1000)) {
      throw new TokenExpiredError();
    }
    if (await this.opts.blacklist.get(`jwt-blacklist:${payload.jti}`)) throw new TokenBlacklistedError();
    return payload;
  }

  decode(token: string): JwtPayload { return decodeJwt(token) as unknown as JwtPayload; }

  /** Agrega el token a la lista negra hasta que venza su ventana de refresh. */
  async invalidate(token: string): Promise<void> {
    const p = this.decode(token);
    const until = p.forever ? p.iat + this.opts.refreshTtlMinutes * 60 : Math.max(p.exp, p.iat + this.opts.refreshTtlMinutes * 60);
    const ttl = Math.max(1, until - Math.floor(Date.now() / 1000));
    await this.opts.blacklist.put(`jwt-blacklist:${p.jti}`, true, ttl);
  }
}
