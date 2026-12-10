import { DeleteOutlined, EditOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { Button, Card, Checkbox, Col, Drawer, Empty, Form, Input, InputNumber, List, Modal, Popconfirm, Row as GridRow, Select, Space, Table, Tabs, Tag, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { del, get, patch, post, resources, type Row } from '../api';
import CodeEditor from '../components/CodeEditor';
import ServicePicker from '../components/ServicePicker';
import { useAction, useLoad } from '../hooks';
import { t as tr } from '../i18n';

const TYPES = ['id', 'string', 'text', 'integer', 'bigint', 'smallint', 'float', 'double', 'decimal', 'money', 'boolean', 'date', 'time', 'datetime', 'timestamp', 'timestamp_on_create', 'timestamp_on_update', 'user_id', 'user_id_on_create', 'user_id_on_update', 'reference', 'binary'];

function FieldForm({ tables }: { tables: string[] }) {
  return (
    <>
      <GridRow gutter={12}>
        <Col span={12}><Form.Item name="name" label={tr("Nombre")} rules={[{ required: true }]}><Input /></Form.Item></Col>
        <Col span={12}><Form.Item name="label" label={tr("Etiqueta")}><Input /></Form.Item></Col>
        <Col span={12}><Form.Item name="type" label={tr("Tipo")} rules={[{ required: true }]}><Select showSearch options={TYPES.map((t) => ({ value: t }))} /></Form.Item></Col>
        <Col span={12}><Form.Item name="db_type" label={tr("Tipo nativo (opcional)")}><Input placeholder="varchar(50)" /></Form.Item></Col>
        <Col span={8}><Form.Item name="length" label={tr("Largo")}><InputNumber style={{ width: '100%' }} /></Form.Item></Col>
        <Col span={8}><Form.Item name="precision" label={tr("Precisión")}><InputNumber style={{ width: '100%' }} /></Form.Item></Col>
        <Col span={8}><Form.Item name="scale" label={tr("Escala")}><InputNumber style={{ width: '100%' }} /></Form.Item></Col>
        <Col span={24}><Form.Item name="default" label={tr("Valor por defecto")}><Input /></Form.Item></Col>
      </GridRow>
      <Space wrap>
        <Form.Item name="allow_null" valuePropName="checked" noStyle><Checkbox>{tr("Admite nulo")}</Checkbox></Form.Item>
        <Form.Item name="is_primary_key" valuePropName="checked" noStyle><Checkbox>{tr("Clave primaria")}</Checkbox></Form.Item>
        <Form.Item name="is_unique" valuePropName="checked" noStyle><Checkbox>{tr("Único")}</Checkbox></Form.Item>
        <Form.Item name="auto_increment" valuePropName="checked" noStyle><Checkbox>{tr("Autoincremental")}</Checkbox></Form.Item>
        <Form.Item name="is_foreign_key" valuePropName="checked" noStyle><Checkbox>{tr("Clave foránea")}</Checkbox></Form.Item>
      </Space>
      <Form.Item noStyle shouldUpdate>
        {({ getFieldValue }) => getFieldValue('is_foreign_key') || getFieldValue('type') === 'reference' ? (
          <GridRow gutter={12} style={{ marginTop: 12 }}>
            <Col span={12}><Form.Item name="ref_table" label={tr("Tabla referida")}><Select showSearch options={tables.map((t) => ({ value: t }))} /></Form.Item></Col>
            <Col span={12}><Form.Item name="ref_field" label={tr("Campo referido")}><Input placeholder="id" /></Form.Item></Col>
          </GridRow>
        ) : null}
      </Form.Item>
      <Form.Item name="description" label={tr("Descripción")} style={{ marginTop: 12 }}><Input.TextArea rows={2} /></Form.Item>
    </>
  );
}

function TableDetail({ service, table, tables, onDropped }: { service: string; table: string; tables: string[]; onDropped: () => void }) {
  const t = useLoad(() => get(`${service}/_schema/${encodeURIComponent(table)}`, { refresh: true }), [service, table]);
  const [field, setField] = useState<Row | null | undefined>(undefined);
  const [json, setJson] = useState('');
  const [form] = Form.useForm();
  const { run, busy } = useAction();
  useEffect(() => { if (t.data) setJson(JSON.stringify(t.data, null, 2)); }, [t.data]);
  const base = `${service}/_schema/${encodeURIComponent(table)}`;
  const saveField = async () => {
    const v = await form.validateFields();
    const ok = field ? await run(() => patch(`${base}/_field/${encodeURIComponent(field.name)}`, v), tr("Campo guardado"))
      : await run(() => post(`${base}/_field`, { resource: [v] }), tr("Campo agregado"));
    if (ok) { setField(undefined); t.reload(); }
  };
  return (
    <Card title={<Space>{table}{t.data?.is_view && <Tag>vista</Tag>}</Space>} loading={t.loading}
      extra={<Space>
        <Button icon={<ReloadOutlined />} onClick={t.reload} />
        <Popconfirm title={tr("¿Borrar la tabla {0} y todos sus datos?", table)} okText={tr("Borrar")} cancelText={tr("Cancelar")} onConfirm={async () => { if (await run(() => del(base), tr("Tabla borrada"))) onDropped(); }}>
          <Button danger icon={<DeleteOutlined />}>{tr("Borrar tabla")}</Button>
        </Popconfirm>
      </Space>}>
      {t.error && <Typography.Text type="danger">{t.error}</Typography.Text>}
      <Tabs items={[
        { key: 'fields', label: tr("Campos"), children: (
          <>
            <Table size="small" rowKey="name" pagination={false} dataSource={t.data?.field ?? []} columns={[
              { title: tr("Nombre"), dataIndex: 'name', render: (v: string, r: Row) => <Space>{v}{r.is_primary_key && <Tag color="gold">PK</Tag>}{r.is_foreign_key && <Tag color="blue">FK</Tag>}</Space> },
              { title: tr("Tipo"), dataIndex: 'type' },
              { title: tr("Nativo"), dataIndex: 'db_type', render: (v: string) => <span className="mono">{v}</span> },
              { title: tr("Nulo"), dataIndex: 'allow_null', width: 70, render: (v: boolean) => (v ? tr("sí") : tr("No").toLowerCase()) },
              { title: tr("Defecto"), dataIndex: 'default', render: (v: unknown) => (v === null || v === undefined ? '' : String(v)) },
              { title: tr("Referencia"), key: 'ref', render: (_: unknown, r: Row) => (r.ref_table ? `${r.ref_table}.${r.ref_field}` : '') },
              { title: '', key: 'a', width: 90, render: (_: unknown, r: Row) => (
                <Space size={4}>
                  <Button size="small" icon={<EditOutlined />} onClick={() => { form.resetFields(); form.setFieldsValue(r); setField(r); }} />
                  <Popconfirm title={tr("¿Borrar el campo {0}?", r.name)} onConfirm={async () => { if (await run(() => del(`${base}/_field/${encodeURIComponent(r.name)}`), tr("Campo borrado"))) t.reload(); }}>
                    <Button size="small" danger icon={<DeleteOutlined />} />
                  </Popconfirm>
                </Space>
              ) },
            ]} />
            <Button style={{ marginTop: 12 }} icon={<PlusOutlined />} onClick={() => { form.resetFields(); form.setFieldsValue({ type: 'string', allow_null: true }); setField(null); }}>{tr("Agregar campo")}</Button>
          </>
        ) },
        { key: 'related', label: tr("Relaciones ({0})", t.data?.related?.length ?? 0), children: (
          <Table size="small" rowKey="name" pagination={false} dataSource={t.data?.related ?? []} columns={[
            { title: tr("Nombre"), dataIndex: 'name' },
            { title: tr("Tipo"), dataIndex: 'type', render: (v: string) => <Tag>{v}</Tag> },
            { title: tr("Campo"), dataIndex: 'field' },
            { title: tr("Referencia"), key: 'ref', render: (_: unknown, r: Row) => `${r.ref_table}.${r.ref_field}` },
            { title: tr("Unión"), key: 'j', render: (_: unknown, r: Row) => (r.junction_table ? `${r.junction_table} (${r.junction_field} → ${r.junction_ref_field})` : '') },
            { title: tr("Virtual"), dataIndex: 'is_virtual', render: (v: boolean) => (v ? tr("sí") : '') },
          ]} />
        ) },
        { key: 'json', label: 'JSON', children: (
          <>
            <CodeEditor language="json" value={json} onChange={setJson} height={440} />
            <Button type="primary" style={{ marginTop: 12 }} loading={busy} onClick={async () => {
              let body: Row;
              try { body = JSON.parse(json); } catch { Modal.error({ title: tr("JSON inválido") }); return; }
              if (await run(() => patch(`${service}/_schema`, { resource: [body] }), tr("Esquema guardado"))) t.reload();
            }}>{tr("Guardar esquema")}</Button>
          </>
        ) },
      ]} />
      <Drawer open={field !== undefined} onClose={() => setField(undefined)} title={field ? tr("Campo {0}", field.name) : tr("Nuevo campo")} width={560}
        extra={<Button type="primary" loading={busy} onClick={saveField}>{tr("Guardar")}</Button>} destroyOnHidden>
        <Form form={form} layout="vertical"><FieldForm tables={tables} /></Form>
      </Drawer>
    </Card>
  );
}

export default function Schema() {
  const [service, setService] = useState<string>();
  const [table, setTable] = useState<string>();
  const [creating, setCreating] = useState(false);
  const [newJson, setNewJson] = useState('');
  const { run, busy } = useAction();
  const tables = useLoad(() => (service ? get(`${service}/_schema`, { refresh: true }).then((d) => resources(d).map((t: Row) => t.name as string)) : Promise.resolve([])), [service]);
  const template = (name: string) => JSON.stringify({ name, label: name, field: [{ name: 'id', type: 'id' }, { name: 'name', type: 'string', length: 100, allow_null: false }, { name: 'created_date', type: 'timestamp_on_create' }] }, null, 2);
  return (
    <div>
      <div className="page-head">
        <div>
          <Typography.Title level={3} style={{ margin: 0 }}>{tr("Esquema")}</Typography.Title>
          <Typography.Text type="secondary">{tr("Tablas, campos y relaciones de los servicios de base de datos.")}</Typography.Text>
        </div>
        <Space>
          <ServicePicker groups={['Database']} value={service} onChange={(n) => { setService(n); setTable(undefined); }} />
          <Button type="primary" icon={<PlusOutlined />} disabled={!service} onClick={() => { setNewJson(template('nueva_tabla')); setCreating(true); }}>{tr("Nueva tabla")}</Button>
        </Space>
      </div>
      <GridRow gutter={16}>
        <Col xs={24} md={6}>
          <Card size="small" title={tr("Tablas")} extra={<Button size="small" type="text" icon={<ReloadOutlined />} onClick={tables.reload} />} styles={{ body: { padding: 0, maxHeight: 'calc(100vh - 220px)', overflow: 'auto' } }}>
            {tables.error && <Typography.Text type="danger" style={{ padding: 12, display: 'block' }}>{tables.error}</Typography.Text>}
            <List size="small" loading={tables.loading} dataSource={tables.data ?? []} locale={{ emptyText: tr("Sin tablas") }}
              renderItem={(t) => <List.Item onClick={() => setTable(t)} style={{ cursor: 'pointer', paddingInline: 12, background: t === table ? '#e6f4f1' : undefined }}>{t}</List.Item>} />
          </Card>
        </Col>
        <Col xs={24} md={18}>
          {service && table ? <TableDetail key={`${service}/${table}`} service={service} table={table} tables={tables.data ?? []} onDropped={() => { setTable(undefined); tables.reload(); }} />
            : <Card><Empty description={tr("Elige una tabla")} /></Card>}
        </Col>
      </GridRow>
      <Modal open={creating} title={tr("Nueva tabla")} width={720} onCancel={() => setCreating(false)} okText={tr("Crear")} confirmLoading={busy}
        onOk={async () => {
          let body: Row;
          try { body = JSON.parse(newJson); } catch { Modal.error({ title: tr("JSON inválido") }); return; }
          if (await run(() => post(`${service}/_schema`, { resource: [body] }), tr("Tabla creada"))) { setCreating(false); tables.reload(); setTable(body.name); }
        }}>
        <Typography.Paragraph type="secondary">{tr("Define la tabla en JSON con el formato de DreamFactory (name, label, field[]).")}</Typography.Paragraph>
        <CodeEditor language="json" value={newJson} onChange={setNewJson} height={360} />
      </Modal>
    </div>
  );
}
