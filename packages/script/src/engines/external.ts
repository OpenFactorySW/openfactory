import { programFor } from './programs.ts';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { InternalServerErrorException, PlainException, ServiceUnavailableException, type Row } from '@openfactory/core';
import { MARK, libraryPaths, scriptTimeout, type Engine, type EngineResult, type EngineRun } from './common.ts';

/**
 * Motores que ejecutan un programa externo (nodejs, typescript, php, python), como ExecutedEngine
 * de df-script: el script se envuelve con el código que arma event y platform, se escribe en un
 * archivo temporal y se ejecuta. Los datos entran por stdin en JSON y el evento vuelve por stdout.
 * platform.api llama a la API de esta misma instancia por HTTP con un token de script.
 */

interface ExternalDef {
  /** Programa por defecto y variable de entorno para cambiarlo. */
  command: string;
  env: string;
  ext: string;
  build(script: string): string | Promise<string>;
}

function scriptDir(): string {
  const dir = join(tmpdir(), 'openfactory-scripts');
  mkdirSync(dir, { recursive: true });
  return dir;
}

async function createToken(r: EngineRun): Promise<string> {
  const token = randomBytes(16).toString('hex');
  // El script no debería tardar más de 5 minutos (igual que DreamFactory).
  await r.ctx.platform.cache.put(`script-token:${token}`, { app_id: r.ctx.session.appId, user_id: r.ctx.session.user?.id ?? null }, 300);
  return token;
}

/**
 * Ejecuta un programa que recibe el evento por stdin y lo devuelve por stdout en una línea con MARK.
 * Lo usan los motores interpretados (con el archivo del script como argumento) y los compilados (Go, Rust).
 */
export async function executeProgram(r: EngineRun, command: string, args: string[]): Promise<EngineResult> {
  const token = await createToken(r);
  const input = JSON.stringify({ event: r.data, platform: r.platform, token, base: r.ctx.platform.localUrl, prefix: `/${r.ctx.platform.config.apiRoutePrefix}/v2` });
  try {
    const { stdout, stderr, status } = await exec(command, args, input, scriptTimeout(), r.identifier);
    const output: string[] = [];
    let result: unknown = null;
    let found = false;
    for (const line of stdout.split(/\r?\n/)) {
      if (line.startsWith(MARK)) {
        try { result = JSON.parse(line.slice(MARK.length)); found = true; } catch { output.push(line); }
      } else if (line.trim()) output.push(line);
    }
    if (stderr.trim()) output.push(...stderr.trim().split(/\r?\n/));
    if (!found) {
      if (status !== 0) {
        if (output.length) console.error(`Script '${r.identifier}':\n${output.join('\n')}`);
        throw new InternalServerErrorException(`Executed command returned with error code: ${status}`);
      }
      result = { ...r.data };
    }
    return { result, output, store: (result as Row | null)?.__store as Row | undefined };
  } finally {
    await r.ctx.platform.cache.forget(`script-token:${token}`);
  }
}

function runExternal(def: ExternalDef): Engine {
  return {
    async run(r: EngineRun): Promise<EngineResult> {
      const code = await def.build(r.script);
      const file = join(scriptDir(), `${r.identifier.replace(/[^\w.-]/g, '_').slice(0, 80)}_${randomBytes(6).toString('hex')}.${def.ext}`);
      writeFileSync(file, code);
      const command = programFor(def.env, def.command, r.config.command_path);
      try {
        return await executeProgram(r, command, [file]);
      } finally {
        rmSync(file, { force: true });
      }
    },
  };
}

