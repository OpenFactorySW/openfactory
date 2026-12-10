import { Skeleton } from 'antd';
import { lazy, Suspense } from 'react';

// Monaco pesa varios MB: se carga aparte, solo cuando una pantalla muestra un editor.
const MonacoEditor = lazy(() => import('./MonacoEditor'));

/** Lenguaje de Monaco para un tipo de script de OpenFactory. */
export function scriptLanguage(type?: string | null): string {
  switch (type) {
    case 'nodejs': case 'v8js': return 'javascript';
    case 'typescript': return 'typescript';
    case 'php': return 'php';
    case 'python': case 'python3': return 'python';
    case 'rust': return 'rust';
    case 'go': return 'go';
    case 'json': return 'json';
    case 'yaml': return 'yaml';
    default: return type ?? 'plaintext';
  }
}

export interface CodeEditorProps { value?: string; onChange?: (v: string) => void; language?: string; height?: number | string; readOnly?: boolean }

export default function CodeEditor(props: CodeEditorProps) {
  const height = props.height ?? 420;
  return (
    <Suspense fallback={<div style={{ height, border: '1px solid #d9d9d9', borderRadius: 6, padding: 12 }}><Skeleton active paragraph={{ rows: 6 }} /></div>}>
      <MonacoEditor {...props} />
    </Suspense>
  );
}
