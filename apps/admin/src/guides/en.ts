import type { GuideTexts } from './index';

/** English guides. See guides/index.ts for the format. */
const en: GuideTexts = {
  families: {
    sql: `Publishes a {label} database as a REST API: tables, views, stored procedures and functions, with filters, relationships, batches and role-based access control.

### Run it locally
If you don't have a server at hand, start one with Docker:
@@docker

### Configure it
1. In **Information**, enter a short **Name** (it becomes the path \`/api/v2/{name}\`).
2. In **Settings**, fill in the connection details. With the container above:
@@config
3. Save. OpenFactory tests the connection and reads the schema; if something fails, the message says what.
4. Grant access in **Roles** (service \`{name}\`, component \`_table/*\` or \`*\`) and create an **App** with that role to get an API key.

### Use it
@@usage
From a script (for example \`{name}._table.{table}.post.pre_process\`) you can change the data before it is saved:
@@script
Tables, fields and relationships are shown and edited in **Schema**, and every endpoint is listed in **API Docs**.`,

    nosql: `Publishes {label} with the same table API as the SQL databases: \`_table\` to read and write documents and \`_schema\` to list or create collections, with filters, \`fields\`, \`limit\`/\`offset\`, batches and role-based access control.

### Run it locally
@@docker

### Configure it
1. In **Information**, enter a **Name** (the path will be \`/api/v2/{name}\`).
2. In **Settings**, with the container above:
@@config
3. Save and grant access to the service \`{name}\` in **Roles**.

### Use it
@@usage`,

    file: `Exposes file storage as an API: list folders, upload, download, move and delete files, and serve public paths without authentication.

### Run it locally
@@docker

### Configure it
1. In **Information**, enter a **Name** (the path will be \`/api/v2/{name}\`).
2. In **Settings**:
@@config
3. **Public Path** lists the folders served without an API key at \`{base}/{name}/<path>\` (useful for images or files of a web app). Leave it empty if everything is private.
4. Save and grant access in **Roles**. You can browse the content in **Files**.

### Use it
@@usage`,

    email: `Sends email from the API or from scripts, with templates from **Email templates** and \`{first_name}\`-style variables in the subject and body.

### Run it locally
To test without sending real email, use Mailpit: it accepts everything over SMTP and shows it in the browser.
@@docker

### Configure it
@@config
@@env

### Use it
@@usage
With \`"template": "<template name>"\` a template is used instead of \`subject\` and \`body_text\`/\`body_html\`. This service can also be chosen in **Settings → Email** for invitations, registration and password resets.`,

    cache: `A key-value store to keep data with an expiry (exchange rates, tokens, expensive results) from the API or from scripts.

### Run it locally
@@docker

### Configure it
@@config
**Default TTL** is in minutes, as in DreamFactory.

### Use it
@@usage
\`?ttl=\` changes the expiry (minutes), \`?forever=true\` never expires and \`?clear=true\` on a GET reads and deletes.`,

    oauth: `Lets users sign in with their {provider} account. The first time, a user is created in OpenFactory with the role you choose.

### Configure it
1. In the {provider} console ([{console}]({console})) create an OAuth application.
2. Register as the return (callback) URL the page that completes the sign-in, for example:
@@redirect
3. Copy the **Client ID** and **Client Secret** into **Settings**, and enter the same URL in **Redirect URL**.
4. Choose the **Default Role** (or a role per app in **Role per App**). Save.

### Use it
@@usage
The apps' sign-in screen shows the {provider} button automatically. \`POST /api/v2/{name}/sso\` with a provider token signs in without a redirect (mobile apps).`,

    ldap: `Signs in users from a directory. The first time, a "shadow" user is created in OpenFactory with the role that matches their groups.

### Run it locally
@@docker

### Configure it
@@config
- **Default Role** is assigned when no group matches; **Group to Role Map** assigns a role per group (DN).
- **Username**/**Password** is a service account used to search users and groups; the password is stored encrypted.
- With \`ldaps://\` and a self-signed certificate, set \`LDAP_TLS_REJECT_UNAUTHORIZED=false\` in \`.env\`.

### Use it
@@usage
\`GET /api/v2/{name}/user\` and \`/group\` search the directory. The sign-in screen offers the service in the list of providers.`,

    script: `A service whose code is a script: every call to \`/api/v2/{name}\` runs the script and returns what it returns. Use it for custom logic, integrations or endpoints that combine several services.

### Requirements
It runs with \`{program}\` on the server (variable \`{env}\` to change the program). The **Scripts** screen shows the installed version and warns if it is missing.

### Configure it
1. In **Information**, enter a **Name** (the path will be \`/api/v2/{name}\`).
2. In **Settings**, write the script. An example that adds two parameters:
@@code
3. Save and grant access in **Roles**.

### Use it
@@usage
The script receives \`event\` (\`request\` with \`method\`, \`parameters\`, \`payload\` and \`headers\`; \`resource\` with the rest of the path) and \`platform\` (\`platform.api\` to call other services with the same session, \`platform.session\`, \`platform.config\`).`,

    broker: `Publishes messages to {label} from the API or from scripts and, with **Subscriptions**, runs a script for every message that arrives.

### Run it locally
@@docker

### Configure it
@@config
- **Subscriptions**: what OpenFactory listens to in the background. After saving, the card above shows whether it is **Listening**.
- **Run scripts as app**: the app whose role the scripts use to call other services.
- **On script error**: \`retry\` retries the message if the script fails; \`discard\` drops it.

### Publish
@@publish
From a script of another service:
@@fromscript

### Process each message
In **Scripts**, create the event \`{name}.message.post.pre_process\` (or \`{name}.message.{topic}.post.pre_process\` for a single one):
@@script
To test without the broker, an administrator can call \`POST /api/v2/{name}/message/{topic}\` with a sample message.`,

    pending: `This service type is in the catalog for compatibility with DreamFactory, but OpenFactory does not implement it yet: it can be created, and its calls return 501 (Not Implemented).`,
  },

  types: {
    mysql: `### Notes
- Works with MySQL 5.7+ and MariaDB 10+. **Session Modes** and **Use Strict Mode** are applied on connect.`,
    pgsql: `### Notes
- **Schema** selects the schema (\`public\` by default). Use **SSL Mode** \`require\` for cloud servers.`,
    memsql: `### Notes
- SingleStore uses the MySQL protocol; MariaDB works for local testing, as in the example.`,
    sqlsrv: `### Notes
- Uses the tedious client (included, no extra drivers). With a self-signed certificate, check **Trust Server Certificate**; for Azure SQL check **Encrypt**.`,
    oracle: `### Notes
- Uses oracledb in Thin mode: no Instant Client needed. The connection accepts a **Service Name**, a **SID** or a full **TNS** descriptor.
- The container takes a minute or two to be ready the first time.`,
    firebird: `### Notes
- Requires Firebird 3 or later with \`WireCrypt = Enabled\` (not \`Required\`) and \`AuthServer = Srp256, Srp, Legacy_Auth\`; the example container already sets them.`,
    ibmdb2: `### Notes
- The \`ibm_db\` driver is optional: install it with the first command above (it downloads the IBM Data Server Driver). The container takes several minutes to create the database.`,
    informix: `### Notes
- Connects over DRDA (port 9089) with \`ibm_db\`, which must be installed separately (first command above). Table and column names are lowercase.`,
    sqlanywhere: `### Run it locally
There is no public server image. Install the driver and SAP's client libraries on the OpenFactory machine:
@@install`,
    sqlite: `Publishes a SQLite database as a REST API: tables, views, filters, relationships, batches and role-based access control. No server needed: it is a file.

### Configure it
1. In **Information**, enter a **Name** (the path will be \`/api/v2/{name}\`).
2. In **Settings**, **Database** is the file. A bare name is created in \`storage/databases\` (variable \`DF_SQLITE_STORAGE\`); an absolute path also works.
@@config
3. Save. If the file does not exist, an empty one is created; create tables in **Schema**.

### Use it
@@sql.usage`,

    mongodb: `### Notes
- Use a **Connection String** (\`mongodb://\`, or \`mongodb+srv://\` for Atlas) or the separate host, port and database fields. The table is the collection and the id is \`_id\`.`,
    couchdb: `### Notes
- Each CouchDB database is a table; the id is \`_id\` and updates need \`_rev\`.`,
    aws_dynamodb: `### Notes
- **Region** is required. On AWS use an IAM key with DynamoDB permissions; locally, the \`AWS_ENDPOINT_URL_DYNAMODB\` variable points to DynamoDB Local.`,
    azure_table: `### Notes
- On Azure use the storage account name and key. With Azurite, the values above are the standard development account. The id is \`PartitionKey\` + \`RowKey\`.`,
    azure_documentdb: `### Notes
- The database must exist. New containers use \`/id\` as the partition key.`,
    cassandra: `### Notes
- The keyspace must exist (the second command creates it). If the datacenter is not named \`datacenter1\`, set \`local_data_center\` in **Options**.
- CQL does not support OR, NOT or \`!=\` in filters.`,
    couchbase: `### Notes
- After starting the container, open http://localhost:8091, create the cluster and a bucket. Each bucket is a table; the kv, n1ql and index services must be enabled.`,

    local_file: `### Notes
- Stores files in OpenFactory's \`storage\` folder (variable \`DF_MANAGED_STORAGE_PATH\`). An empty **Root Folder** uses \`storage/app\`; a relative path stays inside \`storage\` and an absolute one is used as is.`,
    aws_s3: `### Notes
- On AWS use an IAM key with permissions on the bucket (**Container**). For MinIO or another S3-compatible store, set \`AWS_ENDPOINT_URL_S3\` in \`.env\` and create the bucket in the MinIO console (http://localhost:9001).`,
    azure_blob: `### Notes
- On Azure use the account name and key. With Azurite, \`AZURE_STORAGE_ENDPOINT\` in \`.env\` points to the emulator.`,
    sftp_file: `### Notes
- You can use a password or a **Private Key**. **Host Finger Print** verifies the server's identity (recommended in production).`,
    gridfs: `### Notes
- Stores files inside MongoDB, in the GridFS bucket **Bucket Name** (\`fs\` by default).`,

    local_email: `### Notes
- Uses the \`.env\` settings: \`MAIL_DRIVER=sendmail\` (with \`SENDMAIL_DEFAULT_COMMAND\`) or \`smtp\` with \`MAIL_HOST\`, \`MAIL_PORT\`, \`MAIL_USERNAME\`, \`MAIL_PASSWORD\` and \`MAIL_ENCRYPTION\`. The sender comes from \`MAIL_FROM_ADDRESS\` and \`MAIL_FROM_NAME\`.`,
    smtp_email: `### Notes
- In production use your provider's SMTP server (port 587 with \`tls\` or 465 with \`ssl\`). Mailpit needs no username or password.`,
    mailgun_email: `### Notes
- **Mailgun Domain** and **API Key** come from the Mailgun dashboard. For the EU region, set \`MAILGUN_ENDPOINT=api.eu.mailgun.net\` in \`.env\`.`,
    mandrill_email: `### Notes
- Paste the Mandrill (Mailchimp Transactional) **API Key**.`,
    sparkpost_email: `### Notes
- Paste a SparkPost **API Key** with sending permission.`,
    aws_ses: `### Notes
- An IAM key with the \`ses:SendRawEmail\` permission and the **Region** where you verified the domain or sender. \`AWS_ENDPOINT_URL_SES\` lets you use an emulator.`,

    cache_local: `### Notes
- **Store** picks where data is kept: \`file\` (in \`storage\`), \`array\` (memory, lost on restart), \`redis\` or \`memcached\` (they use the \`REDIS_*\` or \`MEMCACHED_*\` variables in \`.env\`).`,
    cache_redis: `### Notes
- **Database Index** keeps the data apart if the Redis server is shared.`,

    'oauth_microsoft-live': `### Notes
- In Microsoft Entra, register an application with a Web redirect URI. For your own tenant, check **Use custom OAuth 2.0 provider** and set \`MS_LIVE_AUTH_URL\`, \`MS_LIVE_TOKEN_URL\` and \`MS_LIVE_USER_URL\`.`,
    oauth_twitter: `### Notes
- X uses OAuth 1.0a: the **Client ID** is your app's API Key and the **Client Secret** its API Key Secret.`,
    oauth_google: `### Notes
- Create an "OAuth client ID" of type "Web application" and add the return URL under "Authorized redirect URIs".`,
    oauth_github: `### Notes
- On GitHub: Settings → Developer settings → OAuth Apps → New OAuth App. The "Authorization callback URL" is the return URL.`,

    adldap: `### Active Directory
In AD the user signs in with their short name (\`sAMAccountName\`); OpenFactory appends the **Account Suffix**. Example:
@@adldap.config
Check **Map Group to Role** to assign the role from the AD groups.`,

    v8js: `### Notes
- Runs inside Node (node:vm in a worker), with no extra programs. \`platform.api\` is synchronous, as in DreamFactory.`,
    nodejs: `### Notes
- \`platform.api.get/post/...\` return promises: use \`await\`. \`require\` loads modules from \`DF_SCRIPTING_PATHS\`.`,
    typescript: `### Notes
- Compiled with esbuild before running; \`event\` and \`platform\` are already typed.`,
    python: `### Notes
- The script is the body of a function: write it without extra indentation. \`platform.api.post(...)\` returns an HTTP response: use \`json.loads(r.read())\`.`,
    php: `### Notes
- Uses the command-line \`php\`. \`$platform['api']\` calls other services.`,
    go: `### Notes
- Needs Go 1.21 or later. It is compiled on save (if it does not compile, the error points to the line) and the binary is cached.`,
    rust: `### Notes
- Needs Rust with \`cargo\`. The first build downloads \`serde_json\` and takes a while; after that it is cached.`,

    kafka: `### Notes
- **Consumer group** spreads messages across several OpenFactory instances. A subscription between slashes (\`/orders\\..*/\`) is a regular expression.
- For Confluent Cloud or MSK: **Use TLS**, **SASL mechanism** (\`plain\`, \`scram-sha-256\` or \`scram-sha-512\`), username and password.`,
    rabbitmq: `### Notes
- **Default exchange** publishes to an exchange (with \`routing_key\` in the body) instead of a queue. **Prefetch** limits how many messages are processed at once.
- \`GET /api/v2/{name}/consume/{topic}?limit=10\` reads messages on demand.`,
    nats: `### Notes
- **Publish with JetStream** stores messages in a stream (create it first). **Queue group** stops every instance from getting a copy.
- \`POST /api/v2/{name}/request/<subject>\` does request/reply: if the subscription script answers with \`event.setResponse(...)\`, that is the reply.`,
    redis_streams: `### Notes
- With a **Consumer group**, messages are shared out and acknowledged with XACK; without one, every instance reads everything. **Max length** trims the stream.
- \`GET /api/v2/{name}/consume/{topic}?group=<group>\` reads on demand.`,
    aws_sqs: `### Notes
- On AWS leave **Endpoint** empty and use an IAM key with SQS permissions. The second command creates the queue in ElasticMQ.
- If the script fails, the message comes back when the visibility timeout expires.`,

    aws_sns: `Publishes notifications to Amazon SNS topics (standard or FIFO), also compatible with DreamFactory's df-aws API.

### Run it locally
With moto (an AWS emulator), creating the topic with the AWS CLI:
@@docker

### Configure it
@@config
On AWS leave **Endpoint** empty and use an IAM key with the \`sns:Publish\` permission.

### Use it
@@usage
\`GET /api/v2/{name}/topic\` lists the topics. To process what reaches a topic, subscribe an SQS queue (and use an Amazon SQS service with **Subscriptions**) or a webhook.`,

    webhook: `Receives calls from other systems (GitHub, Stripe, Slack, Shopify, WhatsApp...) at an OpenFactory URL, checks the signature and runs your scripts.

### Configure it
1. Choose **Authentication**: \`github\`, \`stripe\`, \`slack\`, \`hmac_sha256\` (Shopify and others that sign with HMAC), \`token\` (shared token; Meta/WhatsApp), \`api_key\` or \`none\`.
2. Paste the **Secret** the provider gives you (or make one up and copy it there).
3. **Endpoints** (optional) adds names such as \`orders\` to have one script for each.
4. Save and register this URL with the provider:
@@url

### Process it
In **Scripts**, create the event \`{name}.post.pre_process\` (or \`{name}.<endpoint>.post.pre_process\`):
@@script
With **Can modify the event**, \`event.setResponse(...)\` answers the provider. For long work use the \`{name}.post\` event, which runs after the response is sent.

### Test it
@@test
A signed-in administrator can call it without a signature from **API Docs**.`,

    graphql: `A GraphQL API over your databases (or a proxy to another GraphQL server), with the same roles as the REST API.

### Configure it
1. **Mode** \`database\`: pick one or more existing databases in **Database services**. The schema is built from their tables and relationships.
2. **Read only** removes the mutations; **Max records** caps \`limit\`.
3. **Mode** \`remote\`: enter the other server's **URL** and its **Headers** (for example \`Authorization\`).
4. Save and grant access in **Roles** to the service \`{name}\` and to the databases it uses.

### Queries
Each table has a list with \`filter\`, \`order\`, \`limit\` and \`offset\`, plus \`<table>_count\`, \`<table>_by_pk\` and the \`insert_\`, \`update_\` and \`delete_\` mutations. Relationships are nested fields:
@@query

### Use it
@@usage
Any GraphQL client works (Apollo, urql, Postman, Insomnia) with the \`X-DreamFactory-API-Key\` header.`,

    grpc: `Calls a gRPC server from the REST API and from scripts: paste the \`.proto\`, and each method is available at \`/api/v2/{name}/<package.Service>/<Method>\`.

### Run it locally
A test server with sample methods (its \`.proto\` is at github.com/moul/pb, grpcbin folder):
@@docker

### Configure it
1. **Address**: the server's \`host:port\`. **Use TLS** if it uses TLS.
2. **Proto definition**: paste the \`.proto\` (the \`google/protobuf/*\` types are included). It is validated on save. Example:
@@proto
3. **Metadata**: fixed headers for every call (for example \`authorization\`).
4. Save: the **Methods** card above lists what was found.

### Use it
@@usage
Server streaming returns \`{ "resource": [...] }\`; client or bidirectional streaming takes \`{ "messages": [...] }\`. gRPC errors map to HTTP (NOT_FOUND → 404, UNAVAILABLE → 503...).`,

    mcp: `Turns your services into tools for AI agents (Claude, Cursor, VS Code, ChatGPT and any MCP client), respecting roles.

### Configure it
1. In **Services**, choose what to expose. Databases give tools to list tables, describe them and query; other services give a tool to call their routes.
2. **Read only** (checked by default) publishes no tools to create, change or delete.
3. **Instructions**: what the agent should know (what each database is for, business rules).
4. Create an **App** with a narrow role just for the agent and use its API key, not the administrator's.

### Connect a client
Claude Code:
@@claude
Claude Desktop, Cursor, VS Code and others (\`mcp.json\` or the MCP servers settings):
@@client

### Test it
@@test
The card above shows the tools your session can see.`,

    ai: `Connects OpenFactory to an AI model (Anthropic Claude, OpenAI, Google Gemini, Mistral, Ollama or any OpenAI-compatible API) to use it from the API, scripts and the Scripts assistant.

### Configure it
@@config
- The **API Key** is stored encrypted. **System Prompt** is added to every conversation.
- **Allow Model Per Request** lets each call choose the model.

### Run it locally (no API key)
@@ollama

### Use it
@@usage
Add \`"stream": true\` to get the answer live (SSE). From a Node.js script:
@@script`,

    rws: `Puts an external HTTP API behind OpenFactory: your apps call \`/api/v2/{name}/...\` and OpenFactory forwards to the base URL, with roles, caching, scripts and secret headers the client never sees.

### Configure it
@@config
- **Parameters** and **Headers** are added to every call (for example the provider's API key), for the verbs you choose.
- **Data Retrieval Caching Enabled** keeps GET responses for the minutes you set.
- In **Service definition** you can paste the provider's OpenAPI to see it in API Docs.

### Use it
@@usage`,

    soap: `Exposes a SOAP web service as a JSON REST API: OpenFactory reads the WSDL and each operation is available at \`/api/v2/{name}/<operation>\`.

### Configure it
@@config
- **Endpoint** overrides the WSDL address. **Options** accepts \`login\`/\`password\` (Basic), \`wsse_username\`/\`wsse_password\` (WS-Security) and \`timeout\`.
- **SOAP Headers** adds SOAP headers with \`name\`, \`namespace\` and \`data\`.

### Use it
@@usage
A SOAP Fault returns 400 or 500 with \`faultcode\` and \`detail\`.`,
  },
};

export default en;
