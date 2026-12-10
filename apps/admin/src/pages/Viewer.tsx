import { DownloadOutlined, ReloadOutlined } from '@ant-design/icons';
import { Button, Empty, Input, Space, Switch, Tag, Typography } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { api, get, type Row } from '../api';
import { t as tr } from '../i18n';

/** URL del visor en ventana aparte (fuera del menú de la administración). */
export function viewerUrl(kind: 'file' | 'task-log', params: Record<string, string | number>): string {
  const q = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
  return `/admin/view/${kind}?${q}`;
}

/** Abre el visor en otra pestaña o ventana del navegador. */
export function openViewer(kind: 'file' | 'task-log', params: Record<string, string | number>): void {
  window.open(viewerUrl(kind, params), '_blank', 'noopener');
}

const enc = (p: string) => p.split('/').map(encodeURIComponent).join('/');

function lineClass(line: string): string | undefined {
  if (/\.(ERROR|CRITICAL|ALERT|EMERGENCY):/.test(line)) return 'log-line-error';
  if (/\.WARNING:/.test(line)) return 'log-line-warning';
  if (/\.DEBUG:/.test(line)) return 'log-line-debug';
  return undefined;
}

/** Visor de solo lectura para archivos de texto (logs) y el log de una tarea programada, a pantalla completa. */
export default function Viewer() {
  const loc = useLocation();
  const q = new URLSearchParams(loc.search);
  const kind = loc.pathname.replace(/^\/view\//, '');
  const service = q.get('service') ?? '';
  const path = q.get('path') ?? '';
  const taskId = q.get('id') ?? '';
  const title = kind === 'file' ? `${service}/${path}` : tr("Log de tarea {0}", taskId);

  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [follow, setFollow] = useState(true);
  const [loadedAt, setLoadedAt] = useState<Date | null>(null);
  const bottom = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      if (kind === 'file') {
        const res = await api<Response>(`${service}/${enc(path)}`, { raw: true });
        setText(await res.text());
      } else {
        const t = await get(`system/scheduler/${encodeURIComponent(taskId)}`, { related: 'task_log_by_task_id,task_run_by_task_id' });
        const log = ((t.task_log_by_task_id as Row[] | undefined) ?? [])[0];
        const runs = [...((t.task_run_by_task_id as Row[]) ?? [])].sort((a, b) => Number(a.id) - Number(b.id));
        const lines = runs.map((r) => `[${r.started_at}] ${r.finished_at ? r.status_code : tr('ejecutando')}${r.output ? `\n${r.output}` : ''}`);
        setText([tr("Tarea: {0} ({1} {2})", t.name, t.verb, t.component ?? ''), log ? tr("Último error ({0}):\n{1}", log.status_code, log.content) : tr("Sin errores pendientes."), '', tr('Historial:'), ...lines].join('\n'));
      }
      setError(null);
      setLoadedAt(new Date());
    } catch (e) { setError((e as Error).message); }
  }, [kind, service, path, taskId]);

  useEffect(() => { document.title = tr("{0} · OpenFactory", title); void load(); }, [load, title]);
  useEffect(() => {
    if (!follow) return;
    const t = setInterval(() => void load(), 5000);
    return () => clearInterval(t);
  }, [follow, load]);

  const lines = useMemo(() => {
    const all = (text ?? '').split('\n');
    if (!filter) return all;
    const f = filter.toLowerCase();
    return all.filter((l) => l.toLowerCase().includes(f));
  }, [text, filter]);

  useEffect(() => { if (follow) bottom.current?.scrollIntoView({ block: 'end' }); }, [lines, follow]);

  const download = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text ?? ''], { type: 'text/plain' }));
    a.download = kind === 'file' ? path.split('/').pop() || 'archivo.txt' : `tarea-${taskId}.log`;
    a.click();
  };

  return (
    <div className="viewer">
      <div className="viewer-head">
        <Typography.Text strong className="mono">{title}</Typography.Text>
        <Space wrap>
          <Input.Search allowClear placeholder={tr("Filtrar líneas")} style={{ width: 240 }} onChange={(e) => setFilter(e.target.value)} />
          <Space size={4}><Switch size="small" checked={follow} onChange={setFollow} aria-label={tr("Seguir")} /> <span>{tr("Seguir (cada 5 s)")}</span></Space>
          {loadedAt && <Typography.Text type="secondary">{loadedAt.toLocaleTimeString()}</Typography.Text>}
          {filter && <Tag>{lines.length}{' '}{tr("líneas")}</Tag>}
          <Button icon={<ReloadOutlined />} onClick={() => void load()} aria-label={tr("Recargar")} />
          <Button icon={<DownloadOutlined />} onClick={download} disabled={text === null}>{tr("Descargar")}</Button>
        </Space>
      </div>
      {error && <Typography.Paragraph type="danger" style={{ padding: 16 }}>{error}</Typography.Paragraph>}
      {text === null && !error ? null : text === '' ? <Empty style={{ marginTop: 48 }} description={tr("El archivo está vacío")} /> : (
        <pre className="mono viewer-body">
          {lines.map((l, i) => <div key={i} className={lineClass(l)}>{l || ' '}</div>)}
          <div ref={bottom} />
        </pre>
      )}
    </div>
  );
}
