import Editor, { loader } from '@monaco-editor/react';
import * as monaco from 'monaco-editor';
import EditorWorker from 'monaco-editor/editor/editor.worker?worker';
import JsonWorker from 'monaco-editor/language/json/json.worker?worker';
import TsWorker from 'monaco-editor/language/typescript/ts.worker?worker';

// Monaco se sirve desde la propia app (sin CDN), con sus workers.
(self as unknown as { MonacoEnvironment: unknown }).MonacoEnvironment = {
  getWorker(_: unknown, label: string) {
    if (label === 'json') return new JsonWorker();
    if (label === 'typescript' || label === 'javascript') return new TsWorker();
    return new EditorWorker();
  },
};
loader.config({ monaco });

// Tipos de los objetos que reciben los scripts de eventos y de servicio.
const SCRIPT_TYPES = `
interface OfRequest { method: string; parameters: Record<string, any>; headers: Record<string, any>; payload: any; content: string; content_type: string; uri: string; service: string; resource: string }
interface OfResponse { status_code: number; content: any; content_type: string; headers: Record<string, any> }
interface OfApi {
  get(path: string, options?: any, callback?: (body: any, response: any) => void): any;
  post(path: string, payload?: any, options?: any, callback?: (body: any, response: any) => void): any;
  put(path: string, payload?: any, options?: any, callback?: (body: any, response: any) => void): any;
  patch(path: string, payload?: any, options?: any, callback?: (body: any, response: any) => void): any;
  delete(path: string, payload?: any, options?: any, callback?: (body: any, response: any) => void): any;
  call(verb: string, path: string, payload?: any, options?: any): any;
}
declare const event: { request: OfRequest; response: OfResponse; resource: string; setRequest(r: Partial<OfRequest>): void; setReturn(content: any): void; setResponse(content: any, status?: number, contentType?: string): void };
declare const platform: { api: OfApi; config: Record<string, any>; session: Record<string, any>; store: { get(key: string, def?: any): any; set(key: string, value: any): void } };
`;
// Los scripts corren en el servidor. Por defecto Monaco carga también los tipos del navegador (DOM), cuyo `event`
// global obsoleto choca con el nuestro y sale tachado. Se carga solo ECMAScript, más lo que Node.js agrega.
const RUNTIME_TYPES = `
declare const console: { log(...a: any[]): void; info(...a: any[]): void; warn(...a: any[]): void; error(...a: any[]): void; debug(...a: any[]): void; [k: string]: any };
declare const process: any;
declare const require: any;
declare const module: any;
declare const exports: any;
declare const global: any;
declare const crypto: any;
declare const performance: any;
declare function fetch(input: any, init?: any): Promise<any>;
declare function setTimeout(fn: (...a: any[]) => void, ms?: number, ...a: any[]): any;
declare function setInterval(fn: (...a: any[]) => void, ms?: number, ...a: any[]): any;
declare function setImmediate(fn: (...a: any[]) => void, ...a: any[]): any;
declare function clearTimeout(t: any): void;
declare function clearInterval(t: any): void;
declare function clearImmediate(t: any): void;
declare function queueMicrotask(fn: () => void): void;
declare function structuredClone<T>(value: T, options?: any): T;
declare function atob(s: string): string;
declare function btoa(s: string): string;
${['Buffer', 'URL', 'URLSearchParams', 'TextEncoder', 'TextDecoder', 'AbortController', 'AbortSignal', 'Headers', 'Request', 'Response', 'FormData', 'Blob']
    .map((c) => `declare class ${c} { constructor(...a: any[]); static [k: string]: any; [k: string]: any }`).join('\n')}
`;
interface TsDefaults { addExtraLib(content: string, path: string): void; getCompilerOptions(): Record<string, unknown>; setCompilerOptions(o: Record<string, unknown>): void }
try {
  const ts = (monaco as unknown as { typescript?: { typescriptDefaults: TsDefaults; javascriptDefaults: TsDefaults } }).typescript;
  for (const d of ts ? [ts.typescriptDefaults, ts.javascriptDefaults] : []) {
    d.setCompilerOptions({ ...d.getCompilerOptions(), lib: ['esnext'] });
    d.addExtraLib(SCRIPT_TYPES, 'ts:openfactory-script.d.ts');
    d.addExtraLib(RUNTIME_TYPES, 'ts:openfactory-runtime.d.ts');
  }
} catch { /* sin servicio de TypeScript */ }

export default function MonacoEditor({ value, onChange, language = 'javascript', height = 420, readOnly = false }: {
  value?: string; onChange?: (v: string) => void; language?: string; height?: number | string; readOnly?: boolean;
}) {
  return (
    <div style={{ border: '1px solid #d9d9d9', borderRadius: 6, overflow: 'hidden' }}>
      <Editor
        height={height}
        language={language}
        value={value ?? ''}
        onChange={(v) => onChange?.(v ?? '')}
        options={{ minimap: { enabled: false }, fontSize: 13, readOnly, scrollBeyondLastLine: false, tabSize: 2, automaticLayout: true }}
      />
    </div>
  );
}
