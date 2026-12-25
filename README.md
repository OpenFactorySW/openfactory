<p align="right"><strong>English</strong> · <a href="README.es.md">Español</a></p>

<p align="center">
  <img src="docs/logo.svg" alt="OpenFactory" width="120">
</p>

<h1 align="center">OpenFactory</h1>

<p align="center">
  <strong>Connect modern and legacy systems through secure REST APIs, without writing backend code.</strong><br>
  An open reimplementation of the DreamFactory 2.14 API, written from scratch in Node.js and TypeScript.
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue.svg" alt="Apache 2.0 license"></a>
  <img src="https://img.shields.io/badge/node-%3E%3D22.12-339933?logo=node.js&logoColor=white" alt="Node.js 22.12 or later">
  <img src="https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white" alt="TypeScript">
  <a href="https://github.com/OpenFactorySW/openfactory/actions"><img src="https://github.com/OpenFactorySW/openfactory/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#included-connectors">Connectors</a> ·
  <a href="#scripts-with-an-ai-assistant">AI assistant</a> ·
  <a href="#installation">Installation</a> ·
  <a href="#migrating-from-dreamfactory">Migrating from DreamFactory</a> ·
  <a href="#origin-and-licenses">Origin and licenses</a>
</p>

---

<!-- Screenshot of the admin app -->
<p align="center"><img src="docs/screenshots/admin-home.png" alt="OpenFactory admin app" width="860"></p>

## What is OpenFactory?

OpenFactory is a self-hosted integration platform that connects modern and legacy systems through secure REST APIs. It brings together SQL and NoSQL databases, file storage, REST, SOAP and gRPC services, message brokers, LDAP and Active Directory, email and AI models: more than 60 service types in all.

Use it to expose an existing backend as an API, link an old system to a new application, or move data between systems. Roles, API keys, JWT sessions and OpenAPI docs are built in. When you need custom logic, add event scripts or scheduled tasks.

It grew out of **DreamFactory 2.14.x**: it keeps the same `/api/v2` API, system database schema, error format and sessions. Clients, apps and packages that already work with DreamFactory 2.14 work with OpenFactory unchanged. Inside, it is a different product: **the entire server, the services and the connectors are written from scratch in TypeScript** on Node.js, with no PHP or Laravel.

**Why it exists:** DreamFactory 2.14 runs on versions of PHP and Laravel that are no longer supported, and several of its connectors (SQL Server, Oracle, DB2, LDAP/Active Directory and SOAP, among others) are only available in its commercial edition. OpenFactory offers that same API on a current stack, with every connector under Apache-2.0.

### Features

