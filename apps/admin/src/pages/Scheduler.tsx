import { Alert, AutoComplete, Button, Checkbox, Empty, Radio, Form, Input, InputNumber, Select, Space, Switch, Table, Tabs, Tag, Typography, type FormInstance } from 'antd';
import { ExportOutlined } from '@ant-design/icons';
import { useEffect, useState } from 'react';
import { openViewer } from './Viewer';
import CrudPage from '../components/CrudPage';
import { get, resources, type Row } from '../api';
import { VERBS } from '../data';
import { useLoad } from '../hooks';
import { t } from '../i18n';

/** Componentes de un servicio (?as_access_list=true) para autocompletar el recurso. */
function ComponentInput({ service, value, onChange }: { service?: string; value?: string; onChange?: (v: string) => void }) {
  const [opts, setOpts] = useState<string[]>([]);
  useEffect(() => {
    if (!service) { setOpts([]); return; }
    get(service, { as_access_list: true }).then((d) => setOpts(resources<string>(d).filter((o) => o && !o.endsWith('*')))).catch(() => setOpts([]));
  }, [service]);
  return <AutoComplete id="component" value={value} onChange={onChange} options={opts.map((o) => ({ value: o }))} placeholder="_table/contactos" />;
}

function frequencyLabel(f: unknown): string {
  const n = Number(f ?? 5);
  if (n >= 60) return t("cada hora");
  return n === 1 ? t("cada minuto") : t("cada {0} min", n);
}

/** Días en el orden de la semana (lunes primero), con su número de cron. */
const DAYS = [
  { value: 1, label: t("Lun") }, { value: 2, label: t("Mar") }, { value: 3, label: t("Mié") }, { value: 4, label: t("Jue") },
  { value: 5, label: t("Vie") }, { value: 6, label: t("Sáb") }, { value: 0, label: t("Dom") },
];

const BROWSER_TZ = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const TIME_ZONES: string[] = (() => {
  try { return (Intl as unknown as { supportedValuesOf(k: string): string[] }).supportedValuesOf('timeZone'); } catch { return [BROWSER_TZ, 'UTC']; }
})();

/** "0 9 * * 1,2" → días y hora; null si la expresión no tiene esa forma. */
function cronToDays(cron: string): { days: number[]; time: string } | null {
  const m = /^(\d{1,2}) (\d{1,2}) \* \* (\*|[0-7](?:,[0-7])*)$/.exec(cron.trim());
  if (!m) return null;
  const days = m[3] === '*' ? DAYS.map((d) => d.value) : [...new Set(m[3].split(',').map((d) => Number(d) % 7))];
  return { days, time: `${m[2].padStart(2, '0')}:${m[1].padStart(2, '0')}` };
}

function daysToCron(days: number[], time: string): string {
  const [h, mi] = time.split(':').map(Number);
  const list = days.length === 7 ? '*' : [...days].sort((a, b) => a - b).join(',');
  return `${mi} ${h} * * ${list}`;
}

function scheduleLabel(r: Row): string {
  if (!r.cron) return frequencyLabel(r.frequency);
  const d = cronToDays(String(r.cron));
  const tz = r.timezone ? ` (${r.timezone})` : '';
  if (!d) return `cron ${r.cron}${tz}`;
  const names = d.days.length === 7 ? t("todos los días") : DAYS.filter((x) => d.days.includes(x.value)).map((x) => x.label.toLowerCase()).join(', ');
  return `${names} ${d.time}${tz}`;
}

function statusTag(code: unknown) {
  if (code == null) return <Tag color="processing">{t("Ejecutando")}</Tag>;
  const n = Number(code);
  return <Tag color={n < 300 ? 'green' : 'red'}>{n}</Tag>;
}

/** Fecha UTC del servidor ("2026-12-10 01:32:00") en la hora local del navegador. */
function when(v: unknown): string {
  if (!v) return '';
  const d = new Date(String(v).replace(' ', 'T') + 'Z');
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleString();
}

function LastRun({ task }: { task: Row }) {
  const s = task.run_status as Row | undefined;
  if (!s?.last_run) return <Typography.Text type="secondary">{t("Nunca")}</Typography.Text>;
  const r = s.last_run as Row;
  return (
    <Space size={4}>
      {s.is_running ? <Tag color="processing">{t("Ejecutando")}</Tag> : statusTag(r.status_code)}
      <Typography.Text type="secondary">{when(r.started_at)}</Typography.Text>
    </Space>
  );
}

