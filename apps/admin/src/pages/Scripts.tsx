import { CodeOutlined, DeleteOutlined, SaveOutlined } from '@ant-design/icons';
import { Alert, Badge, Button, Card, Col, Collapse, Empty, Form, Input, Popconfirm, Row as GridRow, Select, Space, Switch, Table, Tag, Tooltip, Tree, Typography } from 'antd';
import type { DataNode } from 'antd/es/tree';
import { useMemo, useState } from 'react';
import { del, get, post, resources, type Row } from '../api';
import CodeEditor, { scriptLanguage } from '../components/CodeEditor';
import ScriptAssistant from '../components/ScriptAssistant';
import { serviceTypes, servicesByGroup, type ServiceType } from '../data';
import { useAction, useLoad } from '../hooks';
import { t as tr } from '../i18n';
import { scriptError } from '../scriptError';

const STAGES = ['pre_process', 'post_process', 'queued'];
const TEMPLATES: Record<string, string> = {
  nodejs: "// event.request, event.response, platform.api, platform.session\nconsole.log(event.request.method);\n",
  typescript: "// Available types: event, platform\nconst method: string = event.request.method;\nconsole.log(method);\n",
  v8js: "// event.request, event.response, platform.api\nvar_dump(event.request.method);\n",
  php: "<?php\n// $event['request'], $event['response'], $platform['api']\n",
  python: "# event.request, event.response, platform.api\nprint(event.request.method)\n",
  go: '// Body of func run(event Event, platform *Platform) any. Compiled when you save.\n// event.Get("request.method"), event.Set("response.content.x", v), event.SetResponse(...)\n// platform.Api.Get("db/_table/x"), platform.Store.Get/Set, platform.Config, platform.Session\n// Available without importing: fmt, strings, strconv, time, math, sort, errors.\nfmt.Println(event.Get("request.method"))\n',
  rust: '// Body of fn run(event: &mut Value, platform: &mut Platform) -> Value. Compiled when you save.\n// event["response"]["content"]["x"] = json!(1); event.set_response(json!({...}), 200, "");\n// platform.api.get("db/_table/x"), platform.store.get/set, platform.config, platform.session\n// Use `return value;` to return something; otherwise it returns null.\nprintln!("{}", event["request"]["method"]);\n',
};

/** "PHP 8.3.6 (cli) (built: …)" → "8.3.6"; "go version go1.24.7 linux/amd64" → "1.24.7". */
function shortVersion(v: string): string {
  const m = /(\d+\.\d+(?:\.\d+)?)/.exec(v);
  return m ? m[1] : v;
}

/**
 * Nombre corto del tipo de servicio (MySQL, PostgreSQL, SMTP, S3...), para mostrarlo junto al nombre del servicio
 * en la lista de scripts. Usa la etiqueta del tipo salvo cuando es larga o genérica.
 */
const SHORT_KIND: Record<string, () => string> = {
  local_file: () => tr("Archivos locales"), local_email: () => tr("Email local"), cache_local: () => tr("Caché local"),
  system: () => tr("Sistema"), user: () => tr("Usuarios"), ai: () => tr("IA"), swagger: () => 'API Docs',
  sftp_file: () => 'SFTP', ftp_file: () => 'FTP', webdav_file: () => 'WebDAV', aws_s3: () => 'S3',
  azure_blob: () => 'Azure Blob', azure_table: () => 'Azure Table', aws_redshift_db: () => 'Redshift',
  memsql: () => 'MemSQL', sqlanywhere: () => 'SQL Anywhere', informix: () => 'Informix',
  openstack_object_storage: () => 'OpenStack', rackspace_cloud_files: () => 'Rackspace',
  rws: () => 'HTTP', soap: () => 'SOAP', ldap: () => 'LDAP', adldap: () => 'Active Directory',
  github: () => 'GitHub', gitlab: () => 'GitLab', bitbucket: () => 'Bitbucket',
  kafka: () => 'Kafka', rabbitmq: () => 'RabbitMQ', nats: () => 'NATS', redis_streams: () => 'Redis Streams',
  aws_sqs: () => 'SQS', aws_sns: () => 'SNS', webhook: () => 'Webhook',
  graphql: () => 'GraphQL', grpc: () => 'gRPC', mcp: () => 'MCP',
};
function shortKind(t: ServiceType): string {
  return SHORT_KIND[t.name]?.() ?? t.label;
}

/** Go y Rust se compilan en el servidor: la primera vez puede tardar unos segundos. */
const COMPILED = new Set(['go', 'rust']);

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

/** "db._table.{name}.get.pre_process" → servicio, evento y etapa. */
function describeScript(name: string): { service: string; event: string; stage: string } {
  const parts = name.split('.');
  const last = parts[parts.length - 1];
  const stage = STAGES.includes(last) ? last : 'evento';
  return { service: parts[0], event: (STAGES.includes(last) ? parts.slice(1, -1) : parts.slice(1)).join('.'), stage };
}

