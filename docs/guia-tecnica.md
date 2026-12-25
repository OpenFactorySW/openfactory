# Guía técnica de OpenFactory

Referencia detallada por módulo: qué está implementado, cómo se probó y cómo se configura. Para empezar, lee el [README](../README.es.md). Las diferencias con DreamFactory están en [diferencias.md](diferencias.md).

Reimplementación de DreamFactory 2.14.2 en Node.js y TypeScript. Mantiene la API REST `/api/v2`, el esquema de la base de sistema (las 54 tablas de DF 2.14.2 más las 3 del scheduler de DF), el formato de errores y las sesiones JWT, de modo que los clientes y la app de administración existentes puedan seguir funcionando.

No usa código de los paquetes propietarios de DreamFactory. Los conectores propietarios (SQL Server, Oracle, DB2, Informix, SQL Anywhere, MemSQL) y SOAP se escribieron desde cero; Firebird toma la lectura del catálogo de df-firebird (Apache-2.0). Caché, servicios web HTTP, OAuth y NoSQL siguen el comportamiento de df-cache, df-rws, df-oauth, df-mongodb, df-couchdb, df-aws, df-azure, df-cassandra y df-couchbase (Apache-2.0), reescritos en TypeScript. LDAP y Active Directory (df-adldap es propietario) se escribieron desde cero.

## Estado: fase 8 (app de administración nueva, launchpad y pulido para producción)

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
| Caché: servicios `cache_local`, `cache_redis` y `cache_memcached`; caché de respuestas en SQL, scripts y servicios web (`cache_enabled`, `cache_ttl`) | Listo |
| Servicios web remotos: HTTP (`rws`) con parámetros, encabezados, opciones cURL, proxy, enlaces y documento OpenAPI; SOAP (`soap`) con WSDL, WSSE, Basic y encabezados SOAP | Listo |
| OAuth: `oauth_github`, `oauth_google`, `oauth_facebook`, `oauth_linkedin`, `oauth_microsoft-live`, `oauth_bitbucket` y `oauth_twitter`; login por redirección, callback, `sso` y botones en la pantalla de login | Listo |
| NoSQL: `mongodb` (con GridFS como servicio de archivos `gridfs`), `couchdb`, `aws_dynamodb`, `azure_table`, `azure_documentdb`, `cassandra` y `couchbase` | Listo |
| Login con LDAP (`ldap`) y Active Directory (`adldap`): usuarios sombra, rol por grupo, búsqueda de usuarios y grupos | Listo |
| Scripts guardados en Git (GitHub, GitLab, Bitbucket) y SAML | Fases siguientes |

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

| fase6 caché (local y Redis) | 57 de 57 | |
| fase6 servicios web HTTP (`rws`, contra un servidor HTTP simulado) | 36 de 38 | 2: DF 2.14 no toma `base_url` del documento OpenAPI |
| fase6 OAuth (configuración, redirecciones, errores, environment) | 26 de 27 | 1: LinkedIn retiró los permisos que pide DF |
| fase6 formatos XML y CSV | 20 de 21 | 1: XML mal formado (DF responde 500 "Server Error") |
| fase7 MongoDB | 96 de 96 | |
| fase7 GridFS | 32 de 32 | |
| fase7 CouchDB | 68 de 76 | 8: operaciones en lote y PUT por id fallan en DF contra CouchDB 2+ (ver fase 7) |
| fase7 DynamoDB (DynamoDB Local) | 84 de 90 | 6: offset, borrado por ids con campos, vaciar tabla y mensajes de error de AWS (DF falla) |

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

## Fase 8: nueva app de administración

`apps/admin` es una app de administración nueva, escrita desde cero en React 19 + TypeScript + Vite, con Ant Design 6 y el editor Monaco (empaquetado localmente, sin CDN). El servidor la sirve en **`/admin/`** y la raíz `/` lleva ahí cuando está compilada. La app anterior de DreamFactory sigue disponible en **`/dreamfactory`** mientras se termina la migración.

Compilarla (después de `pnpm install`):

```bash
pnpm --filter @openfactory/admin build   # genera apps/admin/dist, que sirve el servidor
pnpm --filter @openfactory/admin dev     # modo desarrollo en :5173, con proxy de /api a :8080
```

`ADMIN_DIR` permite servirla desde otra carpeta. Si `apps/admin/dist` no existe, `/` sigue llevando a la app anterior.

Pantallas: Inicio, Apps (API key con copiar y regenerar, exportar .dfpkg), Administradores, Usuarios (rol por app, claves, invitación), Roles (acceso por servicio, componente, verbos, origen y filtros), Servicios (formulario generado desde `config_schema` de cada tipo y definición OpenAPI para servicios de script y remotos), Esquema, Datos, Archivos (con editor de texto), Scripts (árbol de eventos, editor Monaco con tipos de `event` y `platform` para TypeScript y JavaScript), Tareas programadas (lista, historial y log), API Docs (Swagger UI con la sesión del admin), Paquetes (exportar e importar, con opción de conservar ids), Configuración (sistema, caché, CORS, plantillas de correo, claves globales) y Perfil.

Probado en Chrome (headless, contra el servidor): login; las 14 pantallas cargan sin errores de consola; crear rol con acceso a servicio y quitar el acceso; crear app, regenerar API key y borrarla; crear usuario con clave y borrar la clave; crear administrador; crear servicio de archivos y editarlo; crear carpeta, subir, editar y borrar archivo; crear tabla y agregar campo; crear, editar y borrar registro; crear un script TypeScript que modifica la respuesta de `system/environment` y borrarlo; crear CORS y clave global; vaciar caché; exportar paquete; editar perfil; ejecutar una llamada desde API Docs.

**Guía por tipo de servicio.** Al crear o editar un servicio, la pestaña **Guía** (junto a Información y Configuración) explica cómo levantarlo en local con Docker, qué poner en la configuración y cómo usarlo, con ejemplos que ya llevan el nombre del servicio y la URL de la instancia y un botón para copiar. Cubre todos los tipos del catálogo, en los siete idiomas de la interfaz. Los textos están en `apps/admin/src/guides/<idioma>.ts` y los comandos y ejemplos, que son iguales en todos los idiomas, en `apps/admin/src/guides/index.ts`; `apps/e2e/tests/guide.e2e.ts` revisa que cada idioma tenga las mismas guías, bloques y variables que el español.

**Launchpad** (`/launchpad`): la portada para usuarios finales, con el mismo build. El usuario entra con `user/session` (o como administrador con `system/admin/session`), ve las apps que su rol puede abrir (`system/environment`) y las abre dentro de la página, en pantalla completa o en otra pestaña. Incluye recuperar contraseña y crear cuenta cuando el registro abierto está activo. Su sesión es distinta de la de administración.

También probado en Chrome: exportar un rol a paquete, descargar el zip, borrar el rol e importarlo de nuevo; descargar el .dfpkg de una app; launchpad con usuario (solo ve las apps de su rol y abre una), contraseña incorrecta y administrador.

Corrección en el servidor: `system/environment` devolvía la URL de las apps vacía (calculaba `launch_url` sin las columnas de la app).

Falta: pantalla de límites (en DF es comercial; `system/limit` no existe).

## Fase 7: NoSQL y LDAP/AD

