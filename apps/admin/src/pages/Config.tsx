import { ClearOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Checkbox, Col, Descriptions, Form, Input, InputNumber, List, Popconfirm, Row as GridRow, Select, Space, Switch, Table, Tabs, Tag, Typography } from 'antd';
import { del, get, resources, type Row } from '../api';
import CodeEditor from '../components/CodeEditor';
import CrudPage from '../components/CrudPage';
import { useAction, useLoad } from '../hooks';

function flatten(o: unknown, prefix = ''): [string, string][] {
  if (o === null || typeof o !== 'object' || Array.isArray(o)) return [[prefix, Array.isArray(o) ? o.map((x) => (typeof x === 'object' ? JSON.stringify(x) : String(x))).join(', ') : String(o ?? '')]];
  return Object.entries(o as Row).flatMap(([k, v]) => flatten(v, prefix ? `${prefix}.${k}` : k));
}

const ENV_EXAMPLE: Record<string, string> = {
  DF_NODEJS_PATH: '/opt/homebrew/bin/node', DF_PHP_PATH: '/opt/homebrew/bin/php', DF_PYTHON_PATH: '/opt/homebrew/bin/python3',
  DF_GO_PATH: '/opt/homebrew/bin/go', DF_CARGO_PATH: '~/.cargo/bin/cargo',
};

/** Intérpretes y compiladores de los scripts: solo lectura; las rutas se cambian en el .env del servidor. */
function ScriptEngines() {
  const types = useLoad(() => get('system/script_type', { versions: true }).then(resources));
  return (
    <div>
      <Alert type="info" showIcon style={{ marginBottom: 12 }}
        title="Programas que usa el servidor para ejecutar cada lenguaje de scripts"
        description={<>Por seguridad las rutas no se pueden cambiar desde aquí. Para usar otro ejecutable, agrega la variable indicada al <span className="mono">.env</span> con su ruta completa y reinicia el servidor. Si no hay variable, se busca en el PATH y en las carpetas comunes (Homebrew, ~/.cargo/bin, /usr/local/go/bin).</>} />
      <Table size="small" rowKey="name" loading={types.loading} dataSource={types.data ?? []} pagination={false} className="script-engines"
        columns={[
          { title: 'Lenguaje', dataIndex: 'label', width: 130, render: (v: string) => <b>{v}</b> },
          { title: 'Estado', key: 'ok', width: 130, render: (_: unknown, r: Row) => (r.version ? <Tag color="green">Instalado</Tag> : <Tag color="red">No encontrado</Tag>) },
          { title: 'Versión', dataIndex: 'version', render: (v: string | null, r: Row) => (v ? <span className="mono">{v}</span> : <Typography.Text type="danger">{r.error}</Typography.Text>) },
          { title: 'Ejecutable', dataIndex: 'command', width: 300, render: (v: string) => <Typography.Text className="mono" copyable={!!v}>{v}</Typography.Text> },
          { title: 'Variable en .env', dataIndex: 'env', width: 260, render: (v: string | undefined, r: Row) => (v
            ? <Space direction="vertical" size={0}>
                <Typography.Text className="mono" copyable={{ text: `${v}=${ENV_EXAMPLE[v] ?? ''}` }}>{v}</Typography.Text>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>{r.env_set ? 'definida en el .env' : 'no definida (detección automática)'}</Typography.Text>
              </Space>
            : <Typography.Text type="secondary">{r.name === 'v8js' ? 'integrado en el servidor' : ''}</Typography.Text>) },
        ]} />
    </div>
  );
}

function SystemInfo() {
  const env = useLoad(() => get('system/environment'));
  const sections = ['platform', 'server', 'client', 'php', 'node'];
  return (
    <GridRow gutter={[16, 16]}>
      {sections.filter((s) => env.data?.[s]).map((s) => (
        <Col xs={24} lg={12} key={s}>
          <Card size="small" title={s}>
            <Descriptions size="small" column={1} items={flatten(env.data[s]).slice(0, 40).map(([k, v]) => ({ key: k, label: k, children: <span className="mono">{v}</span> }))} />
          </Card>
        </Col>
      ))}
      <Col xs={24} lg={12}>
        <Card size="small" title="Autenticación">
          <Descriptions size="small" column={1} items={[
            { key: 'reg', label: 'Registro abierto', children: env.data?.authentication?.allow_open_registration ? 'Sí' : 'No' },
            { key: 'forever', label: 'Sesiones sin vencimiento', children: env.data?.authentication?.allow_forever_sessions ? 'Sí' : 'No' },
            { key: 'login', label: 'Atributo de login', children: env.data?.authentication?.login_attribute },
            { key: 'oauth', label: 'OAuth', children: (env.data?.authentication?.oauth ?? []).map((o: Row) => <Tag key={o.name}>{o.name}</Tag>) },
            { key: 'ldap', label: 'LDAP/AD', children: (env.data?.authentication?.adldap ?? []).map((o: Row) => <Tag key={o.name}>{o.name}</Tag>) },
          ]} />
        </Card>
      </Col>
    </GridRow>
  );
}

function Cache() {
  const list = useLoad(() => get('system/cache').then(resources));
  const { run } = useAction();
  return (
    <Card size="small" title="Caché" extra={
      <Popconfirm title="¿Vaciar toda la caché del sistema?" onConfirm={() => run(() => del('system/cache'), 'Caché vaciada')}>
        <Button danger icon={<ClearOutlined />}>Vaciar todo</Button>
      </Popconfirm>}>
      <List size="small" loading={list.loading} dataSource={list.data ?? []} renderItem={(s) => (
        <List.Item actions={[<Button key="c" size="small" onClick={() => run(() => del(`system/cache/${s.name}`), `Caché de ${s.name} vaciada`)}>Vaciar</Button>]}>{s.label ?? s.name}</List.Item>
      )} />
    </Card>
  );
}

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

