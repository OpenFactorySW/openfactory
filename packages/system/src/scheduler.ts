import {
  RequestorTypes, SessionContext, SystemModel, ValidationException, internalRequest, maskToVerbs, nowString, setSessionData,
  type HandlerContext, type Knex, type ModelContext, type Platform, type Row,
} from '@openfactory/core';
import { SystemResource } from './resource.ts';

/**
 * Tareas programadas, como df-scheduler (Apache-2.0) de DreamFactory: cada tarea llama a un
 * servicio/recurso con un verbo y un payload cada N minutos. Tablas scheduler_tasks, task_log y task_run.
 * En lugar de un cron del sistema que corre "schedule:run" cada minuto, el servidor tiene su propio reloj.
 */

/** Ejecuciones que se guardan por tarea. */
export const KEEP_PER_TASK = 100;
/** Bytes de salida que se guardan de una ejecución fallida. */
export const OUTPUT_LIMIT = 16384;
/** Minutos mínimos del candado contra ejecuciones simultáneas. */
export const OVERLAP_LOCK_MIN_MINUTES = 10;

const RUN_COLS = ['id', 'started_at', 'finished_at', 'status_code'];

/** Minutos que dura el candado de una tarea: dos intervalos y al menos 10 (overlapLockMinutes). */
export function overlapLockMinutes(frequency: unknown): number {
  const interval = Math.min(Math.max(Number(frequency) || 0, 1), 60);
  return Math.max(OVERLAP_LOCK_MIN_MINUTES, 2 * interval);
}

/** Si toca correr en este minuto con la expresión cron "*\/N * * * *" (N >= 60: solo en el minuto 0). */
export function isDue(frequency: unknown, minute: number): boolean {
  const n = Math.max(Number(frequency) || 0, 1);
  return minute % n === 0;
}

function toDate(v: unknown): Date | null {
  if (v == null || v === '') return null;
  if (v instanceof Date) return v;
  const d = new Date(String(v).replace(' ', 'T') + (String(v).includes('Z') || String(v).includes('+') ? '' : 'Z'));
  return Number.isNaN(d.getTime()) ? null : d;
}

function runRow(r: Row | undefined): Row | null {
  if (!r) return null;
  const out: Row = {};
  for (const c of RUN_COLS) {
    let v = r[c];
    if (v instanceof Date) v = nowString(v);
    out[c] = c === 'id' || (c === 'status_code' && v != null) ? Number(v) : v ?? null;
  }
  return out;
}

/** run_status: si está corriendo y la última ejecución, el último éxito y la última falla. */
export async function runStatus(db: Knex, task: Row): Promise<Row> {
  const status: Row = { is_running: false, last_run: null, last_success: null, last_failure: null };
  if (task.id == null) return status;
  const base = () => db('task_run').select(RUN_COLS).where('task_id', task.id as number).orderBy('id', 'desc');
  const last = runRow(await base().first());
  status.last_run = last;
  status.last_success = runRow(await base().whereNotNull('finished_at').where('status_code', '<', 300).first());
  status.last_failure = runRow(await base().whereNotNull('finished_at').where('status_code', '>=', 300).first());
  if (last && last.finished_at == null) {
    let freq = task.frequency;
    if (!('frequency' in task)) freq = (await db('scheduler_tasks').select('frequency').where('id', task.id as number).first())?.frequency;
    const started = toDate(last.started_at);
    status.is_running = !!started && Date.now() - started.getTime() < overlapLockMinutes(freq) * 60_000;
  }
  return status;
}

/** Historial: lo escribe solo el scheduler, así que se ignora en las escrituras de la API. */
const READ_ONLY_RELATIONS = ['task_run_by_task_id', 'task_log_by_task_id'];

