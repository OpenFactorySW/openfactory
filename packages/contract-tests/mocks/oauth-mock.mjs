// Proveedor OAuth simulado (OAuth 2 y OAuth 1.0a) para probar los servicios oauth_* de OpenFactory.
// Uso: node oauth-mock.mjs 7072   (cliente: client_id "cid", client_secret "sec"; code válido: "good")
import http from 'node:http';
import { createHmac } from 'node:crypto';

const port = Number(process.argv[2] || 7072);
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const user = { id: 42, id_str: '42', sub: '42', login: 'octo', screen_name: 'octo', name: 'Octo Cat', email: 'octo@example.com', avatar_url: 'http://x/a.png' };
const secrets = { tmp: 'tmpsec', acc: 'accsec' };

function checkOAuth1(req, url, body) {
  const h = req.headers.authorization || '';
  if (!h.startsWith('OAuth ')) return false;
  const p = {};
  for (const m of h.slice(6).matchAll(/([\w]+)="([^"]*)"/g)) p[decodeURIComponent(m[1])] = decodeURIComponent(m[2]);
  const sig = p.oauth_signature; delete p.oauth_signature;
  const all = { ...p };
  for (const [k, v] of url.searchParams) all[k] = v;
  for (const [k, v] of new URLSearchParams(body)) all[k] = v;
  const norm = Object.keys(all).sort().map((k) => `${enc(k)}=${enc(all[k])}`).join('&');
  const base = [req.method, enc(`http://${req.headers.host}${url.pathname}`), enc(norm)].join('&');
  const key = `${enc('sec')}&${enc(secrets[p.oauth_token] || '')}`;
  return createHmac('sha1', key).update(base).digest('base64') === sig;
}

http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    const form = (code, s) => { res.writeHead(code, { 'Content-Type': 'application/x-www-form-urlencoded' }); res.end(s); };
    const auth = req.headers.authorization || '';
    switch (url.pathname) {
      case '/token': {
        const f = new URLSearchParams(body);
        const basic = auth.startsWith('Basic ') ? Buffer.from(auth.slice(6), 'base64').toString() : null;
        const okClient = (f.get('client_id') === 'cid' && f.get('client_secret') === 'sec') || basic === 'cid:sec';
        if (!okClient || f.get('code') !== 'good') return json(401, { error: 'invalid_grant' });
        return json(200, { access_token: 'tok123', token_type: 'bearer', expires_in: 3600, id_token: 'idt.abc' });
      }
      case '/user':
        if (auth !== 'Bearer tok123' && auth !== 'token tok123') return json(401, { message: 'Bad credentials' });
        return json(200, user);
      case '/user-noemail':
        if (auth !== 'Bearer tok123' && auth !== 'token tok123') return json(401, { message: 'Bad credentials' });
        return json(200, { ...user, email: null });
      case '/emails':
        return json(200, [{ email: 'octo@github.example', primary: true, verified: true }]);
      case '/request_token':
        if (!checkOAuth1(req, url, body)) return form(401, 'bad signature');
        return form(200, 'oauth_token=tmp&oauth_token_secret=tmpsec&oauth_callback_confirmed=true');
      case '/access_token':
        if (!checkOAuth1(req, url, body)) return form(401, 'bad signature');
        return form(200, 'oauth_token=acc&oauth_token_secret=accsec&user_id=42&screen_name=octo');
      case '/verify':
        if (!checkOAuth1(req, url, body)) return json(401, { errors: [{ message: 'bad signature' }] });
        return json(200, user);
      default:
        return json(404, { error: 'not found' });
    }
  });
}).listen(port, '127.0.0.1', () => console.log(`mock oauth en ${port}`));