const STAGE_LABEL: Record<string, { text: string; color: string }> = {
  pre_process: { text: tr('antes'), color: 'blue' }, post_process: { text: tr("después"), color: 'purple' }, queued: { text: tr("en cola"), color: 'orange' }, evento: { text: tr('evento'), color: 'default' },
};

/** Ruta del árbol a la que pertenece un script, para desplegarla al abrirlo. */
function pathOf(events: Row, service: string, name: string): string | null {
  for (const [path, info] of Object.entries(events?.[service] ?? {}) as [string, Row][]) {
    for (const e of (info.endpoints ?? []) as string[]) {
      const re = new RegExp(`^${e.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\\\{\w+\\\}|\{\w+\}/g, '[^.]+')}(\\.(${STAGES.join('|')}))?$`);
      if (re.test(name)) return `path:${path}`;
    }
  }
  return null;
}

export default function Scripts() {
  const events = useLoad(() => get('system/event'));
  const scripts = useLoad(() => get('system/event_script', { fields: 'name,type,is_active' }).then(resources));
  const types = useLoad(() => get('system/script_type', { versions: true }).then(resources));
  const fileServices = useLoad(() => servicesByGroup('File'));
  const serviceKinds = useLoad(async () => {
    const [ts, svcs] = await Promise.all([serviceTypes(), get('system/service', { fields: 'name,type' }).then(resources)]);
    const byType = new Map(ts.map((t) => [t.name, t]));
    const out: Record<string, { short: string; full: string }> = {};
    for (const s of svcs) {
      const t = byType.get(String(s.type));
      if (t) out[String(s.name)] = { short: shortKind(t), full: `${t.label} (${t.group})` };
    }
    return out;
  });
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
  const content = Form.useWatch('content', form) as string | undefined;
  const [scriptSearch, setScriptSearch] = useState('');
  const typeLabel = (t: string) => (types.data ?? []).find((x) => x.name === t)?.label ?? t;
  const created = useMemo(() => (scripts.data ?? [])
    .map((s) => ({ ...s, ...describeScript(String(s.name)), name: String(s.name) }))
    .filter((s) => !scriptSearch || String(s.name).toLowerCase().includes(scriptSearch.toLowerCase()))
    .sort((a, b) => String(a.name).localeCompare(String(b.name))), [scripts.data, scriptSearch]);
  const openExisting = (name: string) => {
    const svc = describeScript(name).service;
    if (events.data?.[svc]) {
      setService(svc); setParams({});
      const p = pathOf(events.data, svc, name);
      setExpanded(p ? [p] : []);
    }
    void open(name);
  };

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
  const [compileError, setCompileError] = useState<string | null>(null);
  const save = async () => {
    const v = await form.validateFields();
    setCompileError(null);
    const ok = await run(async () => {
      try {
        return await post(`system/event_script/${encodeURIComponent(selected!)}`, { ...v, name: selected });
      } catch (e) {
        // Los errores de compilación de Go y Rust tienen varias líneas: se muestran bajo el editor.
        if (COMPILED.has(v.type) && /compilation error/i.test((e as Error).message)) setCompileError((e as Error).message);
        throw e;
      }
    }, COMPILED.has(v.type) ? tr("Script compilado y guardado") : tr("Script guardado"));
    if (ok) { setIsNew(false); scripts.reload(); }
  };
  const remove = async () => {
    if (await run(() => del(`system/event_script/${encodeURIComponent(selected!)}`), tr("Script borrado"))) { setSelected(null); setCurrent(null); scripts.reload(); }
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <Typography.Title level={3} style={{ margin: 0 }}>{tr("Scripts")}</Typography.Title>
          <Typography.Text type="secondary">{tr("Scripts que corren antes o después de cada llamada a la API, o en cola.")}</Typography.Text>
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
      <Collapse size="small" style={{ marginBottom: 16, background: '#fff' }} defaultActiveKey={['created']} items={[{
        key: 'created',
        label: <Space>{tr("Scripts creados")}{' '}<Tag>{scripts.data?.length ?? 0}</Tag></Space>,
        extra: <Input.Search allowClear size="small" placeholder={tr("Buscar script")} style={{ width: 220 }} onClick={(e) => e.stopPropagation()} onChange={(e) => setScriptSearch(e.target.value)} />,
        children: !(scripts.data ?? []).length
          ? <Typography.Text type="secondary">{tr("Todavía no hay scripts. Elige un evento en el árbol para crear uno.")}</Typography.Text>
          : (
            <Table size="small" rowKey="name" dataSource={created} loading={scripts.loading} pagination={{ pageSize: 8, hideOnSinglePage: true, size: 'small' }}
              rowClassName={(r) => (r.name === selected ? 'ant-table-row-selected' : '')} className="created-scripts"
              onRow={(r) => ({ onClick: () => openExisting(String(r.name)), style: { cursor: 'pointer' } })}
              columns={[
                { title: tr("Servicio"), dataIndex: 'service', width: 200, render: (v: string) => {
                  const kind = serviceKinds.data?.[v];
                  return (
                    <Space size={4}>
                      <Tag color="cyan" style={{ marginInlineEnd: 0 }}>{v}</Tag>
                      {kind && <Tooltip title={kind.full}><span className="service-kind">{kind.short}</span></Tooltip>}
                    </Space>
                  );
                } },
                { title: tr("Evento"), dataIndex: 'event', render: (v: string) => <span className="mono">{v || tr("(servicio)")}</span> },
                { title: tr("Etapa"), dataIndex: 'stage', width: 100, render: (v: string) => <Tag color={STAGE_LABEL[v]?.color}>{STAGE_LABEL[v]?.text ?? v}</Tag> },
                { title: tr("Lenguaje"), dataIndex: 'type', width: 140, render: (v: string) => typeLabel(v) },
                { title: tr("Activo"), dataIndex: 'is_active', width: 90, render: (v: boolean) => (v ? <Badge status="success" text={tr("Sí")} /> : <Badge status="default" text={tr("No")} />) },
              ]} />
          ),
      }]} />
      <GridRow gutter={16}>
        <Col xs={24} lg={8}>
          <Card size="small" title={tr("Eventos")} styles={{ body: { maxHeight: 'calc(100vh - 230px)', overflow: 'auto' } }} loading={events.loading}>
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
          {!current ? <Card><Empty image={<CodeOutlined style={{ fontSize: 48, color: '#bbb' }} />} description={tr("Elige un evento para ver o escribir su script")} /></Card> : (
            <Card size="small" title={<Space><span className="mono">{selected}</span>{isNew && <Typography.Text type="secondary">{tr("(nuevo)")}</Typography.Text>}</Space>}
              extra={<Space>
                {!isNew && <Popconfirm title={tr("¿Borrar este script?")} onConfirm={remove}><Button danger icon={<DeleteOutlined />}>{tr("Borrar")}</Button></Popconfirm>}
                <Button type="primary" icon={<SaveOutlined />} loading={busy} onClick={save}>{COMPILED.has(type) ? tr("Compilar y guardar") : tr("Guardar")}</Button>
              </Space>}>
              <Form form={form} layout="vertical">
                <Space wrap size="large">
                  <Form.Item name="type" label={tr("Lenguaje")} extra={(() => {
                    const t = (types.data ?? []).find((x) => x.name === type);
                    if (!t || !('command' in t)) return null;
                    return t.version
                      ? <span className="script-version">{t.version} <span className="muted">({t.command})</span></span>
                      : <Typography.Text type="danger">{t.command}: {scriptError(t)}</Typography.Text>;
                  })()}>
                    <Select style={{ width: 180 }} popupMatchSelectWidth={false} options={(types.data ?? []).map((t) => ({ value: t.name, label: t.label, title: t.version ?? (t.error && scriptError(t)) }))}
                      optionRender={(o) => {
                        const t = (types.data ?? []).find((x) => x.name === o.value);
                        return <Space>{o.label}{t && 'command' in t && (t.version ? <Typography.Text type="secondary" style={{ fontSize: 12 }}>{shortVersion(t.version)}</Typography.Text> : <Tag color="red">{tr("no instalado")}</Tag>)}</Space>;
                      }}
                      onChange={(t) => { const c = form.getFieldValue('content'); if (!c || Object.values(TEMPLATES).includes(c)) form.setFieldValue('content', TEMPLATES[t] ?? ''); }} />
                  </Form.Item>
                  <Form.Item name="is_active" label={tr("Activo")} valuePropName="checked"><Switch /></Form.Item>
                  <Form.Item name="allow_event_modification" label={tr("Puede modificar el evento")} valuePropName="checked"><Switch /></Form.Item>
                </Space>
                {COMPILED.has(type) && <Alert type="info" showIcon style={{ marginBottom: 12 }} title={tr("{0} se compila en el servidor al guardar ({1} debe estar instalado). La primera compilación puede tardar unos segundos; después se usa el binario en caché.", type === 'go' ? 'Go' : 'Rust', type === 'go' ? 'go' : 'cargo')} />}
                {selected && <ScriptAssistant event={selected} type={type ?? 'nodejs'} code={content ?? ''} error={compileError}
                  onAccept={(c) => { form.setFieldValue('content', c); setCompileError(null); }} />}
                <Form.Item name="content"><CodeEditor language={scriptLanguage(type)} height={440} /></Form.Item>
                {compileError && <Alert type="error" showIcon title={tr("Error de compilación")} description={<pre className="mono" style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{compileError}</pre>} />}
                <Space wrap>
                  <Form.Item name="storage_service_id" label={tr("Leer de un servicio de archivos (opcional)")}>
                    <Select allowClear style={{ width: 240 }} options={(fileServices.data ?? []).map((s) => ({ value: s.id, label: s.name }))} />
                  </Form.Item>
                  <Form.Item name="storage_path" label={tr("Ruta del archivo")}><Input style={{ width: 280 }} /></Form.Item>
                </Space>
              </Form>
            </Card>
          )}
        </Col>
      </GridRow>
    </div>
  );
}