export const schedulerTaskModel = new SystemModel({
  table: 'scheduler_tasks',
  fillable: ['name', 'description', 'is_active', 'service_id', 'app_id', 'user_id', 'component', 'verb_mask', 'frequency', 'payload'],
  casts: { is_active: 'boolean', verb_mask: 'integer', service_id: 'integer', app_id: 'integer', user_id: 'integer' },
  required: { name: '', service_id: '' },
  appends: {
    verb: (r) => (r.verb_mask == null ? undefined : maskToVerbs(Number(r.verb_mask))[0] ?? null),
    run_status: (r, ctx) => (r.id == null ? undefined : runStatus(ctx.db, r)),
  },
  extraRelations: {
    service_by_service_id: { name: 'service_by_service_id', type: 'belongs_to', refTable: 'service', field: 'service_id', refField: 'id' },
    app_by_app_id: { name: 'app_by_app_id', type: 'belongs_to', refTable: 'app', field: 'app_id', refField: 'id' },
    user_by_user_id: { name: 'user_by_user_id', type: 'belongs_to', refTable: 'user', field: 'user_id', refField: 'id' },
  },
  async validate(rec, op) {
    const errors: Record<string, string[]> = {};
    if (rec.name != null && String(rec.name).length > 64) (errors.name ??= []).push('The name may not be greater than 64 characters.');
    if (rec.name != null && rec.name !== '') {
      const dup = await op.ctx.db('scheduler_tasks').where('name', String(rec.name)).whereNot('id', (op.id ?? 0) as number).first();
      if (dup) (errors.name ??= []).push('The name has already been taken.');
    }
    if (rec.service_id != null && rec.service_id !== '') {
      const svc = await op.ctx.db('service').select('id').where('id', Number(rec.service_id)).first();
      if (!svc) (errors.service_id ??= []).push('The selected service id is invalid.');
    }
    if (rec.verb_mask != null && rec.verb_mask !== '' && maskToVerbs(Number(rec.verb_mask)).length !== 1) {
      (errors.verb_mask ??= []).push('The verb mask must name a single verb.');
    }
    if (rec.frequency != null && rec.frequency !== '' && !(Number.isInteger(Number(rec.frequency)) && Number(rec.frequency) >= 1)) {
      (errors.frequency ??= []).push('The frequency must be a whole number of minutes, 1 or more.');
    }
    if (rec.payload != null && rec.payload !== '' && typeof rec.payload === 'string') {
      try { JSON.parse(rec.payload); } catch { (errors.payload ??= []).push('The payload must be valid JSON.'); }
    }
    if (Object.keys(errors).length) throw new ValidationException(errors);
  },
  beforeSave(rec) {
    const out: Row = { ...rec };
    // El payload se guarda como texto JSON; se acepta también un objeto.
    if (out.payload != null && typeof out.payload === 'object') out.payload = JSON.stringify(out.payload);
    for (const k of ['app_id', 'user_id', 'frequency']) if (out[k] === '') out[k] = null;
    return out;
  },
});

/** Modelos de solo lectura del historial, para dar formato a las relaciones. */
export const taskRunModel = new SystemModel({ table: 'task_run' });
export const taskLogModel = new SystemModel({ table: 'task_log' });

function stripHistory(rec: Row): Row {
  const out = { ...rec };
  for (const k of READ_ONLY_RELATIONS) delete out[k];
  return out;
}

/** system/scheduler (SchedulerResource). */
export class SchedulerResource extends SystemResource {
  readonly model = schedulerTaskModel;
  protected prepareRecords(records: Row[]): Row[] { return records.map(stripHistory); }
  protected async createRecord(rec: Row, ctx: ModelContext, trx: Knex): Promise<unknown> {
    return this.model.createOne(stripHistory(rec), ctx, trx);
  }
  protected async updateRecord(id: unknown, rec: Row, ctx: ModelContext, trx: Knex): Promise<void> {
    return this.model.updateOne(id, stripHistory(rec), ctx, trx);
  }
}

// ---------------------------------------------------------------------------------------- ejecución

export interface TaskResult { statusCode: number; output: string }

function toText(v: unknown): string {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  try { return JSON.stringify(v, null, 2); } catch { return String(v); }
}

/** Corta a OUTPUT_LIMIT bytes sin partir un carácter, y quita NUL (PostgreSQL no los acepta). */
export function clipOutput(s: string): string {
  const clean = s.replace(/\0/g, '');
  const buf = Buffer.from(clean, 'utf8');
  if (buf.length <= OUTPUT_LIMIT) return clean;
  return buf.subarray(0, OUTPUT_LIMIT).toString('utf8').replace(/�$/, '');
}

/**
 * Hace la llamada de una tarea (df:scheduled-request). Con app_id arma una sesión real (rol de la app
 * o del usuario en esa app, y lookups); un user_id sin app_id se ignora. La llamada de primer nivel no
 * revisa permisos porque la programó un administrador; las llamadas internas de los scripts sí.
 */
export async function executeTask(platform: Platform, task: Row): Promise<TaskResult> {
  const session = new SessionContext();
  const appId = task.app_id ? Number(task.app_id) : null;
  const userId = appId && task.user_id ? Number(task.user_id) : null;
  if (appId) {
    await setSessionData(platform, session, appId, userId);
    const app = await platform.db('app').select('api_key').where('id', appId).first();
    if (app?.api_key) session.apiKey = String(app.api_key);
    if (!session.role) console.warn(`scheduler: la tarea "${task.name}" corre como app_id=${appId} pero no tiene rol; las llamadas internas serán rechazadas.`);
  }
  const service = await platform.services.getServiceNameById(Number(task.service_id));
  if (!service) return { statusCode: 404, output: toText({ error: { code: 404, message: `Service id ${task.service_id} not found.` } }) };
  const verb = maskToVerbs(Number(task.verb_mask ?? 1))[0] ?? 'GET';
  let payload: unknown;
  if (task.payload != null && String(task.payload).trim() !== '') {
    try { payload = JSON.parse(String(task.payload)); } catch { payload = String(task.payload); }
  }
  const ctx: HandlerContext = {
    platform, session, db: platform.db, baseUrl: platform.localUrl, requestUrl: `${platform.localUrl}/${platform.config.apiRoutePrefix}/v2/${service}`,
  };
  const component = String(task.component ?? '').replace(/^\/+/, '');
  const res = await internalRequest(ctx, verb, component ? `${service}/${component}` : service, payload, {
    requestor: RequestorTypes.API, skipAccessCheck: true,
  });
  return { statusCode: res.status, output: toText({ statusCode: res.status, content: res.content }) };
}

