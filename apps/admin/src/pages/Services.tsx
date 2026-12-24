import { ArrowLeftOutlined, DeleteOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Col, Form, Input, Popconfirm, Radio, Row as GridRow, Select, Space, Switch, Table, Tabs, Tag, Typography } from 'antd';
import { useMemo, useState } from 'react';
import { Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { del, get, patch, post, resources, type Row } from '../api';
import CodeEditor, { scriptLanguage } from '../components/CodeEditor';
import ScriptAssistant from '../components/ScriptAssistant';
import ConfigFields, { type Lists } from '../components/ConfigFields';
import MessagingInfo from '../components/MessagingInfo';
import ApiInfo from '../components/ApiInfo';
import ServiceGuide from '../components/ServiceGuide';
import { serviceTypes, servicesByGroup, type ServiceType } from '../data';
import { useAction, useLoad } from '../hooks';
import { t as tr } from '../i18n';

function ServiceList() {
  const nav = useNavigate();
  const types = useLoad(serviceTypes);
  const list = useLoad(() => get('system/service').then(resources));
  const [group, setGroup] = useState<string | undefined>();
  const [search, setSearch] = useState('');
  const { run } = useAction();
  const byName = useMemo(() => new Map((types.data ?? []).map((t) => [t.name, t])), [types.data]);
  const groups = useMemo(() => [...new Set((types.data ?? []).map((t) => t.group))].sort(), [types.data]);
  const rows = (list.data ?? []).filter((s) => (!group || byName.get(s.type)?.group === group) && (!search || `${s.name} ${s.label} ${s.type}`.toLowerCase().includes(search.toLowerCase())));
  return (
    <div>
      <div className="page-head">
        <div>
          <Typography.Title level={3} style={{ margin: 0 }}>{tr("Servicios")}</Typography.Title>
          <Typography.Text type="secondary">{tr("Bases de datos, archivos, correo, scripts, servicios remotos y autenticación expuestos en /api/v2.")}</Typography.Text>
        </div>
        <Space>
          <Select allowClear placeholder={tr("Grupo")} style={{ width: 170 }} value={group} onChange={setGroup} options={groups.map((g) => ({ value: g, label: g }))} />
          <Input.Search allowClear placeholder={tr("Buscar")} onChange={(e) => setSearch(e.target.value)} style={{ width: 200 }} />
          <Button icon={<ReloadOutlined />} onClick={list.reload} aria-label={tr("Recargar")} />
          <Button type="primary" icon={<PlusOutlined />} onClick={() => nav('/services/new')}>{tr("Nuevo servicio")}</Button>
        </Space>
      </div>
      <Table rowKey="id" loading={list.loading} dataSource={rows} pagination={{ pageSize: 25, hideOnSinglePage: true }}
        onRow={(r) => ({ onClick: () => nav(`/services/${r.id}`), style: { cursor: 'pointer' } })}
        columns={[
          { title: tr("Nombre"), dataIndex: 'name', sorter: (a, b) => a.name.localeCompare(b.name), render: (v: string) => <Typography.Text strong>{v}</Typography.Text> },
          { title: tr("Etiqueta"), dataIndex: 'label' },
          { title: tr("Tipo"), dataIndex: 'type', render: (t: string) => byName.get(t)?.label ?? t },
          { title: tr("Grupo"), key: 'group', render: (_: unknown, r: Row) => <Tag>{byName.get(r.type)?.group ?? '-'}</Tag> },
          { title: tr("Activo"), dataIndex: 'is_active', width: 80, render: (v: boolean) => (v ? <Tag color="green">{tr("Sí")}</Tag> : <Tag>{tr("No")}</Tag>) },
          { title: '', key: 'del', width: 60, render: (_: unknown, r: Row) => r.deletable === false ? null : (
            <span onClick={(e) => e.stopPropagation()}>
              <Popconfirm title={tr("¿Eliminar el servicio {0}?", r.name)} okText={tr("Eliminar")} cancelText={tr("Cancelar")}
                onConfirm={async () => { if (await run(() => del(`system/service/${r.id}`), tr("Servicio eliminado"))) list.reload(); }}>
                <Button size="small" danger icon={<DeleteOutlined />} />
              </Popconfirm>
            </span>
          ) },
        ]} />
    </div>
  );
}

/**
 * Script de un servicio tipo script: el asistente de IA (el mismo de la pantalla Scripts) sobre el editor de código.
 * Recibe value/onChange del Form.Item de config.content; nombre, descripción y definición se leen del formulario.
 */
function ServiceScriptEditor({ value, onChange, type }: { value?: string; onChange?: (v: string) => void; type: string }) {
  const form = Form.useFormInstance();
  const name = Form.useWatch('name', form) as string | undefined;
  const description = Form.useWatch('description', form) as string | undefined;
  const doc = Form.useWatch('doc_content', form) as string | undefined;
  return (
    <>
      <ScriptAssistant service={{ name: name?.trim() || 'my_service', description: description ?? null, doc: doc ?? null }}
        type={type} code={value ?? ''} error={null} onAccept={(c) => onChange?.(c)} />
      <CodeEditor value={value} onChange={onChange} language={scriptLanguage(type)} height={360} />
    </>
  );
}

function ServiceEditor() {
  const { id } = useParams();
  const isNew = id === 'new';
  const nav = useNavigate();
  const [form] = Form.useForm();
  const { run, busy } = useAction();
  const types = useLoad(serviceTypes);
  const lists = useLoad<Lists>(async () => ({
    roles: resources(await get('system/role', { fields: 'id,name' })),
    apps: resources(await get('system/app', { fields: 'id,name' })),
    fileServices: await servicesByGroup('File'),
  }));
  const [typeName, setTypeName] = useState<string | undefined>();
  const watchedName = Form.useWatch('name', form) as string | undefined;
  const svc = useLoad(async () => {
    if (isNew) return null;
    const s = await get(`system/service/${id}`, { related: 'service_doc_by_service_id' });
    const doc = (s.service_doc_by_service_id ?? [])[0];
    form.setFieldsValue({ ...s, doc_format: doc?.format ?? 0, doc_content: doc?.content ?? '' });
    setTypeName(s.type);
    return s as Row;
  }, [id]);
  const type: ServiceType | undefined = (types.data ?? []).find((t) => t.name === typeName);
  const isScript = type?.group === 'Script';
  const hasDoc = !!type && ((type as Row).service_definition_editable || ['Script', 'Remote Service'].includes(type.group));
  const editable = !svc.data || svc.data.mutable !== false;

  const save = async () => {
    const v = await form.validateFields();
    const body: Row = { name: v.name, label: v.label, description: v.description, is_active: v.is_active, type: typeName, config: v.config ?? {} };
    if (hasDoc) {
      const old = (svc.data?.service_doc_by_service_id ?? [])[0];
      if (v.doc_content) body.service_doc_by_service_id = [{ ...(old ? { id: old.id } : {}), format: v.doc_format ?? 0, content: v.doc_content }];
      else if (old) body.service_doc_by_service_id = [{ id: old.id, service_id: null }];
    }
    const r = await run(() => (isNew ? post('system/service', { resource: [body] }) : patch(`system/service/${id}`, body)), isNew ? tr("Servicio creado") : tr("Servicio guardado"));
    if (r) nav(isNew ? `/services/${resources(r)[0]?.id ?? ''}` : '/services');
  };

  const typeOptions = useMemo(() => {
    const groups = new Map<string, ServiceType[]>();
    for (const t of types.data ?? []) if (t.group !== 'System' && t.group !== 'User' && t.group !== 'API Doc') groups.set(t.group, [...(groups.get(t.group) ?? []), t]);
    return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([g, ts]) => ({ label: g, options: ts.map((t) => ({ value: t.name, label: `${t.label} (${t.name})` })) }));
  }, [types.data]);

  return (
    <div>
      <div className="page-head">
        <Space>
          <Button icon={<ArrowLeftOutlined />} onClick={() => nav('/services')} />
          <Typography.Title level={3} style={{ margin: 0 }}>{isNew ? tr("Nuevo servicio") : svc.data?.name ?? '…'}</Typography.Title>
          {type && <Tag>{type.label}</Tag>}
        </Space>
        <Space>
          <Button onClick={() => nav('/services')}>{tr("Cancelar")}</Button>
          <Button type="primary" loading={busy} onClick={save} disabled={!typeName || !editable}>{tr("Guardar")}</Button>
        </Space>
      </div>
      {svc.error && <Alert type="error" title={svc.error} showIcon />}
      {!editable && <Alert type="info" showIcon title={tr("Este servicio es del sistema y no se puede modificar.")} style={{ marginBottom: 12 }} />}
      {!isNew && svc.data && typeName && <MessagingInfo name={String(svc.data.name)} type={typeName} />}
      {!isNew && svc.data && typeName && <ApiInfo name={String(svc.data.name)} type={typeName} />}
      <Card loading={svc.loading && !isNew}>
        <Form form={form} layout="vertical" initialValues={{ is_active: true, config: {}, doc_format: 0 }} disabled={!editable}>
          {isNew && (
            <Form.Item label={tr("Tipo de servicio")} required>
              <Select showSearch optionFilterProp="label" placeholder={tr("Elige un tipo")} value={typeName}
                onChange={(t) => { setTypeName(t); form.setFieldValue('config', {}); }} options={typeOptions} style={{ maxWidth: 480 }} />
              {type && <Typography.Paragraph type="secondary" style={{ marginTop: 6 }}>{type.description}</Typography.Paragraph>}
            </Form.Item>
          )}
          {typeName && (
            <Tabs items={[
              { key: 'info', label: tr("Información"), forceRender: true, children: (
                <GridRow gutter={16}>
                  <Col xs={24} md={12}><Form.Item name="name" label={tr("Nombre (ruta en la API)")} rules={[{ required: true, pattern: /^[a-zA-Z0-9_-]+$/, message: tr("Solo letras, números, guion y guion bajo") }]}><Input addonBefore="/api/v2/" /></Form.Item></Col>
                  <Col xs={24} md={12}><Form.Item name="label" label={tr("Etiqueta")}><Input /></Form.Item></Col>
                  <Col span={24}><Form.Item name="description" label={tr("Descripción")}><Input.TextArea rows={2} /></Form.Item></Col>
                  <Col span={24}><Form.Item name="is_active" label={tr("Activo")} valuePropName="checked"><Switch /></Form.Item></Col>
                </GridRow>
              ) },
              { key: 'config', label: tr("Configuración"), forceRender: true, children: (type?.config_schema?.length
                ? <div style={{ maxWidth: 900 }}><ConfigFields schema={type.config_schema} lists={lists.data ?? { roles: [], apps: [], fileServices: [] }} scriptType={isScript ? typeName : undefined}
                  scriptEditor={isScript && typeName ? <ServiceScriptEditor type={typeName} /> : undefined} /></div>
                : <Typography.Text type="secondary">{tr("Este tipo no tiene configuración.")}</Typography.Text>) },
              { key: 'guide', label: tr("Guía"), children: <ServiceGuide type={typeName} name={watchedName || (svc.data?.name as string | undefined)} label={type?.label} /> },
              ...(hasDoc ? [{ key: 'doc', label: tr("Definición del servicio"), forceRender: true, children: (
                <>
                  <Typography.Paragraph type="secondary">{tr("Documento OpenAPI que se publica en API Docs para este servicio.")}</Typography.Paragraph>
                  <Form.Item name="doc_format" label={tr("Formato")}><Radio.Group options={[{ value: 0, label: 'JSON' }, { value: 1, label: 'YAML' }]} /></Form.Item>
                  <Form.Item noStyle shouldUpdate={(a, b) => a.doc_format !== b.doc_format}>
                    {() => <Form.Item name="doc_content"><CodeEditor language={form.getFieldValue('doc_format') === 1 ? 'yaml' : 'json'} height={420} /></Form.Item>}
                  </Form.Item>
                </>
              ) }] : []),
            ]} />
          )}
        </Form>
      </Card>
    </div>
  );
}

export default function Services() {
  return (
    <Routes>
      <Route index element={<ServiceList />} />
      <Route path=":id" element={<ServiceEditor />} />
    </Routes>
  );
}