function exec(command: string, args: string[], input: string, timeout: number, id: string): Promise<{ stdout: string; stderr: string; status: number }> {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, NODE_PATH: libraryPaths().flatMap((p) => [p, join(p, 'node_modules')]).join(process.platform === 'win32' ? ';' : ':') };
    let child;
    try {
      child = spawn(command, args, { env, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) {
      reject(new ServiceUnavailableException(`Failed to start '${command}': ${(e as Error).message}`));
      return;
    }
    let stdout = '', stderr = '';
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new PlainException(`Timeout while running script '${id}'.`)); }, timeout);
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', (e: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      reject(new ServiceUnavailableException(e.code === 'ENOENT'
        ? `This instance cannot run '${command}' scripts: the command was not found. Install it or set its path.`
        : `Failed to run script: ${e.message}`));
    });
    child.on('close', (status) => { clearTimeout(timer); resolve({ stdout, stderr, status: status ?? 1 }); });
    child.stdin.on('error', () => undefined);
    child.stdin.end(input);
  });
}

// ------------------------------------------------------------------ Node.js y TypeScript

/** Envoltura de Node.js con la misma API que DreamFactory: event, platform.api (con callbacks) y setResponse. */
function nodeWrapper(script: string): string {
  return `'use strict';
const __fs = require('fs');
const __input = JSON.parse(__fs.readFileSync(0, 'utf8'));
const __MARK = ${JSON.stringify(MARK)};
var _event = __input.event;
var _platform = __input.platform;
var _token = __input.token;
var _base = new URL(__input.base);
var _prefix = __input.prefix;
var __store = _platform.store || {};
var __done = false;

function __emit() {
  _event.__store = __store;
  process.stdout.write('\\n' + __MARK + JSON.stringify(_event) + '\\n');
}

function isInternalApi(path) {
  path = String(path).trim();
  return !(path.substring(0, 7) === 'http://' || path.substring(0, 8) === 'https://');
}

function cleanPath(path) {
  path = String(path).trim();
  if (isInternalApi(path)) {
    if (path.substring(0, 1) !== '/') path = '/' + path;
    if (path.indexOf(_prefix + '/') !== 0) path = _prefix + path;
  }
  return path;
}

_event.setReturn = function (content) { _event.script_result = content; __emit(); };
_event.setResponse = function (content, statusCode, contentType) {
  if (!_event.response) _event.response = {};
  _event.response.content = content;
  _event.response.status_code = statusCode || 200;
  _event.response.content_type = contentType || 'application/json';
  __emit();
};
_event.setRequest = function (request) { if (request) _event.request = request; __emit(); };

_platform.store = {
  get: function (k, def) { return Object.prototype.hasOwnProperty.call(__store, k) ? __store[k] : (def === undefined ? null : def); },
  set: function (k, v) { __store[k] = v; },
};

_platform.api = {
  call: function (verb, path, payload, options, callback) {
    options = options || {};
    var headers = options.headers ? options.headers : (options.parameters ? {} : Object.assign({}, options));
    var target = isInternalApi(path) ? new URL(cleanPath(path), _base) : new URL(String(path).trim());
    if (options.parameters) {
      for (var p in options.parameters) target.searchParams.set(p, options.parameters[p]);
    }
    if (isInternalApi(path)) headers['x-dreamfactory-script-token'] = _token;
    if (payload && typeof payload === 'object') {
      payload = JSON.stringify(payload);
      if (!headers['content-type'] && !headers['Content-Type']) headers['content-type'] = 'application/json';
    }
    var lib = require(target.protocol === 'https:' ? 'https' : 'http');
    var promise = new Promise(function (resolve, reject) {
      var req = lib.request(target, { method: verb, headers: headers }, function (response) {
        var body = '';
        response.on('data', function (chunk) { body += chunk; });
        response.on('end', function () {
          if (typeof callback === 'function') callback(body, response);
          var parsed = body;
          try { parsed = JSON.parse(body); } catch (e) {}
          resolve({ status_code: response.statusCode, content: parsed, headers: response.headers });
        });
      });
      req.on('error', function (e) { if (typeof callback === 'function') callback(null, null, e); reject(e); });
      if (payload) req.write(payload);
      req.end();
    });
    if (typeof callback === 'function') promise.catch(function () {});
    return promise;
  },
  get: function (path, options, callback) {
    // OpenFactory también acepta get(path, payload, options, callback), como los demás verbos.
    if (typeof callback !== 'function' && typeof arguments[3] === 'function') { options = callback; callback = arguments[3]; }
    if (typeof options === 'function') { callback = options; options = null; }
    return this.call('GET', path, '', options, callback);
  },
  post: function (path, payload, options, callback) { return this.call('POST', path, payload, options, callback); },
  put: function (path, payload, options, callback) { return this.call('PUT', path, payload, options, callback); },
  patch: function (path, payload, options, callback) { return this.call('PATCH', path, payload, options, callback); },
  delete: function (path, payload, options, callback) {
    if (payload) {
      options = options || {};
      var headers = options.headers ? options.headers : (options.parameters ? {} : options);
      headers['x-http-method'] = 'DELETE';
      options.headers = headers;
      return this.call('POST', path, payload, options, callback);
    }
    return this.call('DELETE', path, payload, options, callback);
  },
};

process.on('uncaughtException', function (error) {
  _event.setResponse({ error: { message: error && error.message ? error.message : String(error), code: 500 } }, 500, 'application/json');
});

function __fail(_ex) {
  _event.script_result = { error: _ex && _ex.message ? _ex.message : String(_ex) };
  _event.exception = { message: _ex && _ex.message ? _ex.message : String(_ex), code: _ex && _ex.code ? _ex.code : 500 };
}

try {
  _event.script_result = (${/\bawait\b/.test(script) ? 'async ' : ''}function (event, platform) {
${script}
;
  })(_event, _platform);
} catch (_ex) {
  __fail(_ex);
}

// OpenFactory: un script async (o que devuelve una promesa) se espera antes de responder.
if (_event.script_result && typeof _event.script_result.then === 'function') {
  _event.script_result.then(function (v) { _event.script_result = v; __emit(); }, function (e) { __fail(e); __emit(); });
} else {
  __emit();
}
`;
}

