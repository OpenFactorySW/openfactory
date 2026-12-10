import { DeleteOutlined, EditOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { Button, Drawer, Form, Input, Popconfirm, Space, Table, Typography, type FormInstance, type TableColumnsType } from 'antd';
import { useMemo, useState, type ReactNode } from 'react';
import { del, get, patch, post, resources, type Row } from '../api';
import { useAction, useLoad } from '../hooks';
import { t } from '../i18n';

export interface CrudPageProps {
  title: string;
  description?: ReactNode;
  path: string;
  idField?: string;
  query?: Record<string, string | number | boolean>;
  /** Consulta al abrir un registro para editarlo (related, etc.). */
  editQuery?: Record<string, string | number | boolean>;
  columns: TableColumnsType<Row>;
  form: (form: FormInstance, record: Row | null) => ReactNode;
  toForm?: (record: Row) => Row;
  toPayload?: (values: Row, record: Row | null) => Row;
  /** PUT reemplaza (por defecto PATCH). */
  replace?: boolean;
  drawerWidth?: number;
  searchFields?: string[];
  extraActions?: ReactNode;
  rowActions?: (record: Row, reload: () => void) => ReactNode;
  newLabel?: string;
  /** Parámetros extra del guardado según el payload (las claves que empiezan con "__" no se envían). */
  saveQuery?: (payload: Row) => Record<string, string | number | boolean>;
}

export default function CrudPage(p: CrudPageProps) {
  const idField = p.idField ?? 'id';
  const list = useLoad(() => get(p.path, p.query).then((d) => resources(d)), [p.path]);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Row | null>(null);
  const [search, setSearch] = useState('');
  const [form] = Form.useForm();
  const { run, busy } = useAction();

  const openEditor = async (record: Row | null) => {
    let full = record;
    if (record && p.editQuery) full = (await run(() => get(`${p.path}/${encodeURIComponent(record[idField])}`, p.editQuery))) ?? record;
    setEditing(full);
    form.resetFields();
    form.setFieldsValue(full ? (p.toForm ? p.toForm(full) : full) : {});
    setOpen(true);
  };

  const save = async () => {
    const values = await form.validateFields();
    const payload: Row = p.toPayload ? p.toPayload(values, editing) : values;
    const query = { ...(p.editQuery ?? {}), ...(p.saveQuery?.(payload) ?? {}) };
    for (const k of Object.keys(payload)) if (k.startsWith('__')) delete payload[k];
    const ok = await run(async () => {
      if (editing) {
        const fn = p.replace ? (await import('../api')).put : patch;
        return fn(`${p.path}/${encodeURIComponent(editing[idField])}`, payload, query);
      }
      return post(p.path, { resource: [payload] }, query);
    }, editing ? t("Cambios guardados") : t("Creado"));
    if (ok) { setOpen(false); list.reload(); }
  };

  const remove = async (record: Row) => {
    const ok = await run(() => del(`${p.path}/${encodeURIComponent(record[idField])}`), t("Eliminado"));
    if (ok) list.reload();
  };

  const rows = useMemo(() => {
    const all = list.data ?? [];
    if (!search) return all;
    const s = search.toLowerCase();
    const fields = p.searchFields ?? ['name', 'label', 'email', 'path', 'description'];
    return all.filter((r) => fields.some((f) => String(r[f] ?? '').toLowerCase().includes(s)));
  }, [list.data, search, p.searchFields]);

  const columns: TableColumnsType<Row> = [
    ...p.columns,
    {
      title: '', key: '_actions', width: 130, align: 'right',
      render: (_: unknown, r: Row) => (
        <Space size={4}>
          {p.rowActions?.(r, list.reload)}
          <Button size="small" icon={<EditOutlined />} onClick={() => openEditor(r)} aria-label={t("Editar")} />
          <Popconfirm title={t("¿Eliminar este registro?")} okText={t("Eliminar")} cancelText={t("Cancelar")} onConfirm={() => remove(r)}>
            <Button size="small" danger icon={<DeleteOutlined />} aria-label={t("Eliminar")} />
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <div>
      <div className="page-head">
        <div>
          <Typography.Title level={3} style={{ margin: 0 }}>{p.title}</Typography.Title>
          {p.description && <Typography.Text type="secondary">{p.description}</Typography.Text>}
        </div>
        <Space>
          <Input.Search allowClear placeholder={t("Buscar")} onChange={(e) => setSearch(e.target.value)} style={{ width: 220 }} />
          {p.extraActions}
          <Button icon={<ReloadOutlined />} onClick={list.reload} aria-label={t("Recargar")} />
          <Button type="primary" icon={<PlusOutlined />} onClick={() => openEditor(null)}>{p.newLabel ?? t("Nuevo")}</Button>
        </Space>
      </div>
      {list.error && <Typography.Text type="danger">{list.error}</Typography.Text>}
      <Table rowKey={idField} size="middle" loading={list.loading} dataSource={rows} columns={columns} pagination={{ pageSize: 25, hideOnSinglePage: true }}
        onRow={(r) => ({ onDoubleClick: () => openEditor(r) })} />
      <Drawer
        title={editing ? t("Editar {0}", editing.name ?? editing.email ?? editing.path ?? editing[idField]) : p.newLabel ?? t("Nuevo")}
        open={open} onClose={() => setOpen(false)} width={p.drawerWidth ?? 560} destroyOnHidden
        extra={<Space><Button onClick={() => setOpen(false)}>{t("Cancelar")}</Button><Button type="primary" loading={busy} onClick={save}>{t("Guardar")}</Button></Space>}
      >
        <Form form={form} layout="vertical" requiredMark="optional">{open && p.form(form, editing)}</Form>
      </Drawer>
    </div>
  );
}
