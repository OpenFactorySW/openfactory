import { DownloadOutlined, ExportOutlined, ImportOutlined, InboxOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Checkbox, Col, Form, Input, Row as GridRow, Select, Space, Tree, Typography, Upload } from 'antd';
import type { DataNode } from 'antd/es/tree';
import { useMemo, useState } from 'react';
import { ApiError, get, loadSession, post, type Row } from '../api';
import { servicesByGroup } from '../data';
import { useAction, useLoad } from '../hooks';
import { t } from '../i18n';

function label(item: unknown): string {
  if (item && typeof item === 'object') { const o = item as Row; return String(o.email ?? o.name ?? o.path ?? JSON.stringify(o)); }
  return String(item);
}

/** Árbol del manifiesto: servicio → tipo → elementos (las claves guardan la ruta para rearmar el manifiesto). */
function toTree(manifest: Row): DataNode[] {
  const services = (manifest?.service ?? {}) as Row;
  return Object.entries(services).map(([svc, content]) => {
    if (Array.isArray(content)) {
      return { key: `s|${svc}`, title: svc, children: content.map((it, i) => ({ key: `l|${svc}||${i}`, title: label(it) })) };
    }
    const groups = Object.entries(content as Row).filter(([, v]) => Array.isArray(v));
    return {
      key: `s|${svc}`, title: svc,
      children: groups.map(([type, items]) => ({ key: `t|${svc}|${type}`, title: type, children: (items as unknown[]).map((it, i) => ({ key: `l|${svc}|${type}|${i}`, title: label(it) })) })),
    };
  });
}

function buildManifest(manifest: Row, keys: string[]): Row {
  const out: Row = {};
  for (const k of keys) {
    if (!k.startsWith('l|')) continue;
    const [, svc, type, idx] = k.split('|');
    const src = manifest.service[svc];
    const item = type ? src[type][Number(idx)] : src[Number(idx)];
    if (type) { out[svc] ??= {}; (out[svc][type] ??= []).push(item); } else (out[svc] ??= []).push(item);
  }
  return out;
}

function Export() {
  const manifest = useLoad(() => get('system/package'));
  const files = useLoad(() => servicesByGroup('File'));
  const [checked, setChecked] = useState<string[]>([]);
  const [result, setResult] = useState<Row | null>(null);
  const [form] = Form.useForm();
  const { run, busy } = useAction();
  const tree = useMemo(() => toTree(manifest.data ?? {}), [manifest.data]);
  const doExport = async () => {
    const v = form.getFieldsValue();
    const body: Row = { service: buildManifest(manifest.data, checked), storage: { name: v.storage || 'files', folder: v.folder || '__EXPORTS' } };
    if (v.secured) { body.secured = true; body.password = v.password; }
    const r = await run(() => post('system/package', body), t("Paquete exportado"));
    if (r) setResult(r);
  };
  const download = async () => {
    if (!result?.path) return;
    const res = await fetch(String(result.path), { headers: { 'X-DreamFactory-Session-Token': loadSession()?.session_token ?? '' } });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(await res.blob());
    a.download = String(result.path).split('/').pop() ?? 'paquete.zip';
    a.click();
  };
  return (
    <Card title={<Space><ExportOutlined />{t("Exportar")}</Space>}>
      <Typography.Paragraph type="secondary">{t("Elige qué incluir. El paquete .zip se guarda en un servicio de archivos y desde ahí se descarga.")}</Typography.Paragraph>
      {manifest.error && <Alert type="error" title={manifest.error} />}
      <div style={{ maxHeight: 380, overflow: 'auto', border: '1px solid #f0f0f0', borderRadius: 6, padding: 8, marginBottom: 12 }}>
        <Tree checkable selectable={false} treeData={tree} checkedKeys={checked} onCheck={(k) => setChecked((Array.isArray(k) ? k : k.checked).map(String))} />
      </div>
      <Form form={form} layout="vertical" initialValues={{ storage: 'files', folder: '__EXPORTS' }}>
        <GridRow gutter={12}>
          <Col span={12}><Form.Item name="storage" label={t("Guardar en")}><Select options={(files.data ?? []).map((s) => ({ value: s.name, label: s.name }))} /></Form.Item></Col>
          <Col span={12}><Form.Item name="folder" label={t("Carpeta")}><Input /></Form.Item></Col>
        </GridRow>
        <Form.Item name="secured" valuePropName="checked"><Checkbox>{t("Cifrar con contraseña (incluye datos sensibles de los servicios)")}</Checkbox></Form.Item>
        <Form.Item noStyle shouldUpdate>{({ getFieldValue }) => getFieldValue('secured') ? <Form.Item name="password" label={t("Contraseña")} rules={[{ required: true }]}><Input.Password /></Form.Item> : null}</Form.Item>
      </Form>
      <Space>
        <Button type="primary" icon={<ExportOutlined />} loading={busy} disabled={!checked.some((k) => k.startsWith('l|'))} onClick={doExport}>{t("Exportar")}</Button>
        {result?.path && <Button icon={<DownloadOutlined />} onClick={download}>{t("Descargar")}</Button>}
      </Space>
      {result?.path && <Typography.Paragraph className="mono" style={{ marginTop: 12 }} copyable>{String(result.path)}</Typography.Paragraph>}
    </Card>
  );
}

