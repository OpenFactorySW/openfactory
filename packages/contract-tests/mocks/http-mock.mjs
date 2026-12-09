// Servidor HTTP de prueba para los servicios rws: eco de la petición y respuestas fijas.
// Uso: node packages/contract-tests/mocks/http-mock.mjs [puerto]   (por omisión 7070)
import { createServer } from 'node:http';

const port = Number(process.argv[2] ?? 7070);
let counter = 0;
const PICK = ['content-type', 'x-custom', 'x-pass', 'authorization', 'x-lookup'];

createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const body = Buffer.concat(chunks).toString('utf8');
    const json = (status, obj, extra = {}) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'X-Mock': 'yes', ...extra });
      res.end(JSON.stringify(obj));
    };
    const p = url.pathname;
    if (p.startsWith('/echo')) {
      const headers = {};
      for (const h of PICK) if (req.headers[h] !== undefined) headers[h] = req.headers[h];
      // multipart: solo los nombres de los campos (el boundary cambia)
      const fields = [...body.matchAll(/name="([^"]+)"/g)].map((m) => m[1]);
      return json(200, { method: req.method, path: p, query: url.search.slice(1), headers: { ...headers, 'content-type': (headers['content-type'] ?? '').split(';')[0] }, body: fields.length ? { multipart: fields } : body });
    }
    if (p === '/text') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('hola texto'); }
    if (p === '/html') { res.writeHead(200, { 'Content-Type': 'text/html; charset=UTF-8' }); return res.end('<b>hola</b>'); }
    if (p === '/xml') { res.writeHead(200, { 'Content-Type': 'application/xml' }); return res.end('<?xml version="1.0"?><r><a>1</a></r>'); }
    if (p === '/status/404') return json(404, { error: 'no existe' });
    if (p === '/status/500text') { res.writeHead(500, { 'Content-Type': 'text/plain' }); return res.end('fallo remoto'); }
    if (p === '/redirect') { res.writeHead(302, { Location: '/echo/redirigido' }); return res.end(); }
    if (p === '/links') return json(200, { self: `http://127.0.0.1:${port}/echo/1`, other: 'http://example.com/x' });
    if (p === '/counter') return json(200, { n: ++counter });
    if (p === '/empty') { res.writeHead(204); return res.end(); }
    return json(404, { error: `ruta ${p}` });
  });
}).listen(port, '127.0.0.1', () => console.log(`mock http en ${port}`));