function History({ runs }: { runs: Row[] }) {
  if (!runs.length) return <Empty description={t("Todavía no se ha ejecutado")} />;
  const sorted = [...runs].sort((a, b) => Number(b.id) - Number(a.id));
  return (
    <Table rowKey="id" size="small" dataSource={sorted} pagination={{ pageSize: 20, hideOnSinglePage: true }}
      expandable={{ rowExpandable: (r) => !!r.output, expandedRowRender: (r) => <pre className="mono run-output">{String(r.output)}</pre> }}
      columns={[
        { title: t("Inicio"), dataIndex: 'started_at', render: when },
        { title: t("Duración"), key: 'dur', width: 90, render: (_: unknown, r: Row) => {
          if (!r.finished_at) return '';
          const ms = new Date(String(r.finished_at).replace(' ', 'T') + 'Z').getTime() - new Date(String(r.started_at).replace(' ', 'T') + 'Z').getTime();
          return `${Math.max(0, Math.round(ms / 1000))} s`;
        } },
        { title: t("Estado"), dataIndex: 'status_code', width: 100, render: (c: unknown, r: Row) => (r.finished_at ? statusTag(c) : <Tag color="processing">{t("Ejecutando")}</Tag>) },
      ]} />
  );
}

function TaskLog({ log, taskId }: { log: Row | undefined; taskId: unknown }) {
  const open = <Button icon={<ExportOutlined />} onClick={() => openViewer('task-log', { id: String(taskId) })}>{t("Abrir en ventana nueva")}</Button>;
  if (!log) return <Space direction="vertical">{open}<Alert type="success" showIcon message={t("Sin errores: la última ejecución terminó bien o la tarea no se ha ejecutado.")} /></Space>;
  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      {open}
      <Alert type="error" showIcon message={t("Último error: código {0}", log.status_code)} description={t("Registrado {0}", when(log.last_modified_date ?? log.created_date))} />
      <pre className="mono run-output">{String(log.content ?? '')}</pre>
    </Space>
  );
}

function TaskForm({ form, record, services, apps, users }: { form: FormInstance; record: Row | null; services: Row[]; apps: Row[]; users: Row[] }) {
  const serviceId = Form.useWatch('service_id', form);
  const appId = Form.useWatch('app_id', form);
  const mode = (Form.useWatch('__mode', form) as string | undefined) ?? 'minutes';
  const svc = services.find((s) => s.id === serviceId);
  const fields = (
    <>
      <Form.Item name="name" label={t("Nombre")} rules={[{ required: true, message: t("Nombre de la tarea") }, { max: 64 }]}><Input /></Form.Item>
      <Form.Item name="description" label={t("Descripción")}><Input /></Form.Item>
      <Form.Item name="is_active" label={t("Activa")} valuePropName="checked" initialValue={true}><Switch /></Form.Item>
      <div style={{ display: 'flex', gap: 12 }}>
        <Form.Item name="verb_mask" label={t("Verbo")} initialValue={1} style={{ width: 130 }}>
          <Select options={VERBS.map((v) => ({ value: v.bit, label: v.name }))} />
        </Form.Item>
        <Form.Item name="service_id" label={t("Servicio")} rules={[{ required: true, message: t("Servicio") }]} style={{ flex: 1 }}>
          <Select showSearch optionFilterProp="label" options={services.map((s) => ({ value: s.id, label: s.name }))} />
        </Form.Item>
      </div>
      <Form.Item name="component" label={t("Recurso")} extra={t("Ruta dentro del servicio, por ejemplo _table/contactos o _proc/limpiar. Vacío llama a la raíz del servicio.")}>
        <ComponentInput service={svc?.name} />
      </Form.Item>
      <Form.Item name="__mode" label={t("Programación")} initialValue="minutes">
        <Radio.Group optionType="button" options={[
          { value: 'minutes', label: t("Cada N minutos") }, { value: 'days', label: t("Días y hora") }, { value: 'cron', label: t("Expresión cron") },
        ]} />
      </Form.Item>
      {mode === 'minutes' && (
        <Form.Item name="frequency" label={t("Frecuencia (minutos)")} initialValue={5} rules={[{ required: true }]}
          extra={t("Corre cuando el minuto del reloj es múltiplo de este número (cron */N). Con 60 o más corre una vez por hora.")}>
          <InputNumber min={1} style={{ width: 140 }} />
        </Form.Item>
      )}
      {mode === 'days' && (
        <>
          <Form.Item name="__days" label={t("Días")} rules={[{ required: true, message: t("Elige al menos un día") }]}>
            <Checkbox.Group options={DAYS} />
          </Form.Item>
          <Form.Item name="__time" label={t("Hora")} initialValue="09:00" rules={[{ required: true, pattern: /^([01]\d|2[0-3]):[0-5]\d$/, message: t("Hora en formato HH:MM") }]}>
            <Input type="time" style={{ width: 140 }} />
          </Form.Item>
        </>
      )}
      {mode === 'cron' && (
        <Form.Item name="cron" label={t("Expresión cron")} rules={[{ required: true, message: t("Expresión de 5 campos") }]}
          extra={t("minuto hora día-del-mes mes día-de-la-semana (0 o 7 = domingo). Ejemplo: 30 8 1 * * corre el día 1 de cada mes a las 8:30.")}>
          <Input className="mono" placeholder="0 9 * * 1,2" style={{ width: 260 }} />
        </Form.Item>
      )}
      {mode !== 'minutes' && (
        <Form.Item name="timezone" label={t("Zona horaria")} initialValue={BROWSER_TZ}>
          <Select showSearch style={{ width: 280 }} options={TIME_ZONES.map((z) => ({ value: z, label: z }))} />
        </Form.Item>
      )}
      <Form.Item name="payload" label={t("Payload (JSON)")} rules={[{ validator: async (_, v) => { if (v && String(v).trim()) JSON.parse(String(v)); } , message: t("El payload no es JSON válido") }]}>
        <Input.TextArea rows={6} className="mono" placeholder='{"resource": [{"nombre": "ejemplo"}]}' />
      </Form.Item>
      <Typography.Title level={5}>{t("Ejecutar como")}</Typography.Title>
      <Typography.Paragraph type="secondary">
        {t("Opcional. Con una app, la tarea corre con su rol y sus lookups, y las llamadas internas de los scripts se revisan contra ese rol. El usuario usa su rol en esa app.")}
      </Typography.Paragraph>
      <Form.Item name="app_id" label={t("App")}><Select allowClear placeholder={t("Sin identidad")} options={apps.map((a) => ({ value: a.id, label: a.name }))} /></Form.Item>
      <Form.Item name="user_id" label={t("Usuario")}><Select allowClear disabled={!appId} placeholder={appId ? t("Solo la app") : t("Elige primero una app")} showSearch optionFilterProp="label"
        options={users.map((u) => ({ value: u.id, label: `${u.name} (${u.email})` }))} /></Form.Item>
    </>
  );
  if (!record) return fields;
  const runs = (record.task_run_by_task_id as Row[] | undefined) ?? [];
  const log = ((record.task_log_by_task_id as Row[] | undefined) ?? [])[0];
  return (
    <Tabs items={[
      { key: 'task', label: t("Tarea"), children: fields, forceRender: true },
      { key: 'runs', label: t("Historial ({0})", runs.length), children: <History runs={runs} /> },
      { key: 'log', label: log ? <span>{t("Log")}{' '}<Tag color="red" style={{ marginInlineStart: 4 }}>error</Tag></span> : t("Log"), children: <TaskLog log={log} taskId={record.id} /> },
    ]} />
  );
}

