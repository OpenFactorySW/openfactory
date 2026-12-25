<p align="right"><a href="README.md">English</a> · <strong>Español</strong></p>

<p align="center">
  <img src="docs/logo.svg" alt="OpenFactory" width="120">
</p>

<h1 align="center">OpenFactory</h1>

<p align="center">
  <strong>Conecta sistemas modernos y antiguos con APIs REST seguras, sin escribir código de backend.</strong><br>
  Una reimplementación abierta de la API de DreamFactory 2.14, escrita desde cero en Node.js y TypeScript.
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/licencia-Apache--2.0-blue.svg" alt="Licencia Apache 2.0"></a>
  <img src="https://img.shields.io/badge/node-%3E%3D22.12-339933?logo=node.js&logoColor=white" alt="Node.js 22.12 o superior">
  <img src="https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white" alt="TypeScript">
  <a href="https://github.com/OpenFactorySW/openfactory/actions"><img src="https://github.com/OpenFactorySW/openfactory/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
</p>

<p align="center">
  <a href="#inicio-rápido">Inicio rápido</a> ·
  <a href="#conectores-incluidos">Conectores</a> ·
  <a href="#scripts-con-asistente-de-ia">Asistente de IA</a> ·
  <a href="#instalación">Instalación</a> ·
  <a href="#migrar-desde-dreamfactory">Migrar desde DreamFactory</a> ·
  <a href="#origen-y-licencias">Origen y licencias</a>
</p>

---

<!-- Captura de la app de administración -->
<p align="center"><img src="docs/capturas/admin-home.png" alt="App de administración de OpenFactory" width="860"></p>

## ¿Qué es OpenFactory?

OpenFactory es una plataforma de integración que instalas en tu propio servidor y que conecta sistemas modernos y antiguos mediante APIs REST seguras. Reúne bases de datos SQL y NoSQL, almacenamiento de archivos, servicios REST, SOAP y gRPC, mensajería, LDAP y Active Directory, email y modelos de IA: más de 60 tipos de servicio en total.

Úsala para exponer un backend existente como API, conectar un sistema antiguo con una aplicación nueva o mover datos entre sistemas. Los roles, las API keys, las sesiones JWT y la documentación OpenAPI ya vienen incluidos. Cuando necesites lógica propia, agrega scripts de eventos o tareas programadas.

Nace de **DreamFactory 2.14.x**: mantiene su API `/api/v2`, el esquema de su base de sistema, el formato de errores y las sesiones. Así, los clientes, las apps y los paquetes que ya funcionan con DreamFactory 2.14 funcionan con OpenFactory sin cambios. Por dentro es otro producto: **todo el servidor, los servicios y los conectores están escritos desde cero en TypeScript** sobre Node.js, sin PHP ni Laravel.

**Por qué existe:** DreamFactory 2.14 corre sobre versiones de PHP y Laravel que ya no reciben soporte, y varios de sus conectores (SQL Server, Oracle, DB2, LDAP/Active Directory, SOAP, entre otros) solo existen en su edición comercial. OpenFactory ofrece esa misma API con un stack actual y todos los conectores bajo Apache-2.0.

### Características