export const nodejsEngine = runExternal({ command: 'node', env: 'DF_NODEJS_PATH', ext: 'cjs', build: nodeWrapper });

export const typescriptEngine = runExternal({
  command: 'node', env: 'DF_NODEJS_PATH', ext: 'cjs',
  async build(script: string) {
    const esbuild = await import('esbuild');
    try {
      const out = await esbuild.transform(nodeWrapper(script), { loader: 'ts', format: 'cjs', target: 'node20' });
      return out.code;
    } catch (e) {
      const errs = (e as { errors?: { text: string; location?: { line: number } }[] }).errors ?? [];
      const msg = errs.length ? errs.map((x) => x.text).join('; ') : (e as Error).message;
      throw new PlainException(`TypeScript compilation error: ${msg}`);
    }
  },
});

// ------------------------------------------------------------------ PHP

function stripPhpTag(script: string): string {
  let s = script.trim();
  if (s.slice(0, 5).toLowerCase() === '<?php') s = s.slice(5);
  if (s.endsWith('?>')) s = s.slice(0, -2);
  return s;
}

function phpWrapper(script: string): string {
  return `<?php
$__in = json_decode(file_get_contents('php://stdin'), true);
$event = $__in['event'];
$__token = $__in['token'];
$__base = rtrim($__in['base'], '/');
$__prefix = $__in['prefix'];

class OfScriptApi {
    public $call; public $get; public $post; public $put; public $patch; public $delete;
    public function __call($name, $args) {
        if (isset($this->$name) && is_callable($this->$name)) { return call_user_func_array($this->$name, $args); }
        throw new \\BadMethodCallException("Unknown api method $name");
    }
}

class OfScriptStore {
    public $data;
    public function __construct($data) { $this->data = is_array($data) ? $data : []; }
    public function get($key, $default = null) { return array_key_exists($key, $this->data) ? $this->data[$key] : $default; }
    public function set($key, $value) { $this->data[$key] = $value; }
}

$__api = new OfScriptApi();
$__api->call = function ($method, $path, $payload = null, $options = []) use ($__token, $__base, $__prefix) {
    $path = trim($path);
    $internal = !(substr($path, 0, 7) === 'http://' || substr($path, 0, 8) === 'https://');
    $headers = isset($options['headers']) ? (array)$options['headers'] : [];
    if ($internal) {
        if (substr($path, 0, 1) !== '/') { $path = '/' . $path; }
        if (strpos($path, $__prefix . '/') !== 0) { $path = $__prefix . $path; }
        $url = $__base . $path;
        $headers['X-DreamFactory-Script-Token'] = $__token;
    } else {
        $url = $path;
    }
    if (!empty($options['parameters'])) {
        $url .= (strpos($url, '?') === false ? '?' : '&') . http_build_query($options['parameters']);
    }
    $body = null;
    if ($payload !== null && $payload !== '' && $payload !== []) {
        $body = is_string($payload) ? $payload : json_encode($payload);
        if (!is_string($payload)) { $headers['Content-Type'] = 'application/json'; }
    }
    $h = [];
    foreach ($headers as $k => $v) { $h[] = is_int($k) ? $v : "$k: $v"; }
    $opts = ['http' => ['method' => strtoupper($method), 'header' => implode("\\r\\n", $h), 'ignore_errors' => true]];
    if ($body !== null) { $opts['http']['content'] = $body; }
    $raw = @file_get_contents($url, false, stream_context_create($opts));
    $status = 500; $contentType = null; $respHeaders = [];
    foreach ((isset($http_response_header) ? $http_response_header : []) as $line) {
        if (preg_match('#^HTTP/\\S+\\s+(\\d+)#', $line, $m)) { $status = (int)$m[1]; continue; }
        $p = strpos($line, ':');
        if ($p !== false) {
            $k = trim(substr($line, 0, $p)); $v = trim(substr($line, $p + 1));
            $respHeaders[$k] = $v;
            if (strtolower($k) === 'content-type') { $contentType = explode(';', $v)[0]; }
        }
    }
    $content = $raw;
    if ($raw !== false && $raw !== '' && ($contentType === null || stripos($contentType, 'json') !== false)) {
        $decoded = json_decode($raw, true);
        if (json_last_error() === JSON_ERROR_NONE) { $content = $decoded; }
    }
    return ['status_code' => $status, 'content' => $content, 'content_type' => $contentType, 'format' => null, 'headers' => $respHeaders];
};
$__call = $__api->call;
$__api->get = function ($path, $payload = null, $options = []) use ($__call) { return $__call('GET', $path, $payload, $options); };
$__api->post = function ($path, $payload = null, $options = []) use ($__call) { return $__call('POST', $path, $payload, $options); };
$__api->put = function ($path, $payload = null, $options = []) use ($__call) { return $__call('PUT', $path, $payload, $options); };
$__api->patch = function ($path, $payload = null, $options = []) use ($__call) { return $__call('PATCH', $path, $payload, $options); };
$__api->delete = function ($path, $payload = null, $options = []) use ($__call) { return $__call('DELETE', $path, $payload, $options); };

$__store = new OfScriptStore(isset($__in['platform']['store']) ? $__in['platform']['store'] : []);
$platform = [
    'api' => $__api,
    'config' => isset($__in['platform']['config']) ? $__in['platform']['config'] : [],
    'session' => isset($__in['platform']['session']) ? $__in['platform']['session'] : [],
    'store' => $__store,
];

try {
    $__closure = function () use (&$event, $platform) {
${stripPhpTag(script)}
    };
    $event['script_result'] = $__closure();
} catch (\\Throwable $ex) {
    $event['script_result'] = ['error' => $ex->getMessage()];
    $event['exception'] = ['message' => $ex->getMessage(), 'code' => $ex->getCode() ?: 500];
}
$event['__store'] = $__store->data;
echo "\\n" . ${JSON.stringify(MARK).replace(/\$/g, '\\$')} . json_encode($event, JSON_UNESCAPED_SLASHES | JSON_PARTIAL_OUTPUT_ON_ERROR) . "\\n";
`;
}

