import { SYSTEM_SCHEMA, type ColumnMeta, type TableMeta } from './schema-meta.ts';

/**
 * Metadatos de las tablas del scheduler (df-scheduler). Solo se declaran las llaves foráneas entre
 * ellas: las que apuntan a service, app y user existen en la BD, pero declararlas aquí agregaría
 * relaciones inversas a esos recursos, que en DreamFactory 2.14.2 no existen. Las relaciones hacia
 * ellas se declaran en el modelo de la tarea.
 */
const col = (name: string, type: ColumnMeta['type'], nullable: boolean, def: string | null = null): ColumnMeta => ({ name, type, nullable, default: def });

export const SCHEDULER_SCHEMA: Record<string, TableMeta> = {
  scheduler_tasks: {
    columns: [
      col('id', 'integer', false),
      col('name', 'string', false),
      col('description', 'string', true),
      col('is_active', 'boolean', false, '0'),
      col('service_id', 'integer', false),
      col('app_id', 'integer', true),
      col('user_id', 'integer', true),
      col('component', 'string', true),
      col('verb_mask', 'integer', false, '1'),
      col('frequency', 'integer', true, '5'),
      col('payload', 'text', true),
      col('cron', 'string', true),
      col('timezone', 'string', true),
      col('created_date', 'datetime', true),
      col('last_modified_date', 'datetime', false),
      col('created_by_id', 'integer', true),
      col('last_modified_by_id', 'integer', true),
    ],
    primaryKey: ['id'],
    foreignKeys: [],
  },
  task_log: {
    columns: [
      col('task_id', 'integer', false),
      col('status_code', 'integer', false, '500'),
      col('content', 'text', true),
      col('created_date', 'datetime', true),
      col('last_modified_date', 'datetime', false),
    ],
    primaryKey: ['task_id'],
    foreignKeys: [{ column: 'task_id', refTable: 'scheduler_tasks', refColumn: 'id', onDelete: 'cascade' }],
  },
  task_run: {
    columns: [
      col('id', 'integer', false),
      col('task_id', 'integer', false),
      col('started_at', 'datetime', true),
      col('finished_at', 'datetime', true),
      col('status_code', 'integer', true),
      col('output', 'text', true),
    ],
    primaryKey: ['id'],
    foreignKeys: [{ column: 'task_id', refTable: 'scheduler_tasks', refColumn: 'id', onDelete: 'cascade' }],
  },
};

Object.assign(SYSTEM_SCHEMA, SCHEDULER_SCHEMA);
