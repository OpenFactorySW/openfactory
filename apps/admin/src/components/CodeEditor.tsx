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
try {
  const ts = (monaco as unknown as { typescript?: { typescriptDefaults: { addExtraLib(c: string, f: string): void }; javascriptDefaults: { addExtraLib(c: string, f: string): void } } }).typescript;
  ts?.typescriptDefaults.addExtraLib(SCRIPT_TYPES, 'ts:openfactory-script.d.ts');
  ts?.javascriptDefaults.addExtraLib(SCRIPT_TYPES, 'ts:openfactory-script.d.ts');
} catch { /* sin servicio de TypeScript */ }

/** Lenguaje de Monaco para un tipo de script de OpenFactory. */
export function scriptLanguage(type?: string | null): string {
  switch (type) {
    case 'nodejs': case 'v8js': return 'javascript';
    case 'typescript': return 'typescript';
    case 'php': return 'php';
    case 'python': case 'python3': return 'python';
    case 'json': return 'json';
    case 'yaml': return 'yaml';
    default: return type ?? 'plaintext';
  }
}

export default function CodeEditor({ value, onChange, language = 'javascript', height = 420, readOnly = false }: {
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
