<p align="right"><strong>English</strong> · <a href="SECURITY.es.md">Español</a></p>

# Security

## Reporting a vulnerability

Report it privately from the repository's [Security](https://github.com/OpenFactorySW/openfactory/security/advisories/new) tab. Do not open a public issue. Include the steps to reproduce it and the affected version.

## Recommended production settings

- Use your own `APP_KEY` and back it up (`pnpm cli key:generate`). It signs JWTs and encrypts sensitive fields: if it is lost, sessions and encrypted data become invalid.
- Serve OpenFactory behind HTTPS (reverse proxy) and set `APP_URL` to the public URL.
- `OF_LOGIN_MAX_ATTEMPTS` (10) and `OF_LOGIN_LOCK_MINUTES` (15) limit failed login attempts per account. `0` disables the limit.
- Event scripts (Node.js, TypeScript, PHP, Python, Go, Rust) run on the server with the permissions of the process, as in DreamFactory. Only administrators can create them. `DF_SCRIPTING_DISABLE` disables engines.
- `/admin` and `/launchpad` are served with Content-Security-Policy, `X-Frame-Options: SAMEORIGIN`, `nosniff` and `Referrer-Policy`.
- Check the dependencies with `pnpm audit --prod`.