function Cors() {
  return (
    <CrudPage title="CORS" description="Orígenes autorizados para llamar a la API desde el navegador." path="system/cors" searchFields={['path', 'origin', 'description']}
      columns={[
        { title: 'Ruta', dataIndex: 'path' },
        { title: 'Origen', dataIndex: 'origin' },
        { title: 'Métodos', dataIndex: 'method', render: (m: string[]) => (m ?? []).map((x) => <Tag key={x}>{x}</Tag>) },
        { title: 'Activo', dataIndex: 'enabled', width: 80, render: (v: boolean) => (v ? <Tag color="green">Sí</Tag> : <Tag>No</Tag>) },
      ]}
      form={() => (
        <>
          <Form.Item name="path" label="Ruta" initialValue="*" rules={[{ required: true }]}><Input placeholder="* o api/v2/db/*" /></Form.Item>
          <Form.Item name="description" label="Descripción"><Input /></Form.Item>
          <Form.Item name="origin" label="Origen" initialValue="*" rules={[{ required: true }]}><Input placeholder="https://miapp.com" /></Form.Item>
          <Form.Item name="header" label="Encabezados permitidos" initialValue="*"><Input /></Form.Item>
          <Form.Item name="exposed_header" label="Encabezados expuestos"><Input /></Form.Item>
          <Form.Item name="max_age" label="Max-Age (segundos)" initialValue={0}><InputNumber /></Form.Item>
          <Form.Item name="method" label="Métodos" initialValue={METHODS}><Checkbox.Group options={METHODS} /></Form.Item>
          <Form.Item name="supports_credentials" label="Permite credenciales" valuePropName="checked"><Switch /></Form.Item>
          <Form.Item name="enabled" label="Activo" valuePropName="checked" initialValue={true}><Switch /></Form.Item>
        </>
      )} />
  );
}

function EmailTemplates() {
  return (
    <CrudPage title="Plantillas de correo" description="Invitaciones, registro y reseteo de contraseña. Usa {first_name}, {link}, {code}, {app_name}..." path="system/email_template" drawerWidth={820}
      columns={[{ title: 'Nombre', dataIndex: 'name' }, { title: 'Asunto', dataIndex: 'subject' }, { title: 'Descripción', dataIndex: 'description', ellipsis: true }]}
      form={() => (
        <>
          <Form.Item name="name" label="Nombre" rules={[{ required: true }]}><Input /></Form.Item>
          <Form.Item name="description" label="Descripción"><Input /></Form.Item>
          <GridRow gutter={12}>
            <Col span={12}><Form.Item name="from_name" label="Nombre del remitente"><Input /></Form.Item></Col>
            <Col span={12}><Form.Item name="from_email" label="Correo del remitente"><Input /></Form.Item></Col>
            <Col span={12}><Form.Item name="reply_to_name" label="Responder a (nombre)"><Input /></Form.Item></Col>
            <Col span={12}><Form.Item name="reply_to_email" label="Responder a (correo)"><Input /></Form.Item></Col>
          </GridRow>
          <Form.Item name="subject" label="Asunto"><Input /></Form.Item>
          <Form.Item name="body_html" label="Cuerpo HTML"><CodeEditor language="html" height={260} /></Form.Item>
          <Form.Item name="body_text" label="Cuerpo en texto"><Input.TextArea rows={4} /></Form.Item>
        </>
      )} />
  );
}

function Lookups() {
  return (
    <CrudPage title="Claves de búsqueda globales" description="Valores que se usan como {nombre} en configuraciones, filtros y scripts." path="system/lookup"
      columns={[
        { title: 'Nombre', dataIndex: 'name' },
        { title: 'Valor', dataIndex: 'value', render: (v: string, r: Row) => (r.private ? '••••••••' : v) },
        { title: 'Privada', dataIndex: 'private', width: 90, render: (v: boolean) => (v ? <Tag color="orange">Sí</Tag> : 'No') },
      ]}
      toPayload={(v) => { const o = { ...v }; if (o.private && o.value === '**********') delete o.value; return o; }}
      form={() => (
        <>
          <Form.Item name="name" label="Nombre" rules={[{ required: true }]}><Input /></Form.Item>
          <Form.Item name="value" label="Valor"><Input.TextArea rows={2} /></Form.Item>
          <Form.Item name="private" label="Privada (no se muestra después de guardarla)" valuePropName="checked"><Switch /></Form.Item>
          <Form.Item name="description" label="Descripción"><Input /></Form.Item>
        </>
      )} />
  );
}

export default function Config() {
  return (
    <div>
      <Typography.Title level={3} style={{ marginTop: 0 }}>Configuración</Typography.Title>
      <Tabs items={[
        { key: 'info', label: 'Sistema', children: <SystemInfo /> },
        { key: 'scripts', label: 'Lenguajes de scripts', children: <ScriptEngines /> },
        { key: 'cache', label: 'Caché', children: <Cache /> },
        { key: 'cors', label: 'CORS', children: <Cors /> },
        { key: 'email', label: 'Plantillas de correo', children: <EmailTemplates /> },
        { key: 'lookup', label: 'Claves globales', children: <Lookups /> },
      ]} />
    </div>
  );
}
void Select;
