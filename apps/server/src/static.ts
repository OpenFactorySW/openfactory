import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from '@openfactory/core';

/** Carpeta pública, como public/ de Laravel. Se puede cambiar con PUBLIC_DIR. */
export const PUBLIC_DIR = process.env.PUBLIC_DIR || fileURLToPath(new URL('../public/', import.meta.url));
export const ADMIN_APP_URL = '/dreamfactory/dist/index.html';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.map': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.ttf': 'font/ttf', '.eot': 'application/vnd.ms-fontobject', '.otf': 'font/otf', '.txt': 'text/plain; charset=utf-8',
};

export function hasAdminApp(): boolean { return existsSync(join(PUBLIC_DIR, ADMIN_APP_URL)); }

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
  app.get('/dreamfactory', async (_req, reply) => reply.redirect(ADMIN_APP_URL));
  app.get('/dreamfactory/*', serve as never);
  app.get('/df-api-docs-ui', async (_req, reply) => reply.redirect('/df-api-docs-ui/dist/index.html'));
  app.get('/df-api-docs-ui/*', serve as never);
  // Gestor de archivos (df-filemanager-app, Apache-2.0) que la pantalla Files de la admin app abre en un iframe.
  app.get('/filemanager', async (_req, reply) => reply.redirect('/filemanager/index.html'));
  app.get('/filemanager/*', serve as never);
  app.get('/favicon.ico', serve as never);
  return serve as never;
}
