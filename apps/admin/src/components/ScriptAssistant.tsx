import { BugOutlined, CheckOutlined, CloseOutlined, PlusOutlined, QuestionCircleOutlined, RobotOutlined, SettingOutlined, StopOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Form, Input, Modal, Select, Skeleton, Space, Spin, Switch, Tooltip, Typography } from 'antd';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { api, get, patch, post, type Row } from '../api';
import { scriptLanguage } from './CodeEditor';
import ConfigFields from './ConfigFields';
import { serviceTypes, servicesByGroup, type ServiceType } from '../data';
import { useAction, useLoad } from '../hooks';
import { currentLanguage, t } from '../i18n';

const MonacoDiff = lazy(() => import('./MonacoDiff'));

const STORE_KEY = 'openfactory.scriptAi';
type Action = 'generate' | 'fix' | 'explain';
interface Result { action: Action; code: string | null; explanation: string; model?: string }

/** Lee una respuesta text/event-stream de /script y avisa cada parte; devuelve el evento final. */
async function readStream(res: Response, onText: (t: string) => void): Promise<Row> {
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let done: Row | null = null;
  for (;;) {
    const { value, done: end } = await reader.read();
    if (end) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf('\n\n')) !== -1) {
      const chunk = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const data = chunk.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('');
      if (!data) continue;
      const ev = JSON.parse(data) as Row;
      if (ev.type === 'delta') onText(String(ev.text ?? ''));
      else if (ev.type === 'done') done = ev;
      else if (ev.type === 'error') throw new Error(String(ev.error?.message ?? t("Error del servicio de IA")));
    }
  }
  if (!done) throw new Error(t("La respuesta del servicio de IA se cortó."));
  return done;
}

