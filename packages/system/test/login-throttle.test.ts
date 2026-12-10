import { afterEach, describe, expect, it } from 'vitest';
import { assertLoginAllowed, recordLoginResult } from '../src/resources/session.ts';

describe('límite de intentos de login', () => {
  afterEach(() => { delete process.env.OF_LOGIN_MAX_ATTEMPTS; });

  it('bloquea la cuenta después de N fallos y se libera con un login correcto', () => {
    process.env.OF_LOGIN_MAX_ATTEMPTS = '3';
    const key = 'admin:a@test';
    for (let i = 0; i < 3; i++) { assertLoginAllowed(key); recordLoginResult(key, false); }
    expect(() => assertLoginAllowed(key)).toThrowError(/Too many failed login attempts/);
    expect(() => assertLoginAllowed('admin:otra@test')).not.toThrow();
    recordLoginResult(key, true);
    expect(() => assertLoginAllowed(key)).not.toThrow();
  });

  it('con OF_LOGIN_MAX_ATTEMPTS=0 no limita', () => {
    process.env.OF_LOGIN_MAX_ATTEMPTS = '0';
    for (let i = 0; i < 50; i++) recordLoginResult('user:b@test', false);
    expect(() => assertLoginAllowed('user:b@test')).not.toThrow();
  });
});