Después de actualizar, correr `pnpm install` (agrega mongodb, @aws-sdk/client-dynamodb, @azure/data-tables, @azure/cosmos, cassandra-driver, couchbase y ldapts).

### Conectores NoSQL

Todos publican `_schema` y `_table` con la misma API que DreamFactory (filtros, `fields`, `limit`/`offset`, `ids`, lotes con `rollback`/`continue`, `allow_upsert`, `max_records` y caché de respuestas).

| Tipo | Tabla | Id | Cómo se probó |
|---|---|---|---|
| `mongodb` | colección | `_id` (ObjectId) | Contrato contra DF con MongoDB 7 |
| `gridfs` (servicio de archivos) | bucket GridFS | ruta | Contrato contra DF |
| `couchdb` | base de datos | `_id` y `_rev` | Contrato contra DF con CouchDB 3 |
| `aws_dynamodb` | tabla | clave hash (y de rango) | Contrato contra DF con DynamoDB Local |
| `azure_table` | tabla | `PartitionKey` + `RowKey` | `scripts/smoke-azure-table.sh` contra Azurite (13 pruebas) |
| `azure_documentdb` | contenedor | `id` | `scripts/smoke-documentdb.sh` contra el emulador de Cosmos DB (11 pruebas) |
| `cassandra` | tabla del keyspace | clave primaria real | `scripts/smoke-cassandra.sh` contra Cassandra 4.1 (11 pruebas) |
| `couchbase` | bucket | `_id` (clave del documento) | `scripts/smoke-couchbase.sh` contra Couchbase 7.6 Community (11 pruebas) |

Azure Table, DocumentDB, Cassandra y Couchbase no se compararon contra DreamFactory: su SDK de PHP para Azure Table usa AtomPub (Azurite ya no lo acepta), el GET de DocumentDB está roto en DF 2.14.2, y Cassandra y Couchbase necesitan extensiones de PHP que no existen para PHP 8. Se siguió el código de df-azure, df-cassandra y df-couchbase y se probó cada conector contra el motor real.

Configuración que hay que revisar:

- **DynamoDB**: `region` es obligatoria. Para DynamoDB Local u otro endpoint, `AWS_ENDPOINT_URL_DYNAMODB=http://host:8000`.
- **Azure Table**: para Azurite u otro endpoint, `AZURE_TABLE_ENDPOINT=http://host:10002/devstoreaccount1`. El nombre y la clave de la cuenta se guardan cifrados, como en DF (también en `azure_blob`).
- **Azure DocumentDB**: `uri`, `key` y `database` (la base debe existir). Los contenedores nuevos usan `/id` como clave de partición salvo que `native.partitionKey` diga otra.
- **Cassandra**: `hosts`, `keyspace` (debe existir) y `options.local_data_center` si el datacenter no se llama `datacenter1` (o `CASSANDRA_LOCAL_DC`). TLS con `options.ssl`, `server_cert_path`, `client_cert_path`, `private_key_path` y `key_pass_phrase`.
- **Couchbase**: `host`, `username` y `password` de un usuario con permisos de bucket. El puerto 8091 (el de DF) se ignora y el SDK conecta por los puertos estándar; los servicios `kv`, `n1ql` e `index` deben estar activos.

### LDAP y Active Directory

Servicios `ldap` y `adldap` (grupo LDAP del catálogo). Configuración en `service.config`: `host` (`ldap://` o `ldaps://`), `port`, `base_dn`, `user_attribute` (LDAP, por defecto `uid`) o `account_suffix` (AD), `default_role`, `username`/`password` de una cuenta de servicio (la contraseña se cifra con `APP_KEY`), `use_tls` (usa `ldaps://` si `host` no trae esquema), `group_role_map` (DN de grupo a rol) y el mapa de app a rol. Con LDAP estándar se busca el DN real del usuario bajo `base_dn` antes del bind, así que los usuarios pueden estar en cualquier `ou`.

- Login: `POST /api/v2/user/session?service={nombre}` con `username` y `password`. Crea o actualiza el usuario sombra (correo del directorio o `usuario+servicio@dominio`) y le asigna el rol del primer grupo que coincida, o `default_role`.
- `GET /api/v2/{servicio}/user[/{nombre}]` y `/group[/{nombre}]` buscan en el directorio con la cuenta de servicio.
- `system/environment` publica el servicio en `authentication.adldap` para que la pantalla de login lo ofrezca.
- `LDAP_TLS_REJECT_UNAUTHORIZED=false` acepta certificados propios en `ldaps://`.

Probado con `scripts/smoke-ldap.sh` contra OpenLDAP (login, clave incorrecta, usuario sin correo, rol por grupo, búsquedas). Active Directory usa el mismo código con `usuario@account_suffix` y `sAMAccountName`, pero no se probó contra un AD real.

### Diferencias intencionales (fase 7)

- CouchDB: los lotes no usan `all_or_nothing` (CouchDB 2+ lo rechaza con 417) y deshacen a mano con `rollback`; PUT por id conserva el id.
- DynamoDB: `offset` salta registros, el borrado por ids con `fields` devuelve los registros y vaciar la tabla funciona (DF falla en los tres).
- Azure Table: `rollback` sin lote deshace de verdad (en DF la condición está invertida).
- Azure DocumentDB: el GET funciona y PATCH por id mezcla con el documento guardado (DF lo reemplaza).
- Cassandra: PUT/PATCH/DELETE por id usan `IF EXISTS` y responden 404 si el registro no existe (en DF un UPDATE de CQL crea el registro); las operaciones por filtro leen las claves y operan por clave; un blob se devuelve en base64. CQL no admite OR, NOT ni `!=`: esos filtros responden 400.
- Couchbase: el filtro N1QL usa parámetros; también acepta `order` además de `order_by`; clave inexistente responde 404 y repetida 409 (DF responde 500).

## Fase 6: caché, servicios web y OAuth

Después de actualizar, correr `pnpm install` (agrega ioredis, memjs, undici, soap y yaml).

### Caché

`CACHE_DRIVER` elige el almacén de la plataforma: `file` (por defecto, en `CACHE_PATH`), `array` o `memory`, `redis` o `memcached`. Redis usa `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD` y `REDIS_DATABASE`; Memcached usa `MEMCACHED_HOST`, `MEMCACHED_PORT`, `MEMCACHED_USERNAME` y `MEMCACHED_PASSWORD`. `CACHE_PREFIX` (por defecto `openfactory:`) separa las claves si el servidor se comparte. Los TTL van en minutos, como en DreamFactory. Un servicio `cache_local` puede elegir otro almacén con `store` (`file`, `array`, `redis` o `memcached`).

### Servicios web

- **HTTP (`rws`)**: igual que df-rws. La respuesta remota se negocia contra `Accept` como en DF: XML y CSV se convierten a JSON, texto plano pasa tal cual y lo que no se puede convertir responde 400.
- **SOAP (`soap`)**: `wsdl` (obligatorio), `endpoint` para cambiar la dirección del WSDL, `options` (`login`/`password` para Basic, `wsse_username`/`wsse_password` para WS-Security, `timeout`, `headers` HTTP) y `headers` (encabezados SOAP: `name`, `namespace`, `data`). `GET /api/v2/{servicio}` lista las operaciones; `GET` o `POST /api/v2/{servicio}/{operación}` la llama con los argumentos del query o del cuerpo. Un SOAP Fault responde 400 (Client) o 500 (Server) con `faultcode` y `detail` en `context`.