- 🔌 **API REST instantánea** para más de 60 tipos de servicio: SQL, NoSQL, archivos, email, caché, mensajería y servicios remotos.
- 🔐 **Seguridad de DreamFactory**: API keys por app, roles por servicio, verbo y filtro, JWT compatible, OAuth, LDAP y Active Directory.
- 📜 **Scripts de eventos** antes y después de cada llamada, en V8js, Node.js, TypeScript, PHP, Python, Go y Rust. **No necesitas dominar el lenguaje**: el asistente de IA escribe el script por ti a partir de una descripción, corrige el que no compila y explica el que ya existe ([ver más](#scripts-con-asistente-de-ia)).
- 📖 **OpenAPI 3 y Swagger UI** generados para cada servicio.
- 🧩 **APIs modernas**: GraphQL sobre tus tablas, cliente gRPC y servidor **MCP** para agentes de IA.
- 🤖 **Servicio de IA** (Claude, OpenAI, Gemini, Mistral, Ollama) para usar modelos desde tu API y tus scripts.
- 📨 **Mensajería y eventos**: Kafka, RabbitMQ, NATS, Redis Streams, SQS, SNS y webhooks entrantes con firma.
- ⏱️ **Tareas programadas** con cron y zona horaria, sin depender del cron del sistema.
- 📦 **Paquetes** compatibles con DreamFactory en ambos sentidos (`.dfpkg`, cifrados, conservando ids).
- 🖥️ **App de administración nueva** (React) en 7 idiomas y **launchpad** para usuarios finales.
- ⚡ **Rendimiento**: modo cluster opcional, bcrypt nativo y pool de hilos para scripts.

## Inicio rápido

Requisitos: **Node.js 22.12 o superior** y **pnpm 10**.

```bash
git clone https://github.com/OpenFactorySW/openfactory.git
cd openfactory
pnpm install
pnpm build                                   # compila la app de administración
cp .env.example .env
bin/openfactory setup --email admin@ejemplo.com --password 'UnaClave123'
bin/openfactory start
```

Abre **http://localhost:8080** y entra con el administrador que creaste. En Windows usa `bin\openfactory.cmd`.

¿Prefieres Docker? Con `docker compose up -d` tienes todo funcionando, incluidos los siete motores de script ([ver Docker](#docker)).

Pruébalo desde la API:

```bash
curl -X POST http://localhost:8080/api/v2/system/admin/session \
  -H 'Content-Type: application/json' \
  -d '{"email":"admin@ejemplo.com","password":"UnaClave123"}'
```

## Conectores incluidos

Todos vienen con `pnpm install`, salvo los marcados con ⚙️, que necesitan un driver o programa extra ([ver abajo](#componentes-opcionales)). Con la [imagen de Docker](#docker) también vienen incluidos, salvo SAP SQL Anywhere y sendmail.

| Grupo | Conectores |
|---|---|
| **SQL** | SQLite, MySQL / MariaDB, PostgreSQL, SQL Server, Oracle (sin Instant Client), Firebird, MemSQL / SingleStore, IBM DB2 ⚙️, IBM Informix ⚙️, SAP SQL Anywhere ⚙️ |
| **NoSQL** | MongoDB, CouchDB, AWS DynamoDB, Azure Table Storage, Azure Cosmos DB (DocumentDB), Cassandra, Couchbase |
| **Archivos** | Local, AWS S3, Azure Blob, SFTP, FTP, WebDAV, MongoDB GridFS |
| **Email** | Local (sendmail ⚙️ o SMTP), SMTP, Mailgun, Mandrill, SparkPost, AWS SES |
| **Caché** | Local, Redis, Memcached |
| **Servicios remotos** | HTTP / REST, SOAP (WSDL, WS-Security) |
| **Autenticación** | OAuth (GitHub, Google, Facebook, LinkedIn, Microsoft, Bitbucket, X/Twitter), LDAP, Active Directory |
| **Mensajería** | Apache Kafka, RabbitMQ, NATS (con JetStream), Redis Streams, Amazon SQS, Amazon SNS, webhooks entrantes (HMAC, GitHub, Stripe, Slack) |
| **APIs** | GraphQL, gRPC, servidor MCP |
| **IA** | Anthropic Claude, OpenAI, Google Gemini, Mistral, Ollama y APIs compatibles con OpenAI |
| **Scripts** | V8js, Node.js, TypeScript, PHP ⚙️, Python ⚙️, Go ⚙️, Rust ⚙️ |

OpenFactory incluye los **clientes** de cada servicio. Los servidores (la base de datos, Redis, el broker, el directorio LDAP) los pones tú.

**Aún no disponibles** (responden `501 Not Implemented`): AWS Redshift, OpenStack Object Storage, Rackspace Cloud Files, servicios de control de versiones (GitHub, GitLab, Bitbucket) y scripts guardados en Git. Tampoco hay SAML ni límites de uso (`system/limit`). Consulta el [roadmap](#roadmap).

## Scripts con asistente de IA

Con los scripts de eventos agregas lógica propia a cualquier API: validar datos antes de guardar, completar campos, llamar a otro servicio o transformar la respuesta. **No necesitas saber el lenguaje del script.** El editor de la pantalla **Scripts** y el de los servicios tipo script traen un **Asistente de IA** que trabaja por ti:

- ✍️ **Generar.** Describe en tu idioma lo que quieres ("rechaza los pedidos sin cliente y avisa por Kafka") y el asistente escribe el script en el lenguaje que elegiste.
- 🛠️ **Corregir error.** Si el script falla o no compila (incluidos los errores de compilación de Go y Rust), el asistente lee el error y propone la corrección.
- 💡 **Explicar.** Pídele que te explique, paso a paso, un script que heredaste o que escribió otra persona.

El asistente conoce el contexto de tu instancia, así que el código que propone funciona a la primera más seguido:

- La API del lenguaje elegido y los objetos `event` y `platform`.
- El evento exacto (servicio, verbo y etapa).
- En eventos de tablas, la estructura de la tabla y sus relaciones (y, si lo pides, todo el esquema de la base).
- Los servicios que el script puede llamar y sus rutas.

**Tú decides qué se aplica.** La propuesta se muestra como diferencias contra tu código actual: puedes editarla, aceptarla o descartarla, y nada se guarda hasta que tú lo guardas. El asistente nunca recibe las credenciales ni la configuración de tus servicios, y solo pueden usarlo los administradores con permiso para editar scripts.

Funciona con cualquier servicio de IA que configures: Claude, OpenAI, Gemini, Mistral, una API compatible con OpenAI o un modelo local con **Ollama**, si no quieres que el código salga de tu red. Puedes crearlo desde el mismo panel, sin ir a **Servicios**.

<!-- Captura del asistente de IA en la pantalla Scripts -->
<p align="center"><img src="docs/capturas/asistente-ia-scripts.png" alt="Asistente de IA en el editor de scripts" width="860"></p>

## Instalación

### Desde el código fuente

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm cli key:generate              # genera APP_KEY en .env (respáldala)
bin/openfactory setup --email ... --password ...
bin/openfactory install-service    # systemd (Linux), launchd (macOS) o WinSW (Windows)
```

`bin/openfactory start | stop | restart | status | logs` controla el servidor. Cada arranque y cada fallo quedan en `storage/logs/startup.log`.

Si tu sistema no tiene un binario precompilado de `better-sqlite3`, `pnpm install` lo compila y necesita `python3`, `make` y `g++`.

### Docker

La imagen `openfactory:full` trae todo listo: Node.js 22, la app de administración compilada y **los siete motores de script** (V8js, Node.js, TypeScript, PHP, Python, Go y Rust). No hay que instalar nada más.

```bash
git clone https://github.com/OpenFactorySW/openfactory.git && cd openfactory
docker compose up -d                                   # SQLite como base de sistema
```

Abre **http://localhost:8080**. Para crear el primer administrador sin pasar por la página `/setup`:

```bash
OF_ADMIN_EMAIL=admin@ejemplo.com OF_ADMIN_PASSWORD='UnaClave123' docker compose up -d
```

**Elige la base de sistema** con un archivo de variables; el compose levanta también la base:

| Base de sistema | Comando |
|---|---|
| SQLite (por defecto) | `docker compose up -d` |
| PostgreSQL 17 | `docker compose --env-file docker/postgres.env up -d` |
| MySQL 8.4 | `docker compose --env-file docker/mysql.env up -d` |
| MariaDB 11 | `docker compose --env-file docker/mariadb.env up -d` |

Si ya tienes una base de datos propia, define `OF_DB_CONNECTION`, `OF_DB_HOST`, `OF_DB_PORT`, `OF_DB_DATABASE`, `OF_DB_USERNAME` y `OF_DB_PASSWORD` en lugar de usar esos archivos.

- **Datos persistentes.** Las bases SQLite, los archivos, los logs, la caché y los scripts compilados quedan en el volumen `/data`. Si no defines `OF_APP_KEY`, la clave se genera una vez en `/data/app_key`: respáldala junto con la base de datos.
- **Arranque ordenado.** Con una base externa, OpenFactory espera a que acepte conexiones antes de migrar.
- **Redis y varios procesos.** Agrega `redis` a `COMPOSE_PROFILES` y define `OF_CACHE_DRIVER=redis` y `OF_CLUSTER_WORKERS=auto`.
- **Scripts sin internet.** Los scripts en Rust compilan sin conexión, porque la imagen ya trae la librería `serde_json`.
- **IBM DB2 e Informix.** El driver viene incluido en Linux x86_64. IBM no lo publica para ARM, así que en Mac con Apple Silicon se omite.
- **Correo.** La imagen no trae sendmail: el correo local sale por SMTP (`OF_MAIL_HOST`, `OF_MAIL_PORT`, `OF_MAIL_USERNAME`...).
- **Idioma.** La página inicial y la app de administración arrancan en inglés. Define `OF_DEFAULT_LOCALE` (`es`, `pt-BR`, `fr`, `de`, `zh-CN` o `ja`) para arrancar en otro idioma.
- **Contraseñas.** Cambia las contraseñas de ejemplo de `docker/*.env` antes de usarlo en producción.

La imagen no incluye SAP SQL Anywhere, porque sus librerías cliente no se pueden redistribuir.

#### Uso diario

| Para | Comando |
|---|---|
| Actualizar a la última versión | `git pull && docker compose up -d --build` |
| Detenerlo y volver a arrancarlo | `docker compose stop` y `docker compose start` |
| Quitar los contenedores y conservar los datos | `docker compose down` |
| Usar otro puerto, si el 8080 está ocupado | `OF_PORT=9090 docker compose up -d` |
| Seguir los logs | `docker compose logs -f openfactory` |

- **Actualizar conserva tus datos.** Quedan en los volúmenes de Docker, y las tablas nuevas se crean al arrancar. Aun así, haz antes una copia de seguridad.
- **`docker compose down -v` borra todo**, incluidas las bases de datos y la `APP_KEY` generada. Sin esa clave, una copia de la base de sistema no puede descifrar las credenciales guardadas.
- **Si elegiste otra base de sistema, usa el mismo `--env-file` en todos los comandos**, por ejemplo `docker compose --env-file docker/postgres.env up -d --build`. Sin él, OpenFactory arranca con SQLite y no verás tus datos, y `down` deja corriendo el contenedor de la base.
- **Para dejar fijo el puerto**, guarda `OF_PORT=9090` en un archivo `.env` en la carpeta del proyecto. Si usas `--env-file`, Docker no lee ese `.env`, así que define `OF_PORT` en el comando.

### Componentes opcionales

| Para usar | Instala |
|---|---|
| Scripts PHP | `php` (CLI) en el PATH, o `DF_PHP_PATH` |
| Scripts Python | `python3`, o `DF_PYTHON_PATH` |
| Scripts Go | Go 1.21 o superior, o `DF_GO_PATH` |
| Scripts Rust | Rust y `cargo`, o `DF_CARGO_PATH` (la primera compilación descarga `serde_json` de crates.io) |
| IBM DB2 e Informix | `pnpm --filter @openfactory/sqldb add ibm_db` |
| SAP SQL Anywhere | `pnpm --filter @openfactory/sqldb add sqlanywhere` y las librerías cliente de SAP |
| Email con sendmail | un `sendmail` en el equipo, o usa `MAIL_DRIVER=smtp` |

La pantalla **Scripts** de la administración muestra qué intérpretes encontró y su versión.

### Producción

- Pon OpenFactory detrás de un proxy inverso con HTTPS (nginx, Caddy, Traefik) y define `APP_URL`.
- La base de sistema puede ser **SQLite** (por defecto), **MySQL/MariaDB**, **PostgreSQL**, **SQL Server** u **Oracle** (`DB_CONNECTION`).
- Para usar todos los núcleos: `OF_CLUSTER_WORKERS=auto` y, de preferencia, `CACHE_DRIVER=redis`.
- Respalda `APP_KEY`: firma las sesiones y cifra las credenciales guardadas.

Todas las variables están documentadas en [`.env.example`](.env.example). Consulta también [SECURITY.es.md](SECURITY.es.md) y la [guía técnica](docs/guia-tecnica.md), con el detalle de cada módulo.

## Migrar desde DreamFactory

OpenFactory usa las mismas tablas de sistema que DreamFactory 2.14.2, así que puedes apuntarlo a la base de sistema existente. Haz antes una copia de seguridad:

1. Copia `APP_KEY` (y `JWT_SECRET`, si lo usabas) del `.env` de DreamFactory. Sin la misma clave no se pueden leer las credenciales cifradas.
2. Configura `DB_CONNECTION` y `DB_*` con la base de sistema de DreamFactory.
3. Corre `pnpm cli migrate`: solo agrega las tablas que faltan (tareas programadas y caché compartida) y no toca tus datos. Si la base es de una versión anterior de DreamFactory, se detiene sin cambiar nada y dice qué columnas faltan.
4. Arranca OpenFactory. Los servicios, roles, apps, usuarios y scripts siguen ahí. Si habías borrado algún servicio inicial (como `logs` o `db`), se vuelve a crear al arrancar.

También puedes exportar un paquete desde DreamFactory e importarlo en OpenFactory (o al revés).

**Compatibilidad verificada:** cada fase se compara respuesta por respuesta contra una instancia real de DreamFactory 2.14.2 con un conjunto de pruebas de contrato. Las pocas diferencias que quedan son errores de DreamFactory sobre PHP 8 o mejoras intencionales, y están documentadas en [docs/diferencias.md](docs/diferencias.md).

## Arquitectura

```
apps/
  server/    servidor HTTP (Fastify)
  admin/     app de administración (React 19 + Vite + Ant Design)
  cli/       comandos de administración
packages/
  core/      pipeline, sesión, JWT, permisos, migraciones
  system/    servicios system, user y api_docs
  sqldb/  nosql/  file/  email/  cache/  remote/
  oauth/  ldap/  script/  messaging/  apis/  ai/  package/
  contract-tests/   comparación contra DreamFactory
```

## Desarrollo

```bash
pnpm dev          # servidor con recarga
pnpm typecheck
pnpm test         # pruebas unitarias (Vitest)
pnpm e2e          # pruebas en el navegador (Playwright)
pnpm contract --a http://dreamfactory:8080 --b http://localhost:3000   # pruebas de contrato
```

Las contribuciones son bienvenidas. Abre un issue antes de un cambio grande y revisa [CONTRIBUTING.es.md](CONTRIBUTING.es.md).

## Roadmap

- [x] Imagen de Docker con todos los motores de script y SQLite, PostgreSQL, MySQL o MariaDB como base de sistema
- [ ] Publicar la imagen en un registro (GitHub Container Registry) para Intel y ARM
- [ ] Paquete descargable con dependencias incluidas
- [ ] Scripts guardados en Git (GitHub, GitLab, Bitbucket)
- [ ] SAML
- [ ] AWS Redshift, OpenStack y Rackspace
- [ ] Relaciones virtuales

## Origen y licencias

OpenFactory es un proyecto independiente. **No está afiliado, patrocinado ni respaldado por DreamFactory Software, Inc.** "DreamFactory" es una marca de su titular y se usa aquí solo para describir la compatibilidad.

- **Escrito desde cero.** El servidor, el motor de permisos, las sesiones, los scripts y todos los conectores son código nuevo en TypeScript. OpenFactory **no contiene código** de los paquetes propietarios de DreamFactory.
- **Conectores comerciales de DreamFactory, reescritos desde cero.** SQL Server, Oracle, IBM DB2, Informix, SAP SQL Anywhere, MemSQL, SOAP, LDAP y Active Directory se implementaron a partir del comportamiento documentado de la API y de pruebas de caja negra, sin usar su código.
- **Conectores Apache-2.0 de DreamFactory.** Caché, HTTP, OAuth, MongoDB, CouchDB, AWS, Azure, Cassandra y Couchbase siguen el comportamiento de los paquetes `df-*` abiertos, reescritos en TypeScript. La lectura del catálogo de Firebird se tomó de `df-firebird`.
- **Componente de DreamFactory incluido tal cual (Apache-2.0)**, por compatibilidad: el gestor de archivos `df-filemanager-app`. La app de administración anterior (`df-admin-app`) y `df-api-docs-ui` no vienen en el repositorio. Si copias sus compilados en `apps/server/public/dreamfactory/dist` y `apps/server/public/df-api-docs-ui/dist`, el servidor también los publica.
- **Agregados de OpenFactory**, sin equivalente en DreamFactory 2.14: la app de administración nueva, scripts en TypeScript, Go y Rust, mensajería, GraphQL, gRPC, MCP, el servicio de IA, el modo cluster y las tareas programadas con cron.

El detalle de atribuciones está en [NOTICE](NOTICE).

## Licencia

[Apache License 2.0](LICENSE) © 2026 Luis Ibarra Consiglieri y colaboradores de OpenFactory.
