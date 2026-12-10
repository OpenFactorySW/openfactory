import { programFor, withProgramDir } from './programs.ts';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { BadRequestException, ServiceUnavailableException } from '@openfactory/core';
import { MARK, type Engine, type EngineResult, type EngineRun } from './common.ts';
import { executeProgram } from './external.ts';

/**
 * Motores compilados de OpenFactory (no existen en DreamFactory): Go y Rust.
 * El script se envuelve en un programa con la misma API que los demás motores (event, platform.api,
 * platform.store, platform.config, platform.session), se compila con `go` o `cargo` del servidor y
 * el binario queda en caché por el hash del código. Se compila al guardar el script (para mostrar los
 * errores de compilación) o en la primera ejecución.
 */

interface CompiledDef {
  lang: 'go' | 'rust';
  /** Programa del compilador y variable de entorno para cambiarlo. */
  command: string;
  env: string;
  /** Código completo del programa y cuántas líneas hay antes del script del usuario. */
  wrap(script: string): { source: string; offset: number; indent: number };
  /** Compila `source` y deja el ejecutable en `out`. Devuelve el error del compilador, si hubo. */
  build(source: string, hash: string, out: string, compiler: string): Promise<string | null>;
}

/** Carpeta de binarios compilados (DF_SCRIPT_CACHE o storage/script-cache). */
export function compiledCacheRoot(): string {
  return resolve(process.env.DF_SCRIPT_CACHE || './storage/script-cache');
}

function compileTimeout(): number {
  const s = Number.parseInt(process.env.DF_SCRIPT_COMPILE_TIMEOUT ?? '', 10);
  return (Number.isNaN(s) || s <= 0 ? 300 : s) * 1000;
}

function run(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv): Promise<{ status: number; output: string }> {
  return new Promise((resolvePromise, reject) => {
    let output = '';
    const child = spawn(command, args, { cwd, env: withProgramDir(command, env), stdio: ['ignore', 'pipe', 'pipe'] });
    const timer = setTimeout(() => { child.kill('SIGKILL'); output += '\nCompilation timed out.'; }, compileTimeout());
    child.stdout.on('data', (d) => { output += d; });
    child.stderr.on('data', (d) => { output += d; });
    child.on('error', (e: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      reject(new ServiceUnavailableException(e.code === 'ENOENT'
        ? `This instance cannot compile scripts with '${command}': the command was not found. Install it or set its path.`
        : `Failed to run '${command}': ${e.message}`));
    });
    child.on('close', (status) => { clearTimeout(timer); resolvePromise({ status: status ?? 1, output }); });
  });
}

const building = new Map<string, Promise<string>>();

function compiledEngine(def: CompiledDef): Engine & { prepare(script: string, commandPath?: string): Promise<string> } {
  const prepare = (script: string, commandPath?: string): Promise<string> => {
    const { source, offset, indent } = def.wrap(script);
    const hash = createHash('sha256').update(def.lang).update('\0').update(source).digest('hex').slice(0, 32);
    const dir = join(compiledCacheRoot(), def.lang);
    const bin = join(dir, `${hash}${process.platform === 'win32' ? '.exe' : ''}`);
    if (existsSync(bin)) return Promise.resolve(bin);
    const pending = building.get(bin);
    if (pending) return pending;
    const p = (async () => {
      mkdirSync(dir, { recursive: true });
      const tmp = `${bin}.${process.pid}.tmp`;
      const err = await def.build(source, hash, tmp, programFor(def.env, def.command, commandPath));
      if (err !== null) {
        rmSync(tmp, { force: true });
        throw new BadRequestException(`${def.lang === 'go' ? 'Go' : 'Rust'} compilation error:\n${userLines(err, offset, indent)}`);
      }
      chmodSync(tmp, 0o755);
      renameSync(tmp, bin);
      return bin;
    })().finally(() => building.delete(bin));
    building.set(bin, p);
    return p;
  };
  return {
    prepare,
    async run(r: EngineRun): Promise<EngineResult> {
      const bin = await prepare(r.script, r.config.command_path as string | undefined);
      return executeProgram(r, bin, []);
    },
  };
}

