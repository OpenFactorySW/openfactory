import { CodeOutlined, DeleteOutlined, SaveOutlined } from '@ant-design/icons';
import { Alert, Badge, Button, Card, Col, Empty, Form, Input, Popconfirm, Row as GridRow, Select, Space, Switch, Tree, Typography } from 'antd';
import type { DataNode } from 'antd/es/tree';
import { useMemo, useState } from 'react';
import { del, get, post, resources, type Row } from '../api';
import CodeEditor, { scriptLanguage } from '../components/CodeEditor';
import { servicesByGroup } from '../data';
import { useAction, useLoad } from '../hooks';

const STAGES = ['pre_process', 'post_process', 'queued'];
const TEMPLATES: Record<string, string> = {
  nodejs: "// event.request, event.response, platform.api, platform.session\nconsole.log(event.request.method);\n",
  typescript: "// Tipos disponibles: event, platform\nconst metodo: string = event.request.method;\nconsole.log(metodo);\n",
  v8js: "// event.request, event.response, platform.api\nvar_dump(event.request.method);\n",
  php: "<?php\n// $event['request'], $event['response'], $platform['api']\n",
  python: "# event.request, event.response, platform.api\nprint(event.request.method)\n",
};

/** Árbol de eventos: servicio → ruta → evento (endpoint.etapa). */
function buildTree(events: Row, service: string, scripts: Set<string>, params: Record<string, string>): DataNode[] {
  const paths = events?.[service] ?? {};
  return Object.entries(paths).map(([path, info]: [string, any]) => {
    const choices: Record<string, string[]> = info.parameter ?? {};
    const resolved = path.replace(/\{(\w+)\}/g, (m, k) => params[k] ?? m);
    const endpoints: string[] = (info.endpoints ?? []).map((e: string) => e.replace(/\{(\w+)\}/g, (m: string, k: string) => params[k] ?? m));
    const children: DataNode[] = endpoints.flatMap((e) => (info.type === 'event' ? [e] : STAGES.map((s) => `${e}.${s}`))).map((name) => ({
      key: name, isLeaf: true,
      title: <span>{scripts.has(name) ? <Badge status="success" /> : <Badge status="default" />} {name}</span>,
    }));
    const hasScript = children.some((c) => scripts.has(String(c.key)));
    return {
      key: `path:${path}`,
      title: <span>{hasScript ? <b>{resolved}</b> : resolved}{Object.keys(choices).length ? <span className="muted"> ({Object.entries(choices).map(([k, v]) => `${k}: ${v.length}`).join(', ')})</span> : null}</span>,
      children,
    };
  });
}

