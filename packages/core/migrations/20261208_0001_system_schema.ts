// Generado por tools/gen_migration.py desde las migraciones reales de DreamFactory 2.14.2.
// Esquema de sistema: 54 tablas, mismos nombres, tipos, nulos, defaults, índices únicos y llaves foráneas.
import type { Knex } from 'knex';

export const SYSTEM_TABLES = ["user", "role", "service", "app", "app_role_map", "aws_config", "azure_config", "bitbucket_config", "cassandra_config", "cloud_email_config", "cors_config", "couchbase_config", "couchdb_config", "db_field_extras", "db_relationship_extras", "db_table_extras", "db_virtual_relationship", "documentdb_config", "email_parameters_config", "email_template", "event_script", "failed_jobs", "file_service_config", "ftp_service_config", "github_config", "gitlab_config", "jobs", "local_cache_config", "lookup", "memcached_config", "mongodb_config", "oauth_config", "oauth_token_map", "password_resets", "rackspace_config", "redis_config", "role_service_access", "rws_config", "rws_headers_config", "rws_parameters_config", "script_config", "service_cache_config", "service_doc", "service_event_map", "sftp_service_config", "smtp_config", "sql_db_config", "system_config", "system_custom", "token_map", "user_config", "user_custom", "user_to_app_to_role", "webdav_service_config"] as const;

