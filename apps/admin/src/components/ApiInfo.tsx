import { ReloadOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Space, Table, Tag, Typography } from 'antd';
import { useState } from 'react';
import { api, get, type Row } from '../api';
import { useLoad } from '../hooks';
import { t } from '../i18n';

const base = (name: string) => `${window.location.origin}/api/v2/${name}`;

/** GraphQL: dirección del endpoint y el esquema que ve la sesión actual. */
function Graphql({ name }: { name: string }) {
  const [schema, setSchema] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toggle = async () => {
    if (schema !== null) { setSchema(null); return; }
    setBusy(true);
    setError(null);
    try {
      const s = await api(`${name}/schema`, { headers: { Accept: 'text/plain, application/json' } });
      setSchema(typeof s === 'string' ? s : JSON.stringify(s, null, 2));
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Alert type="info" showIcon style={{ marginBottom: 12 }} title={t("Endpoint GraphQL")}
      description={<>
        <Typography.Paragraph className="mono" copyable style={{ marginBottom: 4 }}>{base(name)}</Typography.Paragraph>
        <Typography.Paragraph type="secondary" style={{ marginBottom: 8 }}>{t("Envía las consultas con POST {query, variables}. Cada rol ve solo las tablas a las que tiene acceso.")}</Typography.Paragraph>
        <Button size="small" loading={busy} onClick={toggle}>{schema === null ? t("Ver esquema") : t("Ocultar esquema")}</Button>
        {error && <Alert type="error" showIcon title={error} style={{ marginTop: 8 }} />}
        {schema !== null && <pre className="mono" style={{ marginTop: 8, maxHeight: 360, overflow: 'auto', background: 'var(--ant-color-fill-quaternary, #f5f5f5)', padding: 8 }}>{schema}</pre>}
      </>} />
  );
}

/** gRPC: los métodos del .proto, con cómo llamarlos. */
function Grpc({ name }: { name: string }) {
  const list = useLoad<Row[]>(async () => ((await get(name)).resource ?? []) as Row[], [name]);
  return (
    <Card size="small" style={{ marginBottom: 12 }} title={t("Métodos")} extra={<Button size="small" icon={<ReloadOutlined />} onClick={list.reload}>{t("Recargar")}</Button>}>
      {list.error && <Alert type="error" showIcon title={list.error} style={{ marginBottom: 8 }} />}
      <Typography.Paragraph type="secondary">{t("Llama a cada método con POST {0} y el mensaje en JSON.", `${base(name)}/<${t("servicio")}>/<${t("método")}>`)}</Typography.Paragraph>
      <Table size="small" pagination={false} loading={list.loading} rowKey="name" dataSource={list.data ?? []} columns={[
        { title: t("Nombre"), dataIndex: 'name', render: (v: string) => <Typography.Text className="mono" copyable>{v}</Typography.Text> },
        { title: 'Request', dataIndex: 'request_type', render: (v: string) => <span className="mono">{v}</span> },
        { title: 'Response', dataIndex: 'response_type', render: (v: string) => <span className="mono">{v}</span> },
        { title: '', key: 'stream', render: (_: unknown, r: Row) => <Space>{r.client_streaming && <Tag>{t("Streaming del cliente")}</Tag>}{r.server_streaming && <Tag>{t("Streaming del servidor")}</Tag>}</Space> },
      ]} />
    </Card>
  );
}

/** MCP: dirección del servidor, configuración para el cliente y las herramientas que se publican. */
function Mcp({ name }: { name: string }) {
  const tools = useLoad<Row[]>(async () => ((await get(name, { tools: true })).resource ?? []) as Row[], [name]);
  const config = JSON.stringify({ mcpServers: { [`openfactory-${name}`]: { type: 'http', url: base(name), headers: { 'X-DreamFactory-API-Key': '<API key>' } } } }, null, 2);
  return (
    <>
      <Alert type="info" showIcon style={{ marginBottom: 12 }} title={t("URL del servidor MCP")}
        description={<>
          <Typography.Paragraph className="mono" copyable style={{ marginBottom: 4 }}>{base(name)}</Typography.Paragraph>
          <Typography.Paragraph type="secondary" style={{ marginBottom: 4 }}>{t("Configura tu cliente MCP (Claude, Cursor...) con esta URL y la API key de una app cuyo rol tenga acceso a los servicios publicados:")}</Typography.Paragraph>
          <Typography.Paragraph className="mono" copyable={{ text: config }} style={{ marginBottom: 0 }}><pre style={{ margin: 0 }}>{config}</pre></Typography.Paragraph>
        </>} />
      <Card size="small" style={{ marginBottom: 12 }} title={t("Herramientas que ve tu sesión")} extra={<Button size="small" icon={<ReloadOutlined />} onClick={tools.reload}>{t("Recargar")}</Button>}>
        {tools.error && <Alert type="error" showIcon title={tools.error} />}
        <Table size="small" pagination={false} loading={tools.loading} rowKey="name" dataSource={tools.data ?? []} columns={[
          { title: t("Nombre"), dataIndex: 'name', width: 260, render: (v: string) => <span className="mono">{v}</span> },
          { title: t("Descripción"), dataIndex: 'description' },
        ]} />
      </Card>
    </>
  );
}

/** Información extra en el editor de un servicio GraphQL, gRPC o MCP. */
export default function ApiInfo({ name, type }: { name: string; type: string }) {
  if (type === 'graphql') return <Graphql name={name} />;
  if (type === 'grpc') return <Grpc name={name} />;
  if (type === 'mcp') return <Mcp name={name} />;
  return null;
}