interface IdConflict { resource: string; name: string; id: number; used_by: string }

/** Conflictos de ids que devuelve el servidor al importar con "conservar ids", si los hay. */
function idConflicts(e: unknown): IdConflict[] | null {
  if (!(e instanceof ApiError) || e.status !== 400) return null;
  const list = (e.body as Row)?.error?.context?.conflicts;
  return Array.isArray(list) && list.length ? (list as IdConflict[]) : null;
}

function Import() {
  const [file, setFile] = useState<File | null>(null);
  const [password, setPassword] = useState('');
  const [overwrite, setOverwrite] = useState(false);
  const [keepIds, setKeepIds] = useState(false);
  const [log, setLog] = useState<Row | null>(null);
  const { message, modal } = App.useApp();
  const [busy, setBusy] = useState(false);
  const send = (idConflict?: 'overwrite') => {
    const fd = new FormData();
    fd.append('files', file!);
    if (password) fd.append('password', password);
    const q: Record<string, string | boolean> = {};
    if (overwrite) q.overwrite = true;
    if (keepIds) q.keep_ids = true;
    if (idConflict) q.id_conflict = idConflict;
    return post('system/package', fd, Object.keys(q).length ? q : undefined);
  };
  const finish = async (p: Promise<Row>, retried = false) => {
    setBusy(true);
    try {
      const r = await p;
      message.success(t("Paquete importado"));
      setLog(r);
    } catch (e) {
      const conflicts = idConflicts(e);
      if (!conflicts || retried) { message.error((e as Error).message, 6); return; }
      // Ids ocupados: no se importó nada. Se pregunta si se sobrescriben esos registros o se cancela.
      modal.confirm({
        title: t("Hay ids ocupados en esta instancia"),
        width: 560,
        content: (
          <div>
            <Typography.Paragraph>{t("No se importó nada. Estos registros del paquete tienen un id que aquí ya usa otro registro:")}</Typography.Paragraph>
            <ul className="id-conflicts">
              {conflicts.map((c) => (
                <li key={`${c.resource}-${c.id}`}>
                  <span className="mono">{c.resource}</span> <b>{c.name}</b> {t("(id {0}) ocupa el lugar de", c.id)} <b>{c.used_by}</b>
                </li>
              ))}
            </ul>
            <Typography.Paragraph type="secondary">{t("Si sobrescribes, esos registros pasan a ser los del paquete con el mismo id (sus accesos y roles por app se reemplazan).")}</Typography.Paragraph>
          </div>
        ),
        okText: t("Sobrescribir e importar"),
        okButtonProps: { danger: true },
        cancelText: t("Cancelar importación"),
        onOk: () => finish(send('overwrite'), true),
      });
    } finally { setBusy(false); }
  };
  const doImport = () => { if (file) void finish(send()); };
  return (
    <Card title={<Space><ImportOutlined />{t("Importar")}</Space>}>
      <Typography.Paragraph type="secondary">{t("Paquetes .zip de OpenFactory o DreamFactory, o paquetes de app .dfpkg.")}</Typography.Paragraph>
      <Upload.Dragger maxCount={1} beforeUpload={(f) => { setFile(f); return false; }} onRemove={() => setFile(null)} accept=".zip,.dfpkg">
        <p className="ant-upload-drag-icon"><InboxOutlined /></p>
        <p>{t("Arrastra el paquete aquí o haz clic para elegirlo")}</p>
      </Upload.Dragger>
      <Space direction="vertical" style={{ marginTop: 12, width: '100%' }}>
        <Input.Password placeholder={t("Contraseña (si el paquete está cifrado)")} value={password} onChange={(e) => setPassword(e.target.value)} />
        <Checkbox checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)}>{t("Sobrescribir lo que ya existe")}</Checkbox>
        <Checkbox checked={keepIds} onChange={(e) => setKeepIds(e.target.checked)}>{t("Conservar los ids del paquete (roles, servicios, apps, usuarios…)")}</Checkbox>
        <Button type="primary" icon={<ImportOutlined />} disabled={!file} loading={busy} onClick={doImport}>{t("Importar")}</Button>
      </Space>
      {log && <pre className="mono" style={{ marginTop: 12, maxHeight: 240, overflow: 'auto', background: '#fafafa', padding: 8 }}>{JSON.stringify(log, null, 2)}</pre>}
    </Card>
  );
}

export default function Packages() {
  return (
    <div>
      <div className="page-head">
        <div>
          <Typography.Title level={3} style={{ margin: 0 }}>{t("Paquetes")}</Typography.Title>
          <Typography.Text type="secondary">{t("Exporta e importa servicios, apps, roles, esquemas, scripts y archivos entre instancias.")}</Typography.Text>
        </div>
      </div>
      <GridRow gutter={16}>
        <Col xs={24} lg={14}><Export /></Col>
        <Col xs={24} lg={10}><Import /></Col>
      </GridRow>
    </div>
  );
}
