import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from '@openfactory/core';

/** Carpeta pública, como public/ de Laravel. Se puede cambiar con PUBLIC_DIR. */
export const PUBLIC_DIR = process.env.PUBLIC_DIR || fileURLToPath(new URL('../public/', import.meta.url));
/** App de administración anterior (DreamFactory 2.14), sigue disponible en /dreamfactory. */
export const LEGACY_ADMIN_URL = '/dreamfactory/dist/index.html';
/** Nueva app de administración (apps/admin, React). Se puede cambiar con ADMIN_DIR. */
export const ADMIN_DIR = process.env.ADMIN_DIR || fileURLToPath(new URL('../../admin/dist/', import.meta.url));
export const NEW_ADMIN_URL = '/admin/';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.map': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.ttf': 'font/ttf', '.eot': 'application/vnd.ms-fontobject', '.otf': 'font/otf', '.txt': 'text/plain; charset=utf-8',
};

/**
 * Encabezados de seguridad de la app de administración y el launchpad. La CSP solo permite scripts propios;
 * los estilos en línea los necesitan Ant Design y Swagger UI; frame-src abierto porque el launchpad
 * muestra apps de cualquier URL.
 */
export const ADMIN_SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy': [
    "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob: https:",
    "font-src 'self' data:", "connect-src 'self'", "worker-src 'self' blob:", "frame-src 'self' http: https:",
    "frame-ancestors 'self'", "object-src 'none'", "base-uri 'self'", "form-action 'self'",
  ].join('; '),
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

export function hasNewAdminApp(): boolean { return existsSync(join(ADMIN_DIR, 'index.html')); }
export function hasAdminApp(): boolean { return hasNewAdminApp() || existsSync(join(PUBLIC_DIR, LEGACY_ADMIN_URL)); }
/** URL a la que lleva la raíz: la app nueva si está compilada; si no, la anterior. */
export function adminAppUrl(): string { return hasNewAdminApp() ? NEW_ADMIN_URL : LEGACY_ADMIN_URL; }

/** Sirve archivos estáticos de la carpeta pública (la app de administración y otras apps web). */
export function registerStatic(app: FastifyInstance): (req: unknown, reply: unknown) => unknown {
  const root = normalize(PUBLIC_DIR);
  const serve = async (req: { url: string }, reply: { status(n: number): unknown; type(t: string): unknown; send(b: unknown): unknown; redirect(u: string): unknown }) => {
    let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    let file = normalize(join(root, path));
    if (!file.startsWith(root.endsWith(sep) ? root : root + sep)) return reply.status(404), reply.send('Not Found');
    if (existsSync(file) && statSync(file).isDirectory()) {
      if (!path.endsWith('/')) return reply.redirect(path + '/');
      file = join(file, 'index.html');
      path += 'index.html';
    }
    if (!existsSync(file) || !statSync(file).isFile()) { reply.status(404); return reply.send('Not Found'); }
    reply.type(TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream');
    return reply.send(createReadStream(file));
  };
  // Nueva app (SPA): archivos de apps/admin/dist; cualquier otra ruta sin extensión devuelve index.html.
  const adminRoot = normalize(ADMIN_DIR);
  const serveAdmin = async (req: { url: string; headers: Record<string, string | string[] | undefined> }, reply: { status(n: number): unknown; type(t: string): unknown; send(b: unknown): unknown; header(k: string, v: string): unknown }) => {
    const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/(admin|launchpad)\/?/, '');
    let file = normalize(join(adminRoot, rel));
    if (!file.startsWith(adminRoot.endsWith(sep) ? adminRoot : adminRoot + sep) && file !== adminRoot) { reply.status(404); return reply.send('Not Found'); }
    const isFile = existsSync(file) && statSync(file).isFile();
    if (!isFile) {
      if (extname(rel)) { reply.status(404); return reply.send('Not Found'); }
      file = join(adminRoot, 'index.html');
      if (!existsSync(file)) { reply.status(404); return reply.send('La app de administración no está compilada: pnpm --filter @openfactory/admin build'); }
    }
    reply.header('Cache-Control', rel.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'no-cache');
    for (const [k, v] of Object.entries(ADMIN_SECURITY_HEADERS)) reply.header(k, v);
    reply.type(TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream');
    // Versiones comprimidas generadas en el build (.br / .gz), si el navegador las acepta.
    const accept = String(req.headers['accept-encoding'] ?? '');
    reply.header('Vary', 'Accept-Encoding');
    for (const [enc, ext] of [['br', '.br'], ['gzip', '.gz']] as const) {
      if (new RegExp(`\\b${enc}\\b`).test(accept) && existsSync(file + ext)) {
        reply.header('Content-Encoding', enc);
        return reply.send(createReadStream(file + ext));
      }
    }
    return reply.send(createReadStream(file));
  };
  app.get('/admin', async (_req, reply) => reply.redirect(NEW_ADMIN_URL));
  // Launchpad de usuarios finales: el mismo build, que se muestra en modo launchpad según la ruta.
  app.get('/launchpad', serveAdmin as never);
  app.get('/launchpad/*', serveAdmin as never);
  app.get('/admin/*', serveAdmin as never);
  app.get('/dreamfactory', async (_req, reply) => reply.redirect(LEGACY_ADMIN_URL));
  app.get('/dreamfactory/*', serve as never);
  app.get('/df-api-docs-ui', async (_req, reply) => reply.redirect('/df-api-docs-ui/dist/index.html'));
  app.get('/df-api-docs-ui/*', serve as never);
  // Gestor de archivos (df-filemanager-app, Apache-2.0) que la pantalla Files de la admin app abre en un iframe.
  app.get('/filemanager', async (_req, reply) => reply.redirect('/filemanager/index.html'));
  app.get('/filemanager/*', serve as never);
  app.get('/favicon.ico', serve as never);
  return serve as never;
}