/** Abre una ejecución; una anterior sin terminar quiere decir que su proceso murió. */
async function startRun(db: Knex, taskId: number): Promise<number> {
  await db('task_run').where('task_id', taskId).whereNull('finished_at')
    .update({ finished_at: nowString(), status_code: 500, output: 'Run did not finish' });
  const [row] = await db('task_run').insert({ task_id: taskId, started_at: nowString() }).returning('id');
  return Number(typeof row === 'object' ? (row as Row).id : row);
}

/** Cierra la ejecución, actualiza task_log y deja solo las últimas KEEP_PER_TASK. Nunca lanza. */
async function finishRun(db: Knex, taskId: number, runId: number, r: TaskResult): Promise<void> {
  try {
    const ok = r.statusCode < 300;
    // Solo las fallas guardan salida: un éxito puede traer datos leídos con todos los privilegios.
    await db('task_run').where('id', runId).update({ finished_at: nowString(), status_code: r.statusCode, output: ok ? null : clipOutput(r.output) });
    const keep = (await db('task_run').select('id').where('task_id', taskId).orderBy('id', 'desc').limit(KEEP_PER_TASK)).map((x: Row) => x.id);
    if (keep.length >= KEEP_PER_TASK) await db('task_run').where('task_id', taskId).whereNotIn('id', keep as number[]).delete();
    if (ok) await db('task_log').where('task_id', taskId).delete();
    else {
      const now = nowString();
      const existing = await db('task_log').where('task_id', taskId).first();
      if (existing) {
        // Mismo error que el anterior: no se reescribe.
        const same = Number(existing.status_code) === r.statusCode && String(existing.content ?? '').split('\n')[0] === r.output.split('\n')[0];
        if (!same) await db('task_log').where('task_id', taskId).update({ status_code: r.statusCode, content: r.output, last_modified_date: now });
      } else await db('task_log').insert({ task_id: taskId, status_code: r.statusCode, content: r.output, created_date: now, last_modified_date: now });
    }
  } catch (e) {
    console.error(`scheduler: no se pudo cerrar la ejecución de la tarea ${taskId}: ${(e as Error).message}`);
  }
}

/** Ejecuta una tarea registrando su historial, con el candado contra ejecuciones simultáneas. */
export async function runTask(platform: Platform, task: Row, running = new Set<number>()): Promise<TaskResult | null> {
  const id = Number(task.id);
  if (running.has(id)) return null;
  const db = platform.db;
  // Candado: hay una ejecución abierta dentro de la ventana (también cubre otros procesos con la misma BD).
  const open = await db('task_run').select('started_at').where('task_id', id).whereNull('finished_at').orderBy('id', 'desc').first();
  const started = toDate(open?.started_at);
  if (started && Date.now() - started.getTime() < overlapLockMinutes(task.frequency) * 60_000) return null;
  running.add(id);
  try {
    const runId = await startRun(db, id);
    let result: TaskResult;
    try { result = await executeTask(platform, task); } catch (e) {
      result = { statusCode: 500, output: (e as Error).stack ?? String(e) };
    }
    await finishRun(db, id, runId, result);
    return result;
  } finally { running.delete(id); }
}

export interface SchedulerHandle { stop(): void; tick(now?: Date): Promise<void> }

/**
 * Reloj del scheduler: al inicio de cada minuto corre las tareas activas que tocan.
 * OF_SCHEDULER_ENABLED=false lo apaga (por ejemplo, si varias instancias comparten la BD y solo una debe correrlas).
 */
export function startScheduler(platform: Platform): SchedulerHandle {
  const running = new Set<number>();
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;
  const tick = async (now = new Date()): Promise<void> => {
    let tasks: Row[];
    try {
      if (!(await platform.db.schema.hasTable('scheduler_tasks'))) return;
      tasks = (await platform.db('scheduler_tasks').where('is_active', true)) as Row[];
    } catch (e) { console.error(`scheduler: ${(e as Error).message}`); return; }
    const minute = now.getMinutes();
    await Promise.all(tasks.filter((t) => isDue(t.frequency ?? 5, minute)).map((t) => runTask(platform, t, running).catch((e) => {
      console.error(`scheduler: la tarea "${t.name}" falló: ${(e as Error).message}`);
    })));
  };
  const enabled = (process.env.OF_SCHEDULER_ENABLED ?? 'true') !== 'false';
  const schedule = () => {
    if (stopped) return;
    const ms = 60_000 - (Date.now() % 60_000) + 50;
    timer = setTimeout(() => { void tick(); schedule(); }, ms);
    timer.unref?.();
  };
  if (enabled) schedule();
  return { stop() { stopped = true; if (timer) clearTimeout(timer); }, tick };
}