export async function up(knex: Knex): Promise<void> {
  // SQL Server no acepta varias rutas cascade/set null hacia la misma tabla: ahí las reglas de borrado
  // las aplican los triggers de 20261225_0005_sqlsrv_delete_rules.
  const mssql = knex.client.config?.client === 'mssql';
  const setNull = mssql ? 'NO ACTION' : 'SET NULL';
  const cascade = mssql ? 'NO ACTION' : 'CASCADE';
  await knex.schema.createTable('user', (t) => {
    t.increments('id');
    t.string('name', 255).notNullable();
    t.string('first_name', 255).nullable();
    t.string('last_name', 255).nullable();
    t.timestamp('last_login_date', { useTz: false }).nullable();
    t.string('email', 255).notNullable();
    t.text('password').nullable();
    t.boolean('is_sys_admin').notNullable().defaultTo(false);
    t.boolean('is_active').notNullable().defaultTo(true);
    t.string('phone', 32).nullable();
    t.string('security_question', 255).nullable();
    t.text('security_answer').nullable();
    t.string('confirm_code', 255).nullable();
    t.integer('default_app_id').unsigned().nullable();
    t.string('remember_token', 255).nullable();
    t.timestamp('created_date', { useTz: false }).nullable();
    t.timestamp('last_modified_date', { useTz: false }).notNullable().defaultTo(knex.fn.now());
    t.integer('created_by_id').unsigned().nullable().references('id').inTable('user').onDelete(setNull);
    t.integer('last_modified_by_id').unsigned().nullable().references('id').inTable('user').onDelete(setNull);
    t.string('oauth_provider', 50).nullable();
    t.string('username', 255).nullable();
    t.unique(["email"]);
  });
  await knex.schema.createTable('role', (t) => {
    t.increments('id');
    t.string('name', 64).notNullable();
    t.string('description', 255).nullable();
    t.boolean('is_active').notNullable().defaultTo(false);
    t.timestamp('created_date', { useTz: false }).nullable();
    t.timestamp('last_modified_date', { useTz: false }).notNullable().defaultTo(knex.fn.now());
    t.integer('created_by_id').unsigned().nullable().references('id').inTable('user').onDelete(setNull);
    t.integer('last_modified_by_id').unsigned().nullable().references('id').inTable('user').onDelete(setNull);
    t.unique(["name"]);
  });
  await knex.schema.createTable('service', (t) => {
    t.increments('id');
    t.string('name', 40).notNullable();
    t.string('label', 80).notNullable();
    t.string('description', 255).nullable();
    t.boolean('is_active').notNullable().defaultTo(false);
    t.string('type', 40).notNullable();
    t.boolean('mutable').notNullable().defaultTo(true);
    t.boolean('deletable').notNullable().defaultTo(true);
    t.timestamp('created_date', { useTz: false }).nullable();
    t.timestamp('last_modified_date', { useTz: false }).notNullable().defaultTo(knex.fn.now());
    t.integer('created_by_id').unsigned().nullable().references('id').inTable('user').onDelete(setNull);
    t.integer('last_modified_by_id').unsigned().nullable().references('id').inTable('user').onDelete(setNull);
    t.text('config').nullable();
    t.unique(["name"]);
  });
  await knex.schema.createTable('app', (t) => {
    t.increments('id');
    t.string('name', 64).notNullable();
    t.string('api_key', 255).nullable();
    t.string('description', 255).nullable();
    t.boolean('is_active').notNullable().defaultTo(false);
    t.integer('type').notNullable().defaultTo(0);
    t.text('path').nullable();
    t.text('url').nullable();
    t.integer('storage_service_id').unsigned().nullable().references('id').inTable('service').onDelete(setNull);
    t.string('storage_container', 255).nullable();
    t.boolean('requires_fullscreen').notNullable().defaultTo(false);
    t.boolean('allow_fullscreen_toggle').notNullable().defaultTo(true);
    t.string('toggle_location', 64).notNullable().defaultTo("top");
    t.integer('role_id').unsigned().nullable().references('id').inTable('role').onDelete(setNull);
    t.timestamp('created_date', { useTz: false }).nullable();
    t.timestamp('last_modified_date', { useTz: false }).notNullable().defaultTo(knex.fn.now());
    t.integer('created_by_id').unsigned().nullable().references('id').inTable('user').onDelete(setNull);
    t.integer('last_modified_by_id').unsigned().nullable().references('id').inTable('user').onDelete(setNull);
    t.unique(["name"]);
  });
  await knex.schema.createTable('app_role_map', (t) => {
    t.increments('id');
    t.integer('service_id').unsigned().notNullable().references('id').inTable('service').onDelete(cascade);
    t.integer('app_id').unsigned().nullable().references('id').inTable('app').onDelete(setNull);
    t.integer('role_id').unsigned().nullable().references('id').inTable('role').onDelete(setNull);
  });
  await knex.schema.createTable('aws_config', (t) => {
    t.integer('service_id').unsigned().notNullable().references('id').inTable('service').onDelete(cascade);
    t.text('key').nullable();
    t.text('secret').nullable();
    t.string('region', 255).nullable();
    t.primary(["service_id"]);
  });
  await knex.schema.createTable('azure_config', (t) => {
    t.integer('service_id').unsigned().notNullable().references('id').inTable('service').onDelete(cascade);
    t.text('account_name').nullable();
    t.text('account_key').nullable();
    t.string('protocol', 255).nullable();
    t.primary(["service_id"]);
  });
  await knex.schema.createTable('bitbucket_config', (t) => {
    t.integer('service_id').unsigned().notNullable().references('id').inTable('service').onDelete(cascade);
    t.string('vendor', 255).notNullable();
    t.string('username', 255).nullable();
    t.text('password').nullable();
    t.text('token').nullable();
    t.primary(["service_id"]);
  });
  await knex.schema.createTable('cassandra_config', (t) => {
    t.integer('service_id').unsigned().notNullable().references('id').inTable('service').onDelete(cascade);
    t.string('hosts', 255).notNullable();
    t.integer('port').notNullable().defaultTo(9042);
    t.string('username', 255).nullable();
    t.text('password').nullable();
    t.string('keyspace', 255).notNullable();
    t.text('options').nullable();
    t.primary(["service_id"]);
  });
  await knex.schema.createTable('cloud_email_config', (t) => {
    t.integer('service_id').unsigned().notNullable().references('id').inTable('service').onDelete(cascade);
    t.string('domain', 255).nullable();
    t.text('key').notNullable();
    t.primary(["service_id"]);
  });
  await knex.schema.createTable('cors_config', (t) => {
    t.increments('id');
    t.string('path', 255).notNullable();
    t.string('origin', 255).nullable();
    t.text('header').nullable();
    t.integer('method').notNullable().defaultTo(0);
    t.integer('max_age').notNullable().defaultTo(0);
    t.boolean('enabled').notNullable().defaultTo(true);
    t.timestamp('created_date', { useTz: false }).nullable();
    t.timestamp('last_modified_date', { useTz: false }).notNullable().defaultTo(knex.fn.now());
    t.integer('created_by_id').unsigned().nullable().references('id').inTable('user').onDelete(setNull);
    t.integer('last_modified_by_id').unsigned().nullable().references('id').inTable('user').onDelete(setNull);
    t.string('description', 255).nullable();
    t.text('exposed_header').nullable();
    t.boolean('supports_credentials').notNullable().defaultTo(false);
    t.unique(["path"]);
  });
  await knex.schema.createTable('couchbase_config', (t) => {
    t.integer('service_id').unsigned().notNullable().references('id').inTable('service').onDelete(cascade);
    t.string('host', 255).notNullable();
    t.integer('port').notNullable().defaultTo(8091);
    t.string('username', 255).nullable();
    t.text('password').nullable();
    t.primary(["service_id"]);
  });
  await knex.schema.createTable('couchdb_config', (t) => {
    t.integer('service_id').unsigned().notNullable().references('id').inTable('service').onDelete(cascade);
    t.string('dsn', 255).nullable().defaultTo("0");
    t.text('options').nullable();
    t.primary(["service_id"]);
  });
  await knex.schema.createTable('db_field_extras', (t) => {
    t.increments('id');
    t.integer('service_id').unsigned().notNullable().references('id').inTable('service').onDelete(cascade);
    t.string('table', 255).notNullable();
    t.string('field', 255).notNullable();
    t.string('label', 255).nullable();
    t.string('extra_type', 255).nullable();
    t.text('description').nullable();
    t.text('picklist').nullable();
    t.text('validation').nullable();
    t.text('client_info').nullable();
    t.timestamp('created_date', { useTz: false }).nullable();
    t.timestamp('last_modified_date', { useTz: false }).notNullable().defaultTo(knex.fn.now());
    t.integer('created_by_id').unsigned().nullable().references('id').inTable('user').onDelete(setNull);
    t.integer('last_modified_by_id').unsigned().nullable().references('id').inTable('user').onDelete(setNull);
    t.string('alias', 255).nullable();
    t.text('db_function').nullable();
    t.boolean('is_virtual').notNullable().defaultTo(false);
    t.boolean('is_aggregate').notNullable().defaultTo(false);
  });
  await knex.schema.createTable('db_relationship_extras', (t) => {
    t.increments('id');
    t.integer('service_id').unsigned().notNullable().references('id').inTable('service').onDelete(cascade);
    t.string('table', 255).notNullable();
    t.string('relationship', 255).notNullable();
    t.string('alias', 255).nullable();
    t.string('label', 255).nullable();
    t.text('description').nullable();
    t.boolean('always_fetch').notNullable().defaultTo(false);
    t.boolean('flatten').notNullable().defaultTo(false);
    t.boolean('flatten_drop_prefix').notNullable().defaultTo(false);
    t.timestamp('created_date', { useTz: false }).nullable();
    t.timestamp('last_modified_date', { useTz: false }).notNullable().defaultTo(knex.fn.now());
    t.integer('created_by_id').unsigned().nullable().references('id').inTable('user').onDelete(setNull);
    t.integer('last_modified_by_id').unsigned().nullable().references('id').inTable('user').onDelete(setNull);
  });
  await knex.schema.createTable('db_table_extras', (t) => {
    t.increments('id');
    t.integer('service_id').unsigned().notNullable().references('id').inTable('service').onDelete(cascade);
    t.string('table', 255).notNullable();
    t.string('label', 255).nullable();
    t.string('plural', 255).nullable();
    t.string('name_field', 128).nullable();
    t.string('model', 255).nullable();
    t.text('description').nullable();
    t.timestamp('created_date', { useTz: false }).nullable();
    t.timestamp('last_modified_date', { useTz: false }).notNullable().defaultTo(knex.fn.now());
    t.integer('created_by_id').unsigned().nullable().references('id').inTable('user').onDelete(setNull);
    t.integer('last_modified_by_id').unsigned().nullable().references('id').inTable('user').onDelete(setNull);
    t.string('alias', 255).nullable();
  });
  await knex.schema.createTable('db_virtual_relationship', (t) => {
    t.increments('id');
    t.string('type', 255).notNullable();
    t.integer('service_id').unsigned().notNullable().references('id').inTable('service').onDelete(cascade);
    t.string('table', 255).notNullable();
    t.string('field', 255).notNullable();
    t.integer('ref_service_id').unsigned().notNullable().references('id').inTable('service').onDelete(cascade);
    t.string('ref_table', 255).notNullable();
    t.string('ref_field', 255).notNullable();
    t.string('ref_on_update', 255).nullable();
    t.string('ref_on_delete', 255).nullable();
    t.integer('junction_service_id').unsigned().nullable().references('id').inTable('service').onDelete(cascade);
    t.string('junction_table', 255).nullable();
    t.string('junction_field', 255).nullable();
    t.string('junction_ref_field', 255).nullable();
    t.timestamp('created_date', { useTz: false }).nullable();
    t.timestamp('last_modified_date', { useTz: false }).notNullable().defaultTo(knex.fn.now());
    t.integer('created_by_id').unsigned().nullable().references('id').inTable('user').onDelete(setNull);
    t.integer('last_modified_by_id').unsigned().nullable().references('id').inTable('user').onDelete(setNull);
  });
  await knex.schema.createTable('documentdb_config', (t) => {
    t.integer('service_id').unsigned().notNullable().references('id').inTable('service').onDelete(cascade);
    t.string('uri', 255).notNullable();
    t.text('key').notNullable();
    t.string('database', 255).notNullable();
    t.primary(["service_id"]);
  });
  await knex.schema.createTable('email_parameters_config', (t) => {
    t.increments('id');
    t.integer('service_id').unsigned().notNullable().references('id').inTable('service').onDelete(cascade);
    t.string('name', 255).notNullable();
    t.text('value').nullable();
    t.boolean('active').notNullable().defaultTo(true);
  });
  await knex.schema.createTable('email_template', (t) => {
    t.increments('id');
    t.string('name', 64).notNullable();
    t.string('description', 255).nullable();
    t.text('to').nullable();
    t.text('cc').nullable();
    t.text('bcc').nullable();
    t.string('subject', 80).nullable();
    t.text('body_text').nullable();
    t.text('body_html').nullable();
    t.string('from_name', 80).nullable();
    t.string('from_email', 255).nullable();
    t.string('reply_to_name', 80).nullable();
    t.string('reply_to_email', 255).nullable();
    t.text('defaults').nullable();
    t.timestamp('created_date', { useTz: false }).nullable();
    t.timestamp('last_modified_date', { useTz: false }).notNullable().defaultTo(knex.fn.now());
    t.integer('created_by_id').unsigned().nullable().references('id').inTable('user').onDelete(setNull);
    t.integer('last_modified_by_id').unsigned().nullable().references('id').inTable('user').onDelete(setNull);
    t.text('attachment').nullable();
    t.unique(["name"]);
  });
  await knex.schema.createTable('event_script', (t) => {
    t.string('name', 80).notNullable();
    t.string('type', 40).notNullable();
    t.boolean('is_active').notNullable().defaultTo(false);
    t.text('content').nullable();
    t.text('config').nullable();
    t.timestamp('created_date', { useTz: false }).nullable();
    t.timestamp('last_modified_date', { useTz: false }).notNullable().defaultTo(knex.fn.now());
    t.integer('created_by_id').unsigned().nullable().references('id').inTable('user').onDelete(setNull);
    t.integer('last_modified_by_id').unsigned().nullable().references('id').inTable('user').onDelete(setNull);
    t.boolean('allow_event_modification').notNullable().defaultTo(false);
    t.string('scm_reference', 255).nullable();
    t.string('scm_repository', 255).nullable();
    t.string('storage_path', 255).nullable();
    t.integer('storage_service_id').unsigned().nullable();
    t.primary(["name"]);
  });
  await knex.schema.createTable('failed_jobs', (t) => {
    t.increments('id');
    t.text('connection').notNullable();
    t.text('queue').notNullable();
    t.text('payload').notNullable();
    t.text('exception').notNullable();
    t.timestamp('failed_at', { useTz: false }).notNullable().defaultTo(knex.fn.now());
  });
  await knex.schema.createTable('file_service_config', (t) => {
    t.integer('service_id').unsigned().notNullable().references('id').inTable('service').onDelete(cascade);
    t.text('public_path').nullable();
    t.text('container').nullable();
    t.primary(["service_id"]);
  });
  await knex.schema.createTable('ftp_service_config', (t) => {
    t.integer('service_id').unsigned().notNullable().references('id').inTable('service').onDelete(cascade);
    t.string('host', 255).notNullable();
    t.integer('port').notNullable().defaultTo(21);
    t.string('username', 100).nullable();
    t.text('password').nullable();
    t.boolean('ssl').notNullable().defaultTo(false);
    t.integer('timeout').notNullable().defaultTo(90);
    t.boolean('passive').notNullable().defaultTo(true);
    t.primary(["service_id"]);
  });
  await knex.schema.createTable('github_config', (t) => {
    t.integer('service_id').unsigned().notNullable().references('id').inTable('service').onDelete(cascade);
    t.string('vendor', 255).notNullable();
    t.string('username', 255).nullable();
    t.text('password').nullable();
    t.text('token').nullable();
    t.primary(["service_id"]);
  });
  await knex.schema.createTable('gitlab_config', (t) => {
    t.integer('service_id').unsigned().notNullable().references('id').inTable('service').onDelete(cascade);
    t.string('base_url', 255).notNullable();
    t.text('token').nullable();
    t.string('namespace', 255).nullable();
    t.primary(["service_id"]);
  });
  await knex.schema.createTable('jobs', (t) => {
    t.increments('id');
    t.string('queue', 255).notNullable();
    t.text('payload').notNullable();
    t.integer('attempts').notNullable();
    t.integer('reserved_at').nullable();
    t.integer('available_at').notNullable();
    t.integer('created_at').notNullable();
  });
  await knex.schema.createTable('local_cache_config', (t) => {
    t.integer('service_id').unsigned().notNullable().references('id').inTable('service').onDelete(cascade);
    t.string('store', 255).notNullable();
    t.integer('default_ttl').notNullable();
    t.primary(["service_id"]);
  });
  await knex.schema.createTable('lookup', (t) => {
    t.increments('id');
    t.integer('app_id').unsigned().nullable().references('id').inTable('app').onDelete(cascade);
    t.integer('role_id').unsigned().nullable().references('id').inTable('role').onDelete(cascade);
    t.integer('user_id').unsigned().nullable().references('id').inTable('user').onDelete(cascade);
    t.string('name', 255).notNullable();
    t.text('value').nullable();
    t.boolean('private').notNullable().defaultTo(false);
    t.text('description').nullable();
    t.timestamp('created_date', { useTz: false }).nullable();
    t.timestamp('last_modified_date', { useTz: false }).notNullable().defaultTo(knex.fn.now());
    t.integer('created_by_id').unsigned().nullable().references('id').inTable('user').onDelete(setNull);
    t.integer('last_modified_by_id').unsigned().nullable().references('id').inTable('user').onDelete(setNull);
  });
  await knex.schema.createTable('memcached_config', (t) => {
    t.integer('service_id').unsigned().notNullable().references('id').inTable('service').onDelete(cascade);
    t.string('host', 255).notNullable();
    t.integer('port').notNullable().defaultTo(11211);
    t.integer('default_ttl').notNullable().defaultTo(300);
    t.primary(["service_id"]);
  });
  await knex.schema.createTable('mongodb_config', (t) => {
    t.integer('service_id').unsigned().notNullable().references('id').inTable('service').onDelete(cascade);
    t.string('dsn', 255).nullable();
    t.text('options').nullable();
    t.text('driver_options').nullable();
    t.string('host', 255).nullable();
    t.integer('port').nullable();
    t.string('database', 255).nullable();
    t.text('username').nullable();
    t.text('password').nullable();
    t.primary(["service_id"]);
  });
  await knex.schema.createTable('oauth_config', (t) => {
    t.integer('service_id').unsigned().notNullable();
    t.string('client_id', 255).notNullable();
    t.text('client_secret').notNullable();
    t.string('redirect_url', 255).notNullable();
    t.string('icon_class', 255).nullable();
    t.boolean('custom_provider').notNullable().defaultTo(false);
    t.integer('default_role').nullable();
    t.primary(["service_id"]);
  });
  await knex.schema.createTable('oauth_token_map', (t) => {
    t.increments('id');
    t.integer('user_id').unsigned().notNullable().references('id').inTable('user').onDelete(cascade);
    t.integer('service_id').unsigned().notNullable().references('id').inTable('service').onDelete(cascade);
    t.text('token').notNullable();
    t.text('response').notNullable();
  });
  await knex.schema.createTable('password_resets', (t) => {
    t.string('email', 255).notNullable();
    t.string('token', 255).notNullable();
    t.timestamp('created_date', { useTz: false }).nullable();
  });
  await knex.schema.createTable('rackspace_config', (t) => {
    t.integer('service_id').unsigned().notNullable().references('id').inTable('service').onDelete(cascade);
    t.string('username', 255).nullable();
    t.text('password').nullable();
    t.string('tenant_name', 255).nullable();
    t.text('api_key').nullable();
    t.string('url', 255).nullable();
    t.string('region', 255).nullable();
    t.primary(["service_id"]);
  });
  await knex.schema.createTable('redis_config', (t) => {
    t.integer('service_id').unsigned().notNullable().references('id').inTable('service').onDelete(cascade);
    t.string('host', 255).notNullable();
    t.integer('port').notNullable().defaultTo(6379);
    t.text('password').nullable();
    t.integer('database_index').notNullable().defaultTo(0);
    t.integer('default_ttl').notNullable().defaultTo(300);
    t.text('options').nullable();
    t.primary(["service_id"]);
  });
  await knex.schema.createTable('role_service_access', (t) => {
    t.increments('id');
    t.integer('role_id').unsigned().notNullable().references('id').inTable('role').onDelete(cascade);
    t.integer('service_id').unsigned().nullable().references('id').inTable('service').onDelete(cascade);
    t.string('component', 255).nullable();
    t.integer('verb_mask').notNullable().defaultTo(0);
    t.integer('requestor_mask').notNullable().defaultTo(0);
    t.text('filters').nullable();
    t.string('filter_op', 32).notNullable().defaultTo("and");
    t.timestamp('created_date', { useTz: false }).nullable();
    t.timestamp('last_modified_date', { useTz: false }).notNullable().defaultTo(knex.fn.now());
    t.integer('created_by_id').unsigned().nullable().references('id').inTable('user').onDelete(setNull);
    t.integer('last_modified_by_id').unsigned().nullable().references('id').inTable('user').onDelete(setNull);
  });
  await knex.schema.createTable('rws_config', (t) => {
    t.integer('service_id').unsigned().notNullable().references('id').inTable('service').onDelete(cascade);
    t.text('base_url').notNullable();
    t.text('options').nullable();
    t.boolean('replace_link').notNullable().defaultTo(false);
    t.boolean('implements_access_list').notNullable().defaultTo(false);
    t.primary(["service_id"]);
  });
  await knex.schema.createTable('rws_headers_config', (t) => {
    t.increments('id');
    t.integer('service_id').unsigned().notNullable().references('id').inTable('service').onDelete(cascade);
    t.string('name', 255).notNullable();
    t.text('value').nullable();
    t.boolean('pass_from_client').notNullable().defaultTo(false);
    t.integer('action').notNullable().defaultTo(0);
  });
  await knex.schema.createTable('rws_parameters_config', (t) => {
    t.increments('id');
    t.integer('service_id').unsigned().notNullable().references('id').inTable('service').onDelete(cascade);
    t.string('name', 255).notNullable();
    t.text('value').nullable();
    t.boolean('exclude').notNullable().defaultTo(false);
    t.boolean('outbound').notNullable().defaultTo(false);
    t.boolean('cache_key').notNullable().defaultTo(false);
    t.integer('action').notNullable().defaultTo(0);
  });
  await knex.schema.createTable('script_config', (t) => {
    t.integer('service_id').unsigned().notNullable().references('id').inTable('service').onDelete(cascade);
    t.text('content').nullable();
    t.text('config').nullable();
    t.boolean('queued').notNullable().defaultTo(false);
    t.string('scm_reference', 255).nullable();
    t.string('scm_repository', 255).nullable();
    t.string('storage_path', 255).nullable();
    t.integer('storage_service_id').unsigned().nullable();
    t.boolean('implements_access_list').notNullable().defaultTo(false);
    t.primary(["service_id"]);
  });
  await knex.schema.createTable('service_cache_config', (t) => {
    t.integer('service_id').unsigned().notNullable().references('id').inTable('service').onDelete(cascade);
    t.boolean('cache_enabled').notNullable().defaultTo(false);
    t.integer('cache_ttl').notNullable().defaultTo(0);
    t.primary(["service_id"]);
  });
  await knex.schema.createTable('service_doc', (t) => {
    t.integer('service_id').unsigned().notNullable().references('id').inTable('service').onDelete(cascade);
    t.integer('format').notNullable().defaultTo(0);
    t.text('content', 'mediumtext').nullable();
    t.timestamp('created_date', { useTz: false }).nullable();
    t.timestamp('last_modified_date', { useTz: false }).notNullable().defaultTo(knex.fn.now());
    t.primary(["service_id"]);
  });
  await knex.schema.createTable('service_event_map', (t) => {
    t.increments('id');
    t.integer('service_id').unsigned().notNullable().references('id').inTable('service').onDelete(cascade);
    t.string('event', 255).notNullable();
    t.text('data').nullable();
  });
  await knex.schema.createTable('sftp_service_config', (t) => {
    t.integer('service_id').unsigned().notNullable().references('id').inTable('service').onDelete(cascade);
    t.string('host', 255).notNullable();
    t.integer('port').notNullable().defaultTo(22);
    t.string('username', 100).nullable();
    t.text('password').nullable();
    t.integer('timeout').notNullable().defaultTo(90);
    t.text('host_fingerprint').nullable();
    t.text('private_key').nullable();
    t.primary(["service_id"]);
  });
  await knex.schema.createTable('smtp_config', (t) => {
    t.integer('service_id').unsigned().notNullable().references('id').inTable('service').onDelete(cascade);
    t.string('host', 255).notNullable();
    t.string('port', 255).notNullable().defaultTo("587");
    t.string('encryption', 255).nullable();
    t.text('username').nullable();
    t.text('password').nullable();
    t.primary(["service_id"]);
  });
  await knex.schema.createTable('sql_db_config', (t) => {
    t.integer('service_id').unsigned().notNullable().references('id').inTable('service').onDelete(cascade);
    t.text('connection').nullable();
    t.text('options').nullable();
    t.text('attributes').nullable();
    t.text('statements').nullable();
    t.primary(["service_id"]);
  });
  await knex.schema.createTable('system_config', (t) => {
    t.integer('service_id').unsigned().notNullable().references('id').inTable('service').onDelete(cascade);
    t.integer('default_app_id').unsigned().nullable().references('id').inTable('app').onDelete(setNull);
    t.integer('invite_email_service_id').unsigned().nullable().references('id').inTable('service').onDelete(setNull);
    t.integer('invite_email_template_id').unsigned().nullable().references('id').inTable('email_template').onDelete(setNull);
    t.integer('password_email_service_id').unsigned().nullable().references('id').inTable('service').onDelete(setNull);
    t.integer('password_email_template_id').unsigned().nullable().references('id').inTable('email_template').onDelete(setNull);
    t.primary(["service_id"]);
  });
  await knex.schema.createTable('system_custom', (t) => {
    t.string('name', 255).notNullable();
    t.text('value', 'mediumtext').nullable();
    t.timestamp('created_date', { useTz: false }).nullable();
    t.timestamp('last_modified_date', { useTz: false }).notNullable().defaultTo(knex.fn.now());
    t.integer('created_by_id').unsigned().nullable().references('id').inTable('user').onDelete(setNull);
    t.integer('last_modified_by_id').unsigned().nullable().references('id').inTable('user').onDelete(setNull);
    t.primary(["name"]);
  });
  await knex.schema.createTable('token_map', (t) => {
    t.integer('user_id').unsigned().notNullable().references('id').inTable('user').onDelete(cascade);
    t.text('token').notNullable();
    t.integer('iat').notNullable();
    t.integer('exp').notNullable();
  });
  await knex.schema.createTable('user_config', (t) => {
    t.integer('service_id').unsigned().notNullable().references('id').inTable('service').onDelete(cascade);
    t.boolean('allow_open_registration').notNullable().defaultTo(false);
    t.integer('open_reg_role_id').unsigned().nullable().references('id').inTable('role').onDelete(setNull);
    t.integer('open_reg_email_service_id').unsigned().nullable().references('id').inTable('service').onDelete(setNull);
    t.integer('open_reg_email_template_id').unsigned().nullable().references('id').inTable('email_template').onDelete(setNull);
    t.integer('invite_email_service_id').unsigned().nullable().references('id').inTable('service').onDelete(setNull);
    t.integer('invite_email_template_id').unsigned().nullable().references('id').inTable('email_template').onDelete(setNull);
    t.integer('password_email_service_id').unsigned().nullable().references('id').inTable('service').onDelete(setNull);
    t.integer('password_email_template_id').unsigned().nullable().references('id').inTable('email_template').onDelete(setNull);
    t.integer('alt_auth_db_service_id').unsigned().nullable();
    t.string('alt_auth_table', 255).nullable();
    t.string('alt_auth_username_field', 255).nullable();
    t.string('alt_auth_password_field', 255).nullable();
    t.string('alt_auth_email_field', 255).nullable();
    t.string('alt_auth_other_fields', 255).nullable();
    t.string('alt_auth_filter', 255).nullable();
    t.primary(["service_id"]);
  });
  await knex.schema.createTable('user_custom', (t) => {
    t.increments('id');
    t.integer('user_id').unsigned().notNullable().references('id').inTable('user').onDelete(cascade);
    t.string('name', 255).notNullable();
    t.text('value', 'mediumtext').nullable();
    t.timestamp('created_date', { useTz: false }).nullable();
    t.timestamp('last_modified_date', { useTz: false }).notNullable().defaultTo(knex.fn.now());
  });
  await knex.schema.createTable('user_to_app_to_role', (t) => {
    t.increments('id');
    t.integer('user_id').unsigned().notNullable().references('id').inTable('user').onDelete(cascade);
    t.integer('app_id').unsigned().notNullable().references('id').inTable('app').onDelete(cascade);
    t.integer('role_id').unsigned().notNullable().references('id').inTable('role').onDelete(cascade);
  });
  await knex.schema.createTable('webdav_service_config', (t) => {
    t.integer('service_id').unsigned().notNullable().references('id').inTable('service').onDelete(cascade);
    t.string('base_uri', 255).notNullable();
    t.string('username', 100).nullable();
    t.text('password').nullable();
    t.integer('auth_type').nullable();
    t.integer('encoding').nullable();
    t.string('proxy', 255).nullable();
    t.primary(["service_id"]);
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('webdav_service_config');
  await knex.schema.dropTableIfExists('user_to_app_to_role');
  await knex.schema.dropTableIfExists('user_custom');
  await knex.schema.dropTableIfExists('user_config');
  await knex.schema.dropTableIfExists('token_map');
  await knex.schema.dropTableIfExists('system_custom');
  await knex.schema.dropTableIfExists('system_config');
  await knex.schema.dropTableIfExists('sql_db_config');
  await knex.schema.dropTableIfExists('smtp_config');
  await knex.schema.dropTableIfExists('sftp_service_config');
  await knex.schema.dropTableIfExists('service_event_map');
  await knex.schema.dropTableIfExists('service_doc');
  await knex.schema.dropTableIfExists('service_cache_config');
  await knex.schema.dropTableIfExists('script_config');
  await knex.schema.dropTableIfExists('rws_parameters_config');
  await knex.schema.dropTableIfExists('rws_headers_config');
  await knex.schema.dropTableIfExists('rws_config');
  await knex.schema.dropTableIfExists('role_service_access');
  await knex.schema.dropTableIfExists('redis_config');
  await knex.schema.dropTableIfExists('rackspace_config');
  await knex.schema.dropTableIfExists('password_resets');
  await knex.schema.dropTableIfExists('oauth_token_map');
  await knex.schema.dropTableIfExists('oauth_config');
  await knex.schema.dropTableIfExists('mongodb_config');
  await knex.schema.dropTableIfExists('memcached_config');
  await knex.schema.dropTableIfExists('lookup');
  await knex.schema.dropTableIfExists('local_cache_config');
  await knex.schema.dropTableIfExists('jobs');
  await knex.schema.dropTableIfExists('gitlab_config');
  await knex.schema.dropTableIfExists('github_config');
  await knex.schema.dropTableIfExists('ftp_service_config');
  await knex.schema.dropTableIfExists('file_service_config');
  await knex.schema.dropTableIfExists('failed_jobs');
  await knex.schema.dropTableIfExists('event_script');
  await knex.schema.dropTableIfExists('email_template');
  await knex.schema.dropTableIfExists('email_parameters_config');
  await knex.schema.dropTableIfExists('documentdb_config');
  await knex.schema.dropTableIfExists('db_virtual_relationship');
  await knex.schema.dropTableIfExists('db_table_extras');
  await knex.schema.dropTableIfExists('db_relationship_extras');
  await knex.schema.dropTableIfExists('db_field_extras');
  await knex.schema.dropTableIfExists('couchdb_config');
  await knex.schema.dropTableIfExists('couchbase_config');
  await knex.schema.dropTableIfExists('cors_config');
  await knex.schema.dropTableIfExists('cloud_email_config');
  await knex.schema.dropTableIfExists('cassandra_config');
  await knex.schema.dropTableIfExists('bitbucket_config');
  await knex.schema.dropTableIfExists('azure_config');
  await knex.schema.dropTableIfExists('aws_config');
  await knex.schema.dropTableIfExists('app_role_map');
  await knex.schema.dropTableIfExists('app');
  await knex.schema.dropTableIfExists('service');
  await knex.schema.dropTableIfExists('role');
  await knex.schema.dropTableIfExists('user');
}
