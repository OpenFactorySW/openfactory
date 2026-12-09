# OpenFactory

Reimplementación de DreamFactory 2.14.2 en Node.js y TypeScript. Mantiene la API REST `/api/v2`, el esquema de la base de sistema (54 tablas), el formato de errores y las sesiones JWT, de modo que los clientes y la app de administración existentes puedan seguir funcionando.

No usa código de los paquetes propietarios de DreamFactory. Los conectores propietarios (SQL Server, Oracle, DB2, Informix, SQL Anywhere, MemSQL) se escribieron desde cero; Firebird toma la lectura del catálogo de df-firebird (Apache-2.0).

## Estado: fase 5

| Pieza | Estado |
|---|---|
| Ruta única `/api/{v}/{servicio}/{recurso}`, override de verbo, CORS | Listo |
| Autenticación: API key, JWT (compatible con tymon/jwt-auth), Basic, script token | Listo |
| Permisos por rol y verbo, excepciones de acceso, mensajes idénticos a DF | Listo |
| Servicio `api_docs` (OpenAPI 3 por servicio) y la pantalla API Docs (df-api-docs-ui) | Listo |
| Servicio `user`: login, perfil y contraseña de usuarios (registro abierto pendiente) | Listo |
| Servicio `system`: admin, user, app, role, service, service_type, cors, lookup, email_template, custom, environment, cache, event, script_type, constant | Listo |
| Login de admin, refresh, logout, perfil y cambio de contraseña | Listo |
| Primer administrador: página `/setup` y comando `setup` | Listo |
| Bus de eventos con los nombres de DF (pre_process / post_process / final / queued) | Listo |
| Scripts de eventos (`system/event_script`, `system/event`) y pantalla Scripts de la app de administración | Listo |
| Motores de script: V8js, Node.js, TypeScript, PHP y Python, con `platform.api`, `platform.session`, `platform.config` y `platform.store` | Listo |
| Servicios de script (`nodejs`, `php`, `python`, `v8js`, `typescript`), con cola y caché de respuestas | Listo |
| Catálogo completo de tipos de servicio (responden 501 hasta implementarse) | Listo |
| Servicios SQL `sqlite`, `mysql` (MySQL y MariaDB) y `pgsql`: `_schema`, `_table` (filtros, relaciones, paginación, lotes con rollback), `_proc` y `_func` | Listo |
| Motores SQL `sqlsrv`, `oracle`, `firebird`, `ibmdb2`, `informix`, `memsql` y `sqlanywhere` (ver [Motores SQL](#motores-sql)) | Listo |
| Relaciones virtuales | Fases siguientes |
| Servicios de archivos `local_file`, `aws_s3`, `azure_blob`, `sftp_file`, `ftp_file` y `webdav_file`, y la pantalla Files (df-filemanager-app) | Listo |
| Scripts de eventos guardados en un servicio de archivos (`storage_service_id` y `storage_path`) | Listo |
| Servicios de email `local_email`, `smtp_email`, `mailgun_email`, `mandrill_email`, `sparkpost_email` y `aws_ses`, con plantillas y adjuntos | Listo |
| Invitaciones, registro abierto con confirmación y reseteo de contraseña por correo | Listo |
| `system/package` (exportar e importar paquetes, también cifrados), `system/import` (CSV a tabla) y paquetes de app `.dfpkg` (`system/app`) | Listo |
| Formatos XML y CSV en peticiones y respuestas | Listo |
| Scripts guardados en Git (GitHub, GitLab, Bitbucket), OAuth, servicios web remotos, caché y NoSQL | Fases siguientes |

Prueba de contrato contra la instancia PHP de referencia:

| Casos | Iguales | Diferencias conocidas |
|---|---|---|
| fase1 (system, sesiones, permisos) | 55 de 59 | 4 errores de DF 2.14 sobre PHP 8 |
| fase2 SQLite (`db`) | 67 de 72 | 5: `constraints`, raíz del servicio (500 en PHP 8), borrar columna |
| fase2 MySQL/MariaDB | 69 de 73 | 4: `constraints` y raíz del servicio |
| fase2 PostgreSQL | 62 de 73 | DF 2.14 no funciona con PostgreSQL 12+; se compara contra la grabación MySQL y las diferencias son del motor (tipos nativos, orden de NULL) |
| fase3 (eventos y scripts) | 34 de 38 | 4: tipo `typescript`, V8js (la referencia no tiene la extensión), Python 3 y `event.setResponse` en Node.js (500 en DF) |
| fase4 archivos (local, más S3, SFTP, FTP y WebDAV contra emuladores) | 54 de 56 | 2 errores de DF 2.14 sobre PHP 8 |
| fase4 email (SMTP, invitaciones, registro, reseteo) | 46 de 46 | Los correos enviados también se comparan uno a uno |
| fase4 paquetes (exportar, importar, cifrados, `.dfpkg`, CSV) | 41 de 46 | 5: archivos propios del almacenamiento de DF, tamaño del zip, `constraints`, sobrescritura (DF no aplica claves foráneas en SQLite) y descarga de app (500 en PHP 8) |

Azure Blob se revisó solo con el compilador, no contra un servidor Azure o Azurite. Los paquetes que exporta OpenFactory se importan en DreamFactory 2.14 y al revés (se probó en ambos sentidos); el manifiesto declara `df_version` 2.14.2.

## Motores SQL

| Motor | Cliente | Cómo se probó | Resultado |
|---|---|---|---|
| SQL Server (`sqlsrv`) | tedious (incluido) | SQL Server 2022 en Docker, contra la grabación MySQL | 64 de 73 iguales; 9 conocidas |
| Oracle (`oracle`) | oracledb en modo Thin (incluido, sin Instant Client) | Oracle 23ai Free en Docker, contra la grabación MySQL | 63 de 73; 10 conocidas |
| Firebird (`firebird`) | node-firebird (incluido) | Firebird 5 en Docker, contra DreamFactory 2.14 real con df-firebird | 62 de 73; 11 conocidas (errores de DF) |
| IBM DB2 (`ibmdb2`) | ibm_db (opcional) | DB2 11.5 en Docker, contra la grabación MySQL | 64 de 73; 9 conocidas |
| Informix (`informix`) | ibm_db por DRDA (opcional) | Informix 14 Developer en Docker, contra la grabación MySQL | 65 de 73; 8 conocidas |
| MemSQL / SingleStore (`memsql`) | mysql2 (incluido) | Contra MariaDB (mismo protocolo); no se pudo descargar la imagen de SingleStore | 68 de 73; 5 conocidas |
| SAP SQL Anywhere (`sqlanywhere`) | sqlanywhere (opcional) | Solo compila y se revisó el SQL generado; no hay imagen pública del servidor | Sin probar |

Las diferencias conocidas son del motor y no de OpenFactory: tipos nativos (`nvarchar`, `varchar2`, `serial`...), `NO ACTION` en lugar de `RESTRICT` para ON UPDATE, el orden de los NULL en Oracle y DB2, y el SQLSTATE 23505 de DB2. En Firebird, DreamFactory 2.14 falla al agregar columnas y publica defaults y escalas erróneos; OpenFactory lo hace bien. Procedimientos y funciones (`_proc`, `_func`) se probaron a mano en SQL Server, Oracle, Firebird, DB2 e Informix. Los casos salen de `fase2-mysql.json` con `packages/contract-tests/scripts/gen-fase5.py`.

Notas por motor:

- **Firebird**: requiere Firebird 3 o superior con `WireCrypt = Enabled` (no `Required`) y `AuthServer = Srp256, Srp, Legacy_Auth` en `firebird.conf`, porque node-firebird no cifra el protocolo. No tiene booleano: la columna es `smallint` y el tipo DF se guarda en `db_field_extras`.
- **DB2 e Informix**: instalar ibm_db a mano con `pnpm --filter @openfactory/sqldb add ibm_db` (descarga el IBM Data Server Driver). Informix se conecta por DRDA (puerto 9089 en la imagen de desarrollo) y, como DRDA no acepta comillas dobles sin `DELIMIDENT`, los nombres van sin comillas y en minúscula. DB2 reorganiza la tabla (`REORG`) después de cambiar o borrar columnas.
- **Oracle**: modo Thin de oracledb; la conexión acepta `service_name`, `sid` o un descriptor `tns`.
- **SQL Anywhere**: instalar `sqlanywhere` con `pnpm --filter @openfactory/sqldb add sqlanywhere`; necesita las bibliotecas cliente de SAP en el equipo.
- Después de actualizar, correr `pnpm install` para traer tedious, oracledb y node-firebird.

## Requisitos

- Node.js 22.12 o superior (objetivo: Node 26 LTS)
- pnpm 10

## Inicio rápido

```bash
pnpm install
cp .env.example .env
pnpm cli key:generate
pnpm cli setup --email admin@ejemplo.com --password 'UnaClave123'
pnpm start
```

Login:

```bash
curl -X POST http://localhost:8080/api/v2/system/admin/session \
  -H 'Content-Type: application/json' \
  -d '{"email":"admin@ejemplo.com","password":"UnaClave123"}'
```

Abre http://localhost:8080 en el navegador: carga la app de administración de DreamFactory (df-admin-app, Apache-2.0), que se sirve desde `apps/server/public/dreamfactory/dist`. Si no creas el administrador por CLI, el servidor redirige `/` a `/setup` hasta que exista uno.

La app de administración funciona para roles, apps, usuarios, admins, CORS, lookups, plantillas, configuración, servicios SQL (Schema, Data, API Docs), Scripts, Files y Packages.

Después de actualizar a esta fase corre `pnpm install`: hay paquetes nuevos (`@openfactory/file`, `@openfactory/email`, `@openfactory/package`).

### Email

El servicio `email` (tipo `local_email`) usa `MAIL_DRIVER`: `sendmail` (con `SENDMAIL_DEFAULT_COMMAND`) o `smtp` (con `MAIL_HOST`, `MAIL_PORT`, `MAIL_USERNAME`, `MAIL_PASSWORD`, `MAIL_ENCRYPTION`). El remitente por defecto sale de `MAIL_FROM_ADDRESS` y `MAIL_FROM_NAME`. Los enlaces de los correos de invitación, registro y reseteo usan `APP_URL` y se pueden cambiar con `DF_CONFIRM_INVITE_URL`, `DF_CONFIRM_REGISTER_URL` y `DF_CONFIRM_RESET_URL`.

### Scripts

Los scripts de eventos se crean en la pantalla Scripts o con `POST /api/v2/system/event_script/{evento}`. Cada motor necesita su programa en el servidor:

| Tipo | Ejecuta | Variable para cambiar el programa |
|---|---|---|
| `v8js` | el motor V8 de Node (node:vm en un worker), sin programas extra | |
| `nodejs` | `node` | `DF_NODEJS_PATH` |
| `typescript` | `node`, después de compilar con esbuild | `DF_NODEJS_PATH` |
| `php` | `php` (CLI) | `DF_PHP_PATH` |
| `python` | `python3` | `DF_PYTHON_PATH` |

Otras variables: `DF_SCRIPT_TIMEOUT` (segundos, 60 por defecto), `DF_SCRIPTING_DISABLE` (`all` o una lista de tipos), `DF_SCRIPTING_STORAGE` y `DF_SCRIPTING_PATHS` (carpetas de librerías para `require`).

## Comandos de la CLI

| Comando | Qué hace |
|---|---|
| `pnpm cli key:generate` | Genera `APP_KEY` en `.env` (`--force` para reemplazarla) |
| `pnpm cli migrate` | Crea o actualiza las tablas de sistema |
| `pnpm cli seed` | Carga servicios, apps y plantillas iniciales |
| `pnpm cli setup` | migrate + seed + primer administrador |
| `pnpm cli create-admin` | Crea o actualiza un administrador |
| `pnpm cli migrate:fresh --force` | Borra todo y vuelve a crear |

Opciones: `--email`, `--password`, `--first-name`, `--last-name`, `--name`, `--env <archivo>`.

## Base de datos de sistema

`DB_CONNECTION` acepta `sqlite`, `mysql`, `pgsql`, `sqlsrv` y `oracle`. Las migraciones usan el constructor de esquemas de knex, así que el mismo código crea las tablas en cualquier motor. `tools/gen_migration.py` regenera la migración y `packages/core/src/schema-meta.ts` a partir de una base DF de referencia.

Si migras una instalación existente, usa la misma `APP_KEY` (y `JWT_SECRET` si lo tenías) para que los lookups cifrados y las sesiones sigan siendo válidas.

## Estructura

```
apps/
  server/        servidor HTTP (Fastify) y página /setup
  cli/           comandos de administración
packages/
  core/          pipeline, errores, sesión, JWT, permisos, modelos, migraciones
  system/        servicio system, user, api_docs y catálogo de tipos de servicio
  sqldb/         servicios de base de datos SQL (SQLite, MySQL, PostgreSQL, SQL Server, Oracle, Firebird, DB2, Informix, SQL Anywhere)
  script/        motores de script, scripts de eventos y servicios de script
  file/          servicios de archivos (local, S3, Azure, SFTP, FTP, WebDAV)
  email/         servicios de email y transportes
  package/       exportar e importar paquetes, import CSV y paquetes de app .dfpkg
  contract-tests/ comparación de respuestas contra DreamFactory PHP
tools/           generadores
```

## Pruebas

```bash
pnpm typecheck
pnpm test
# Contrato: requiere una instancia DF PHP en :8080 y OpenFactory en :3000, ambas recién reiniciadas
pnpm contract --a http://127.0.0.1:8080 --b http://127.0.0.1:3000 --report reporte.json
# Contra una grabación (sin instancia PHP viva); las bases de prueba deben estar vacías
pnpm contract --a-file packages/contract-tests/snapshots/fase2.json --b http://127.0.0.1:3000 --cases fase2
```

Cada caso de `packages/contract-tests/cases/*.json` puede llevar `compare` (`full`, `status` o `error`) y `known` con el motivo de una diferencia aceptada.

## Diferencias intencionales con DreamFactory 2.14

- No se puede borrar un servicio marcado como no borrable (DF lo permite y deja la instancia inservible).
- `DELETE system/cache` purga los servicios sin vaciar la lista negra de JWT.
- Los mensajes de error de base de datos siguen el formato `SQLSTATE[...]` pero no repiten el SQL.
- Se agrega el tipo de script `typescript` (también como tipo de servicio).
- V8js corre en el motor V8 de Node (node:vm en un worker) en lugar de la extensión V8Js de PHP; `platform.api` sigue siendo síncrono.
- Python usa Python 3 con una clase `Bunch` propia (DF usa Python 2 y el paquete bunch).
- Node.js y TypeScript aceptan `await` y scripts que devuelven una promesa. `event.setResponse` funciona en servicios de script (DF 2.14 responde 500).
- Los scripts PHP corren en un proceso aparte, no dentro del servidor; `$platform['api']` llama a la API por HTTP con un token de script.
- Los scripts en cola (`.queued` y servicios con `queued`) corren en segundo plano en el mismo proceso, sin una cola de Laravel.
- Servicio MySQL con el esquema vacío: DF lista las tablas de todas las bases (con prefijo `base.`); OpenFactory usa la base de la conexión.
- SQLite permite borrar columnas (DF responde 500).
- Firebird permite agregar columnas y publica bien defaults y escala (DF 2.14 con df-firebird falla).
- `GET /api/v2/{servicio_sql}` lista los recursos (DF 2.14 sobre PHP 8 responde 500).
- Las bases SQLite de servicios se guardan en `storage/databases` (o `DF_SQLITE_STORAGE`).
- Un servicio SQL creado antes de esta fase (con la conexión guardada en `service.config`) se migra solo a `sql_db_config` la primera vez que se usa, con usuario y contraseña cifrados.
- `GET system/app/{id}?regenerate=true` regenera la API key de la app pedida (DF 2.14 la regenera mal).
- Un lookup privado se devuelve enmascarado (`**********`) también en lecturas parciales, igual que DF.
- Los scripts guardados en Git (`scm_repository`) responden 501 por ahora.
- Los mensajes de error no se escapan con htmlspecialchars (DF muestra `&#039;`). Con `DF_ESCAPE_ERROR_MESSAGES=true` se comporta igual que DF.

## Licencia

Apache-2.0.
