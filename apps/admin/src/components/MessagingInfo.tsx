import { ReloadOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Descriptions, Space, Tag, Typography } from 'antd';
import { get, type Row } from '../api';
import { useLoad } from '../hooks';
import { t } from '../i18n';

/** Tipos de mensajería que escuchan en segundo plano (SNS solo publica). */
export const LISTENING_TYPES = new Set(['kafka', 'rabbitmq', 'nats', 'redis_streams', 'aws_sqs']);

const STATES: Record<string, { color: string; label: () => string }> = {
  listening: { color: 'green', label: () => t("Escuchando") },
  connecting: { color: 'blue', label: () => t("Conectando") },
  error: { color: 'red', label: () => t("Con error") },
  stopped: { color: 'default', label: () => t("Detenida") },
};

function when(v: unknown): string { return v ? new Date(String(v)).toLocaleString() : '-'; }

/** Estado de las suscripciones de un servicio de mensajería (GET {servicio}/status). */
function Subscriptions({ name }: { name: string }) {
  const st = useLoad<Row>(() => get(`${name}/status`), [name]);
  const s = st.data;
  const state = STATES[String(s?.state ?? 'stopped')] ?? STATES.stopped;
  const subs: string[] = Array.isArray(s?.subscriptions) ? s!.subscriptions : [];
  return (
    <Card size="small" style={{ marginBottom: 12 }} title={<Space>{t("Suscripciones")}{s && <Tag color={state.color}>{state.label()}</Tag>}</Space>}
      extra={<Button size="small" icon={<ReloadOutlined />} onClick={st.reload}>{t("Recargar")}</Button>} loading={st.loading && !s}>
      {st.error && <Alert type="error" showIcon title={st.error} />}
      {s && !subs.length && <Typography.Text type="secondary">{t("Sin suscripciones: este servicio solo publica.")}</Typography.Text>}
      {s && subs.length > 0 && (
        <>
          <Descriptions size="small" column={{ xs: 1, md: 2 }} items={[
            { key: 'subs', label: t("Escucha"), children: <Space wrap>{subs.map((x) => <Tag key={x} className="mono">{x}</Tag>)}</Space> },
            { key: 'rec', label: t("Recibidos"), children: String(s.received ?? 0) },
            { key: 'fail', label: t("Fallidos"), children: String(s.failed ?? 0) },
            { key: 'last', label: t("Último mensaje"), children: when(s.last_message_at) },
            ...(s.last_error ? [{ key: 'err', label: t("Último error"), children: <Typography.Text type="danger">{`${String(s.last_error)} (${when(s.last_error_at)})`}</Typography.Text> }] : []),
          ]} />
          <Typography.Paragraph type="secondary" style={{ marginTop: 8, marginBottom: 0 }}>
            {t("Cada mensaje recibido corre el script de evento {0} (o {1} para uno solo).", `${name}.message.post.pre_process`, `${name}.message.{${t("tópico")}}.post.pre_process`)}
          </Typography.Paragraph>
        </>
      )}
    </Card>
  );
}

/** URL pública de un webhook entrante, para copiarla en el otro sistema. */
function WebhookUrl({ name }: { name: string }) {
  const url = `${window.location.origin}/api/v2/${name}`;
  return (
    <Alert type="info" showIcon style={{ marginBottom: 12 }} title={t("URL del webhook")}
      description={<>
        <Typography.Paragraph className="mono" copyable style={{ marginBottom: 4 }}>{url}</Typography.Paragraph>
        <Typography.Text type="secondary">{t("Entrégale esta URL al otro sistema (o {0}). Los scripts {1} corren después de validar la firma.", `${url}/{${t("nombre")}}`, `${name}.post.pre_process`)}</Typography.Text>
      </>} />
  );
}

/** Información extra en el editor de un servicio de mensajería o webhook. */
export default function MessagingInfo({ name, type }: { name: string; type: string }) {
  if (type === 'webhook') return <WebhookUrl name={name} />;
  if (LISTENING_TYPES.has(type)) return <Subscriptions name={name} />;
  return null;
}
