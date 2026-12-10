import { DiffEditor } from '@monaco-editor/react';
import type * as monaco from 'monaco-editor';
// Comparte la configuración de Monaco (workers, sin CDN y tipos de los scripts).
import './MonacoEditor';

export interface MonacoDiffProps {
  original: string;
  modified: string;
  language?: string;
  height?: number | string;
  /** Recibe una función que devuelve el texto del lado derecho (editable) al momento de pedirlo. */
  onReady?: (getModified: () => string) => void;
}

/** Diferencias entre el código actual (izquierda) y el propuesto (derecha, editable). */
export default function MonacoDiff({ original, modified, language = 'javascript', height = 360, onReady }: MonacoDiffProps) {
  return (
    <div style={{ border: '1px solid #d9d9d9', borderRadius: 6, overflow: 'hidden' }} className="script-diff">
      <DiffEditor
        height={height}
        language={language}
        original={original}
        modified={modified}
        // Evita "TextModel got disposed before DiffEditorWidget model got reset" al cerrar el diff.
        keepCurrentOriginalModel
        keepCurrentModifiedModel
        onMount={(editor: monaco.editor.IStandaloneDiffEditor) => onReady?.(() => editor.getModifiedEditor().getValue())}
        options={{ minimap: { enabled: false }, fontSize: 13, renderSideBySide: true, originalEditable: false, readOnly: false, scrollBeyondLastLine: false, automaticLayout: true }}
      />
    </div>
  );
}