/** Texto de la IA con sus bloques ``` como código. */
function AnswerText({ text }: { text: string }) {
  const parts = text.split(/```[\w+-]*\n?/);
  return (
    <div className="ai-answer">
      {parts.map((p, i) => (i % 2 === 1
        ? <pre key={i} className="mono">{p.replace(/\n$/, '')}</pre>
        : p.trim() ? <Typography.Paragraph key={i} style={{ whiteSpace: 'pre-wrap', marginBottom: 8 }}>{p.trim()}</Typography.Paragraph> : null))}
    </div>
  );
}

/** Crear o editar un servicio de IA sin salir de la pantalla Scripts. */
function AiServiceModal({ service, open, onClose, onSaved }: { service: Row | null; open: boolean; onClose: () => void; onSaved: (name: string) => void }) {
  const [form] = Form.useForm();
  const { run, busy } = useAction();
  const type = useLoad<ServiceType | undefined>(async () => (await serviceTypes()).find((x) => x.name === 'ai'));
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!open) return;
    form.resetFields();
    if (!service) { form.setFieldsValue({ config: { provider: 'anthropic', model: 'claude-opus-5-5' } }); return; }
    setLoading(true);
    get(`system/service/${service.id}`).then((s) => form.setFieldsValue({ name: s.name, label: s.label, config: s.config ?? {} })).finally(() => setLoading(false));
  }, [open, service, form]);
  const save = async () => {
    const v = await form.validateFields();
    const ok = await run(async () => {
      if (service) await patch(`system/service/${service.id}`, { label: v.label, config: v.config ?? {} });
      else await post('system/service', { resource: [{ name: v.name, label: v.label || v.name, type: 'ai', is_active: true, config: v.config ?? {} }] });
      return true;
    }, service ? t("Servicio guardado") : t("Servicio creado"));
    if (ok) onSaved(service ? String(service.name) : String(v.name));
  };
  return (
    <Modal open={open} onCancel={onClose} onOk={save} confirmLoading={busy} okText={t("Guardar")} cancelText={t("Cancelar")} width={760} destroyOnHidden
      title={service ? t("Servicio de IA {0}", service.name) : t("Nuevo servicio de IA")}>
      {loading || type.loading ? <Skeleton active /> : (
        <Form form={form} layout="vertical" className="ai-service-form">
          <Space size="middle" style={{ display: 'flex' }} align="start">
            <Form.Item name="name" label={t("Nombre (ruta en la API)")} style={{ width: 300 }}
              rules={[{ required: true, pattern: /^[a-zA-Z0-9_-]+$/, message: t("Solo letras, números, guion y guion bajo") }]}>
              <Input addonBefore="/api/v2/" disabled={!!service} />
            </Form.Item>
            <Form.Item name="label" label={t("Etiqueta")} style={{ width: 300 }}><Input /></Form.Item>
          </Space>
          <ConfigFields schema={type.data?.config_schema ?? []} lists={{ roles: [], apps: [], fileServices: [] }} />
        </Form>
      )}
    </Modal>
  );
}

/** Servicio tipo script cuyo script se edita (pantalla Servicios), en lugar de un evento. */
export interface AssistService { name: string; description?: string | null; doc?: string | null }

/**
 * Asistente de IA del editor de scripts: genera un script a partir de un prompt, corrige un error o lo explica,
 * con el servicio de IA que se elija. El código propuesto se muestra como diferencias para aceptarlo o descartarlo.
 * Sirve para scripts de eventos (`event`) y para el script de un servicio tipo script (`service`).
 */
export default function ScriptAssistant({ event, service, type, code, error, onAccept }: {
  event?: string | null; service?: AssistService | null; type: string; code: string; error: string | null; onAccept: (code: string) => void;
}) {
  const { message } = App.useApp();
  const services = useLoad(() => servicesByGroup('AI'));
  const [svc, setSvc] = useState<string | undefined>(() => localStorage.getItem(STORE_KEY) ?? undefined);
  const [prompt, setPrompt] = useState('');
  const [allSchema, setAllSchema] = useState(false);
  /** Eventos de tablas de una base de datos: db._table.x..., db._schema.x... */
  const isTableEvent = !service && !!event && /^[^.]+\._(table|schema)(\.|$)/.test(event);
  /** Lo que se está editando: al cambiar se descarta lo propuesto para el anterior. */
  const target = service ? `service:${service.name}` : event ?? '';
  const [running, setRunning] = useState<Action | null>(null);
  const [live, setLive] = useState('');
  const [result, setResult] = useState<Result | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [modal, setModal] = useState<{ open: boolean; service: Row | null }>({ open: false, service: null });
  const abort = useRef<AbortController | null>(null);
  const getModified = useRef<(() => string) | null>(null);

  const list = (services.data ?? []).filter((s) => s.is_active !== false);
  useEffect(() => {
    if (!services.data) return;
    if (!svc || !list.some((s) => s.name === svc)) setSvc(list[0]?.name);
  }, [services.data]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (svc) localStorage.setItem(STORE_KEY, svc); }, [svc]);
  // Al cambiar de script se descarta lo propuesto para el anterior.
  useEffect(() => { abort.current?.abort(); setResult(null); setLive(''); setFailure(null); }, [target]);
  const current = list.find((s) => s.name === svc) ?? null;

  const ask = async (action: Action) => {
    if (!svc) return;
    if (action === 'generate' && !prompt.trim()) { message.warning(t("Describe qué debe hacer el script.")); return; }
    abort.current?.abort();
    const ctrl = new AbortController();
    abort.current = ctrl;
    setRunning(action); setLive(''); setResult(null); setFailure(null);
    try {
      const res = await api<Response>(`${svc}/script`, {
        method: 'POST', raw: true, signal: ctrl.signal, headers: { Accept: 'text/event-stream' },
        body: { action, event: service ? null : event ?? null, service: service ?? null, type, code, prompt, error: action === 'fix' ? error : null, locale: currentLanguage(), include_schema: isTableEvent && allSchema, stream: true },
      });
      const done = await readStream(res, (txt) => setLive((l) => l + txt));
      if (done.stop_reason === 'max_tokens' || done.stop_reason === 'length' || done.stop_reason === 'MAX_TOKENS') message.warning(t("La respuesta se cortó por el máximo de tokens del servicio de IA."), 6);
      if (action !== 'explain' && !done.code) throw new Error(t("La IA no devolvió código."));
      setResult({ action, code: done.code ?? null, explanation: String(done.explanation ?? ''), model: done.model });
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setFailure((e as Error).message);
    } finally {
      if (abort.current === ctrl) { abort.current = null; setRunning(null); }
    }
  };
  const stop = () => { abort.current?.abort(); abort.current = null; setRunning(null); };
  const accept = () => {
    const next = getModified.current?.() ?? result?.code ?? '';
    onAccept(next);
    setResult(null); setLive('');
    message.success(t("Código aplicado en el editor. Guarda el script para usarlo."));
  };

  const head = (
    <Space wrap onClick={(e) => e.stopPropagation()}>
      <Select size="small" style={{ width: 220 }} placeholder={t("Servicio de IA")} value={svc} onChange={setSvc} loading={services.loading} aria-label={t("Servicio de IA")}
        options={list.map((s) => ({ value: s.name, label: s.label && s.label !== s.name ? `${s.label} (${s.name})` : s.name }))}
        notFoundContent={t("No hay servicios de IA")} />
      <Tooltip title={t("Configurar el servicio de IA")}>
        <Button size="small" icon={<SettingOutlined />} disabled={!current} aria-label={t("Configurar el servicio de IA")} onClick={() => setModal({ open: true, service: current })} />
      </Tooltip>
      <Tooltip title={t("Nuevo servicio de IA")}>
        <Button size="small" icon={<PlusOutlined />} aria-label={t("Nuevo servicio de IA")} onClick={() => setModal({ open: true, service: null })} />
      </Tooltip>
    </Space>
  );

  return (
    <Card size="small" type="inner" className="script-assistant" style={{ marginBottom: 12 }}
      title={<Space><RobotOutlined />{t("Asistente de IA")}</Space>} extra={head}>
      {!services.loading && !list.length ? (
        <Alert type="info" showIcon title={t("No hay servicios de IA configurados.")}
          description={t("Crea uno con Claude, ChatGPT, Gemini, Mistral, Ollama u otra API compatible con OpenAI para generar, corregir o explicar scripts.")}
          action={<Button size="small" type="primary" icon={<PlusOutlined />} onClick={() => setModal({ open: true, service: null })}>{t("Crear servicio de IA")}</Button>} />
      ) : (
        <>
          <Input.TextArea value={prompt} onChange={(e) => setPrompt(e.target.value)} autoSize={{ minRows: 2, maxRows: 8 }} aria-label={t("Instrucciones para la IA")}
            placeholder={service
              ? t("Describe qué debe hacer el servicio, por ejemplo: GET devuelve los pedidos del cliente indicado en ?cliente y POST crea uno nuevo.")
              : t("Describe qué debe hacer el script, por ejemplo: rechaza los registros sin correo y pon el nombre en mayúsculas.")}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void ask('generate'); } }} />
          <Space wrap style={{ marginTop: 8 }}>
            <Button type="primary" icon={<ThunderboltOutlined />} disabled={!svc || !!running} loading={running === 'generate'} onClick={() => ask('generate')}>{code.trim() ? t("Generar o modificar") : t("Generar")}</Button>
            <Tooltip title={error ? t("Usa el error de compilación de abajo y tus notas") : t("Busca y corrige errores; puedes pegar el error en las instrucciones")}>
              <Button icon={<BugOutlined />} disabled={!svc || !!running || !code.trim()} loading={running === 'fix'} onClick={() => ask('fix')}>{t("Corregir error")}</Button>
            </Tooltip>
            <Button icon={<QuestionCircleOutlined />} disabled={!svc || !!running || !code.trim()} loading={running === 'explain'} onClick={() => ask('explain')}>{t("Explicar")}</Button>
            {running && <Button danger icon={<StopOutlined />} onClick={stop}>{t("Detener")}</Button>}
            {isTableEvent && (
              <Tooltip title={t("Además de esta tabla y sus relacionadas, manda la estructura de todas las tablas del servicio (más lento y usa más tokens).")}>
                <Space size={6} className="ai-all-schema">
                  <Switch size="small" checked={allSchema} onChange={setAllSchema} aria-label={t("Incluir todo el esquema")} />
                  <Typography.Text>{t("Incluir todo el esquema")}</Typography.Text>
                </Space>
              </Tooltip>
            )}
          </Space>
        </>
      )}
      {failure && <Alert type="error" showIcon closable onClose={() => setFailure(null)} style={{ marginTop: 12 }} title={failure} />}
      {running && (
        <div className="ai-live">
          <Space style={{ marginBottom: 6 }}><Spin size="small" /><Typography.Text type="secondary">{t("La IA está respondiendo…")}</Typography.Text></Space>
          {live && <pre className="mono">{live}</pre>}
        </div>
      )}
      {result && result.action === 'explain' && (
        <div className="ai-result">
          <AnswerText text={result.explanation} />
          <Button size="small" icon={<CloseOutlined />} onClick={() => setResult(null)}>{t("Cerrar")}</Button>
        </div>
      )}
      {result && result.action !== 'explain' && result.code !== null && (
        <div className="ai-result">
          {result.explanation && <Alert type="info" style={{ marginBottom: 8 }} title={<span style={{ whiteSpace: 'pre-wrap' }}>{result.explanation}</span>} />}
          <Typography.Text type="secondary" style={{ display: 'block', marginBottom: 6 }}>{t("Izquierda: script actual. Derecha: propuesta de la IA (puedes editarla antes de aceptar).")}</Typography.Text>
          <Suspense fallback={<Skeleton active />}>
            <MonacoDiff original={code} modified={result.code} language={scriptLanguage(type)}
              height={Math.min(480, Math.max(180, 20 * Math.max(code.split('\n').length, result.code.split('\n').length) + 40))} onReady={(fn) => { getModified.current = fn; }} />
          </Suspense>
          <Space style={{ marginTop: 8 }}>
            <Button type="primary" icon={<CheckOutlined />} onClick={accept}>{t("Aceptar cambios")}</Button>
            <Button icon={<CloseOutlined />} onClick={() => { setResult(null); setLive(''); }}>{t("Descartar")}</Button>
          </Space>
        </div>
      )}
      <AiServiceModal open={modal.open} service={modal.service} onClose={() => setModal({ open: false, service: null })}
        onSaved={(name) => { setModal({ open: false, service: null }); services.reload(); setSvc(name); }} />
    </Card>
  );
}