/** Deja el error del compilador con números de línea del script del usuario y sin rutas internas. */
function userLines(output: string, offset: number, indent: number): string {
  return output
    .replace(/(?:[^\s:]*[\\/])?(main\.go|main\.rs):(\d+)(?::(\d+))?/g, (_m, _f, line, col) => {
      const n = Number(line) - offset;
      return n > 0 ? `line ${n}${col ? `:${Math.max(1, Number(col) - indent)}` : ''}` : `wrapper line ${line}`;
    })
    .split(/\r?\n/).filter((l) => l.trim() && !/^\s*(Compiling|Finished|warning: unused|Blocking waiting|# ofscript|error: could not compile)/.test(l))
    .slice(0, 40).join('\n');
}

// ------------------------------------------------------------------ Go

const GO_HEAD = `package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"os"
	"sort"
	"strconv"
	"strings"
	"time"
)

// Paquetes disponibles en los scripts sin importarlos.
var _ = errors.New
var _ = fmt.Sprint
var _ = math.Abs
var _ = sort.Strings
var _ = strconv.Itoa
var _ = strings.TrimSpace
var _ = time.Now

const ofMark = ${JSON.stringify(MARK)}

// Event es el evento de la petición: request, response, resource... (JSON como map[string]any).
type Event map[string]any

// Get lee un valor por ruta con puntos, por ejemplo "request.parameters.id" o "response.content.resource.0".
func (e Event) Get(path string) any {
	var cur any = map[string]any(e)
	for _, k := range strings.Split(path, ".") {
		switch c := cur.(type) {
		case map[string]any:
			cur = c[k]
		case Event:
			cur = c[k]
		case []any:
			i, err := strconv.Atoi(k)
			if err != nil || i < 0 || i >= len(c) {
				return nil
			}
			cur = c[i]
		default:
			return nil
		}
	}
	return cur
}

// Set escribe un valor por ruta con puntos y crea los objetos intermedios que falten.
func (e Event) Set(path string, v any) {
	keys := strings.Split(path, ".")
	cur := map[string]any(e)
	for _, k := range keys[:len(keys)-1] {
		next, ok := cur[k].(map[string]any)
		if !ok {
			next = map[string]any{}
			cur[k] = next
		}
		cur = next
	}
	cur[keys[len(keys)-1]] = v
}

// SetResponse reemplaza la respuesta (como event.setResponse en Node.js).
func (e Event) SetResponse(content any, statusCode int, contentType string) {
	if contentType == "" {
		contentType = "application/json"
	}
	e["response"] = map[string]any{"content": content, "status_code": statusCode, "content_type": contentType}
}

// SetRequest reemplaza la petición (solo en eventos pre_process con allow_event_modification).
func (e Event) SetRequest(request map[string]any) { e["request"] = request }

type Store struct{ data map[string]any }

func (s *Store) Get(key string) any      { return s.data[key] }
func (s *Store) Set(key string, v any)   { s.data[key] = v }

type Options struct {
	Headers    map[string]string
	Parameters map[string]string
}

type Response struct {
	StatusCode int               \`json:"status_code"\`
	Content    any               \`json:"content"\`
	Headers    map[string]string \`json:"headers"\`
}

// Api llama a la API de esta instancia (rutas como "db/_table/x") o a URLs externas.
type Api struct{ token, base, prefix string }

func (a *Api) Call(method, path string, payload any, opts ...Options) (*Response, error) {
	path = strings.TrimSpace(path)
	internal := !(strings.HasPrefix(path, "http://") || strings.HasPrefix(path, "https://"))
	target := path
	if internal {
		if !strings.HasPrefix(path, "/") {
			path = "/" + path
		}
		if !strings.HasPrefix(path, a.prefix+"/") {
			path = a.prefix + path
		}
		target = strings.TrimRight(a.base, "/") + path
	}
	var o Options
	if len(opts) > 0 {
		o = opts[0]
	}
	if len(o.Parameters) > 0 {
		q := url.Values{}
		for k, v := range o.Parameters {
			q.Set(k, v)
		}
		sep := "?"
		if strings.Contains(target, "?") {
			sep = "&"
		}
		target += sep + q.Encode()
	}
	var body io.Reader
	isJSON := false
	switch p := payload.(type) {
	case nil:
	case string:
		if p != "" {
			body = strings.NewReader(p)
		}
	case []byte:
		body = bytes.NewReader(p)
	default:
		b, err := json.Marshal(p)
		if err != nil {
			return nil, err
		}
		body = bytes.NewReader(b)
		isJSON = true
	}
	req, err := http.NewRequest(strings.ToUpper(method), target, body)
	if err != nil {
		return nil, err
	}
	if isJSON {
		req.Header.Set("Content-Type", "application/json")
	}
	for k, v := range o.Headers {
		req.Header.Set(k, v)
	}
	if internal {
		req.Header.Set("X-DreamFactory-Script-Token", a.token)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(res.Body)
	out := &Response{StatusCode: res.StatusCode, Headers: map[string]string{}}
	for k := range res.Header {
		out.Headers[k] = res.Header.Get(k)
	}
	var parsed any
	if json.Unmarshal(raw, &parsed) == nil {
		out.Content = parsed
	} else {
		out.Content = string(raw)
	}
	return out, nil
}

func (a *Api) Get(path string, opts ...Options) (*Response, error) { return a.Call("GET", path, nil, opts...) }
func (a *Api) Post(path string, payload any, opts ...Options) (*Response, error) {
	return a.Call("POST", path, payload, opts...)
}
func (a *Api) Put(path string, payload any, opts ...Options) (*Response, error) {
	return a.Call("PUT", path, payload, opts...)
}
func (a *Api) Patch(path string, payload any, opts ...Options) (*Response, error) {
	return a.Call("PATCH", path, payload, opts...)
}
func (a *Api) Delete(path string, opts ...Options) (*Response, error) { return a.Call("DELETE", path, nil, opts...) }

type Platform struct {
	Api     *Api
	Config  map[string]any
	Session map[string]any
	Store   *Store
}

func run(event Event, platform *Platform) any {
`;

const GO_TAIL = `
	return nil
}

func main() {
	var in struct {
		Event    Event          \`json:"event"\`
		Platform map[string]any \`json:"platform"\`
		Token    string         \`json:"token"\`
		Base     string         \`json:"base"\`
		Prefix   string         \`json:"prefix"\`
	}
	if err := json.NewDecoder(os.Stdin).Decode(&in); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	if in.Event == nil {
		in.Event = Event{}
	}
	asMap := func(v any) map[string]any {
		if m, ok := v.(map[string]any); ok {
			return m
		}
		return map[string]any{}
	}
	platform := &Platform{
		Api:     &Api{token: in.Token, base: in.Base, prefix: in.Prefix},
		Config:  asMap(in.Platform["config"]),
		Session: asMap(in.Platform["session"]),
		Store:   &Store{data: asMap(in.Platform["store"])},
	}
	func() {
		defer func() {
			if r := recover(); r != nil {
				msg := fmt.Sprint(r)
				in.Event["script_result"] = map[string]any{"error": msg}
				in.Event["exception"] = map[string]any{"message": msg, "code": 500}
			}
		}()
		in.Event["script_result"] = run(in.Event, platform)
	}()
	in.Event["__store"] = platform.Store.data
	b, err := json.Marshal(in.Event)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	fmt.Print("\\n" + ofMark + string(b) + "\\n")
}
`;

export const goEngine = compiledEngine({
  lang: 'go',
  command: 'go',
  env: 'DF_GO_PATH',
  wrap(script) {
    const body = script.split('\n').map((l) => `\t${l}`).join('\n');
    return { source: GO_HEAD + body + GO_TAIL, offset: GO_HEAD.split('\n').length - 1, indent: 1 };
  },
  async build(source, hash, out, compiler) {
    const dir = join(compiledCacheRoot(), 'go', `src-${hash}`);
    mkdirSync(dir, { recursive: true });
    try {
      writeFileSync(join(dir, 'go.mod'), 'module ofscript\n\ngo 1.21\n');
      writeFileSync(join(dir, 'main.go'), source);
      const r = await run(compiler, ['build', '-trimpath', '-o', out, '.'], dir, { ...process.env, CGO_ENABLED: '0', GOFLAGS: '-mod=mod', GOTOOLCHAIN: 'local' });
      return r.status === 0 ? null : r.output;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
});

// ------------------------------------------------------------------ Rust

const RUST_HEAD = `#![allow(unused_imports, unused_variables, unused_mut, dead_code, unreachable_code)]
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::io::{Read, Write};

const OF_MARK: &str = ${JSON.stringify(MARK)};

/// Métodos de ayuda sobre el evento (un serde_json::Value).
pub trait EventExt {
    fn set_response(&mut self, content: Value, status_code: u16, content_type: &str);
    fn set_request(&mut self, request: Value);
}
impl EventExt for Value {
    fn set_response(&mut self, content: Value, status_code: u16, content_type: &str) {
        let ct = if content_type.is_empty() { "application/json" } else { content_type };
        self["response"] = json!({ "content": content, "status_code": status_code, "content_type": ct });
    }
    fn set_request(&mut self, request: Value) { self["request"] = request; }
}

pub struct Store { pub data: Map<String, Value> }
impl Store {
    pub fn get(&self, key: &str) -> Option<&Value> { self.data.get(key) }
    pub fn set(&mut self, key: &str, value: Value) { self.data.insert(key.to_string(), value); }
}

pub struct ApiResponse { pub status_code: u16, pub content: Value, pub headers: Vec<(String, String)> }

/// Llama a la API de esta instancia (rutas como "db/_table/x") o a URLs http:// externas.
/// Las URLs https:// externas no están soportadas (no hay dependencias de TLS).
pub struct Api { token: String, base: String, prefix: String }
impl Api {
    pub fn get(&self, path: &str) -> Result<ApiResponse, String> { self.call("GET", path, None, &[]) }
    pub fn post(&self, path: &str, payload: Value) -> Result<ApiResponse, String> { self.call("POST", path, Some(payload), &[]) }
    pub fn put(&self, path: &str, payload: Value) -> Result<ApiResponse, String> { self.call("PUT", path, Some(payload), &[]) }
    pub fn patch(&self, path: &str, payload: Value) -> Result<ApiResponse, String> { self.call("PATCH", path, Some(payload), &[]) }
    pub fn delete(&self, path: &str) -> Result<ApiResponse, String> { self.call("DELETE", path, None, &[]) }

    pub fn call(&self, method: &str, path: &str, payload: Option<Value>, headers: &[(&str, &str)]) -> Result<ApiResponse, String> {
        let path = path.trim();
        let internal = !(path.starts_with("http://") || path.starts_with("https://"));
        let url = if internal {
            let mut p = if path.starts_with('/') { path.to_string() } else { format!("/{}", path) };
            if !p.starts_with(&format!("{}/", self.prefix)) { p = format!("{}{}", self.prefix, p); }
            format!("{}{}", self.base.trim_end_matches('/'), p)
        } else { path.to_string() };
        let rest = url.strip_prefix("http://").ok_or_else(|| "only http:// URLs are supported in Rust scripts".to_string())?;
        let (hostport, target) = match rest.find('/') { Some(i) => (&rest[..i], &rest[i..]), None => (rest, "/") };
        let addr = if hostport.contains(':') { hostport.to_string() } else { format!("{}:80", hostport) };
        let body = payload.map(|p| p.to_string()).unwrap_or_default();
        let mut req = format!("{} {} HTTP/1.1\\r\\nHost: {}\\r\\nConnection: close\\r\\nAccept: application/json\\r\\nContent-Length: {}\\r\\n", method, target, hostport, body.len());
        if !body.is_empty() { req.push_str("Content-Type: application/json\\r\\n"); }
        if internal { req.push_str(&format!("X-DreamFactory-Script-Token: {}\\r\\n", self.token)); }
        for (k, v) in headers { req.push_str(&format!("{}: {}\\r\\n", k, v)); }
        req.push_str("\\r\\n");
        req.push_str(&body);
        let mut stream = std::net::TcpStream::connect(&addr).map_err(|e| e.to_string())?;
        stream.write_all(req.as_bytes()).map_err(|e| e.to_string())?;
        let mut raw = Vec::new();
        stream.read_to_end(&mut raw).map_err(|e| e.to_string())?;
        let split = raw.windows(4).position(|w| w == b"\\r\\n\\r\\n").ok_or("invalid HTTP response")?;
        let head = String::from_utf8_lossy(&raw[..split]).to_string();
        let mut data = raw[split + 4..].to_vec();
        let mut lines = head.split("\\r\\n");
        let status_code = lines.next().and_then(|l| l.split_whitespace().nth(1)).and_then(|s| s.parse().ok()).unwrap_or(500);
        let headers: Vec<(String, String)> = lines.filter_map(|l| l.split_once(':').map(|(k, v)| (k.trim().to_string(), v.trim().to_string()))).collect();
        if headers.iter().any(|(k, v)| k.eq_ignore_ascii_case("transfer-encoding") && v.contains("chunked")) { data = dechunk(&data); }
        let content = serde_json::from_slice(&data).unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&data).to_string()));
        Ok(ApiResponse { status_code, content, headers })
    }
}

fn dechunk(data: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < data.len() {
        let Some(end) = data[i..].windows(2).position(|w| w == b"\\r\\n") else { break };
        let size = usize::from_str_radix(String::from_utf8_lossy(&data[i..i + end]).split(';').next().unwrap_or("0").trim(), 16).unwrap_or(0);
        i += end + 2;
        if size == 0 || i + size > data.len() { break; }
        out.extend_from_slice(&data[i..i + size]);
        i += size + 2;
    }
    out
}

pub struct Platform { pub api: Api, pub config: Value, pub session: Value, pub store: Store }

fn run(event: &mut Value, platform: &mut Platform) -> Value {
`;

const RUST_TAIL = `
    Value::Null
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).expect("stdin");
    let mut inp: Value = serde_json::from_str(&input).expect("json");
    let mut event = inp["event"].take();
    if event.is_null() { event = json!({}); }
    let p = inp["platform"].take();
    let store = match p.get("store") { Some(Value::Object(m)) => m.clone(), _ => Map::new() };
    let mut platform = Platform {
        api: Api {
            token: inp["token"].as_str().unwrap_or("").to_string(),
            base: inp["base"].as_str().unwrap_or("").to_string(),
            prefix: inp["prefix"].as_str().unwrap_or("").to_string(),
        },
        config: p.get("config").cloned().unwrap_or(Value::Null),
        session: p.get("session").cloned().unwrap_or(Value::Null),
        store: Store { data: store },
    };
    let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| run(&mut event, &mut platform)));
    match outcome {
        Ok(v) => { event["script_result"] = v; }
        Err(e) => {
            let msg = e.downcast_ref::<String>().cloned().or_else(|| e.downcast_ref::<&str>().map(|s| s.to_string())).unwrap_or_else(|| "panic".to_string());
            event["script_result"] = json!({ "error": msg });
            event["exception"] = json!({ "message": msg, "code": 500 });
        }
    }
    event["__store"] = Value::Object(platform.store.data);
    print!("\\n{}{}\\n", OF_MARK, event);
}
`;

export const rustEngine = compiledEngine({
  lang: 'rust',
  command: 'cargo',
  env: 'DF_CARGO_PATH',
  wrap(script) {
    const body = script.split('\n').map((l) => `    ${l}`).join('\n');
    return { source: RUST_HEAD + body + RUST_TAIL, offset: RUST_HEAD.split('\n').length - 1, indent: 4 };
  },
  async build(source, hash, out, compiler) {
    const root = join(compiledCacheRoot(), 'rust');
    const dir = join(root, `src-${hash}`);
    const name = `ofscript_${hash.slice(0, 16)}`;
    mkdirSync(join(dir, 'src'), { recursive: true });
    try {
      writeFileSync(join(dir, 'Cargo.toml'), `[package]\nname = "${name}"\nversion = "0.1.0"\nedition = "2021"\n\n[dependencies]\nserde_json = "1"\n\n[profile.release]\nopt-level = 2\ndebug = false\nincremental = false\n`);
      writeFileSync(join(dir, 'src', 'main.rs'), source);
      // Un solo target compartido: serde_json se compila una vez para todos los scripts.
      const target = join(root, 'target');
      const r = await run(compiler, ['build', '--release', '--quiet', '--message-format', 'short'], dir, { ...process.env, CARGO_TARGET_DIR: target, CARGO_TERM_COLOR: 'never' });
      if (r.status !== 0) return r.output;
      copyFileSync(join(target, 'release', name + (process.platform === 'win32' ? '.exe' : '')), out);
      rmSync(join(target, 'release', name), { force: true });
      return null;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
});

export const COMPILED_ENGINES = { go: goEngine, rust: rustEngine };