### OAuth

1. Crear la app en el proveedor (GitHub, Google, Facebook, LinkedIn, Microsoft, Bitbucket o Twitter/X) y registrar como URL de retorno la página que va a terminar el login (por ejemplo la app de administración).
2. Crear el servicio `oauth_*` con `client_id`, `client_secret`, `redirect_url` (la misma URL registrada), y opcionalmente `default_role` y el mapa de app a rol.
3. El cliente llama `GET /api/v2/user/session?service={nombre}` (con `X-Requested-With: XMLHttpRequest` devuelve la URL en JSON; sin él, redirige). El proveedor vuelve a `redirect_url` con `code` y `state`, y el cliente termina con `POST /api/v2/user/session?oauth_callback=true` enviando esos parámetros. La respuesta es la sesión normal más `oauth_token` (e `id_token` si el proveedor lo da).
4. `POST /api/v2/{servicio}/sso` con una respuesta de token (`access_token`, `token_type`...) inicia sesión sin redirección.

El usuario se crea la primera vez con el correo `usuario+servicio@dominio` (o `id+servicio@servicio.com` si el proveedor no da correo) y `oauth_provider`. Cada URL del proveedor se puede cambiar con `OAUTH_<PROVEEDOR>_<AUTH|TOKEN|USER|EMAILS|REQUEST>_URL` (por ejemplo `OAUTH_GITHUB_TOKEN_URL`), y `custom_provider` en Microsoft usa `MS_LIVE_AUTH_URL`, `MS_LIVE_TOKEN_URL` y `MS_LIVE_USER_URL` como DF.

### Qué se probó y cómo

- Caché, `rws`, OAuth y formatos: contra DreamFactory 2.14 (tabla de arriba). Redis en Docker; los servicios web contra `packages/contract-tests/mocks/http-mock.mjs`.
- Memcached y `cache_local` con `store` redis/memcached: a mano contra servidores reales en Docker (el PHP de referencia no tiene la extensión memcached).
- SOAP: `scripts/smoke-soap.sh` contra `mocks/soap-mock.mjs` (operaciones, fault, WSSE, Basic, encabezado SOAP, caché, WSDL inválido). La instalación de referencia no tiene df-soap, así que no hay comparación contra DF.
- Login OAuth completo (callback, usuario sombra, roles, `sso`, OAuth 1.0a de Twitter): `scripts/smoke-oauth.sh` contra `mocks/oauth-mock.mjs`; la firma OAuth 1.0a se verifica también con el ejemplo de la documentación de Twitter (`pnpm test`). No se probó contra los proveedores reales: hace falta registrar una app en cada uno.

### Diferencias intencionales (fase 6)

- Los parámetros de query de `rws` se reenvían decodificados una sola vez (DF los codifica dos veces).
- `rws` toma `base_url` del documento OpenAPI del servicio si no está configurado (DF 2.14 no puede).
- Crear o editar un servicio es una transacción: si la configuración falla, no queda el servicio a medias.
- OAuth usa los endpoints vigentes donde DF usa los retirados: GitHub manda el token en el encabezado, Google usa `oauth2.googleapis.com` y `userinfo` v2, LinkedIn usa "Sign In with LinkedIn" (OpenID Connect, permisos `openid profile email`) y Bitbucket usa OAuth 2 y la API 2.0 (DF usa OAuth 1 contra la API 1.0, que ya no existe).
- El error de `Accept` no soportado muestra el contenido con el formato de `print_r` igual que DF.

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

Abre http://localhost:8080 en el navegador: carga la nueva app de administración (`/admin/`, ver fase 8) si está compilada; la app de DreamFactory (df-admin-app, Apache-2.0) sigue en `/dreamfactory`, servida desde `apps/server/public/dreamfactory/dist`. Si no creas el administrador por CLI, el servidor redirige `/` a `/setup` hasta que exista uno.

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
| `go` | el binario compilado con `go build` (Go 1.21 o superior) | `DF_GO_PATH` |
| `rust` | el binario compilado con `cargo build --release` (usa el crate `serde_json`) | `DF_CARGO_PATH` |

**Go y Rust** (agregados de OpenFactory). El script es el cuerpo de una función, igual que en los demás lenguajes, y se compila al guardarlo: si no compila, el guardado responde 400 con los errores y las líneas de tu script. El binario queda en `DF_SCRIPT_CACHE` (por defecto `storage/script-cache`) con el hash del código, así que se compila una sola vez. La primera compilación de Rust descarga y compila `serde_json` (necesita acceso a crates.io o un registro local) y tarda unos segundos; Go no tiene dependencias externas. `DF_SCRIPT_COMPILE_TIMEOUT` limita la compilación (300 s). También existen como servicios de script (`go` y `rust`).

- Go: `func run(event Event, platform *Platform) any`. `event.Get("request.parameters.id")`, `event.Set("response.content.x", v)`, `event.SetResponse(contenido, 200, "")`, `platform.Api.Get/Post/Put/Patch/Delete`, `platform.Store.Get/Set`, `platform.Config`, `platform.Session`. Se pueden usar `fmt`, `strings`, `strconv`, `time`, `math`, `sort` y `errors` sin importarlos. Los números JSON llegan como `float64`.
- Rust: `fn run(event: &mut Value, platform: &mut Platform) -> Value` con `serde_json::Value` y `json!`. `event["response"]["content"]["x"] = json!(1)`, `event.set_response(...)`, `platform.api.get(...)` (llamadas a la API de la instancia y a URLs `http://`; `https://` externas no), `platform.store.get/set`. Usa `return valor;` para devolver algo.
- Como en DreamFactory, si el script devuelve un valor, ese valor reemplaza la respuesta. Un `panic` queda como error del script.

Los scripts V8js corren en hilos reutilizables: cada ejecución tiene un contexto nuevo (no ve variables, `platform.store` ni módulos de la anterior) y conserva los límites de tiempo y memoria. `DF_SCRIPT_V8_POOL` fija cuántos hilos libres se guardan (por defecto los núcleos, hasta 4; `0` crea un hilo por script como antes), `DF_SCRIPT_V8_MAX_RUNS` cuántas ejecuciones hace un hilo antes de reciclarse (1000) y `DF_SCRIPT_MEMORY_MB` el heap de cada hilo (256).

Otras variables: `DF_SCRIPT_TIMEOUT` (segundos, 60 por defecto), `DF_SCRIPTING_DISABLE` (`all` o una lista de tipos), `DF_SCRIPTING_STORAGE` y `DF_SCRIPTING_PATHS` (carpetas de librerías para `require`).

La pantalla Scripts muestra la versión del intérprete o compilador de cada lenguaje (node, php, python3, go, cargo, o los de `DF_*_PATH`) y avisa si alguno no está instalado. Los datos salen de `GET system/script_type?versions=true`, una extensión de OpenFactory: sin ese parámetro la respuesta es la misma de DF.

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

## Arrancar y detener (start, stop, restart, status)

`bin/openfactory` (Linux y macOS) y `bin\openfactory.cmd` (Windows) controlan el servidor sin dejar una consola abierta. Hacen lo que en DreamFactory hacían `php artisan df:setup` más el servicio de Apache o Nginx.