export default function Scripts() {
  const events = useLoad(() => get('system/event'));
  const scripts = useLoad(() => get('system/event_script', { fields: 'name,type,is_active' }).then(resources));
  const types = useLoad(() => get('system/script_type').then(resources));
  const fileServices = useLoad(() => servicesByGroup('File'));
  const [service, setService] = useState<string>('system');
  const [params, setParams] = useState<Record<string, string>>({});
  const [expanded, setExpanded] = useState<string[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [current, setCurrent] = useState<Row | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [form] = Form.useForm();
  const { run, busy } = useAction();
  const scriptNames = useMemo(() => new Set((scripts.data ?? []).map((s) => s.name as string)), [scripts.data]);
  const paramChoices = useMemo(() => {
    const out: Record<string, string[]> = {};
    for (const info of Object.values(events.data?.[service] ?? {}) as Row[]) for (const [k, v] of Object.entries(info.parameter ?? {})) out[k] = v as string[];
    return out;
  }, [events.data, service]);
  const type = Form.useWatch('type', form);

  const open = async (name: string) => {
    setSelected(name);
    if (scriptNames.has(name)) {
      const s = await run(() => get(`system/event_script/${encodeURIComponent(name)}`));
      if (s) { setCurrent(s); setIsNew(false); form.setFieldsValue(s); }
    } else {
      setCurrent({ name }); setIsNew(true);
      form.resetFields();
      form.setFieldsValue({ type: 'nodejs', is_active: true, allow_event_modification: false, content: TEMPLATES.nodejs });
    }
  };
  const save = async () => {
    const v = await form.validateFields();
    if (await run(() => post(`system/event_script/${encodeURIComponent(selected!)}`, { ...v, name: selected }), 'Script guardado')) { setIsNew(false); scripts.reload(); }
  };
  const remove = async () => {
    if (await run(() => del(`system/event_script/${encodeURIComponent(selected!)}`), 'Script borrado')) { setSelected(null); setCurrent(null); scripts.reload(); }
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <Typography.Title level={3} style={{ margin: 0 }}>Scripts</Typography.Title>
          <Typography.Text type="secondary">Scripts que corren antes o después de cada llamada a la API, o en cola.</Typography.Text>
        </div>
        <Space>
          <Select showSearch style={{ width: 200 }} value={service} onChange={(s) => { setService(s); setParams({}); setExpanded([]); }}
            options={Object.keys(events.data ?? {}).sort().map((s) => ({ value: s, label: s }))} />
          {Object.entries(paramChoices).map(([k, vals]) => (
            <Select key={k} allowClear showSearch style={{ width: 180 }} placeholder={`{${k}}`} value={params[k]}
              onChange={(v) => setParams((p) => ({ ...p, [k]: v }))} options={vals.map((v) => ({ value: v }))} />
          ))}
        </Space>
      </div>
      <GridRow gutter={16}>
        <Col xs={24} lg={8}>
          <Card size="small" title="Eventos" styles={{ body: { maxHeight: 'calc(100vh - 230px)', overflow: 'auto' } }} loading={events.loading}>
            {events.error && <Alert type="error" title={events.error} />}
            <Tree showLine blockNode selectedKeys={selected ? [selected] : []} expandedKeys={expanded} onExpand={(k) => setExpanded(k.map(String))}
              onSelect={(_k, info) => {
                const key = String(info.node.key);
                if (key.startsWith('path:')) setExpanded((e) => (e.includes(key) ? e.filter((x) => x !== key) : [...e, key]));
                else open(key);
              }}
              treeData={buildTree(events.data ?? {}, service, scriptNames, params)} />
          </Card>
        </Col>
        <Col xs={24} lg={16}>
          {!current ? <Card><Empty image={<CodeOutlined style={{ fontSize: 48, color: '#bbb' }} />} description="Elige un evento para ver o escribir su script" /></Card> : (
            <Card size="small" title={<Space><span className="mono">{selected}</span>{isNew && <Typography.Text type="secondary">(nuevo)</Typography.Text>}</Space>}
              extra={<Space>
                {!isNew && <Popconfirm title="¿Borrar este script?" onConfirm={remove}><Button danger icon={<DeleteOutlined />}>Borrar</Button></Popconfirm>}
                <Button type="primary" icon={<SaveOutlined />} loading={busy} onClick={save}>Guardar</Button>
              </Space>}>
              <Form form={form} layout="vertical">
                <Space wrap size="large">
                  <Form.Item name="type" label="Lenguaje">
                    <Select style={{ width: 180 }} options={(types.data ?? []).map((t) => ({ value: t.name, label: t.label }))}
                      onChange={(t) => { const c = form.getFieldValue('content'); if (!c || Object.values(TEMPLATES).includes(c)) form.setFieldValue('content', TEMPLATES[t] ?? ''); }} />
                  </Form.Item>
                  <Form.Item name="is_active" label="Activo" valuePropName="checked"><Switch /></Form.Item>
                  <Form.Item name="allow_event_modification" label="Puede modificar el evento" valuePropName="checked"><Switch /></Form.Item>
                </Space>
                <Form.Item name="content"><CodeEditor language={scriptLanguage(type)} height={440} /></Form.Item>
                <Space wrap>
                  <Form.Item name="storage_service_id" label="Leer de un servicio de archivos (opcional)">
                    <Select allowClear style={{ width: 240 }} options={(fileServices.data ?? []).map((s) => ({ value: s.id, label: s.name }))} />
                  </Form.Item>
                  <Form.Item name="storage_path" label="Ruta del archivo"><Input style={{ width: 280 }} /></Form.Item>
                </Space>
              </Form>
            </Card>
          )}
        </Col>
      </GridRow>
    </div>
  );
}
