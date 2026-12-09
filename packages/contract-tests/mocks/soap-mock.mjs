// Servidor SOAP de prueba (calculadora). Uso: node soap-mock.mjs [puerto]  (7071). Necesita el paquete "soap".
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../remote/package.json', import.meta.url));
const soap = require('soap');
const port = Number(process.argv[2] ?? 7071);
const wsdl = readFileSync(new URL('./calc.wsdl', import.meta.url), 'utf8').replace('7071', String(port));
const service = { CalcService: { CalcPort: {
  Add: ({ a, b }) => ({ AddResult: Number(a) + Number(b) }),
  Divide: ({ a, b }) => {
    if (Number(b) === 0) throw { Fault: { faultcode: 'soap:Client', faultstring: 'Division by zero', detail: { reason: 'b es cero' } } };
    return { DivideResult: Number(a) / Number(b) };
  },
  WhoAmI: (_args, _cb, headers, req) => ({
    user: (headers?.Security?.UsernameToken?.Username) ?? (req.headers.authorization ? Buffer.from(req.headers.authorization.split(' ')[1], 'base64').toString().split(':')[0] : 'anonimo'),
    token: String(headers?.AuthHeader?.Token ?? ''),
  }),
} } };
const server = createServer((req, res) => {
  if (req.url === '/calc?wsdl' || req.url === '/calc.wsdl') { res.writeHead(200, { 'Content-Type': 'text/xml' }); return res.end(wsdl); }
  res.writeHead(404); res.end();
});
server.listen(port, '127.0.0.1', () => { soap.listen(server, '/calc', service, wsdl); console.log(`mock soap en ${port}`); });