```bash
bin/openfactory setup --email admin@ejemplo.com --password 'UnaClave123'   # solo la primera vez
bin/openfactory start      # en segundo plano; se puede cerrar la terminal
bin/openfactory status     # PID, puerto y /status (código 0 si corre, 3 si no)
bin/openfactory restart
bin/openfactory stop       # detención ordenada (SIGTERM), y SIGKILL si pasan 30 s
bin/openfactory logs       # log en vivo
bin/openfactory logs startup   # historial de arranques y la causa de cada fallo
```

En Windows los mismos comandos: `bin\openfactory.cmd start`, `stop`, etc. (o `bin\openfactory.ps1` desde PowerShell).

Sin servicio instalado, el PID queda en `storage/openfactory.pid` y la salida del proceso en `storage/logs/server.out` (en Windows también `server.err`). El log de la aplicación sigue en `storage/logs/dreamfactory.log`.

### Log de arranque

Los mensajes de los scripts de control y del log de arranque están en inglés, para que se entiendan en cualquier instalación y se puedan buscar o procesar con herramientas de monitoreo. Cada arranque, detención y fallo queda en `storage/logs/startup.log` (o `APP_LOG_PATH/startup.log`), con fecha, hora y PID, en los tres modos (segundo plano, systemd/launchd y Windows). Lo escribe el propio servidor, así que también registra los arranques automáticos del servicio al encender el equipo y sus reinicios después de una caída:

```
[2026-12-13 22:07:49-05:00] [script] INFO start requested by admin (background)
[2026-12-13 22:07:50-05:00] [PID 843] INFO Starting OpenFactory (node=v22.23.5 port=8080 host=0.0.0.0 db=sqlite dir=/srv/openfactory)
[2026-12-13 22:07:50-05:00] [PID 843] INFO OpenFactory 0.1.0 is running at http://0.0.0.0:8080 (started in 0.4 s)
[2026-12-13 22:07:51-05:00] [PID 843] INFO Stopping (signal SIGTERM)...
[2026-12-13 22:07:51-05:00] [PID 843] INFO Stopped gracefully.
[2026-12-13 22:07:56-05:00] [PID 1005] ERROR Startup failed. Stage: open port 8080. Cause: port 8080 is already in use by another program. Stop that program or change PORT in .env.
```

- Si no arranca, la línea `Startup failed` dice en qué etapa falló (`configuration`, `system database connection`, `migrations and seed data`, `service registration`, `HTTP server`, `open port`, `scheduler and messaging listeners`) y la causa (`Cause:`). Los casos comunes se traducen a qué hacer: puerto ocupado, falta `APP_KEY`, base de datos apagada, usuario o contraseña incorrectos, base inexistente, SQLite sin permisos, dependencias faltantes. Los errores desconocidos se guardan con su traza.
- También registra las caídas por errores no controlados y la detención ordenada o forzada.
- Las líneas `[script]` las agrega el script de control: quién pidió start o stop, y los fallos que ocurren antes de que el servidor pueda escribir, como no encontrar node o tsx. En ese caso guarda la primera línea de la salida del proceso.
- `start` y `restart` muestran la causa en pantalla si el servidor no arranca, sin esperar los 60 s cuando el servidor ya registró el fallo.
- `status` muestra el último evento, y avisa si el proceso desapareció sin registrar su detención (cierre forzado o apagado del equipo).
- `logs startup [n]` muestra el historial. `logs` sigue en vivo startup.log, la salida del proceso y dreamfactory.log.
- El archivo rota al pasar de 1 MB (`startup.log.1`). Con `OF_STARTUP_LOG_VERBOSE=true` registra además cada etapa del arranque.
- En Linux, el servicio deja de reintentar después de 5 fallos en 5 minutos, para no llenar el log si hay un error de configuración. Se vuelve a intentar con `bin/openfactory start` una vez corregido.

### Como servicio del sistema

Para que arranque con el equipo y se reinicie si se cae:

