import { ClearOutlined } from '@ant-design/icons';
import { useState } from 'react';
import { Alert, Button, Card, Checkbox, Col, Descriptions, Form, Input, InputNumber, List, Popconfirm, Row as GridRow, Select, Space, Switch, Table, Tabs, Tag, Typography } from 'antd';
import { ApiError, del, get, patch, post, resources, type Row } from '../api';
import CodeEditor from '../components/CodeEditor';
import CrudPage from '../components/CrudPage';
import { useAction, useLoad } from '../hooks';
import { currentLanguage, LANGUAGES, t } from '../i18n';
import { scriptError } from '../scriptError';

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
        title={t("Programas que usa el servidor para ejecutar cada lenguaje de scripts")}
        description={<>{t("Por seguridad las rutas no se pueden cambiar desde aquí. Para usar otro ejecutable, agrega la variable indicada al")}{' '}<span className="mono">.env</span>{' '}{t("con su ruta completa y reinicia el servidor. Si no hay variable, se busca en el PATH y en las carpetas comunes (Homebrew, ~/.cargo/bin, /usr/local/go/bin).")}</>} />
      <Table size="small" rowKey="name" loading={types.loading} dataSource={types.data ?? []} pagination={false} className="script-engines"
        columns={[
          { title: t("Lenguaje"), dataIndex: 'label', width: 130, render: (v: string) => <b>{v}</b> },
          { title: t("Estado"), key: 'ok', width: 130, render: (_: unknown, r: Row) => (r.version ? <Tag color="green">{t("Instalado")}</Tag> : <Tag color="red">{t("No encontrado")}</Tag>) },
          { title: t("Versión"), dataIndex: 'version', render: (v: string | null, r: Row) => (v ? <span className="mono">{v}</span> : <Typography.Text type="danger">{scriptError(r)}</Typography.Text>) },
          { title: t("Ejecutable"), dataIndex: 'command', width: 300, render: (v: string) => <Typography.Text className="mono" copyable={!!v}>{v}</Typography.Text> },
          { title: t("Variable en .env"), dataIndex: 'env', width: 260, render: (v: string | undefined, r: Row) => (v
            ? <Space direction="vertical" size={0}>
                <Typography.Text className="mono" copyable={{ text: `${v}=${ENV_EXAMPLE[v] ?? ''}` }}>{v}</Typography.Text>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>{r.env_set ? t("definida en el .env") : t("no definida (detección automática)")}</Typography.Text>
              </Space>
            : <Typography.Text type="secondary">{r.name === 'v8js' ? t("integrado en el servidor") : ''}</Typography.Text>) },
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
        <Card size="small" title={t("Autenticación")}>
          <Descriptions size="small" column={1} items={[
            { key: 'reg', label: t("Registro abierto"), children: env.data?.authentication?.allow_open_registration ? t("Sí") : t("No") },
            { key: 'forever', label: t("Sesiones sin vencimiento"), children: env.data?.authentication?.allow_forever_sessions ? t("Sí") : t("No") },
            { key: 'login', label: t("Atributo de login"), children: env.data?.authentication?.login_attribute },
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
    <Card size="small" title={t("Caché")} extra={
      <Popconfirm title={t("¿Vaciar toda la caché del sistema?")} onConfirm={() => run(() => del('system/cache'), t("Caché vaciada"))}>
        <Button danger icon={<ClearOutlined />}>{t("Vaciar todo")}</Button>
      </Popconfirm>}>
      <List size="small" loading={list.loading} dataSource={list.data ?? []} renderItem={(s) => (
        <List.Item actions={[<Button key="c" size="small" onClick={() => run(() => del(`system/cache/${s.name}`), t("Caché de {0} vaciada", s.name))}>{t("Vaciar")}</Button>]}>{s.label ?? s.name}</List.Item>
      )} />
    </Card>
  );
}

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

function Cors() {
  return (
    <CrudPage title="CORS" description={t("Orígenes autorizados para llamar a la API desde el navegador.")} path="system/cors" searchFields={['path', 'origin', 'description']}
      columns={[
        { title: t("Ruta"), dataIndex: 'path' },
        { title: t("Origen"), dataIndex: 'origin' },
        { title: t("Métodos"), dataIndex: 'method', render: (m: string[]) => (m ?? []).map((x) => <Tag key={x}>{x}</Tag>) },
        { title: t("Activo"), dataIndex: 'enabled', width: 80, render: (v: boolean) => (v ? <Tag color="green">{t("Sí")}</Tag> : <Tag>{t("No")}</Tag>) },
      ]}
      form={() => (
        <>
          <Form.Item name="path" label={t("Ruta")} initialValue="*" rules={[{ required: true }]}><Input placeholder={t("* o api/v2/db/*")} /></Form.Item>
          <Form.Item name="description" label={t("Descripción")}><Input /></Form.Item>
          <Form.Item name="origin" label={t("Origen")} initialValue="*" rules={[{ required: true }]}><Input placeholder="https://miapp.com" /></Form.Item>
          <Form.Item name="header" label={t("Encabezados permitidos")} initialValue="*"><Input /></Form.Item>
          <Form.Item name="exposed_header" label={t("Encabezados expuestos")}><Input /></Form.Item>
          <Form.Item name="max_age" label={t("Max-Age (segundos)")} initialValue={0}><InputNumber /></Form.Item>
          <Form.Item name="method" label={t("Métodos")} initialValue={METHODS}><Checkbox.Group options={METHODS} /></Form.Item>
          <Form.Item name="supports_credentials" label={t("Permite credenciales")} valuePropName="checked"><Switch /></Form.Item>
          <Form.Item name="enabled" label={t("Activo")} valuePropName="checked" initialValue={true}><Switch /></Form.Item>
        </>
      )} />
  );
}

function EmailTemplates() {
  return (
    <CrudPage title={t("Plantillas de correo")} description={t("Invitaciones, registro y reseteo de contraseña. Usa {first_name}, {link}, {code}, {app_name}...")} path="system/email_template" drawerWidth={820}
      columns={[{ title: t("Nombre"), dataIndex: 'name' }, { title: t("Asunto"), dataIndex: 'subject' }, { title: t("Descripción"), dataIndex: 'description', ellipsis: true }]}
      form={() => (
        <>
          <Form.Item name="name" label={t("Nombre")} rules={[{ required: true }]}><Input /></Form.Item>
          <Form.Item name="description" label={t("Descripción")}><Input /></Form.Item>
          <GridRow gutter={12}>
            <Col span={12}><Form.Item name="from_name" label={t("Nombre del remitente")}><Input /></Form.Item></Col>
            <Col span={12}><Form.Item name="from_email" label={t("Correo del remitente")}><Input /></Form.Item></Col>
            <Col span={12}><Form.Item name="reply_to_name" label={t("Responder a (nombre)")}><Input /></Form.Item></Col>
            <Col span={12}><Form.Item name="reply_to_email" label={t("Responder a (correo)")}><Input /></Form.Item></Col>
          </GridRow>
          <Form.Item name="subject" label={t("Asunto")}><Input /></Form.Item>
          <Form.Item name="body_html" label={t("Cuerpo HTML")}><CodeEditor language="html" height={260} /></Form.Item>
          <Form.Item name="body_text" label={t("Cuerpo en texto")}><Input.TextArea rows={4} /></Form.Item>
        </>
      )} />
  );
}

function Lookups() {
  return (
    <CrudPage title={t("Claves de búsqueda globales")} description={t("Valores que se usan como {nombre} en configuraciones, filtros y scripts.")} path="system/lookup"
      columns={[
        { title: t("Nombre"), dataIndex: 'name' },
        { title: t("Valor"), dataIndex: 'value', render: (v: string, r: Row) => (r.private ? '••••••••' : v) },
        { title: t("Privada"), dataIndex: 'private', width: 90, render: (v: boolean) => (v ? <Tag color="orange">{t("Sí")}</Tag> : t("No")) },
      ]}
      toPayload={(v) => { const o = { ...v }; if (o.private && o.value === '**********') delete o.value; return o; }}
      form={() => (
        <>
          <Form.Item name="name" label={t("Nombre")} rules={[{ required: true }]}><Input /></Form.Item>
          <Form.Item name="value" label={t("Valor")}><Input.TextArea rows={2} /></Form.Item>
          <Form.Item name="private" label={t("Privada (no se muestra después de guardarla)")} valuePropName="checked"><Switch /></Form.Item>
          <Form.Item name="description" label={t("Descripción")}><Input /></Form.Item>
        </>
      )} />
  );
}

/** Idioma de la administración y el Launchpad, para toda la instancia (system_custom 'admin_locale'). */
function LanguageSetting() {
  const [lang, setLang] = useState(currentLanguage());
  const { run, busy } = useAction();
  const save = () => run(async () => {
    try { await patch('system/custom/admin_locale', { value: lang }); }
    catch (e) {
      if (!(e instanceof ApiError) || e.status !== 404) throw e;
      await post('system/custom', { resource: [{ name: 'admin_locale', value: lang }] });
    }
    window.location.reload();
  }, t("Idioma guardado"));
  return (
    <Card size="small" style={{ maxWidth: 520 }}>
      <Typography.Paragraph type="secondary">{t("Idioma de la administración y el Launchpad para todos los usuarios. Al guardar se recarga la página.")}</Typography.Paragraph>
      <Space>
        <Select aria-label={t("Idioma")} value={lang} onChange={setLang} style={{ width: 240 }}
          options={LANGUAGES.map((l) => ({ value: l.code, label: l.name }))} />
        <Button type="primary" loading={busy} disabled={lang === currentLanguage()} onClick={save}>{t("Guardar")}</Button>
      </Space>
    </Card>
  );
}

export default function Config() {
  return (
    <div>
      <Typography.Title level={3} style={{ marginTop: 0 }}>{t("Configuración")}</Typography.Title>
      <Tabs items={[
        { key: 'info', label: t("Sistema"), children: <SystemInfo /> },
        { key: 'language', label: t("Idioma"), children: <LanguageSetting /> },
        { key: 'scripts', label: t("Lenguajes de scripts"), children: <ScriptEngines /> },
        { key: 'cache', label: t("Caché"), children: <Cache /> },
        { key: 'cors', label: 'CORS', children: <Cors /> },
        { key: 'email', label: t("Plantillas de correo"), children: <EmailTemplates /> },
        { key: 'lookup', label: t("Claves globales"), children: <Lookups /> },
      ]} />
    </div>
  );
}
void Select;
