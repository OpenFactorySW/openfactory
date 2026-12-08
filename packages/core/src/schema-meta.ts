// Generado por tools/gen_migration.py. No editar a mano.
export interface ColumnMeta { name: string; type: 'integer' | 'boolean' | 'datetime' | 'string' | 'text'; nullable: boolean; default: string | null }
export interface ForeignKeyMeta { column: string; refTable: string; refColumn: string; onDelete: string }
export interface TableMeta { columns: ColumnMeta[]; primaryKey: string[]; foreignKeys: ForeignKeyMeta[] }
export const SYSTEM_SCHEMA: Record<string, TableMeta> = {
 "user": {
  "columns": [
   {
    "name": "id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "name",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "first_name",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "last_name",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "last_login_date",
    "type": "datetime",
    "nullable": true,
    "default": null
   },
   {
    "name": "email",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "password",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "is_sys_admin",
    "type": "boolean",
    "nullable": false,
    "default": "'0'"
   },
   {
    "name": "is_active",
    "type": "boolean",
    "nullable": false,
    "default": "'1'"
   },
   {
    "name": "phone",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "security_question",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "security_answer",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "confirm_code",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "default_app_id",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "remember_token",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "created_date",
    "type": "datetime",
    "nullable": true,
    "default": null
   },
   {
    "name": "last_modified_date",
    "type": "datetime",
    "nullable": false,
    "default": "CURRENT_TIMESTAMP"
   },
   {
    "name": "created_by_id",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "last_modified_by_id",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "oauth_provider",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "username",
    "type": "string",
    "nullable": true,
    "default": null
   }
  ],
  "primaryKey": [
   "id"
  ],
  "foreignKeys": [
   {
    "column": "last_modified_by_id",
    "refTable": "user",
    "refColumn": "id",
    "onDelete": "SET NULL"
   },
   {
    "column": "created_by_id",
    "refTable": "user",
    "refColumn": "id",
    "onDelete": "SET NULL"
   }
  ]
 },
 "role": {
  "columns": [
   {
    "name": "id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "name",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "description",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "is_active",
    "type": "boolean",
    "nullable": false,
    "default": "'0'"
   },
   {
    "name": "created_date",
    "type": "datetime",
    "nullable": true,
    "default": null
   },
   {
    "name": "last_modified_date",
    "type": "datetime",
    "nullable": false,
    "default": "CURRENT_TIMESTAMP"
   },
   {
    "name": "created_by_id",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "last_modified_by_id",
    "type": "integer",
    "nullable": true,
    "default": null
   }
  ],
  "primaryKey": [
   "id"
  ],
  "foreignKeys": [
   {
    "column": "last_modified_by_id",
    "refTable": "user",
    "refColumn": "id",
    "onDelete": "SET NULL"
   },
   {
    "column": "created_by_id",
    "refTable": "user",
    "refColumn": "id",
    "onDelete": "SET NULL"
   }
  ]
 },
 "service": {
  "columns": [
   {
    "name": "id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "name",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "label",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "description",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "is_active",
    "type": "boolean",
    "nullable": false,
    "default": "'0'"
   },
   {
    "name": "type",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "mutable",
    "type": "boolean",
    "nullable": false,
    "default": "'1'"
   },
   {
    "name": "deletable",
    "type": "boolean",
    "nullable": false,
    "default": "'1'"
   },
   {
    "name": "created_date",
    "type": "datetime",
    "nullable": true,
    "default": null
   },
   {
    "name": "last_modified_date",
    "type": "datetime",
    "nullable": false,
    "default": "CURRENT_TIMESTAMP"
   },
   {
    "name": "created_by_id",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "last_modified_by_id",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "config",
    "type": "text",
    "nullable": true,
    "default": null
   }
  ],
  "primaryKey": [
   "id"
  ],
  "foreignKeys": [
   {
    "column": "last_modified_by_id",
    "refTable": "user",
    "refColumn": "id",
    "onDelete": "SET NULL"
   },
   {
    "column": "created_by_id",
    "refTable": "user",
    "refColumn": "id",
    "onDelete": "SET NULL"
   }
  ]
 },
 "app": {
  "columns": [
   {
    "name": "id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "name",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "api_key",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "description",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "is_active",
    "type": "boolean",
    "nullable": false,
    "default": "'0'"
   },
   {
    "name": "type",
    "type": "integer",
    "nullable": false,
    "default": "'0'"
   },
   {
    "name": "path",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "url",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "storage_service_id",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "storage_container",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "requires_fullscreen",
    "type": "boolean",
    "nullable": false,
    "default": "'0'"
   },
   {
    "name": "allow_fullscreen_toggle",
    "type": "boolean",
    "nullable": false,
    "default": "'1'"
   },
   {
    "name": "toggle_location",
    "type": "string",
    "nullable": false,
    "default": "'top'"
   },
   {
    "name": "role_id",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "created_date",
    "type": "datetime",
    "nullable": true,
    "default": null
   },
   {
    "name": "last_modified_date",
    "type": "datetime",
    "nullable": false,
    "default": "CURRENT_TIMESTAMP"
   },
   {
    "name": "created_by_id",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "last_modified_by_id",
    "type": "integer",
    "nullable": true,
    "default": null
   }
  ],
  "primaryKey": [
   "id"
  ],
  "foreignKeys": [
   {
    "column": "last_modified_by_id",
    "refTable": "user",
    "refColumn": "id",
    "onDelete": "SET NULL"
   },
   {
    "column": "created_by_id",
    "refTable": "user",
    "refColumn": "id",
    "onDelete": "SET NULL"
   },
   {
    "column": "role_id",
    "refTable": "role",
    "refColumn": "id",
    "onDelete": "SET NULL"
   },
   {
    "column": "storage_service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "SET NULL"
   }
  ]
 },
 "app_role_map": {
  "columns": [
   {
    "name": "id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "service_id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "app_id",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "role_id",
    "type": "integer",
    "nullable": true,
    "default": null
   }
  ],
  "primaryKey": [
   "id"
  ],
  "foreignKeys": [
   {
    "column": "role_id",
    "refTable": "role",
    "refColumn": "id",
    "onDelete": "SET NULL"
   },
   {
    "column": "app_id",
    "refTable": "app",
    "refColumn": "id",
    "onDelete": "SET NULL"
   },
   {
    "column": "service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "CASCADE"
   }
  ]
 },
 "aws_config": {
  "columns": [
   {
    "name": "service_id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "key",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "secret",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "region",
    "type": "string",
    "nullable": true,
    "default": null
   }
  ],
  "primaryKey": [
   "service_id"
  ],
  "foreignKeys": [
   {
    "column": "service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "CASCADE"
   }
  ]
 },
 "azure_config": {
  "columns": [
   {
    "name": "service_id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "account_name",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "account_key",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "protocol",
    "type": "string",
    "nullable": true,
    "default": null
   }
  ],
  "primaryKey": [
   "service_id"
  ],
  "foreignKeys": [
   {
    "column": "service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "CASCADE"
   }
  ]
 },
 "bitbucket_config": {
  "columns": [
   {
    "name": "service_id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "vendor",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "username",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "password",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "token",
    "type": "text",
    "nullable": true,
    "default": null
   }
  ],
  "primaryKey": [
   "service_id"
  ],
  "foreignKeys": [
   {
    "column": "service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "CASCADE"
   }
  ]
 },
 "cassandra_config": {
  "columns": [
   {
    "name": "service_id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "hosts",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "port",
    "type": "integer",
    "nullable": false,
    "default": "'9042'"
   },
   {
    "name": "username",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "password",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "keyspace",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "options",
    "type": "text",
    "nullable": true,
    "default": null
   }
  ],
  "primaryKey": [
   "service_id"
  ],
  "foreignKeys": [
   {
    "column": "service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "CASCADE"
   }
  ]
 },
 "cloud_email_config": {
  "columns": [
   {
    "name": "service_id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "domain",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "key",
    "type": "text",
    "nullable": false,
    "default": null
   }
  ],
  "primaryKey": [
   "service_id"
  ],
  "foreignKeys": [
   {
    "column": "service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "CASCADE"
   }
  ]
 },
 "cors_config": {
  "columns": [
   {
    "name": "id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "path",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "origin",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "header",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "method",
    "type": "integer",
    "nullable": false,
    "default": "'0'"
   },
   {
    "name": "max_age",
    "type": "integer",
    "nullable": false,
    "default": "'0'"
   },
   {
    "name": "enabled",
    "type": "boolean",
    "nullable": false,
    "default": "'1'"
   },
   {
    "name": "created_date",
    "type": "datetime",
    "nullable": true,
    "default": null
   },
   {
    "name": "last_modified_date",
    "type": "datetime",
    "nullable": false,
    "default": "CURRENT_TIMESTAMP"
   },
   {
    "name": "created_by_id",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "last_modified_by_id",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "description",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "exposed_header",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "supports_credentials",
    "type": "boolean",
    "nullable": false,
    "default": "'0'"
   }
  ],
  "primaryKey": [
   "id"
  ],
  "foreignKeys": [
   {
    "column": "last_modified_by_id",
    "refTable": "user",
    "refColumn": "id",
    "onDelete": "SET NULL"
   },
   {
    "column": "created_by_id",
    "refTable": "user",
    "refColumn": "id",
    "onDelete": "SET NULL"
   }
  ]
 },
 "couchbase_config": {
  "columns": [
   {
    "name": "service_id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "host",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "port",
    "type": "integer",
    "nullable": false,
    "default": "'8091'"
   },
   {
    "name": "username",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "password",
    "type": "text",
    "nullable": true,
    "default": null
   }
  ],
  "primaryKey": [
   "service_id"
  ],
  "foreignKeys": [
   {
    "column": "service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "CASCADE"
   }
  ]
 },
 "couchdb_config": {
  "columns": [
   {
    "name": "service_id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "dsn",
    "type": "string",
    "nullable": true,
    "default": "'0'"
   },
   {
    "name": "options",
    "type": "text",
    "nullable": true,
    "default": null
   }
  ],
  "primaryKey": [
   "service_id"
  ],
  "foreignKeys": [
   {
    "column": "service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "CASCADE"
   }
  ]
 },
 "db_field_extras": {
  "columns": [
   {
    "name": "id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "service_id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "table",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "field",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "label",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "extra_type",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "description",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "picklist",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "validation",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "client_info",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "created_date",
    "type": "datetime",
    "nullable": true,
    "default": null
   },
   {
    "name": "last_modified_date",
    "type": "datetime",
    "nullable": false,
    "default": "CURRENT_TIMESTAMP"
   },
   {
    "name": "created_by_id",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "last_modified_by_id",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "alias",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "db_function",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "is_virtual",
    "type": "boolean",
    "nullable": false,
    "default": "'0'"
   },
   {
    "name": "is_aggregate",
    "type": "boolean",
    "nullable": false,
    "default": "'0'"
   }
  ],
  "primaryKey": [
   "id"
  ],
  "foreignKeys": [
   {
    "column": "last_modified_by_id",
    "refTable": "user",
    "refColumn": "id",
    "onDelete": "SET NULL"
   },
   {
    "column": "created_by_id",
    "refTable": "user",
    "refColumn": "id",
    "onDelete": "SET NULL"
   },
   {
    "column": "service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "CASCADE"
   }
  ]
 },
 "db_relationship_extras": {
  "columns": [
   {
    "name": "id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "service_id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "table",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "relationship",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "alias",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "label",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "description",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "always_fetch",
    "type": "boolean",
    "nullable": false,
    "default": "'0'"
   },
   {
    "name": "flatten",
    "type": "boolean",
    "nullable": false,
    "default": "'0'"
   },
   {
    "name": "flatten_drop_prefix",
    "type": "boolean",
    "nullable": false,
    "default": "'0'"
   },
   {
    "name": "created_date",
    "type": "datetime",
    "nullable": true,
    "default": null
   },
   {
    "name": "last_modified_date",
    "type": "datetime",
    "nullable": false,
    "default": "CURRENT_TIMESTAMP"
   },
   {
    "name": "created_by_id",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "last_modified_by_id",
    "type": "integer",
    "nullable": true,
    "default": null
   }
  ],
  "primaryKey": [
   "id"
  ],
  "foreignKeys": [
   {
    "column": "last_modified_by_id",
    "refTable": "user",
    "refColumn": "id",
    "onDelete": "SET NULL"
   },
   {
    "column": "created_by_id",
    "refTable": "user",
    "refColumn": "id",
    "onDelete": "SET NULL"
   },
   {
    "column": "service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "CASCADE"
   }
  ]
 },
 "db_table_extras": {
  "columns": [
   {
    "name": "id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "service_id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "table",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "label",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "plural",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "name_field",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "model",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "description",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "created_date",
    "type": "datetime",
    "nullable": true,
    "default": null
   },
   {
    "name": "last_modified_date",
    "type": "datetime",
    "nullable": false,
    "default": "CURRENT_TIMESTAMP"
   },
   {
    "name": "created_by_id",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "last_modified_by_id",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "alias",
    "type": "string",
    "nullable": true,
    "default": null
   }
  ],
  "primaryKey": [
   "id"
  ],
  "foreignKeys": [
   {
    "column": "last_modified_by_id",
    "refTable": "user",
    "refColumn": "id",
    "onDelete": "SET NULL"
   },
   {
    "column": "created_by_id",
    "refTable": "user",
    "refColumn": "id",
    "onDelete": "SET NULL"
   },
   {
    "column": "service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "CASCADE"
   }
  ]
 },
 "db_virtual_relationship": {
  "columns": [
   {
    "name": "id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "type",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "service_id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "table",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "field",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "ref_service_id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "ref_table",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "ref_field",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "ref_on_update",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "ref_on_delete",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "junction_service_id",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "junction_table",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "junction_field",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "junction_ref_field",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "created_date",
    "type": "datetime",
    "nullable": true,
    "default": null
   },
   {
    "name": "last_modified_date",
    "type": "datetime",
    "nullable": false,
    "default": "CURRENT_TIMESTAMP"
   },
   {
    "name": "created_by_id",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "last_modified_by_id",
    "type": "integer",
    "nullable": true,
    "default": null
   }
  ],
  "primaryKey": [
   "id"
  ],
  "foreignKeys": [
   {
    "column": "last_modified_by_id",
    "refTable": "user",
    "refColumn": "id",
    "onDelete": "SET NULL"
   },
   {
    "column": "created_by_id",
    "refTable": "user",
    "refColumn": "id",
    "onDelete": "SET NULL"
   },
   {
    "column": "junction_service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "CASCADE"
   },
   {
    "column": "ref_service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "CASCADE"
   },
   {
    "column": "service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "CASCADE"
   }
  ]
 },
 "documentdb_config": {
  "columns": [
   {
    "name": "service_id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "uri",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "key",
    "type": "text",
    "nullable": false,
    "default": null
   },
   {
    "name": "database",
    "type": "string",
    "nullable": false,
    "default": null
   }
  ],
  "primaryKey": [
   "service_id"
  ],
  "foreignKeys": [
   {
    "column": "service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "CASCADE"
   }
  ]
 },
 "email_parameters_config": {
  "columns": [
   {
    "name": "id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "service_id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "name",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "value",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "active",
    "type": "boolean",
    "nullable": false,
    "default": "'1'"
   }
  ],
  "primaryKey": [
   "id"
  ],
  "foreignKeys": [
   {
    "column": "service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "CASCADE"
   }
  ]
 },
 "email_template": {
  "columns": [
   {
    "name": "id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "name",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "description",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "to",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "cc",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "bcc",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "subject",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "body_text",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "body_html",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "from_name",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "from_email",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "reply_to_name",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "reply_to_email",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "defaults",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "created_date",
    "type": "datetime",
    "nullable": true,
    "default": null
   },
   {
    "name": "last_modified_date",
    "type": "datetime",
    "nullable": false,
    "default": "CURRENT_TIMESTAMP"
   },
   {
    "name": "created_by_id",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "last_modified_by_id",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "attachment",
    "type": "text",
    "nullable": true,
    "default": null
   }
  ],
  "primaryKey": [
   "id"
  ],
  "foreignKeys": [
   {
    "column": "last_modified_by_id",
    "refTable": "user",
    "refColumn": "id",
    "onDelete": "SET NULL"
   },
   {
    "column": "created_by_id",
    "refTable": "user",
    "refColumn": "id",
    "onDelete": "SET NULL"
   }
  ]
 },
 "event_script": {
  "columns": [
   {
    "name": "name",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "type",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "is_active",
    "type": "boolean",
    "nullable": false,
    "default": "'0'"
   },
   {
    "name": "content",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "config",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "created_date",
    "type": "datetime",
    "nullable": true,
    "default": null
   },
   {
    "name": "last_modified_date",
    "type": "datetime",
    "nullable": false,
    "default": "CURRENT_TIMESTAMP"
   },
   {
    "name": "created_by_id",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "last_modified_by_id",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "allow_event_modification",
    "type": "boolean",
    "nullable": false,
    "default": "'0'"
   },
   {
    "name": "scm_reference",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "scm_repository",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "storage_path",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "storage_service_id",
    "type": "integer",
    "nullable": true,
    "default": null
   }
  ],
  "primaryKey": [
   "name"
  ],
  "foreignKeys": [
   {
    "column": "last_modified_by_id",
    "refTable": "user",
    "refColumn": "id",
    "onDelete": "SET NULL"
   },
   {
    "column": "created_by_id",
    "refTable": "user",
    "refColumn": "id",
    "onDelete": "SET NULL"
   }
  ]
 },
 "failed_jobs": {
  "columns": [
   {
    "name": "id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "connection",
    "type": "text",
    "nullable": false,
    "default": null
   },
   {
    "name": "queue",
    "type": "text",
    "nullable": false,
    "default": null
   },
   {
    "name": "payload",
    "type": "text",
    "nullable": false,
    "default": null
   },
   {
    "name": "exception",
    "type": "text",
    "nullable": false,
    "default": null
   },
   {
    "name": "failed_at",
    "type": "datetime",
    "nullable": false,
    "default": "CURRENT_TIMESTAMP"
   }
  ],
  "primaryKey": [
   "id"
  ],
  "foreignKeys": []
 },
 "file_service_config": {
  "columns": [
   {
    "name": "service_id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "public_path",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "container",
    "type": "text",
    "nullable": true,
    "default": null
   }
  ],
  "primaryKey": [
   "service_id"
  ],
  "foreignKeys": [
   {
    "column": "service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "CASCADE"
   }
  ]
 },
 "ftp_service_config": {
  "columns": [
   {
    "name": "service_id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "host",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "port",
    "type": "integer",
    "nullable": false,
    "default": "'21'"
   },
   {
    "name": "username",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "password",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "ssl",
    "type": "boolean",
    "nullable": false,
    "default": "'0'"
   },
   {
    "name": "timeout",
    "type": "integer",
    "nullable": false,
    "default": "'90'"
   },
   {
    "name": "passive",
    "type": "boolean",
    "nullable": false,
    "default": "'1'"
   }
  ],
  "primaryKey": [
   "service_id"
  ],
  "foreignKeys": [
   {
    "column": "service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "CASCADE"
   }
  ]
 },
 "github_config": {
  "columns": [
   {
    "name": "service_id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "vendor",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "username",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "password",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "token",
    "type": "text",
    "nullable": true,
    "default": null
   }
  ],
  "primaryKey": [
   "service_id"
  ],
  "foreignKeys": [
   {
    "column": "service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "CASCADE"
   }
  ]
 },
 "gitlab_config": {
  "columns": [
   {
    "name": "service_id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "base_url",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "token",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "namespace",
    "type": "string",
    "nullable": true,
    "default": null
   }
  ],
  "primaryKey": [
   "service_id"
  ],
  "foreignKeys": [
   {
    "column": "service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "CASCADE"
   }
  ]
 },
 "jobs": {
  "columns": [
   {
    "name": "id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "queue",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "payload",
    "type": "text",
    "nullable": false,
    "default": null
   },
   {
    "name": "attempts",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "reserved_at",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "available_at",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "created_at",
    "type": "integer",
    "nullable": false,
    "default": null
   }
  ],
  "primaryKey": [
   "id"
  ],
  "foreignKeys": []
 },
 "local_cache_config": {
  "columns": [
   {
    "name": "service_id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "store",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "default_ttl",
    "type": "integer",
    "nullable": false,
    "default": null
   }
  ],
  "primaryKey": [
   "service_id"
  ],
  "foreignKeys": [
   {
    "column": "service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "CASCADE"
   }
  ]
 },
 "lookup": {
  "columns": [
   {
    "name": "id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "app_id",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "role_id",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "user_id",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "name",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "value",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "private",
    "type": "boolean",
    "nullable": false,
    "default": "'0'"
   },
   {
    "name": "description",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "created_date",
    "type": "datetime",
    "nullable": true,
    "default": null
   },
   {
    "name": "last_modified_date",
    "type": "datetime",
    "nullable": false,
    "default": "CURRENT_TIMESTAMP"
   },
   {
    "name": "created_by_id",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "last_modified_by_id",
    "type": "integer",
    "nullable": true,
    "default": null
   }
  ],
  "primaryKey": [
   "id"
  ],
  "foreignKeys": [
   {
    "column": "last_modified_by_id",
    "refTable": "user",
    "refColumn": "id",
    "onDelete": "SET NULL"
   },
   {
    "column": "created_by_id",
    "refTable": "user",
    "refColumn": "id",
    "onDelete": "SET NULL"
   },
   {
    "column": "user_id",
    "refTable": "user",
    "refColumn": "id",
    "onDelete": "CASCADE"
   },
   {
    "column": "role_id",
    "refTable": "role",
    "refColumn": "id",
    "onDelete": "CASCADE"
   },
   {
    "column": "app_id",
    "refTable": "app",
    "refColumn": "id",
    "onDelete": "CASCADE"
   }
  ]
 },
 "memcached_config": {
  "columns": [
   {
    "name": "service_id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "host",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "port",
    "type": "integer",
    "nullable": false,
    "default": "'11211'"
   },
   {
    "name": "default_ttl",
    "type": "integer",
    "nullable": false,
    "default": "'300'"
   }
  ],
  "primaryKey": [
   "service_id"
  ],
  "foreignKeys": [
   {
    "column": "service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "CASCADE"
   }
  ]
 },
 "mongodb_config": {
  "columns": [
   {
    "name": "service_id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "dsn",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "options",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "driver_options",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "host",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "port",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "database",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "username",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "password",
    "type": "text",
    "nullable": true,
    "default": null
   }
  ],
  "primaryKey": [
   "service_id"
  ],
  "foreignKeys": [
   {
    "column": "service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "CASCADE"
   }
  ]
 },
 "oauth_config": {
  "columns": [
   {
    "name": "service_id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "client_id",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "client_secret",
    "type": "text",
    "nullable": false,
    "default": null
   },
   {
    "name": "redirect_url",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "icon_class",
    "type": "string",
    "nullable": true,
    "default": "NULL"
   },
   {
    "name": "custom_provider",
    "type": "boolean",
    "nullable": false,
    "default": "'0'"
   },
   {
    "name": "default_role",
    "type": "integer",
    "nullable": true,
    "default": "NULL"
   }
  ],
  "primaryKey": [
   "service_id"
  ],
  "foreignKeys": []
 },
 "oauth_token_map": {
  "columns": [
   {
    "name": "id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "user_id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "service_id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "token",
    "type": "text",
    "nullable": false,
    "default": null
   },
   {
    "name": "response",
    "type": "text",
    "nullable": false,
    "default": null
   }
  ],
  "primaryKey": [
   "id"
  ],
  "foreignKeys": [
   {
    "column": "service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "CASCADE"
   },
   {
    "column": "user_id",
    "refTable": "user",
    "refColumn": "id",
    "onDelete": "CASCADE"
   }
  ]
 },
 "password_resets": {
  "columns": [
   {
    "name": "email",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "token",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "created_date",
    "type": "datetime",
    "nullable": true,
    "default": null
   }
  ],
  "primaryKey": [],
  "foreignKeys": []
 },
 "rackspace_config": {
  "columns": [
   {
    "name": "service_id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "username",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "password",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "tenant_name",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "api_key",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "url",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "region",
    "type": "string",
    "nullable": true,
    "default": null
   }
  ],
  "primaryKey": [
   "service_id"
  ],
  "foreignKeys": [
   {
    "column": "service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "CASCADE"
   }
  ]
 },
 "redis_config": {
  "columns": [
   {
    "name": "service_id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "host",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "port",
    "type": "integer",
    "nullable": false,
    "default": "'6379'"
   },
   {
    "name": "password",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "database_index",
    "type": "integer",
    "nullable": false,
    "default": "'0'"
   },
   {
    "name": "default_ttl",
    "type": "integer",
    "nullable": false,
    "default": "'300'"
   },
   {
    "name": "options",
    "type": "text",
    "nullable": true,
    "default": null
   }
  ],
  "primaryKey": [
   "service_id"
  ],
  "foreignKeys": [
   {
    "column": "service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "CASCADE"
   }
  ]
 },
 "role_service_access": {
  "columns": [
   {
    "name": "id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "role_id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "service_id",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "component",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "verb_mask",
    "type": "integer",
    "nullable": false,
    "default": "'0'"
   },
   {
    "name": "requestor_mask",
    "type": "integer",
    "nullable": false,
    "default": "'0'"
   },
   {
    "name": "filters",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "filter_op",
    "type": "string",
    "nullable": false,
    "default": "'and'"
   },
   {
    "name": "created_date",
    "type": "datetime",
    "nullable": true,
    "default": null
   },
   {
    "name": "last_modified_date",
    "type": "datetime",
    "nullable": false,
    "default": "CURRENT_TIMESTAMP"
   },
   {
    "name": "created_by_id",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "last_modified_by_id",
    "type": "integer",
    "nullable": true,
    "default": null
   }
  ],
  "primaryKey": [
   "id"
  ],
  "foreignKeys": [
   {
    "column": "last_modified_by_id",
    "refTable": "user",
    "refColumn": "id",
    "onDelete": "SET NULL"
   },
   {
    "column": "created_by_id",
    "refTable": "user",
    "refColumn": "id",
    "onDelete": "SET NULL"
   },
   {
    "column": "service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "CASCADE"
   },
   {
    "column": "role_id",
    "refTable": "role",
    "refColumn": "id",
    "onDelete": "CASCADE"
   }
  ]
 },
 "rws_config": {
  "columns": [
   {
    "name": "service_id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "base_url",
    "type": "text",
    "nullable": false,
    "default": null
   },
   {
    "name": "options",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "replace_link",
    "type": "boolean",
    "nullable": false,
    "default": "'0'"
   },
   {
    "name": "implements_access_list",
    "type": "boolean",
    "nullable": false,
    "default": "'0'"
   }
  ],
  "primaryKey": [
   "service_id"
  ],
  "foreignKeys": [
   {
    "column": "service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "CASCADE"
   }
  ]
 },
 "rws_headers_config": {
  "columns": [
   {
    "name": "id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "service_id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "name",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "value",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "pass_from_client",
    "type": "boolean",
    "nullable": false,
    "default": "'0'"
   },
   {
    "name": "action",
    "type": "integer",
    "nullable": false,
    "default": "'0'"
   }
  ],
  "primaryKey": [
   "id"
  ],
  "foreignKeys": [
   {
    "column": "service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "CASCADE"
   }
  ]
 },
 "rws_parameters_config": {
  "columns": [
   {
    "name": "id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "service_id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "name",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "value",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "exclude",
    "type": "boolean",
    "nullable": false,
    "default": "'0'"
   },
   {
    "name": "outbound",
    "type": "boolean",
    "nullable": false,
    "default": "'0'"
   },
   {
    "name": "cache_key",
    "type": "boolean",
    "nullable": false,
    "default": "'0'"
   },
   {
    "name": "action",
    "type": "integer",
    "nullable": false,
    "default": "'0'"
   }
  ],
  "primaryKey": [
   "id"
  ],
  "foreignKeys": [
   {
    "column": "service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "CASCADE"
   }
  ]
 },
 "script_config": {
  "columns": [
   {
    "name": "service_id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "content",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "config",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "queued",
    "type": "boolean",
    "nullable": false,
    "default": "'0'"
   },
   {
    "name": "scm_reference",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "scm_repository",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "storage_path",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "storage_service_id",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "implements_access_list",
    "type": "boolean",
    "nullable": false,
    "default": "'0'"
   }
  ],
  "primaryKey": [
   "service_id"
  ],
  "foreignKeys": [
   {
    "column": "service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "CASCADE"
   }
  ]
 },
 "service_cache_config": {
  "columns": [
   {
    "name": "service_id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "cache_enabled",
    "type": "boolean",
    "nullable": false,
    "default": "'0'"
   },
   {
    "name": "cache_ttl",
    "type": "integer",
    "nullable": false,
    "default": "'0'"
   }
  ],
  "primaryKey": [
   "service_id"
  ],
  "foreignKeys": [
   {
    "column": "service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "CASCADE"
   }
  ]
 },
 "service_doc": {
  "columns": [
   {
    "name": "service_id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "format",
    "type": "integer",
    "nullable": false,
    "default": "'0'"
   },
   {
    "name": "content",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "created_date",
    "type": "datetime",
    "nullable": true,
    "default": null
   },
   {
    "name": "last_modified_date",
    "type": "datetime",
    "nullable": false,
    "default": "CURRENT_TIMESTAMP"
   }
  ],
  "primaryKey": [
   "service_id"
  ],
  "foreignKeys": [
   {
    "column": "service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "CASCADE"
   }
  ]
 },
 "service_event_map": {
  "columns": [
   {
    "name": "id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "service_id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "event",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "data",
    "type": "text",
    "nullable": true,
    "default": null
   }
  ],
  "primaryKey": [
   "id"
  ],
  "foreignKeys": [
   {
    "column": "service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "CASCADE"
   }
  ]
 },
 "sftp_service_config": {
  "columns": [
   {
    "name": "service_id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "host",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "port",
    "type": "integer",
    "nullable": false,
    "default": "'22'"
   },
   {
    "name": "username",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "password",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "timeout",
    "type": "integer",
    "nullable": false,
    "default": "'90'"
   },
   {
    "name": "host_fingerprint",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "private_key",
    "type": "text",
    "nullable": true,
    "default": null
   }
  ],
  "primaryKey": [
   "service_id"
  ],
  "foreignKeys": [
   {
    "column": "service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "CASCADE"
   }
  ]
 },
 "smtp_config": {
  "columns": [
   {
    "name": "service_id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "host",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "port",
    "type": "string",
    "nullable": false,
    "default": "'587'"
   },
   {
    "name": "encryption",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "username",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "password",
    "type": "text",
    "nullable": true,
    "default": null
   }
  ],
  "primaryKey": [
   "service_id"
  ],
  "foreignKeys": [
   {
    "column": "service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "CASCADE"
   }
  ]
 },
 "sql_db_config": {
  "columns": [
   {
    "name": "service_id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "connection",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "options",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "attributes",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "statements",
    "type": "text",
    "nullable": true,
    "default": null
   }
  ],
  "primaryKey": [
   "service_id"
  ],
  "foreignKeys": [
   {
    "column": "service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "CASCADE"
   }
  ]
 },
 "system_config": {
  "columns": [
   {
    "name": "service_id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "default_app_id",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "invite_email_service_id",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "invite_email_template_id",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "password_email_service_id",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "password_email_template_id",
    "type": "integer",
    "nullable": true,
    "default": null
   }
  ],
  "primaryKey": [
   "service_id"
  ],
  "foreignKeys": [
   {
    "column": "password_email_template_id",
    "refTable": "email_template",
    "refColumn": "id",
    "onDelete": "SET NULL"
   },
   {
    "column": "password_email_service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "SET NULL"
   },
   {
    "column": "invite_email_template_id",
    "refTable": "email_template",
    "refColumn": "id",
    "onDelete": "SET NULL"
   },
   {
    "column": "invite_email_service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "SET NULL"
   },
   {
    "column": "default_app_id",
    "refTable": "app",
    "refColumn": "id",
    "onDelete": "SET NULL"
   },
   {
    "column": "service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "CASCADE"
   }
  ]
 },
 "system_custom": {
  "columns": [
   {
    "name": "name",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "value",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "created_date",
    "type": "datetime",
    "nullable": true,
    "default": null
   },
   {
    "name": "last_modified_date",
    "type": "datetime",
    "nullable": false,
    "default": "CURRENT_TIMESTAMP"
   },
   {
    "name": "created_by_id",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "last_modified_by_id",
    "type": "integer",
    "nullable": true,
    "default": null
   }
  ],
  "primaryKey": [
   "name"
  ],
  "foreignKeys": [
   {
    "column": "last_modified_by_id",
    "refTable": "user",
    "refColumn": "id",
    "onDelete": "SET NULL"
   },
   {
    "column": "created_by_id",
    "refTable": "user",
    "refColumn": "id",
    "onDelete": "SET NULL"
   }
  ]
 },
 "token_map": {
  "columns": [
   {
    "name": "user_id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "token",
    "type": "text",
    "nullable": false,
    "default": null
   },
   {
    "name": "iat",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "exp",
    "type": "integer",
    "nullable": false,
    "default": null
   }
  ],
  "primaryKey": [],
  "foreignKeys": [
   {
    "column": "user_id",
    "refTable": "user",
    "refColumn": "id",
    "onDelete": "CASCADE"
   }
  ]
 },
 "user_config": {
  "columns": [
   {
    "name": "service_id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "allow_open_registration",
    "type": "boolean",
    "nullable": false,
    "default": "'0'"
   },
   {
    "name": "open_reg_role_id",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "open_reg_email_service_id",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "open_reg_email_template_id",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "invite_email_service_id",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "invite_email_template_id",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "password_email_service_id",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "password_email_template_id",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "alt_auth_db_service_id",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "alt_auth_table",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "alt_auth_username_field",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "alt_auth_password_field",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "alt_auth_email_field",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "alt_auth_other_fields",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "alt_auth_filter",
    "type": "string",
    "nullable": true,
    "default": null
   }
  ],
  "primaryKey": [
   "service_id"
  ],
  "foreignKeys": [
   {
    "column": "password_email_template_id",
    "refTable": "email_template",
    "refColumn": "id",
    "onDelete": "SET NULL"
   },
   {
    "column": "password_email_service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "SET NULL"
   },
   {
    "column": "invite_email_template_id",
    "refTable": "email_template",
    "refColumn": "id",
    "onDelete": "SET NULL"
   },
   {
    "column": "invite_email_service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "SET NULL"
   },
   {
    "column": "open_reg_email_template_id",
    "refTable": "email_template",
    "refColumn": "id",
    "onDelete": "SET NULL"
   },
   {
    "column": "open_reg_email_service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "SET NULL"
   },
   {
    "column": "open_reg_role_id",
    "refTable": "role",
    "refColumn": "id",
    "onDelete": "SET NULL"
   },
   {
    "column": "service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "CASCADE"
   }
  ]
 },
 "user_custom": {
  "columns": [
   {
    "name": "id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "user_id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "name",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "value",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "created_date",
    "type": "datetime",
    "nullable": true,
    "default": null
   },
   {
    "name": "last_modified_date",
    "type": "datetime",
    "nullable": false,
    "default": "CURRENT_TIMESTAMP"
   }
  ],
  "primaryKey": [
   "id"
  ],
  "foreignKeys": [
   {
    "column": "user_id",
    "refTable": "user",
    "refColumn": "id",
    "onDelete": "CASCADE"
   }
  ]
 },
 "user_to_app_to_role": {
  "columns": [
   {
    "name": "id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "user_id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "app_id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "role_id",
    "type": "integer",
    "nullable": false,
    "default": null
   }
  ],
  "primaryKey": [
   "id"
  ],
  "foreignKeys": [
   {
    "column": "role_id",
    "refTable": "role",
    "refColumn": "id",
    "onDelete": "CASCADE"
   },
   {
    "column": "app_id",
    "refTable": "app",
    "refColumn": "id",
    "onDelete": "CASCADE"
   },
   {
    "column": "user_id",
    "refTable": "user",
    "refColumn": "id",
    "onDelete": "CASCADE"
   }
  ]
 },
 "webdav_service_config": {
  "columns": [
   {
    "name": "service_id",
    "type": "integer",
    "nullable": false,
    "default": null
   },
   {
    "name": "base_uri",
    "type": "string",
    "nullable": false,
    "default": null
   },
   {
    "name": "username",
    "type": "string",
    "nullable": true,
    "default": null
   },
   {
    "name": "password",
    "type": "text",
    "nullable": true,
    "default": null
   },
   {
    "name": "auth_type",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "encoding",
    "type": "integer",
    "nullable": true,
    "default": null
   },
   {
    "name": "proxy",
    "type": "string",
    "nullable": true,
    "default": null
   }
  ],
  "primaryKey": [
   "service_id"
  ],
  "foreignKeys": [
   {
    "column": "service_id",
    "refTable": "service",
    "refColumn": "id",
    "onDelete": "CASCADE"
   }
  ]
 }
};