| Sistema | Comando | Qué registra |
|---|---|---|
| Linux | `bin/openfactory install-service` (pide sudo) | Unidad systemd `/etc/systemd/system/openfactory.service`, con el usuario que lo instala |
| macOS | `bin/openfactory install-service` (pide sudo) | LaunchDaemon `/Library/LaunchDaemons/com.openfactory.openfactory.plist`, con el usuario que lo instala |
| Windows | `bin\openfactory.cmd install-service` (PowerShell como administrador) | Servicio de Windows con [WinSW](https://github.com/winsw/winsw) 2.12.0, que se descarga de GitHub y se verifica por SHA-256 en `bin\windows\` |

El servicio usa las rutas de esa instalación (carpeta del proyecto y `node` del PATH en ese momento); si mueves la carpeta o cambias de versión de Node, corre `uninstall-service` e `install-service` de nuevo. Con el servicio instalado, `start`, `stop`, `restart` y `status` actúan sobre él. En Linux, `logs` usa `journalctl`. En Windows el servicio corre como LocalSystem; los logs de WinSW quedan en `bin\windows\`. Sin internet, define `OPENFACTORY_WINSW` con la ruta de un `WinSW-x64.exe` 2.12.0 ya descargado.

Variables: `OPENFACTORY_SERVICE` (nombre del servicio, para varias instancias en el mismo equipo; cada una con su `PORT`), `OPENFACTORY_NODE` (ruta de node) y `OPENFACTORY_STOP_TIMEOUT` (segundos, 30 por defecto).

## Tareas programadas (scheduler)

Copia del scheduler de las versiones nuevas de DreamFactory (paquete `df-scheduler`, Apache-2.0): llamadas a la API que el servidor hace solo cada N minutos.

- **API:** `system/scheduler`, con los mismos campos que DF: `name`, `description`, `is_active`, `service_id`, `component`, `verb_mask`, `frequency`, `payload` (texto JSON), `app_id` y `user_id`.
  - Cada tarea trae `verb` y `run_status`. `run_status` tiene `is_running`, `last_run`, `last_success` y `last_failure`.
  - `?related=task_run_by_task_id,task_log_by_task_id` devuelve el historial y el último error. El historial es de solo lectura: se ignora al escribir.
- **Tablas:** `scheduler_tasks`, `task_log` y `task_run`, iguales a las de DF. Las crea la migración `20261210_0002_scheduler`, así que la base de sistema queda con 57 tablas.
- **Frecuencia:** es la N de `*/N * * * *`. Con 60 o más corre una vez por hora, en el minuto 0.
- **Días y hora (agregado de OpenFactory):** dos columnas opcionales, `cron` y `timezone` (migración `20261210_0003_scheduler_cron`).
  - `cron` es una expresión de 5 campos, por ejemplo `0 9 * * 1,2` para lunes y martes a las 9:00.
  - `timezone` es una zona IANA, por ejemplo `America/Lima`. Si falta, se usa `OF_SCHEDULER_TIMEZONE`, luego `TZ` y luego la del servidor.
  - Con `cron` vacío la tarea usa `frequency`, igual que DF.
  - En la admin, la programación puede ser "Cada N minutos", "Días y hora" (días de la semana y hora) o "Expresión cron".
- **Cómo corre:** en DF hace falta un cron del sistema que ejecute `schedule:run` cada minuto. Aquí el servidor tiene su propio reloj, que despierta al inicio de cada minuto. Con varias instancias sobre la misma base, deja `OF_SCHEDULER_ENABLED=true` solo en una.
- **Permisos:** la llamada de primer nivel no revisa permisos porque la programó un administrador.
  - Con `app_id`, la tarea corre con la sesión de esa app (su rol y sus lookups, `{app.api_key}` incluido). Con `user_id`, usa el rol de ese usuario en la app.
  - Las llamadas internas de los scripts (`platform.api`) se revisan contra ese rol.
  - Un `user_id` sin `app_id` se ignora.
- **Ejecuciones simultáneas:** una tarea no arranca mientras su ejecución anterior siga abierta. El candado dura dos intervalos de la tarea, o 10 minutos si eso es más. Una ejecución que no terminó, por ejemplo porque se reinició el servidor, se cierra como `500 Run did not finish`.
- **Historial:** se guardan las últimas 100 ejecuciones por tarea.
  - Solo las fallidas guardan su salida (código y respuesta, hasta 16 KB). Un éxito puede traer datos leídos con todos los privilegios.
  - `task_log` guarda el último error y se borra cuando la tarea vuelve a funcionar.
- **Admin:** la pantalla **Tareas programadas** tiene la lista con la última ejecución, y un formulario con pestañas de historial y log.

## Importar paquetes conservando los ids

DreamFactory crea con ids nuevos lo que importa. En OpenFactory, `POST /api/v2/system/package?keep_ids=true` (o la
casilla **Conservar los ids del paquete** en Paquetes) crea roles, servicios, apps, usuarios, administradores,
plantillas de correo, claves globales y CORS con el mismo id que tenían en la instancia de origen. Las referencias
entre ellos (accesos del rol, rol de la app, rol por app del usuario, rol por defecto del servicio) quedan
apuntando a esos ids. Las filas de relación (accesos y roles por app) reciben ids nuevos, como en DF.

- Antes de escribir nada se revisa cada id. Si otro registro (con otro nombre o correo) ya lo usa, se responde 400
  con la lista en `error.context.conflicts` y no se importa nada. La pantalla muestra la lista y pregunta si se
  sobrescriben esos registros.
- `id_conflict=overwrite` reemplaza el registro que ocupa el id por el del paquete (sus accesos y roles por app pasan
  a ser los del paquete). Un usuario no reemplaza a un administrador ni al revés. `id_conflict=renumber` importa ese
  registro con un id nuevo y lo avisa en el log.
- Si ya existe un registro con el mismo nombre o correo y otro id, se deja como está (se avisa en el log).
- Al terminar se ajusta el siguiente autoincremental: PostgreSQL (`setval`), SQL Server (`DBCC CHECKIDENT`) y
  Oracle (secuencia de knex); SQLite y MySQL/MariaDB lo hacen solos. Probado con SQLite, PostgreSQL y MariaDB.

## Idiomas de la interfaz

La administración y el Launchpad están en inglés (por defecto), español, portugués de Brasil, francés, alemán,
chino simplificado y japonés. El idioma es de la instancia: se elige en **Configuración → Idioma** y se guarda en
`system_custom` con el nombre `admin_locale`; vale para todos los usuarios. Antes de elegirlo se usa
`OF_DEFAULT_LOCALE` o, si no está, inglés. La ruta pública `GET /openfactory/settings` devuelve `{ "locale": "en" }`.

Los textos fuente están en español dentro del código (`t('Guardar')`) y cada idioma tiene su archivo en
`apps/admin/src/locales/<código>.ts` con pares `'texto en español': 'traducción'`. Para agregar un idioma, copia
`locales/en.ts`, traduce los valores y agrégalo a `LANGUAGES` y `LOADERS` en `apps/admin/src/i18n.ts`. Un texto que falte
en un archivo se muestra en español. La API, los mensajes de error del servidor y los logs no se traducen.

## Servicio de IA

El tipo de servicio **AI Service** (`ai`, grupo AI) conecta OpenFactory con un modelo de IA. Proveedores:
Anthropic Claude (SDK oficial `@anthropic-ai/sdk`), OpenAI (ChatGPT), Google Gemini, Mistral, Ollama local y
cualquier API compatible con OpenAI (Groq, OpenRouter, vLLM, LM Studio, etc.). Se crea en **Servicios** y la
configuración se guarda en `service.config` (sin tablas nuevas): proveedor, API key (cifrada con `APP_KEY` y
mostrada como `**********`; guardar con ese valor conserva la clave), modelo, URL base (opcional, obligatoria para
la API compatible), system prompt, máximo de tokens, temperatura, effort (solo Claude), si se permite elegir el
modelo por petición y timeout.

- `GET /api/v2/<servicio>/chat` devuelve el proveedor, el modelo y modelos sugeridos.
- `POST /api/v2/<servicio>/chat` con `{ "messages": [{ "role": "user", "content": "..." }] }` o el atajo
  `{ "prompt": "..." }`. Opcionales: `system` (se agrega al system prompt del servicio), `max_tokens` (no supera el
  del servicio), `temperature`, `model` (solo si el servicio lo permite) y `stream`. Responde
  `{ provider, model, content, stop_reason, usage: { input_tokens, output_tokens } }`.
- Streaming: `"stream": true`, `?stream=true` o `Accept: text/event-stream` responde SSE con eventos
  `{"type":"delta","text":"..."}` y al final `{"type":"done", ...}` con la respuesta completa (o `{"type":"error"}`).
- Un error del proveedor responde 502 con el código del proveedor en `error.code` (un 401 del proveedor no se
  confunde con la sesión de OpenFactory).
- Claude: los modelos actuales no aceptan `temperature` (se ignora); se usa **Effort** (`low` a `max`). Para Opus
  5.5, Sonnet 5.5 y Fable se activa el respaldo del lado del servidor ante un rechazo (`stop_reason: "refusal"`).
- Acceso por roles con el componente `chat` (o `*`), eventos `<servicio>.chat.post` / `.get` para scripts
  pre/post y documentación en API Docs.

### Asistente de IA en Scripts

El editor de la pantalla **Scripts** tiene un panel **Asistente de IA**: eliges con qué servicio de IA trabajar
(o lo creas y configuras ahí mismo con los botones de engranaje y +, sin ir a Servicios), escribes qué debe hacer
el script y eliges **Generar**, **Corregir error** (usa el error de compilación de Go/Rust si lo hay y tus notas) o
**Explicar**. La respuesta llega en vivo; el código propuesto se muestra como diferencias contra el actual (la
derecha se puede editar) y se aplica con **Aceptar cambios** o se descarta. Aplicar no guarda: se guarda con el
botón de siempre.

El contexto lo arma el servidor en `POST /api/v2/<servicio de IA>/script` (`action`: `generate`, `fix` o
`explain`; `event`, `type`, `code`, `prompt`, `error`, `locale`, `include_schema`, `stream`): la API del lenguaje elegido, los
objetos `event` y `platform`, el evento (servicio, verbo y etapa) y, en eventos de tablas, el esquema de la tabla
con sus tablas relacionadas (llaves foráneas, relaciones y tablas intermedias) y los nombres de las demás tablas,
leído con la sesión del administrador. El interruptor **Incluir todo el esquema** (apagado por defecto, solo en eventos
de tablas; `include_schema: true` en la API) manda además la estructura de todas las tablas del servicio, hasta unos
100 mil caracteres; las que no caben van solo con su nombre. También va siempre la lista de servicios y conectores
activos que el script puede llamar con `platform.api` (todos menos `system`, `user`, `api_docs`, OAuth y LDAP): de las
bases de datos, cómo llamar `_table` y los nombres de sus tablas; de los servicios HTTP (`rws`), la URL a la que
reenvían; de los demás (archivos, correo, IA, mensajería, GraphQL, gRPC, MCP, webhooks, servicios de script), sus rutas
con los campos del cuerpo, sacadas del documento de API Docs de cada uno (hasta 20 rutas por servicio, 60 servicios y
unos 40 mil caracteres). Nunca se manda la configuración ni las credenciales de los servicios. Solo lo pueden usar
administradores con permiso para guardar scripts (`system/event_script`); una app o un rol con acceso al servicio
de IA no lo puede usar. Si el servicio no fija un máximo de tokens, el asistente usa 16000.

## Mensajería y eventos

Tipos de servicio propios de OpenFactory (grupo **Messaging**, salvo SNS que queda en **Notification** como en
DreamFactory), en el paquete `@openfactory/messaging`. Se crean en **Servicios**; la configuración va en
`service.config` (sin tablas nuevas) y las contraseñas, tokens y claves secretas se guardan cifradas con `APP_KEY`.

| Tipo | Publica en | Lee a pedido | Suscripciones (scripts por mensaje) |
|---|---|---|---|
| `kafka` (Apache Kafka, con kafkajs) | tópicos | no | sí, con consumer group |
| `rabbitmq` (AMQP 0-9-1, con amqplib) | colas o exchanges | sí | sí, con prefetch y ack |
| `nats` (con @nats-io/transport-node) | subjects (NATS core o JetStream) | no; tiene request/reply | sí, con queue group opcional |
| `redis_streams` (con ioredis) | streams (XADD) | sí (XRANGE o grupo) | sí, con consumer group y XACK |
| `aws_sqs` (o ElasticMQ/LocalStack con Endpoint) | colas estándar o FIFO | sí | sí, long polling |
| `aws_sns` | tópicos estándar o FIFO | no | no (suscribe una cola SQS o un webhook) |
| `webhook` | (recibe) | | cada petición entrante |

Recursos de los brokers:

- `POST /api/v2/<servicio>/publish[/<tópico>]` con `{ "message": <cualquier valor> }` o
  `{ "messages": [{ "value": ..., "key": "...", "headers": { ... } }] }`. El tópico (cola, subject o stream) va en
  la ruta, en el cuerpo (`topic`, `queue`, `subject` o `stream`) o sale del **Default** del servicio. Los textos se
  mandan tal cual y lo demás como JSON. Opciones por broker: `exchange`, `routing_key`, `persistent` (RabbitMQ),
  `acks`, `partition` (Kafka), `jetstream` (NATS), `max_length`, `fields` (Redis), `delay_seconds`, `group_id`,
  `deduplication_id` (SQS/SNS FIFO), `subject` (SNS).
- `GET /api/v2/<servicio>/consume/<cola>?limit=10&wait=5&ack=true` (RabbitMQ, Redis Streams, SQS). Con `ack=false`
  solo mira: los mensajes vuelven a la cola. En Redis, `group=<grupo>` lee con un consumer group; sin grupo devuelve
  las últimas entradas o las de después de `after=<id>`.
- `POST /api/v2/<servicio>/request/<subject>` (NATS): request/reply, espera la respuesta (`timeout` en segundos).
- `GET /api/v2/<servicio>/topic`: lista tópicos, colas o streams (Kafka, Redis, SQS, SNS).
- `GET /api/v2/<servicio>/status`: estado de las suscripciones (conectada, recibidos, fallidos, último error). La
  pantalla del servicio lo muestra arriba del formulario.

Cada mensaje recibido tiene esta forma, en `event.request.payload`:
`{ service, type, topic, id, key, value, raw, headers, timestamp, meta }` (`value` ya convertido si era JSON;
`meta` trae lo propio del broker: partition y offset, delivery_tag, receive_count, etc.).

**Suscripciones.** Si el servicio tiene **Subscriptions**, OpenFactory escucha esos tópicos en segundo plano y pasa
cada mensaje por `POST <servicio>/message/<tópico>` (llamada interna), así corren los scripts de eventos de siempre:

- `<servicio>.message.post.pre_process` para todos los mensajes, y `<servicio>.message.<tópico>.post.pre_process`
  para uno en particular (aparecen en la pantalla **Scripts**). `<servicio>.message.post` (o `.queued`) corre
  después, sin bloquear.
- Si el script lanza un error, el mensaje se reintenta o se descarta según **On script error**: Kafka no confirma el
  offset; RabbitMQ lo devuelve a la cola tras 1 s (o lo descarta / lo manda a su dead-letter); SQS lo deja para que
  reaparezca al vencer el visibility timeout; Redis lo deja pendiente y lo reintenta cada minuto.
- En NATS, si el mensaje espera respuesta (request/reply), se responde con lo que devuelva el script (con
  **Puede modificar el evento** activo, `event.setResponse({...})`).
- **Run scripts as app**: la app cuyo rol usan los scripts para llamar a otros servicios con `platform.api`.
- Se reconcilia al guardar el servicio y cada 15 s; si la conexión se cae, se reintenta (5 s, 10 s, 20 s... hasta
  2 min). Con varias instancias de OpenFactory, Kafka, RabbitMQ, Redis y SQS reparten los mensajes; en NATS usa
  **Queue group** para que no le llegue una copia a cada una.
- Un administrador puede mandar un mensaje de prueba con `POST <servicio>/message/<tópico>` para probar el script
  sin tocar el broker.

Desde un script se publica igual que cualquier llamada interna:

```js
// Node.js: al crear un pedido, avisar por Kafka
platform.api.post('kafka/publish/pedidos', { message: event.response.content, key: String(event.response.content.id) });
```

**Webhooks entrantes** (`webhook`). La URL es `/api/v2/<servicio>` o `/api/v2/<servicio>/<nombre>` (la pantalla del
servicio la muestra para copiarla) y acepta GET, POST, PUT, PATCH y DELETE sin API key: el servicio valida la firma
antes de correr cualquier script. Modos de **Authentication**:

- `hmac_sha256`: HMAC-SHA256 del cuerpo exacto en el encabezado **Signature header** (por defecto
  `X-Signature-256`, en hex o base64, con o sin `sha256=`). Sirve para Shopify (`X-Shopify-Hmac-Sha256`) y otros que
  firman con HMAC-SHA256.
- `github` (`X-Hub-Signature-256`), `stripe` (`Stripe-Signature`, con tolerancia de tiempo) y `slack`
  (`X-Slack-Signature` y `X-Slack-Request-Timestamp`, también con formularios).
- `token`: un token compartido en el encabezado (por defecto `X-Webhook-Token`), en `?token=` o en
  `?hub.verify_token=`. Un `GET` con `hub.challenge` devuelve el desafío (verificación de Meta/WhatsApp).
- `api_key`: la API key y los roles de siempre. `none`: cualquiera puede llamar.

Los scripts son `<servicio>.post.pre_process`, `<servicio>.<nombre>.post.pre_process`, etc. (**Endpoints** agrega los
nombres a la lista de Scripts). Un pre_process con **Puede modificar el evento** puede responder al tercero con `event.setResponse(...)`; para trabajo
largo conviene el evento final `<servicio>.post` (corre después de responder). Un administrador puede llamar sin firma
para probar desde API Docs.

**SNS y DreamFactory.** `aws_sns` acepta además `GET <servicio>/topic` y `POST <servicio>/topic/<tópico>` con el
cuerpo de df-aws (`Message`, `Subject`, `MessageAttributes`...). Los recursos `subscription`, `app` y `endpoint` de
df-aws (notificaciones push móviles) responden 501.

Para probar en local con Docker:

```bash
docker run -d -p 9092:9092 apache/kafka
docker run -d -p 5672:5672 rabbitmq:4-alpine
docker run -d -p 4222:4222 nats -js
docker run -d -p 6379:6379 redis
docker run -d -p 9324:9324 softwaremill/elasticmq-native   # SQS en http://localhost:9324
```

## APIs modernas: GraphQL, gRPC y MCP

Tres tipos de servicio más (grupo **API**), en el paquete `@openfactory/apis`. Se crean en **Servicios** igual que
los demás y respetan los roles: lo que un usuario o una API key no puede ver por REST tampoco lo ve por aquí.

### GraphQL (`graphql`)

- **Modo base de datos**: arma el esquema a partir de las tablas de los servicios de base de datos elegidos. Por
  cada tabla hay `<tabla>(filter, order, limit, offset)`, `<tabla>_count`, `<tabla>_by_pk` y, si no es de solo
  lectura, las mutaciones `insert_<tabla>`, `update_<tabla>` y `delete_<tabla>`. Las relaciones (belongs_to y
  has_many) aparecen como campos anidados y se cargan por lotes, sin N+1. Con varios servicios, los nombres llevan
  el del servicio como prefijo. `limit` nunca pasa de **Límite máximo** (1000).
- **Modo remoto**: reenvía las consultas a otro servidor GraphQL (URL, cabeceras y timeout configurables), útil para
  exponerlo detrás de los roles y los scripts de OpenFactory.
- `POST /api/v2/<servicio>` con `{ "query": "...", "variables": { ... }, "operationName": "..." }`. Por GET
  (`?query=`) solo se aceptan consultas, no mutaciones.
- `GET /api/v2/<servicio>/schema` devuelve el esquema en SDL. La pantalla del servicio tiene **Ver esquema**.
- El esquema se guarda en caché 5 minutos por servicio y rol, y se renueva al guardar el servicio.

### gRPC (`grpc`)

Cliente gRPC hacia un servidor externo: se pega el `.proto` (los tipos `google/protobuf/*`, como Timestamp o Empty, ya vienen incluidos)
y la dirección `host:puerto`, con TLS opcional y metadata fija (por ejemplo un token). El `.proto` se valida al
guardar.

- `GET /api/v2/<servicio>` lista los métodos con sus tipos y si son streaming. La pantalla del servicio los muestra.
- `POST /api/v2/<servicio>/<paquete.Servicio>/<Método>` con el mensaje en JSON. Unario devuelve el mensaje de
  respuesta; streaming del servidor devuelve `{ "resource": [...] }` (corta en **Máximo de mensajes**); streaming
  del cliente o bidireccional recibe `{ "messages": [...] }`. `?timeout=` cambia el plazo en segundos.
- Los errores gRPC pasan a HTTP (NOT_FOUND 404, INVALID_ARGUMENT 400, UNAUTHENTICATED 401, PERMISSION_DENIED 403,
  UNAVAILABLE 503, DEADLINE_EXCEEDED 504...) con `error.status` igual al código gRPC.
- Scripts: `<servicio>.<paquete.Servicio>.<Método>.post.pre_process` y `.post_process`, por método.

### Servidor MCP (`mcp`)

Expone servicios de OpenFactory como herramientas para agentes de IA (Claude, Cursor, VS Code y cualquier cliente
del Model Context Protocol), por HTTP en `POST /api/v2/<servicio>` (Streamable HTTP sin estado, respuestas JSON).
Acepta las versiones `2026-07-28` (sin `initialize`, con `server/discover`) y `2025-11-25`, `2025-06-18` y
`2025-03-26`.

- Por cada servicio de base de datos elegido: `<s>_list_tables`, `<s>_describe_table` y `<s>_query`, y si se
  desmarca **Solo lectura** también `<s>_create_records`, `<s>_update_records` y `<s>_delete_records`. Los demás
  servicios dan una herramienta `<s>_request` con sus rutas sacadas del OpenAPI.
- Cada cliente ve solo las herramientas que su rol permite y las consultas devuelven como máximo **Máximo de
  registros** (100).
- La pantalla del servicio muestra la URL, la configuración lista para pegar en el cliente y la lista de
  herramientas que ve tu sesión. Ejemplo:

```json
{ "mcpServers": { "openfactory": { "type": "http", "url": "https://tu-servidor/api/v2/mcp",
  "headers": { "X-DreamFactory-API-Key": "<api key de una app con un rol>" } } } }
```

Conviene darle al agente una app con un rol propio y acotado, no la cuenta de administrador.

## Log de la aplicación

Como DreamFactory, OpenFactory escribe su log en `storage/logs/dreamfactory.log`, la carpeta que expone el servicio `logs`. Así se puede ver desde la API (`GET /api/v2/logs/dreamfactory.log`) o desde la pantalla Archivos de la admin.

- **Formato:** igual al de Laravel/Monolog: `[2026-12-10 09:00:00] local.ERROR: mensaje`. La fecha está en la zona horaria del servidor (`TZ`).
- **Qué se registra:**
  - Todo lo que el servidor escribe en consola: errores con su stack, avisos y la salida de los scripts.
  - Las respuestas 5xx, con verbo, ruta y mensaje.
  - El arranque.
  - Las tareas programadas: INFO si terminan bien y WARNING con la respuesta si fallan.
  - Con nivel `debug`, también cada petición a la API.
- **Variables:**
  - `APP_LOG`: `single` (por defecto), `daily` (`dreamfactory-AAAA-MM-DD.log`), o `syslog`/`errorlog`, que solo escriben en consola.
  - `APP_LOG_LEVEL`: por defecto `warning`, como DF.
  - `APP_LOG_MAX_FILES`: días que se guardan en modo `daily` (5).
  - `APP_LOG_PATH`: carpeta del log, si no es `storage/logs`.

## Base de datos de sistema

`DB_CONNECTION` acepta `sqlite`, `mysql`, `pgsql`, `sqlsrv` y `oracle`. Las migraciones usan el constructor de esquemas de knex, así que el mismo código crea las tablas en cualquier motor. `tools/gen_migration.py` regenera la migración y `packages/core/src/schema-meta.ts` a partir de una base DF de referencia.

En SQL Server hay que crear antes la base vacía. Ese motor no acepta varias llaves `CASCADE` o `SET NULL` hacia la misma tabla, así que las llaves foráneas de la base de sistema son `NO ACTION` y unos triggers (`of_<tabla>_delete`) aplican las mismas reglas de borrado que en los demás motores.

Si migras una instalación existente, usa la misma `APP_KEY` (y `JWT_SECRET` si lo tenías) para que los lookups cifrados y las sesiones sigan siendo válidas.

## Estructura

```
apps/
  server/        servidor HTTP (Fastify) y página /setup
  admin/         app de administración (React + Vite), servida en /admin/
  cli/           comandos de administración
packages/
  core/          pipeline, errores, sesión, JWT, permisos, modelos, migraciones
  system/        servicio system, user, api_docs y catálogo de tipos de servicio
  sqldb/         servicios de base de datos SQL (SQLite, MySQL, PostgreSQL, SQL Server, Oracle, Firebird, DB2, Informix, SQL Anywhere)
  script/        motores de script, scripts de eventos y servicios de script
  file/          servicios de archivos (local, S3, Azure, SFTP, FTP, WebDAV)
  email/         servicios de email y transportes
  cache/         servicios de caché
  remote/        servicios web HTTP (rws) y SOAP
  oauth/         servicios OAuth y login con proveedores externos
  nosql/         servicios NoSQL (MongoDB, GridFS, CouchDB, DynamoDB, Azure Table, DocumentDB, Cassandra, Couchbase)
  ldap/          login con LDAP y Active Directory
  ai/            servicio de IA (Claude, OpenAI, Gemini, Mistral, Ollama, API compatible con OpenAI)
  messaging/     Kafka, RabbitMQ, NATS, Redis Streams, SQS, SNS y webhooks entrantes
  apis/          GraphQL, gRPC y servidor MCP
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

### Pruebas de punta a punta (navegador)

`apps/e2e` tiene 33 pruebas de Playwright que levantan el servidor real con una base de sistema temporal y recorren la app de administración y el launchpad: login, las 14 pantallas sin errores de JavaScript ni de CSP, altas, ediciones y bajas, scripts TypeScript, Go y Rust, paquetes y launchpad.

```bash
pnpm --filter @openfactory/e2e exec playwright install chromium   # una vez
pnpm e2e                                                           # compila la app y corre las pruebas
CHROME_PATH=/usr/bin/google-chrome pnpm --filter @openfactory/e2e test   # con el Chrome del sistema
```

`.github/workflows/ci.yml` corre tipos, pruebas unitarias, `pnpm audit` y las e2e en cada push.

## Docker

La imagen `openfactory:full` trae todo: Node.js 22, la app de administración compilada y los motores de script PHP, Python, Go y Rust (los scripts Rust compilan sin internet: `serde_json` ya viene en la imagen). En Linux x86_64 también trae el driver de IBM DB2 e Informix (`ibm_db`); IBM no lo publica para ARM, así que en Mac con Apple Silicon se omite. No trae SAP SQL Anywhere (sus librerías cliente no se pueden redistribuir) ni sendmail: el correo local va por SMTP (`OF_MAIL_HOST`...).

```bash
docker compose up -d                                   # SQLite como base de sistema
docker compose --env-file docker/postgres.env up -d    # PostgreSQL
docker compose --env-file docker/mysql.env up -d       # MySQL 8.4
docker compose --env-file docker/mariadb.env up -d     # MariaDB 11
```

Abre http://localhost:8080. Para crear el primer administrador sin pasar por `/setup`, define `OF_ADMIN_EMAIL` y `OF_ADMIN_PASSWORD` al levantarlo (en la terminal o en el archivo de `--env-file`).

- Todo lo que cambia (bases SQLite, archivos, logs, caché y scripts compilados) queda en el volumen `/data`. Si no defines `OF_APP_KEY`, la clave se genera una vez en `/data/app_key`: respáldala junto con la base de datos.
- Con una base externa, el contenedor espera a que acepte conexiones antes de migrar (`OF_DB_WAIT_SECONDS`, 120 por defecto).
- Redis y modo cluster: agrega `redis` a `COMPOSE_PROFILES` y define `OF_CACHE_DRIVER=redis` y `OF_CLUSTER_WORKERS=auto`.
- Las variables del compose llevan el prefijo `OF_` (`OF_DB_*`, `OF_MAIL_*`, `OF_PORT`...) para no chocar con el `.env` de una instalación sin Docker.
- Cambia las contraseñas de ejemplo de `docker/*.env` antes de usarlo en producción.
- `--build-arg WITH_IBM_DB=false` construye sin el driver de IBM; `NODE_IMAGE`, `GO_IMAGE` y `RUST_IMAGE` cambian las imágenes base.

## Producción

```bash
pnpm install --frozen-lockfile
pnpm build                       # compila la app de administración (apps/admin/dist)
pnpm cli key:generate            # solo la primera vez; respalda APP_KEY
bin/openfactory install-service  # o pnpm start en primer plano
```

- Pon OpenFactory detrás de un proxy inverso con HTTPS y define `APP_URL` con la URL pública.
- La base de sistema puede ser SQLite (por defecto), MySQL, PostgreSQL, SQL Server u Oracle (`DB_CONNECTION` y `DB_*`).
- Los archivos de `/admin/assets` llevan caché de un año (nombres con hash) y se sirven ya comprimidos con Brotli o gzip. La carga inicial de la administración es de unos 330 KB comprimidos; Monaco y Swagger UI se descargan solo al abrir sus pantallas.
- Referencia en una máquina de desarrollo con SQLite y 20 clientes concurrentes: `system/role` unas 1.400 peticiones por segundo, `db/_table` con 100 filas unas 1.100, `system/environment` unas 750.
- Seguridad: ver [SECURITY.es.md](../SECURITY.es.md).

### Modo cluster (varios procesos)

Por defecto OpenFactory corre en un solo proceso, que usa un núcleo para la lógica de la API. Con `OF_CLUSTER_WORKERS` en `.env` arranca varios procesos que comparten el mismo puerto:

```bash
OF_CLUSTER_WORKERS=auto   # uno por núcleo; o un número, por ejemplo 4. Sin la variable, 0 o 1: un solo proceso
CACHE_DRIVER=redis        # recomendado en cluster (también sirven memcached o file)
```

- `bin/openfactory start|stop|restart|status`, `install-service` (systemd, launchd y WinSW) y `pnpm start` funcionan igual: el PID que ven es el del proceso principal, que arranca, vigila y detiene a los demás. Si un proceso se cae, lo reemplaza y lo anota en `startup.log`; si se caen más de 5 en un minuto, se detiene todo con error para que el servicio del sistema lo reinicie.
- La caché y la lista negra de JWT (sesiones cerradas) se comparten. Con `CACHE_DRIVER=array` (el valor por defecto) se guardan en la tabla `of_cache` de la base de sistema; con Redis es más rápido.
- Las tareas programadas y las suscripciones de mensajería corren en un solo proceso (el líder). Si se cae, el que lo reemplaza toma ese rol.
- Los cambios hechos en un proceso (servicios, scripts de eventos, esquemas de tablas, intentos fallidos de login) se avisan a los demás al instante.
- Con SQLite como base de sistema se activa el modo WAL para que varios procesos puedan leer mientras otro escribe. Para cargas altas conviene MySQL o PostgreSQL.
- Cada proceso tiene su propia memoria: un servicio `cache_local` con store `array` no se comparte (usa `file` o `redis`), y cada proceso guarda 2 hilos para scripts V8js (`DF_SCRIPT_V8_POOL`).
- Referencia en un contenedor de 4 núcleos con SQLite y 32 clientes concurrentes: `system/role` pasa de unas 1.200 a 3.000 peticiones por segundo con 4 procesos, y `db/_table` con 100 filas de 900 a 2.800.
