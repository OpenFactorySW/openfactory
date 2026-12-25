<p align="right"><a href="SECURITY.md">English</a> · <strong>Español</strong></p>

# Seguridad

## Reportar una vulnerabilidad

Repórtala en privado desde la pestaña [Security](https://github.com/OpenFactorySW/openfactory/security/advisories/new) del repositorio. No abras un issue público. Incluye los pasos para reproducirla y la versión afectada.

## Configuración recomendada en producción

- `APP_KEY` propia y respaldada (`pnpm cli key:generate`). Firma los JWT y cifra los campos sensibles: si se pierde, se invalidan las sesiones y los datos cifrados.
- Sirve OpenFactory detrás de HTTPS (proxy inverso) y define `APP_URL` con la URL pública.
- `OF_LOGIN_MAX_ATTEMPTS` (10) y `OF_LOGIN_LOCK_MINUTES` (15) limitan los intentos fallidos de login por cuenta. `0` lo desactiva.
- Los scripts de eventos (Node.js, TypeScript, PHP, Python, Go, Rust) corren en el servidor con los permisos del proceso, igual que en DreamFactory. Solo los administradores pueden crearlos. `DF_SCRIPTING_DISABLE` desactiva motores.
- `/admin` y `/launchpad` se sirven con Content-Security-Policy, `X-Frame-Options: SAMEORIGIN`, `nosniff` y `Referrer-Policy`.
- Revisa las dependencias con `pnpm audit --prod`.
