import { CopyOutlined, DownloadOutlined, SyncOutlined } from '@ant-design/icons';
import { App as AntApp, Button, Form, Input, Radio, Select, Space, Switch, Tag, Tooltip, Typography } from 'antd';
import CrudPage from '../components/CrudPage';
import { apiUrl, get, loadSession, patch, resources, type Row } from '../api';
import { useAction, useLoad } from '../hooks';
import { servicesByGroup } from '../data';

const TYPES = [
  { value: 0, label: 'Sin almacenamiento (app nativa o remota)' },
  { value: 1, label: 'En un servicio de archivos' },
  { value: 2, label: 'En una URL' },
  { value: 3, label: 'En una ruta del servidor web' },
];

function ApiKey({ app, onChange }: { app: Row; onChange: () => void }) {
  const { message } = AntApp.useApp();
  const { run } = useAction();
  return (
    <Space size={4}>
      <Typography.Text className="mono">{String(app.api_key ?? '').slice(0, 12)}…</Typography.Text>
      <Tooltip title="Copiar API key"><Button size="small" type="text" icon={<CopyOutlined />} onClick={() => { void navigator.clipboard?.writeText(app.api_key); message.success('API key copiada'); }} /></Tooltip>
      <Tooltip title="Regenerar API key">
        <Button size="small" type="text" icon={<SyncOutlined />} onClick={async () => { await run(() => patch(`system/app/${app.id}`, { name: app.name }, { regenerate: true }), 'API key regenerada'); onChange(); }} />
      </Tooltip>
    </Space>
  );
}

export default function Apps() {
  const roles = useLoad(() => get('system/role', { fields: 'id,name' }).then(resources));
  const files = useLoad(() => servicesByGroup('File'));
  const download = async (r: Row) => {
    // Paquete de app (.dfpkg) con la sesión actual.
    const res = await fetch(apiUrl(`system/app/${r.id}`, { pkg: true, include_files: true }), { headers: { 'X-DreamFactory-Session-Token': loadSession()?.session_token ?? '' } });
    const blob = await res.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${r.name}.dfpkg`;
    a.click();
  };
  return (
    <CrudPage
      title="Apps"
      description="Cada app tiene su API key y un rol por defecto para los usuarios sin rol asignado."
      path="system/app"
      newLabel="Nueva app"
      columns={[
        { title: 'Nombre', dataIndex: 'name', sorter: (a, b) => String(a.name).localeCompare(String(b.name)) },
        { title: 'Descripción', dataIndex: 'description', ellipsis: true },
        { title: 'Tipo', dataIndex: 'type', width: 140, render: (t: number) => <Tag>{['Nativa', 'Archivos', 'URL', 'Servidor web'][t] ?? t}</Tag> },
        { title: 'Activa', dataIndex: 'is_active', width: 80, render: (v: boolean) => (v ? <Tag color="green">Sí</Tag> : <Tag>No</Tag>) },
        { title: 'API key', key: 'key', width: 210, render: (_: unknown, r: Row) => <ApiKey app={r} onChange={() => window.location.reload()} /> },
      ]}
      rowActions={(r) => <Tooltip title="Descargar paquete de app"><Button size="small" icon={<DownloadOutlined />} onClick={() => download(r)} /></Tooltip>}
      toForm={(r) => ({ ...r, type: r.type ?? 0 })}
      form={(form) => (
        <>
          <Form.Item name="name" label="Nombre" rules={[{ required: true, message: 'Nombre de la app' }]}><Input /></Form.Item>
          <Form.Item name="description" label="Descripción"><Input.TextArea rows={2} /></Form.Item>
          <Form.Item name="is_active" label="Activa" valuePropName="checked" initialValue={true}><Switch /></Form.Item>
          <Form.Item name="role_id" label="Rol por defecto"><Select allowClear options={(roles.data ?? []).map((r) => ({ value: r.id, label: r.name }))} placeholder="Sin rol" /></Form.Item>
          <Form.Item name="type" label="Dónde está la app" initialValue={0}><Radio.Group options={TYPES} style={{ display: 'flex', flexDirection: 'column' }} /></Form.Item>
          <Form.Item noStyle shouldUpdate={(a, b) => a.type !== b.type}>
            {() => {
              const t = form.getFieldValue('type');
              if (t === 1) return (
                <>
                  <Form.Item name="storage_service_id" label="Servicio de archivos" rules={[{ required: true }]}>
                    <Select options={(files.data ?? []).map((s) => ({ value: s.id, label: `${s.label || s.name} (${s.type})` }))} />
                  </Form.Item>
                  <Form.Item name="storage_container" label="Carpeta"><Input placeholder="applications" /></Form.Item>
                  <Form.Item name="path" label="Archivo de inicio"><Input placeholder="index.html" /></Form.Item>
                </>
              );
              if (t === 2) return <Form.Item name="url" label="URL" rules={[{ required: true }]}><Input placeholder="https://" /></Form.Item>;
              if (t === 3) return <Form.Item name="path" label="Ruta en el servidor web" rules={[{ required: true }]}><Input placeholder="/miapp/index.html" /></Form.Item>;
              return null;
            }}
          </Form.Item>
          <Form.Item name="requires_fullscreen" label="Pantalla completa en el launchpad" valuePropName="checked"><Switch /></Form.Item>
          <Form.Item name="allow_fullscreen_toggle" label="Permitir alternar pantalla completa" valuePropName="checked"><Switch /></Form.Item>
        </>
      )}
    />
  );
}
