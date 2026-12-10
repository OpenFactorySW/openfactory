import { DeleteOutlined, EditOutlined, PlusOutlined, ReloadOutlined, TableOutlined } from '@ant-design/icons';
import { Alert, Button, Checkbox, Drawer, Empty, Spin, Form, Input, InputNumber, Popconfirm, Select, Space, Table, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { del, get, patch, post, resources, type Row } from '../api';
import ServicePicker from '../components/ServicePicker';
import { useAction, useLoad } from '../hooks';
import { t as tr } from '../i18n';

function cellText(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

/** Form.Item le pasa id, value/checked y onChange: hay que reenviarlos al control. */
function FieldInput({ f, ...rest }: { f: Row } & Record<string, unknown>) {
  const p = rest as Record<string, never>;
  if (f.type === 'boolean') return <Checkbox {...p} />;
  if (['integer', 'bigint', 'smallint', 'float', 'double', 'decimal', 'money', 'id'].includes(f.type)) return <InputNumber {...p} style={{ width: '100%' }} disabled={f.auto_increment} />;
  if (f.type === 'text' || f.type === 'array') return <Input.TextArea {...p} autoSize={{ minRows: 2, maxRows: 8 }} />;
  return <Input {...p} disabled={f.auto_increment || /^timestamp_on|^user_id_on/.test(f.type)} />;
}

export default function Data() {
  const [service, setService] = useState<string>();
  const [table, setTable] = useState<string>();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [filter, setFilter] = useState('');
  const [order, setOrder] = useState<string>();
  const [tableSearch, setTableSearch] = useState('');
  const [editing, setEditing] = useState<Row | null | undefined>(undefined);
  const [form] = Form.useForm();
  const { run, busy } = useAction();
  const tables = useLoad(() => (service ? get(`${service}/_table`).then((d) => resources(d).map((t: Row) => t.name as string)) : Promise.resolve([])), [service]);
  const schema = useLoad(() => (service && table ? get(`${service}/_schema/${encodeURIComponent(table)}`) : Promise.resolve(null)), [service, table]);
  const rows = useLoad(() => (service && table
    ? get(`${service}/_table/${encodeURIComponent(table)}`, { limit: pageSize, offset: (page - 1) * pageSize, include_count: true, filter: filter || undefined, order })
    : Promise.resolve({ resource: [] })), [service, table, page, pageSize, filter, order]);
  useEffect(() => { setPage(1); }, [service, table, filter]);

  const fields: Row[] = schema.data?.field ?? [];
  const pk: string = schema.data?.primary_key?.[0] ?? fields.find((f) => f.is_primary_key)?.name ?? 'id';
  const data = resources(rows.data);
  const columnsFrom = fields.length ? fields.map((f) => f.name as string) : Object.keys(data[0] ?? {});
  const total = Number(rows.data?.meta?.count ?? data.length);
  const base = `${service}/_table/${encodeURIComponent(table ?? '')}`;

  const open = (r: Row | null) => {
    form.resetFields();
    const v: Row = {};
    for (const [k, val] of Object.entries(r ?? {})) v[k] = val !== null && typeof val === 'object' ? JSON.stringify(val) : val;
    form.setFieldsValue(v);
    setEditing(r);
  };
  const save = async () => {
    const v = await form.validateFields();
    const body: Row = {};
    for (const [k, val] of Object.entries(v)) {
      if (val === undefined) continue;
      const f = fields.find((x) => x.name === k);
      if (!editing && f?.auto_increment && (val === null || val === '')) continue;
      body[k] = typeof val === 'string' && /^[[{]/.test(val.trim()) ? (() => { try { return JSON.parse(val); } catch { return val; } })() : val;
    }
    const ok = editing ? await run(() => patch(`${base}/${encodeURIComponent(editing[pk])}`, body), tr("Registro guardado"))
      : await run(() => post(base, { resource: [body] }), tr("Registro creado"));
    if (ok) { setEditing(undefined); rows.reload(); }
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <Typography.Title level={3} style={{ margin: 0 }}>{tr("Datos")}</Typography.Title>
          <Typography.Text type="secondary">{tr("Ver y editar registros de las tablas.")}</Typography.Text>
        </div>
        <Space wrap>
          <ServicePicker groups={['Database']} value={service} onChange={(n) => { setService(n); setTable(undefined); }} />
          <Select showSearch placeholder={tables.data ? tr("Tabla ({0})", tables.data.length) : tr("Tabla")} style={{ width: 220 }} value={table} onChange={setTable} loading={tables.loading} options={(tables.data ?? []).map((t) => ({ value: t }))} />
        </Space>
      </div>
      {!service ? <Empty description={tr("Elige un servicio de base de datos")} /> : !table ? (
        tables.loading ? <div style={{ textAlign: 'center', padding: 48 }}><Spin /></div>
          : tables.error ? <Alert type="error" showIcon message={tr("No se pudieron leer las tablas de {0}", service)} description={tables.error} />
            : !(tables.data ?? []).length ? (
              <Empty description={<>{tr("El servicio")}{' '}<b>{service}</b>{' '}{tr("no tiene tablas visibles. Revisa la base de datos y el esquema configurados en el servicio, y que el usuario tenga permisos sobre ellas.")}</>} />
            ) : (
              <div>
                <Space style={{ marginBottom: 12 }}>
                  <Input.Search allowClear placeholder={tr("Buscar tabla")} style={{ width: 280 }} onChange={(e) => setTableSearch(e.target.value)} />
                  <Typography.Text type="secondary">{tables.data!.length}{' '}{tr("tablas en")}{' '}{service}{tr(". Elige una para ver sus registros.")}</Typography.Text>
                </Space>
                <div className="table-grid">
                  {tables.data!.filter((t) => t.toLowerCase().includes(tableSearch.toLowerCase())).map((t) => (
                    <Button key={t} className="table-chip" icon={<TableOutlined />} onClick={() => setTable(t)}>{t}</Button>
                  ))}
                </div>
              </div>
            )
      ) : (
        <>
          <Space style={{ marginBottom: 12 }} wrap>
            <Input.Search allowClear placeholder={tr("Filtro, por ejemplo: name like 'A%'")} style={{ width: 360 }} onSearch={setFilter} enterButton={tr("Filtrar")} />
            <Button icon={<ReloadOutlined />} onClick={rows.reload} />
            <Button type="primary" icon={<PlusOutlined />} onClick={() => open(null)}>{tr("Nuevo registro")}</Button>
          </Space>
          {(rows.error || schema.error) && <Typography.Paragraph type="danger">{rows.error ?? schema.error}</Typography.Paragraph>}
          <Table size="small" rowKey={(r) => cellText(r[pk]) || JSON.stringify(r)} loading={rows.loading} dataSource={data} scroll={{ x: 'max-content' }}
            pagination={{ current: page, pageSize, total, showSizeChanger: true, onChange: (p, s) => { setPage(p); setPageSize(s); } }}
            onChange={(_p, _f, sorter) => { const s = Array.isArray(sorter) ? sorter[0] : sorter; setOrder(s?.order ? `${String(s.field)} ${s.order === 'descend' ? 'desc' : 'asc'}` : undefined); }}
            columns={[
              ...columnsFrom.map((c) => ({ title: c, dataIndex: c, key: c, sorter: true, ellipsis: true, render: (v: unknown) => <span style={{ maxWidth: 320, display: 'inline-block', overflow: 'hidden', textOverflow: 'ellipsis' }}>{cellText(v)}</span> })),
              { title: '', key: '_a', fixed: 'right' as const, width: 90, render: (_: unknown, r: Row) => (
                <Space size={4}>
                  <Button size="small" icon={<EditOutlined />} onClick={() => open(r)} />
                  <Popconfirm title={tr("¿Borrar este registro?")} onConfirm={async () => { if (await run(() => del(`${base}/${encodeURIComponent(r[pk])}`), tr("Registro borrado"))) rows.reload(); }}>
                    <Button size="small" danger icon={<DeleteOutlined />} />
                  </Popconfirm>
                </Space>
              ) },
            ]} />
        </>
      )}
      <Drawer open={editing !== undefined} onClose={() => setEditing(undefined)} width={560} title={editing ? tr("Registro {0}", cellText(editing[pk])) : tr("Nuevo registro")}
        extra={<Button type="primary" loading={busy} onClick={save}>{tr("Guardar")}</Button>} destroyOnHidden>
        <Form form={form} layout="vertical">
          {(fields.length ? fields : columnsFrom.map((c) => ({ name: c, type: 'string' }) as Row)).map((f) => (
            <Form.Item key={f.name} name={f.name} label={`${f.label ?? f.name}`} valuePropName={f.type === 'boolean' ? 'checked' : 'value'}
              rules={!f.allow_null && !f.auto_increment && f.default == null && editing === null && f.required ? [{ required: true }] : undefined}
              extra={<span className="muted">{f.db_type ?? f.type}</span>}>
              <FieldInput f={f} />
            </Form.Item>
          ))}
        </Form>
      </Drawer>
    </div>
  );
}