export const phpEngine = runExternal({ command: 'php', env: 'DF_PHP_PATH', ext: 'php', build: phpWrapper });

// ------------------------------------------------------------------ Python

function pythonWrapper(script: string): string {
  const body = (script.trim() ? script : 'pass').split('\n').map((l) => `        ${l}`).join('\n');
  return `import json, sys, http.client, urllib.parse

class Bunch(dict):
    def __getattr__(self, key):
        try:
            return self[key]
        except KeyError:
            raise AttributeError(key)
    def __setattr__(self, key, value):
        self[key] = value
    def __delattr__(self, key):
        del self[key]

def bunchify(x):
    if isinstance(x, dict):
        return Bunch((k, bunchify(v)) for k, v in x.items())
    if isinstance(x, list):
        return [bunchify(v) for v in x]
    return x

def unbunchify(x):
    if isinstance(x, dict):
        return dict((k, unbunchify(v)) for k, v in x.items())
    if isinstance(x, list):
        return [unbunchify(v) for v in x]
    return x

_in = json.loads(sys.stdin.read())
_event = bunchify(_in['event'])
_platform = bunchify({'config': _in['platform'].get('config', {}), 'session': _in['platform'].get('session', {})})
_of_base = urllib.parse.urlparse(_in['base'])
_of_prefix = _in['prefix']
_of_store = dict(_in['platform'].get('store') or {})

class Store:
    def get(self, key, default=None):
        return _of_store.get(key, default)
    def set(self, key, value):
        _of_store[key] = value

class Api:
    def __init__(self, token):
        self.token = token

    def get(self, path, options=''):
        return self.call('GET', path, '', options)
    def post(self, path, payload='', options=''):
        return self.call('POST', path, payload, options)
    def put(self, path, payload='', options=''):
        return self.call('PUT', path, payload, options)
    def patch(self, path, payload='', options=''):
        return self.call('PATCH', path, payload, options)
    def delete(self, path, payload='', options=''):
        return self.call('DELETE', path, payload, options)

    def call(self, verb, path, payload='', options=None):
        options = options or {}
        if 'headers' in options:
            header = dict(options['headers'])
        elif 'parameters' in options:
            header = {}
        else:
            header = dict(options)
        path = path.strip()
        internal = not (path.startswith('http://') or path.startswith('https://'))
        if internal:
            if not path.startswith('/'):
                path = '/' + path
            if not path.startswith(_of_prefix + '/'):
                path = _of_prefix + path
            scheme, host = _of_base.scheme, _of_base.netloc
            header['X-DreamFactory-Script-Token'] = self.token
        else:
            u = urllib.parse.urlparse(path)
            scheme, host = u.scheme, u.netloc
            path = u.path + (('?' + u.query) if u.query else '')
        if 'parameters' in options:
            sep = '&' if '?' in path else '?'
            path = path + sep + urllib.parse.urlencode(options['parameters'])
        if isinstance(payload, (dict, list)):
            payload = json.dumps(unbunchify(payload))
            header.setdefault('Content-Type', 'application/json')
        conn = http.client.HTTPSConnection(host) if scheme == 'https' else http.client.HTTPConnection(host)
        conn.request(verb, path, payload or None, header)
        return conn.getresponse()

_platform.api = Api(_in['token'])
_platform.store = Store()

try:
    def my_closure(event, platform):
${body}
    _event.script_result = my_closure(_event, _platform)
except Exception as e:
    _event.script_result = {'error': str(e)}
    _event.exception = {'message': str(e), 'code': 500}

_event["__store"] = _of_store
print('\\n' + ${JSON.stringify(MARK)} + json.dumps(unbunchify(_event), default=str))
`;
}

export const pythonEngine = runExternal({ command: 'python3', env: 'DF_PYTHON_PATH', ext: 'py', build: pythonWrapper });
