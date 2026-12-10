import { DeleteOutlined, DownloadOutlined, EditOutlined, ExportOutlined, FileOutlined, FolderAddOutlined, FolderOutlined, ReloadOutlined, UploadOutlined } from '@ant-design/icons';
import { Breadcrumb, Button, Modal, Popconfirm, Space, Table, Tooltip, Typography, Upload, Input } from 'antd';
import { openViewer } from './Viewer';
import { useState } from 'react';
import { api, apiUrl, del, get, loadSession, post, resources, type Row } from '../api';
import CodeEditor from '../components/CodeEditor';
import ServicePicker from '../components/ServicePicker';
import { useAction, useLoad } from '../hooks';
import { t } from '../i18n';

const TEXT = /\.(txt|md|json|js|mjs|ts|tsx|jsx|css|html?|xml|ya?ml|csv|php|py|sql|ini|env|sh|svg|log)$/i;

function langOf(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  return ({ js: 'javascript', mjs: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript', json: 'json', css: 'css', html: 'html', htm: 'html', xml: 'xml', yml: 'yaml', yaml: 'yaml', md: 'markdown', php: 'php', py: 'python', sql: 'sql', sh: 'shell', svg: 'xml' } as Record<string, string>)[ext] ?? 'plaintext';
}

function size(n?: number): string {
  if (n === undefined || n === null) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export default function Files() {
  const [service, setService] = useState<string>();
  const [path, setPath] = useState('');
  const [editor, setEditor] = useState<{ path: string; content: string } | null>(null);
  const { run, busy } = useAction();
  const list = useLoad(() => (service ? get(`${service}/${path}`).then(resources) : Promise.resolve([])), [service, path]);
  const enc = (p: string) => p.split('/').map(encodeURIComponent).join('/');

  const download = async (r: Row) => {
    const res = await fetch(apiUrl(`${service}/${enc(r.path)}`, { download: true }), { headers: { 'X-DreamFactory-Session-Token': loadSession()?.session_token ?? '' } });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(await res.blob());
    a.download = r.name;
    a.click();
  };
  const openText = async (r: Row) => {
    const res = await api<Response>(`${service}/${enc(r.path)}`, { raw: true });
    setEditor({ path: r.path, content: await res.text() });
  };
  const newFolder = () => {
    let name = '';
    Modal.confirm({
      title: t("Nueva carpeta"), content: <Input autoFocus placeholder={t("Nombre")} onChange={(e) => { name = e.target.value; }} />, okText: t("Crear"), cancelText: t("Cancelar"),
      onOk: async () => { if (name && await run(() => post(`${service}/${enc(path + name)}/`), t("Carpeta creada"))) list.reload(); },
    });
  };
  const crumbs = path.split('/').filter(Boolean);

  return (
    <div>
      <div className="page-head">
        <div>
          <Typography.Title level={3} style={{ margin: 0 }}>{t("Archivos")}</Typography.Title>
          <Typography.Text type="secondary">{t("Explorar, subir y editar archivos de los servicios de archivos.")}</Typography.Text>
        </div>
        <Space wrap>
          <ServicePicker groups={['File']} value={service} onChange={(n) => { setService(n); setPath(''); }} />
          <Button icon={<FolderAddOutlined />} disabled={!service} onClick={newFolder}>{t("Carpeta")}</Button>
          <Upload showUploadList={false} multiple disabled={!service}
            customRequest={async ({ file, onSuccess, onError }) => {
              const fd = new FormData();
              fd.append('files', file as File);
              const ok = await run(() => post(`${service}/${enc(path)}`, fd), t("Subido {0}", (file as File).name));
              if (ok) { onSuccess?.(ok); list.reload(); } else onError?.(new Error('upload'));
            }}>
            <Button type="primary" icon={<UploadOutlined />} disabled={!service}>{t("Subir")}</Button>
          </Upload>
          <Button icon={<ReloadOutlined />} onClick={list.reload} />
        </Space>
      </div>
      <Breadcrumb style={{ marginBottom: 12 }} items={[
        { title: <a onClick={() => setPath('')}>{service ?? '/'}</a> },
        ...crumbs.map((c, i) => ({ title: <a onClick={() => setPath(crumbs.slice(0, i + 1).join('/') + '/')}>{c}</a> })),
      ]} />
      {list.error && <Typography.Paragraph type="danger">{list.error}</Typography.Paragraph>}
      <Table size="middle" rowKey="path" loading={list.loading} dataSource={list.data ?? []} pagination={{ pageSize: 50, hideOnSinglePage: true }}
        columns={[
          { title: t("Nombre"), dataIndex: 'name', sorter: (a, b) => (a.type === b.type ? String(a.name).localeCompare(String(b.name)) : a.type === 'folder' ? -1 : 1), defaultSortOrder: 'ascend',
            render: (v: string, r: Row) => r.type === 'folder'
              ? <a onClick={() => setPath(r.path.endsWith('/') ? r.path : `${r.path}/`)}><FolderOutlined /> {v}</a>
              : <span><FileOutlined /> {v}</span> },
          { title: t("Tipo"), dataIndex: 'content_type', width: 200 },
          { title: t("Tamaño"), dataIndex: 'content_length', width: 110, render: (v: number) => size(v) },
          { title: t("Modificado"), dataIndex: 'last_modified', width: 240 },
          { title: '', key: 'a', width: 160, render: (_: unknown, r: Row) => (
            <Space size={4}>
              {r.type === 'file' && TEXT.test(r.name) && <Button size="small" icon={<EditOutlined />} onClick={() => openText(r)} aria-label={t("Editar")} />}
              {r.type === 'file' && TEXT.test(r.name) && (
                <Tooltip title={t("Abrir en ventana nueva")}>
                  <Button size="small" icon={<ExportOutlined />} aria-label={t("Abrir en ventana nueva")} onClick={() => openViewer('file', { service: service!, path: r.path })} />
                </Tooltip>
              )}
              {r.type === 'file' && <Button size="small" icon={<DownloadOutlined />} onClick={() => download(r)} />}
              <Popconfirm title={t("¿Borrar {0}{1}?", r.name, r.type === 'folder' ? t(' y todo su contenido') : '')} okText={t("Borrar")} cancelText={t("Cancelar")}
                onConfirm={async () => { if (await run(() => del(`${service}/${enc(r.path)}`, r.type === 'folder' ? { force: true } : undefined), t("Borrado"))) list.reload(); }}>
                <Button size="small" danger icon={<DeleteOutlined />} />
              </Popconfirm>
            </Space>
          ) },
        ]} />
      <Modal open={!!editor} width={900}
        title={editor && <Space>{editor.path}<Button size="small" type="link" icon={<ExportOutlined />} onClick={() => openViewer('file', { service: service!, path: editor.path })}>{t("Abrir en ventana nueva")}</Button></Space>} onCancel={() => setEditor(null)} okText={t("Guardar")} cancelText={t("Cerrar")} confirmLoading={busy}
        onOk={async () => {
          if (!editor) return;
          const ok = await run(() => api(`${service}/${enc(editor.path)}`, { method: 'PUT', body: new Blob([editor.content], { type: 'text/plain' }), headers: { 'Content-Type': 'text/plain' } }), t("Archivo guardado"));
          if (ok !== undefined) { setEditor(null); list.reload(); }
        }}>
        {editor && <CodeEditor value={editor.content} onChange={(c) => setEditor({ ...editor, content: c })} language={langOf(editor.path)} height={480} />}
      </Modal>
    </div>
  );
}
