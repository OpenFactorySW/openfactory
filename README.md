# OpenFactory

Reimplementación de DreamFactory 2.14.2 en Node.js y TypeScript. Mantiene la API REST `/api/v2`, el esquema de la base de sistema (54 tablas), el formato de errores y las sesiones JWT, de modo que los clientes y la app de administración existentes puedan seguir funcionando.

No usa código de los paquetes propietarios de DreamFactory. Los conectores propietarios (SQL Server, Oracle, etc.) se escriben desde cero en fases posteriores.

## Estado: fase 3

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
| Otros motores SQL (SQL Server, Oracle, DB2, Firebird...) y relaciones virtuales | Fases siguientes |
| `import`, `package`, scripts guardados en servicios de archivos o Git, invitaciones y reseteo de contraseña por correo | Fases siguientes |
| Formatos XML y CSV | Fases siguientes |

Prueba de contrato contra la instancia PHP de referencia:

| Casos | Iguales | Diferencias conocidas |
|---|---|---|
| fase1 (system, sesiones, permisos) | 55 de 59 | 4 errores de DF 2.14 sobre PHP 8 |
| fase2 SQLite (`db`) | 67 de 72 | 5: `constraints`, raíz del servicio (500 en PHP 8), borrar columna |
| fase2 MySQL/MariaDB | 69 de 73 | 4: `constraints` y raíz del servicio |
| fase2 PostgreSQL | 62 de 73 | DF 2.14 no funciona con PostgreSQL 12+; se compara contra la grabación MySQL y las diferencias son del motor (tipos nativos, orden de NULL) |
| fase3 (eventos y scripts) | 34 de 38 | 4: tipo `typescript`, V8js (la referencia no tiene la extensión), Python 3 y `event.setResponse` en Node.js (500 en DF) |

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

La app de administración funciona para roles, apps, usuarios, admins, CORS, lookups, plantillas, configuración, servicios SQL (Schema, Data, API Docs) y Scripts. Las pantallas de archivos y paquetes dependen de fases siguientes.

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
  sqldb/         servicios de base de datos SQL (drivers SQLite, MySQL, PostgreSQL)
  script/        motores de script, scripts de eventos y servicios de script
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
- `GET /api/v2/{servicio_sql}` lista los recursos (DF 2.14 sobre PHP 8 responde 500).
- Las bases SQLite de servicios se guardan en `storage/databases` (o `DF_SQLITE_STORAGE`).
- Un servicio SQL creado antes de esta fase (con la conexión guardada en `service.config`) se migra solo a `sql_db_config` la primera vez que se usa, con usuario y contraseña cifrados.
- Los mensajes de error no se escapan con htmlspecialchars (DF muestra `&#039;`). Con `DF_ESCAPE_ERROR_MESSAGES=true` se comporta igual que DF.

## Licencia

Apache-2.0.