- 🔌 **Instant REST API** for more than 60 service types: SQL, NoSQL, files, email, cache, messaging and remote services.
- 🔐 **DreamFactory's security model**: API keys per app, roles by service, verb and filter, compatible JWTs, OAuth, LDAP and Active Directory.
- 📜 **Event scripts** before and after every call, in V8js, Node.js, TypeScript, PHP, Python, Go and Rust. **You don't need to master the language**: the AI assistant writes the script from a description, fixes one that doesn't compile and explains one that already exists ([learn more](#scripts-with-an-ai-assistant)).
- 📖 **OpenAPI 3 and Swagger UI** generated for every service.
- 🧩 **Modern APIs**: GraphQL over your tables, a gRPC client and an **MCP** server for AI agents.
- 🤖 **AI service** (Claude, OpenAI, Gemini, Mistral, Ollama) to use models from your API and your scripts.
- 📨 **Messaging and events**: Kafka, RabbitMQ, NATS, Redis Streams, SQS, SNS and signed incoming webhooks.
- ⏱️ **Scheduled tasks** with cron expressions and time zones, independent of the system's cron.
- 📦 **Packages** compatible with DreamFactory in both directions (`.dfpkg`, encrypted, preserving ids).
- 🖥️ **New admin app** (React) in 7 languages and a **launchpad** for end users.
- ⚡ **Performance**: optional cluster mode, native bcrypt and a thread pool for scripts.

## Quick start

Requirements: **Node.js 22.12 or later** and **pnpm 10**.

```bash
git clone https://github.com/OpenFactorySW/openfactory.git
cd openfactory
pnpm install
pnpm build                                   # builds the admin app
cp .env.example .env
bin/openfactory setup --email admin@example.com --password 'YourPassword123'
bin/openfactory start
```

Open **http://localhost:8080** and sign in with the administrator you created. On Windows, use `bin\openfactory.cmd`.

Prefer Docker? `docker compose up -d` gets everything running, including all seven script engines ([see Docker](#docker)).

Try it from the API:

```bash
curl -X POST http://localhost:8080/api/v2/system/admin/session \
  -H 'Content-Type: application/json' \
  -d '{"email":"admin@example.com","password":"YourPassword123"}'
```

## Included connectors

All of them come with `pnpm install`, except those marked ⚙️, which need an extra driver or program ([see below](#optional-components)). The [Docker image](#docker) includes those too, except SAP SQL Anywhere and sendmail.

| Group | Connectors |
|---|---|
| **SQL** | SQLite, MySQL / MariaDB, PostgreSQL, SQL Server, Oracle (no Instant Client), Firebird, MemSQL / SingleStore, IBM DB2 ⚙️, IBM Informix ⚙️, SAP SQL Anywhere ⚙️ |
| **NoSQL** | MongoDB, CouchDB, AWS DynamoDB, Azure Table Storage, Azure Cosmos DB (DocumentDB), Cassandra, Couchbase |
| **Files** | Local, AWS S3, Azure Blob, SFTP, FTP, WebDAV, MongoDB GridFS |
| **Email** | Local (sendmail ⚙️ or SMTP), SMTP, Mailgun, Mandrill, SparkPost, AWS SES |
| **Cache** | Local, Redis, Memcached |
| **Remote services** | HTTP / REST, SOAP (WSDL, WS-Security) |
| **Authentication** | OAuth (GitHub, Google, Facebook, LinkedIn, Microsoft, Bitbucket, X/Twitter), LDAP, Active Directory |
| **Messaging** | Apache Kafka, RabbitMQ, NATS (with JetStream), Redis Streams, Amazon SQS, Amazon SNS, incoming webhooks (HMAC, GitHub, Stripe, Slack) |
| **APIs** | GraphQL, gRPC, MCP server |
| **AI** | Anthropic Claude, OpenAI, Google Gemini, Mistral, Ollama and OpenAI-compatible APIs |
| **Scripts** | V8js, Node.js, TypeScript, PHP ⚙️, Python ⚙️, Go ⚙️, Rust ⚙️ |

OpenFactory includes the **clients** for each service. You provide the servers (the database, Redis, the broker, the LDAP directory).

**Not available yet** (they respond `501 Not Implemented`): AWS Redshift, OpenStack Object Storage, Rackspace Cloud Files, version control services (GitHub, GitLab, Bitbucket) and scripts stored in Git. SAML and usage limits (`system/limit`) are not available either. See the [roadmap](#roadmap).

## Scripts with an AI assistant

Event scripts let you add your own logic to any API: validate data before saving it, fill in fields, call another service or transform the response. **You don't need to know the script's language.** The editor on the **Scripts** screen, and the one in script-type services, include an **AI assistant** that does the work for you:

- ✍️ **Generate.** Describe what you want in your own language ("reject orders without a customer and send a notification through Kafka") and the assistant writes the script in the programming language you chose.
- 🛠️ **Fix error.** If the script fails or doesn't compile (including Go and Rust compiler errors), the assistant reads the error and proposes a fix.
- 💡 **Explain.** Ask for a step-by-step explanation of a script you inherited or that someone else wrote.

The assistant knows the context of your instance, so the code it proposes works the first time more often:

- The API of the chosen language and the `event` and `platform` objects.
- The exact event (service, verb and stage).
- For table events, the table's structure and relationships (and, if you ask for it, the whole database schema).
- The services the script can call, and their paths.

**You decide what gets applied.** The proposal is shown as a diff against your current code: you can edit it, accept it or discard it, and nothing is saved until you save it. The assistant never receives your services' credentials or configuration, and only administrators with permission to edit scripts can use it.

It works with any AI service you configure: Claude, OpenAI, Gemini, Mistral, an OpenAI-compatible API, or a local model with **Ollama** if you don't want your code to leave your network. You can create the service from the same panel, without going to **Services**.

<!-- Screenshot of the AI assistant in the script editor -->
<p align="center"><img src="docs/screenshots/ai-script-assistant.png" alt="AI assistant in the script editor" width="860"></p>

## Installation

### From source

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm cli key:generate              # generates APP_KEY in .env (back it up)
bin/openfactory setup --email ... --password ...
bin/openfactory install-service    # systemd (Linux), launchd (macOS) or WinSW (Windows)
```

`bin/openfactory start | stop | restart | status | logs` controls the server. Every start and every failure is recorded in `storage/logs/startup.log`.

If there is no prebuilt `better-sqlite3` binary for your system, `pnpm install` compiles it and needs `python3`, `make` and `g++`.

### Docker

The `openfactory:full` image has everything ready: Node.js 22, the built admin app and **all seven script engines** (V8js, Node.js, TypeScript, PHP, Python, Go and Rust). There is nothing else to install.

```bash
git clone https://github.com/OpenFactorySW/openfactory.git && cd openfactory
docker compose up -d                                   # SQLite as the system database
```

Open **http://localhost:8080**. To create the first administrator without going through the `/setup` page:

```bash
OF_ADMIN_EMAIL=admin@example.com OF_ADMIN_PASSWORD='YourPassword123' docker compose up -d
```

**Choose the system database** with an environment file; compose starts the database as well:

| System database | Command |
|---|---|
| SQLite (default) | `docker compose up -d` |
| PostgreSQL 17 | `docker compose --env-file docker/postgres.env up -d` |
| MySQL 8.4 | `docker compose --env-file docker/mysql.env up -d` |
| MariaDB 11 | `docker compose --env-file docker/mariadb.env up -d` |

If you already have your own database, set `OF_DB_CONNECTION`, `OF_DB_HOST`, `OF_DB_PORT`, `OF_DB_DATABASE`, `OF_DB_USERNAME` and `OF_DB_PASSWORD` instead of using those files.

- **Persistent data.** SQLite databases, files, logs, cache and compiled scripts are kept in the `/data` volume. If you don't set `OF_APP_KEY`, the key is generated once in `/data/app_key`: back it up together with the database.
- **Ordered startup.** With an external database, OpenFactory waits until it accepts connections before migrating.
- **Redis and multiple processes.** Add `redis` to `COMPOSE_PROFILES` and set `OF_CACHE_DRIVER=redis` and `OF_CLUSTER_WORKERS=auto`.
- **Scripts without internet access.** Rust scripts compile offline, because the image already includes the `serde_json` library.
- **IBM DB2 and Informix.** The driver is included on Linux x86_64. IBM doesn't publish it for ARM, so it is skipped on Macs with Apple Silicon.
- **Email.** The image doesn't include sendmail: local email goes out through SMTP (`OF_MAIL_HOST`, `OF_MAIL_PORT`, `OF_MAIL_USERNAME`...).
- **Language.** The first-run page and the admin app start in English. Set `OF_DEFAULT_LOCALE` (`es`, `pt-BR`, `fr`, `de`, `zh-CN` or `ja`) to start in another language.
- **Passwords.** Change the sample passwords in `docker/*.env` before using it in production.

The image doesn't include SAP SQL Anywhere, because its client libraries can't be redistributed.

#### Everyday use

| To | Command |
|---|---|
| Update to the latest version | `git pull && docker compose up -d --build` |
| Stop it and start it again | `docker compose stop` and `docker compose start` |
| Remove the containers and keep the data | `docker compose down` |
| Use another port, if 8080 is taken | `OF_PORT=9090 docker compose up -d` |
| Follow the logs | `docker compose logs -f openfactory` |

- **Updating keeps your data.** It stays in the Docker volumes, and new tables are created at startup. Make a backup first anyway.
- **`docker compose down -v` deletes everything**, including the databases and the generated `APP_KEY`. Without that key, a backup of the system database can't decrypt the stored credentials.
- **If you chose another system database, pass the same `--env-file` in every command**, for example `docker compose --env-file docker/postgres.env up -d --build`. Without it, OpenFactory starts with SQLite and you won't see your data, and `down` leaves the database container running.
- **To keep the port**, save `OF_PORT=9090` in a `.env` file in the project folder. If you use `--env-file`, Docker doesn't read that `.env` file, so set `OF_PORT` in the command.

### Optional components

| To use | Install |
|---|---|
| PHP scripts | `php` (CLI) in the PATH, or `DF_PHP_PATH` |
| Python scripts | `python3`, or `DF_PYTHON_PATH` |
| Go scripts | Go 1.21 or later, or `DF_GO_PATH` |
| Rust scripts | Rust and `cargo`, or `DF_CARGO_PATH` (the first compilation downloads `serde_json` from crates.io) |
| IBM DB2 and Informix | `pnpm --filter @openfactory/sqldb add ibm_db` |
| SAP SQL Anywhere | `pnpm --filter @openfactory/sqldb add sqlanywhere` and SAP's client libraries |
| Email with sendmail | a `sendmail` on the machine, or use `MAIL_DRIVER=smtp` |

The **Scripts** screen in the admin app shows which interpreters it found and their versions.

### Production

- Put OpenFactory behind a reverse proxy with HTTPS (nginx, Caddy, Traefik) and set `APP_URL`.
- The system database can be **SQLite** (default), **MySQL/MariaDB**, **PostgreSQL**, **SQL Server** or **Oracle** (`DB_CONNECTION`).
- To use every core: `OF_CLUSTER_WORKERS=auto` and, preferably, `CACHE_DRIVER=redis`.
- Back up `APP_KEY`: it signs sessions and encrypts stored credentials.

All variables are documented in [`.env.example`](.env.example). See also [SECURITY.md](SECURITY.md) and the [technical guide](docs/guia-tecnica.md), which covers each module in detail (the comments in `.env.example` and the guide are currently in Spanish).

## Migrating from DreamFactory

OpenFactory uses the same system tables as DreamFactory 2.14.2, so you can point it at your existing system database. Make a backup first:

1. Copy `APP_KEY` (and `JWT_SECRET`, if you used it) from DreamFactory's `.env`. Encrypted credentials can't be read without the same key.
2. Set `DB_CONNECTION` and `DB_*` to DreamFactory's system database.
3. Run `pnpm cli migrate`: it only adds the missing tables (scheduled tasks and shared cache) and doesn't touch your data. If the database belongs to an earlier version of DreamFactory, it stops without changing anything and tells you which columns are missing.
4. Start OpenFactory. Your services, roles, apps, users and scripts are still there. If you had deleted any of the initial services (such as `logs` or `db`), it is created again at startup.

You can also export a package from DreamFactory and import it into OpenFactory (or the other way around).

**Verified compatibility:** each phase is compared response by response against a real DreamFactory 2.14.2 instance with a contract test suite. The few remaining differences are DreamFactory bugs on PHP 8 or intentional improvements, and they are documented in [docs/diferencias.md](docs/diferencias.md) (in Spanish).

## Architecture

```
apps/
  server/    HTTP server (Fastify)
  admin/     admin app (React 19 + Vite + Ant Design)
  cli/       administration commands
packages/
  core/      pipeline, session, JWT, permissions, migrations
  system/    system, user and api_docs services
  sqldb/  nosql/  file/  email/  cache/  remote/
  oauth/  ldap/  script/  messaging/  apis/  ai/  package/
  contract-tests/   comparison against DreamFactory
```

## Development

```bash
pnpm dev          # server with reload
pnpm typecheck
pnpm test         # unit tests (Vitest)
pnpm e2e          # browser tests (Playwright)
pnpm contract --a http://dreamfactory:8080 --b http://localhost:3000   # contract tests
```

Contributions are welcome. Open an issue before making a large change and read [CONTRIBUTING.md](CONTRIBUTING.md).

## Roadmap

- [x] Docker image with every script engine and SQLite, PostgreSQL, MySQL or MariaDB as the system database
- [ ] Publish the image to a registry (GitHub Container Registry) for Intel and ARM
- [ ] Downloadable package with bundled dependencies
- [ ] Scripts stored in Git (GitHub, GitLab, Bitbucket)
- [ ] SAML
- [ ] AWS Redshift, OpenStack and Rackspace
- [ ] Virtual relationships

## Origin and licenses

OpenFactory is an independent project. **It is not affiliated with, sponsored by or endorsed by DreamFactory Software, Inc.** "DreamFactory" is a trademark of its owner and is used here only to describe compatibility.

- **Written from scratch.** The server, the permission engine, sessions, scripting and all the connectors are new TypeScript code. OpenFactory **contains no code** from DreamFactory's proprietary packages.
- **DreamFactory's commercial connectors, rewritten from scratch.** SQL Server, Oracle, IBM DB2, Informix, SAP SQL Anywhere, MemSQL, SOAP, LDAP and Active Directory were implemented from the documented behavior of the API and black-box testing, without using their code.
- **DreamFactory's Apache-2.0 connectors.** Cache, HTTP, OAuth, MongoDB, CouchDB, AWS, Azure, Cassandra and Couchbase follow the behavior of the open `df-*` packages, rewritten in TypeScript. The code that reads the Firebird catalog was taken from `df-firebird`.
- **DreamFactory component included as is (Apache-2.0)**, for compatibility: the `df-filemanager-app` file manager. The previous admin app (`df-admin-app`) and `df-api-docs-ui` are not in the repository. If you copy their builds to `apps/server/public/dreamfactory/dist` and `apps/server/public/df-api-docs-ui/dist`, the server publishes them too.
- **OpenFactory additions**, with no equivalent in DreamFactory 2.14: the new admin app, scripts in TypeScript, Go and Rust, messaging, GraphQL, gRPC, MCP, the AI service, cluster mode and scheduled tasks with cron.

Full attribution details are in [NOTICE](NOTICE).

## License

[Apache License 2.0](LICENSE) © 2026 Luis Ibarra Consiglieri and OpenFactory contributors.