export default function Scheduler() {
  const services = useLoad(() => get('system/service', { fields: 'id,name,label' }).then(resources));
  const apps = useLoad(() => get('system/app', { fields: 'id,name' }).then(resources));
  const users = useLoad(() => get('system/user', { fields: 'id,name,email' }).then(resources));
  const svcName = (id: unknown) => (services.data ?? []).find((s) => s.id === id)?.name ?? id;
  return (
    <CrudPage
      title={t("Tareas programadas")}
      description={t("Llamadas a la API que el servidor hace solo cada cierto número de minutos.")}
      path="system/scheduler"
      newLabel={t("Nueva tarea")}
      drawerWidth={680}
      editQuery={{ related: 'task_run_by_task_id,task_log_by_task_id' }}
      columns={[
        { title: t("Nombre"), dataIndex: 'name', sorter: (a, b) => String(a.name).localeCompare(String(b.name)) },
        { title: t("Llamada"), key: 'call', render: (_: unknown, r: Row) => (
          <Typography.Text className="mono">{r.verb} {svcName(r.service_id)}{r.component ? `/${r.component}` : ''}</Typography.Text>
        ) },
        { title: t("Programación"), key: 'schedule', width: 230, render: (_: unknown, r: Row) => scheduleLabel(r) },
        { title: t("Activa"), dataIndex: 'is_active', width: 80, render: (v: boolean) => (v ? <Tag color="green">{t("Sí")}</Tag> : <Tag>{t("No")}</Tag>) },
        { title: t("Última ejecución"), key: 'last', width: 260, render: (_: unknown, r: Row) => <LastRun task={r} /> },
      ]}
      toForm={(r) => ({
        ...r,
        ...(r.cron ? (() => {
          const d = cronToDays(String(r.cron));
          return d ? { __mode: 'days', __days: d.days, __time: d.time } : { __mode: 'cron' };
        })() : { __mode: 'minutes' }),
        timezone: r.timezone ?? BROWSER_TZ,
        payload: r.payload && r.payload !== '{}' ? (() => { try { return JSON.stringify(JSON.parse(r.payload), null, 2); } catch { return r.payload; } })() : r.payload ?? '' })}
      toPayload={(v) => ({
        ...v,
        component: v.component ?? '',
        payload: v.payload && String(v.payload).trim() ? JSON.stringify(JSON.parse(String(v.payload))) : null,
        app_id: v.app_id ?? null,
        user_id: v.app_id ? v.user_id ?? null : null,
        cron: v.__mode === 'days' ? daysToCron(v.__days ?? [], v.__time ?? '09:00') : v.__mode === 'cron' ? String(v.cron ?? '').trim() : null,
        timezone: v.__mode === 'minutes' ? null : v.timezone ?? BROWSER_TZ,
        __days: undefined, __time: undefined,
      })}
      form={(form, record) => <TaskForm form={form} record={record} services={services.data ?? []} apps={apps.data ?? []} users={users.data ?? []} />}
    />
  );
}
