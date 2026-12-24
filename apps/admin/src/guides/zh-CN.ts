import type { GuideTexts } from './index';

/** 简体中文指南。格式见 guides/index.ts。 */
const zhCN: GuideTexts = {
  families: {
    sql: `把 {label} 数据库发布为 REST API：表、视图、存储过程和函数，支持过滤、关系、批量操作和基于角色的访问控制。

### 在本地启动
如果手头没有服务器，可以用 Docker 启动一个：
@@docker

### 配置
1. 在 **信息** 中填写简短的 **名称**（它会成为路径 \`/api/v2/{name}\`）。
2. 在 **设置** 中填写连接信息。使用上面的容器时：
@@config
3. 保存。OpenFactory 会测试连接并读取架构；如果失败，消息会说明原因。
4. 在 **角色** 中授予访问权限（服务 \`{name}\`，组件 \`_table/*\` 或 \`*\`），并用该角色创建一个 **应用** 以获得 API key。

### 使用
@@usage
在脚本中（例如 \`{name}._table.{table}.post.pre_process\`）可以在保存前修改数据：
@@script
表、字段和关系可在 **架构** 中查看和编辑，所有端点都在 **API 文档** 中。`,

    nosql: `用与 SQL 数据库相同的表 API 发布 {label}：\`_table\` 读写文档，\`_schema\` 列出或创建集合，支持过滤、\`fields\`、\`limit\`/\`offset\`、批量操作和基于角色的访问控制。

### 在本地启动
@@docker

### 配置
1. 在 **信息** 中填写 **名称**（路径为 \`/api/v2/{name}\`）。
2. 在 **设置** 中，使用上面的容器时：
@@config
3. 保存，并在 **角色** 中授予对服务 \`{name}\` 的访问权限。

### 使用
@@usage`,

    file: `把文件存储发布为 API：列出文件夹，上传、下载、移动和删除文件，并可无需认证地提供公开路径。

### 在本地启动
@@docker

### 配置
1. 在 **信息** 中填写 **名称**（路径为 \`/api/v2/{name}\`）。
2. 在 **设置** 中：
@@config
3. **Public Path** 是无需 API key 即可通过 \`{base}/{name}/<路径>\` 访问的文件夹（适合 Web 应用的图片或文件）。如果全部私有，请留空。
4. 保存并在 **角色** 中授予访问权限。可在 **文件** 中浏览内容。

### 使用
@@usage`,

    email: `通过 API 或脚本发送邮件，可使用 **邮件模板** 中的模板，并在主题和正文中使用 \`{xingming}\` 这类变量。

### 在本地启动
如果想测试而不真正发信，可以用 Mailpit：它通过 SMTP 接收所有邮件并在浏览器中显示。
@@docker

### 配置
@@config
@@env

### 使用
@@usage
使用 \`"template": "<模板名称>"\` 时，会用模板代替 \`subject\` 和 \`body_text\`/\`body_html\`。也可以在 **设置 → 邮箱** 中选择此服务，用于邀请、注册和找回密码。`,

    cache: `一个键值存储，用于通过 API 或脚本保存带过期时间的数据（汇率、令牌、开销大的结果）。

### 在本地启动
@@docker

### 配置
@@config
**Default TTL** 以分钟为单位，与 DreamFactory 相同。

### 使用
@@usage
\`?ttl=\` 修改过期时间（分钟），\`?forever=true\` 永不过期，GET 时加 \`?clear=true\` 会读取后删除。`,

    oauth: `让用户使用 {provider} 账号登录。首次登录时，会在 OpenFactory 中以你选择的角色创建用户。

### 配置
1. 在 {provider} 控制台（[{console}]({console})）创建一个 OAuth 应用。
2. 将完成登录的页面注册为回调（callback）URL，例如：
@@redirect
3. 把 **Client ID** 和 **Client Secret** 复制到 **设置**，并在 **Redirect URL** 中填写同一个 URL。
4. 选择 **Default Role**（或在 **Role per App** 中按应用指定角色）。保存。

### 使用
@@usage
应用的登录页会自动显示 {provider} 按钮。带上提供方令牌调用 \`POST /api/v2/{name}/sso\` 可以免跳转登录（移动应用）。`,

    ldap: `使用目录中的用户登录。首次登录时，会在 OpenFactory 中创建一个“影子”用户，并按其所属组分配角色。

### 在本地启动
@@docker

### 配置
@@config
- 没有匹配的组时分配 **Default Role**；**Group to Role Map** 按组（DN）分配角色。
- **Username**/**Password** 是用于查找用户和组的服务账号；密码加密保存。
- 使用 \`ldaps://\` 和自签名证书时，在 \`.env\` 中设置 \`LDAP_TLS_REJECT_UNAUTHORIZED=false\`。

### 使用
@@usage
\`GET /api/v2/{name}/user\` 和 \`/group\` 在目录中搜索。登录页会在提供方列表中显示该服务。`,

    script: `代码就是脚本的服务：每次调用 \`/api/v2/{name}\` 都会运行脚本并返回其结果。适合自定义逻辑、集成，或组合多个服务的端点。

### 前提条件
在服务器上用 \`{program}\` 运行（可通过变量 \`{env}\` 更换程序）。**脚本** 页面会显示已安装的版本，缺失时会提示。

### 配置
1. 在 **信息** 中填写 **名称**（路径为 \`/api/v2/{name}\`）。
2. 在 **设置** 中编写脚本。一个把两个参数相加的例子：
@@code
3. 保存并在 **角色** 中授予访问权限。

### 使用
@@usage
脚本会收到 \`event\`（\`request\` 包含 \`method\`、\`parameters\`、\`payload\` 和 \`headers\`；\`resource\` 是路径的其余部分）和 \`platform\`（\`platform.api\` 用同一会话调用其他服务，以及 \`platform.session\`、\`platform.config\`）。`,

    broker: `通过 API 或脚本向 {label} 发布消息；配置 **Subscriptions** 后，每收到一条消息就运行一个脚本。

### 在本地启动
@@docker

### 配置
@@config
- **Subscriptions**：OpenFactory 在后台监听的内容。保存后，上方卡片会显示是否 **监听中**。
- **Run scripts as app**：脚本调用其他服务时使用其角色的应用。
- **On script error**：\`retry\` 在脚本失败时重试该消息；\`discard\` 丢弃它。

### 发布
@@publish
在其他服务的脚本中：
@@fromscript

### 处理每条消息
在 **脚本** 中创建事件 \`{name}.message.post.pre_process\`（或仅针对一个时用 \`{name}.message.{topic}.post.pre_process\`）：
@@script
如需在没有 broker 的情况下测试，管理员可以用示例消息调用 \`POST /api/v2/{name}/message/{topic}\`。`,

    pending: `此服务类型为兼容 DreamFactory 而保留在目录中，但 OpenFactory 尚未实现：可以创建，但调用会返回 501（Not Implemented）。`,
  },

  types: {
    mysql: `### 说明
- 支持 MySQL 5.7+ 和 MariaDB 10+。**Session Modes** 和 **Use Strict Mode** 在连接时生效。`,
    pgsql: `### 说明
- **Schema** 选择架构（默认 \`public\`）。云服务器请使用 **SSL Mode** \`require\`。`,
    memsql: `### 说明
- SingleStore 使用 MySQL 协议；本地测试可以像示例一样用 MariaDB。`,
    sqlsrv: `### 说明
- 使用 tedious 客户端（已包含，无需额外驱动）。使用自签名证书时勾选 **Trust Server Certificate**；Azure SQL 请勾选 **Encrypt**。`,
    oracle: `### 说明
- 使用 Thin 模式的 oracledb：无需 Instant Client。连接可使用 **Service Name**、**SID** 或完整的 **TNS** 描述符。
- 容器首次启动需要一到两分钟。`,
    firebird: `### 说明
- 需要 Firebird 3 或更高版本，并设置 \`WireCrypt = Enabled\`（不是 \`Required\`）和 \`AuthServer = Srp256, Srp, Legacy_Auth\`；示例容器已设置好。`,
    ibmdb2: `### 说明
- \`ibm_db\` 驱动是可选的：用上面的第一条命令安装（会下载 IBM Data Server Driver）。容器创建数据库需要几分钟。`,
    informix: `### 说明
- 通过 DRDA（端口 9089）使用 \`ibm_db\` 连接，需要单独安装（上面的第一条命令）。表名和列名为小写。`,
    sqlanywhere: `### 在本地启动
没有公开的服务器镜像。请在 OpenFactory 所在机器上安装驱动和 SAP 客户端库：
@@install`,
    sqlite: `把 SQLite 数据库发布为 REST API：表、视图、过滤、关系、批量操作和基于角色的访问控制。不需要服务器：它就是一个文件。

### 配置
1. 在 **信息** 中填写 **名称**（路径为 \`/api/v2/{name}\`）。
2. 在 **设置** 中，**Database** 就是文件。只写文件名时会创建在 \`storage/databases\`（变量 \`DF_SQLITE_STORAGE\`）；也可以写绝对路径。
@@config
3. 保存。文件不存在时会创建一个空文件；表在 **架构** 中创建。

### 使用
@@sql.usage`,

    mongodb: `### 说明
- 使用 **Connection String**（\`mongodb://\`，Atlas 用 \`mongodb+srv://\`）或单独的主机、端口和数据库字段。表就是集合，id 是 \`_id\`。`,
    couchdb: `### 说明
- 每个 CouchDB 数据库是一张表；id 是 \`_id\`，更新时需要 \`_rev\`。`,
    aws_dynamodb: `### 说明
- **Region** 必填。在 AWS 上使用具有 DynamoDB 权限的 IAM 密钥；本地可用变量 \`AWS_ENDPOINT_URL_DYNAMODB\` 指向 DynamoDB Local。`,
    azure_table: `### 说明
- 在 Azure 上使用存储账户名称和密钥。使用 Azurite 时，上面的值就是标准开发账户。id 是 \`PartitionKey\` + \`RowKey\`。`,
    azure_documentdb: `### 说明
- 数据库必须已存在。新容器使用 \`/id\` 作为分区键。`,
    cassandra: `### 说明
- keyspace 必须已存在（第二条命令会创建它）。如果数据中心不叫 \`datacenter1\`，请在 **Options** 中设置 \`local_data_center\`。
- CQL 的过滤不支持 OR、NOT 和 \`!=\`。`,
    couchbase: `### 说明
- 启动容器后，打开 http://localhost:8091，创建集群和一个 bucket。每个 bucket 是一张表；必须启用 kv、n1ql 和 index 服务。`,

    local_file: `### 说明
- 保存在 OpenFactory 的 \`storage\` 文件夹中（变量 \`DF_MANAGED_STORAGE_PATH\`）。**Root Folder** 为空时使用 \`storage/app\`；相对路径位于 \`storage\` 内，绝对路径按原样使用。`,
    aws_s3: `### 说明
- 在 AWS 上使用对该 bucket（**Container**）有权限的 IAM 密钥。使用 MinIO 或其他兼容 S3 的存储时，在 \`.env\` 中设置 \`AWS_ENDPOINT_URL_S3\`，并在 MinIO 控制台（http://localhost:9001）创建 bucket。`,
    azure_blob: `### 说明
- 在 Azure 上使用账户名称和密钥。使用 Azurite 时，\`.env\` 中的 \`AZURE_STORAGE_ENDPOINT\` 指向模拟器。`,
    sftp_file: `### 说明
- 可以使用密码或 **Private Key**。**Host Finger Print** 用于验证服务器身份（生产环境建议设置）。`,
    gridfs: `### 说明
- 把文件保存在 MongoDB 中，位于 GridFS bucket **Bucket Name**（默认 \`fs\`）。`,

    local_email: `### 说明
- 使用 \`.env\` 中的配置：\`MAIL_DRIVER=sendmail\`（配合 \`SENDMAIL_DEFAULT_COMMAND\`）或 \`smtp\`（配合 \`MAIL_HOST\`、\`MAIL_PORT\`、\`MAIL_USERNAME\`、\`MAIL_PASSWORD\` 和 \`MAIL_ENCRYPTION\`）。发件人来自 \`MAIL_FROM_ADDRESS\` 和 \`MAIL_FROM_NAME\`。`,
    smtp_email: `### 说明
- 生产环境请使用服务商的 SMTP 服务器（端口 587 配 \`tls\`，或 465 配 \`ssl\`）。Mailpit 不需要用户名和密码。`,
    mailgun_email: `### 说明
- **Mailgun Domain** 和 **API Key** 来自 Mailgun 控制台。欧洲区请在 \`.env\` 中设置 \`MAILGUN_ENDPOINT=api.eu.mailgun.net\`。`,
    mandrill_email: `### 说明
- 粘贴 Mandrill（Mailchimp Transactional）的 **API Key**。`,
    sparkpost_email: `### 说明
- 粘贴具有发送权限的 SparkPost **API Key**。`,
    aws_ses: `### 说明
- 需要具有 \`ses:SendRawEmail\` 权限的 IAM 密钥，以及已验证域名或发件人的 **Region**。\`AWS_ENDPOINT_URL_SES\` 可指向模拟器。`,

    cache_local: `### 说明
- **Store** 选择存储位置：\`file\`（在 \`storage\` 中）、\`array\`（内存，重启后丢失）、\`redis\` 或 \`memcached\`（使用 \`.env\` 中的 \`REDIS_*\` 或 \`MEMCACHED_*\` 变量）。`,
    cache_redis: `### 说明
- 共享 Redis 时，可用 **Database Index** 隔离数据。`,

    'oauth_microsoft-live': `### 说明
- 在 Microsoft Entra 中注册一个带 Web 重定向 URI 的应用。使用自有租户时，勾选 **Use custom OAuth 2.0 provider** 并设置 \`MS_LIVE_AUTH_URL\`、\`MS_LIVE_TOKEN_URL\` 和 \`MS_LIVE_USER_URL\`。`,
    oauth_twitter: `### 说明
- X 使用 OAuth 1.0a：**Client ID** 是应用的 API Key，**Client Secret** 是 API Key Secret。`,
    oauth_google: `### 说明
- 创建类型为“Web 应用”的“OAuth 客户端 ID”，并在“已获授权的重定向 URI”中添加回调 URL。`,
    oauth_github: `### 说明
- 在 GitHub 中：Settings → Developer settings → OAuth Apps → New OAuth App。“Authorization callback URL” 就是回调 URL。`,

    adldap: `### Active Directory
在 AD 中用户使用短名称（\`sAMAccountName\`）登录；OpenFactory 会追加 **Account Suffix**。示例：
@@adldap.config
勾选 **Map Group to Role** 可按 AD 组分配角色。`,

    v8js: `### 说明
- 在 Node 内运行（worker 中的 node:vm），无需额外程序。\`platform.api\` 是同步的，与 DreamFactory 相同。`,
    nodejs: `### 说明
- \`platform.api.get/post/...\` 返回 Promise：请使用 \`await\`。\`require\` 从 \`DF_SCRIPTING_PATHS\` 加载模块。`,
    typescript: `### 说明
- 运行前用 esbuild 编译；\`event\` 和 \`platform\` 已有类型。`,
    python: `### 说明
- 脚本是函数体：不要额外缩进。\`platform.api.post(...)\` 返回 HTTP 响应：请用 \`json.loads(r.read())\`。`,
    php: `### 说明
- 使用命令行 \`php\`。\`$platform['api']\` 调用其他服务。`,
    go: `### 说明
- 需要 Go 1.21 或更高版本。保存时编译（编译失败时错误会指出行号），二进制会被缓存。`,
    rust: `### 说明
- 需要带 \`cargo\` 的 Rust。首次编译会下载 \`serde_json\`，耗时较长；之后会被缓存。`,

    kafka: `### 说明
- **Consumer group** 在多个 OpenFactory 实例之间分配消息。写在斜杠之间的订阅（\`/orders\\..*/\`）是正则表达式。
- Confluent Cloud 或 MSK：设置 **Use TLS**、**SASL mechanism**（\`plain\`、\`scram-sha-256\` 或 \`scram-sha-512\`）、用户名和密码。`,
    rabbitmq: `### 说明
- **Default exchange** 会发布到 exchange（请求体中带 \`routing_key\`）而不是队列。**Prefetch** 限制同时处理的消息数。
- \`GET /api/v2/{name}/consume/{topic}?limit=10\` 按需读取消息。`,
    nats: `### 说明
- **Publish with JetStream** 把消息保存在 stream 中（需先创建）。**Queue group** 避免每个实例都收到一份副本。
- \`POST /api/v2/{name}/request/<subject>\` 执行 request/reply：如果订阅脚本用 \`event.setResponse(...)\` 回复，那就是响应内容。`,
    redis_streams: `### 说明
- 设置 **Consumer group** 时，消息会被分配并用 XACK 确认；不设置时，每个实例都会读取全部消息。**Max length** 会裁剪 stream。
- \`GET /api/v2/{name}/consume/{topic}?group=<组>\` 按需读取。`,
    aws_sqs: `### 说明
- 在 AWS 上请将 **Endpoint** 留空，并使用具有 SQS 权限的 IAM 密钥。第二条命令在 ElasticMQ 中创建队列。
- 如果脚本失败，消息会在 visibility timeout 到期后重新出现。`,

    aws_sns: `向 Amazon SNS 主题（标准或 FIFO）发布通知，也兼容 DreamFactory 的 df-aws API。

### 在本地启动
使用 moto（AWS 模拟器），并用 AWS CLI 创建主题：
@@docker

### 配置
@@config
在 AWS 上请将 **Endpoint** 留空，并使用具有 \`sns:Publish\` 权限的 IAM 密钥。

### 使用
@@usage
\`GET /api/v2/{name}/topic\` 列出主题。要处理到达主题的消息，可以订阅一个 SQS 队列（并使用带 **Subscriptions** 的 Amazon SQS 服务）或一个 webhook。`,

    webhook: `在 OpenFactory 的 URL 上接收其他系统（GitHub、Stripe、Slack、Shopify、WhatsApp 等）的调用，校验签名并运行你的脚本。

### 配置
1. 选择 **Authentication**：\`github\`、\`stripe\`、\`slack\`、\`hmac_sha256\`（Shopify 及其他用 HMAC 签名的服务）、\`token\`（共享令牌；Meta/WhatsApp）、\`api_key\` 或 \`none\`。
2. 粘贴提供方给出的 **Secret**（或自己生成后填到提供方那边）。
3. **Endpoints**（可选）添加如 \`orders\` 这样的名称，每个都可以有自己的脚本。
4. 保存，并在提供方处登记此 URL：
@@url

### 处理
在 **脚本** 中创建事件 \`{name}.post.pre_process\`（或 \`{name}.<endpoint>.post.pre_process\`）：
@@script
开启 **可修改事件** 后，\`event.setResponse(...)\` 会回复提供方。耗时的工作请用 \`{name}.post\` 事件，它在响应之后运行。

### 测试
@@test
已登录的管理员可以在 **API 文档** 中不带签名直接调用。`,

    graphql: `基于你的数据库的 GraphQL API（或指向另一个 GraphQL 服务器的代理），角色与 REST API 相同。

### 配置
1. **Mode** 为 \`database\`：在 **Database services** 中选择一个或多个已有数据库。架构根据它们的表和关系自动生成。
2. **Read only** 去掉 mutation；**Max records** 限制 \`limit\`。
3. **Mode** 为 \`remote\`：填写另一服务器的 **URL** 及其 **Headers**（例如 \`Authorization\`）。
4. 保存，并在 **角色** 中授予对服务 \`{name}\` 及其所用数据库的访问权限。

### 查询
每张表都有一个带 \`filter\`、\`order\`、\`limit\` 和 \`offset\` 的列表，还有 \`<表>_count\`、\`<表>_by_pk\` 以及 \`insert_\`、\`update_\`、\`delete_\` mutation。关系是嵌套字段：
@@query

### 使用
@@usage
任何 GraphQL 客户端都可以（Apollo、urql、Postman、Insomnia），带上 \`X-DreamFactory-API-Key\` 头即可。`,

    grpc: `通过 REST API 和脚本调用 gRPC 服务器：粘贴 \`.proto\` 后，每个方法都可以通过 \`/api/v2/{name}/<包.服务>/<方法>\` 调用。

### 在本地启动
一个带示例方法的测试服务器（其 \`.proto\` 在 github.com/moul/pb 的 grpcbin 文件夹中）：
@@docker

### 配置
1. **Address**：服务器的 \`主机:端口\`。如果使用 TLS，勾选 **Use TLS**。
2. **Proto definition**：粘贴 \`.proto\`（已包含 \`google/protobuf/*\` 类型）。保存时会校验。示例：
@@proto
3. **Metadata**：每次调用都附带的固定头（例如 \`authorization\`）。
4. 保存：上方的 **方法** 卡片会列出找到的方法。

### 使用
@@usage
服务端流返回 \`{ "resource": [...] }\`；客户端流或双向流接收 \`{ "messages": [...] }\`。gRPC 错误会映射为 HTTP 状态码（NOT_FOUND → 404，UNAVAILABLE → 503 等）。`,

    mcp: `把你的服务变成 AI 智能体（Claude、Cursor、VS Code、ChatGPT 及任何 MCP 客户端）可用的工具，并遵守角色权限。

### 配置
1. 在 **Services** 中选择要公开的服务。数据库提供列出表、描述表和查询的工具；其他服务提供调用其路由的工具。
2. **Read only**（默认勾选）不发布创建、修改或删除的工具。
3. **Instructions**：智能体需要知道的内容（每个数据库的用途、业务规则）。
4. 为智能体单独创建一个权限受限的 **应用**，使用它的 API key，而不是管理员的。

### 连接客户端
Claude Code：
@@claude
Claude Desktop、Cursor、VS Code 等（\`mcp.json\` 或 MCP 服务器设置）：
@@client

### 测试
@@test
上方卡片显示当前会话能看到的工具。`,

    ai: `把 OpenFactory 连接到 AI 模型（Anthropic Claude、OpenAI、Google Gemini、Mistral、Ollama 或任何兼容 OpenAI 的 API），可在 API、脚本和脚本助手中使用。

### 配置
@@config
- **API Key** 加密保存。**System Prompt** 会添加到每次对话中。
- **Allow Model Per Request** 允许每次调用选择模型。

### 在本地启动（无需 API key）
@@ollama

### 使用
@@usage
加上 \`"stream": true\` 可实时接收回答（SSE）。在 Node.js 脚本中：
@@script`,

    rws: `把外部 HTTP API 放在 OpenFactory 之后：你的应用调用 \`/api/v2/{name}/...\`，OpenFactory 转发到基础 URL，并提供角色、缓存、脚本以及客户端看不到的密钥头。

### 配置
@@config
- **Parameters** 和 **Headers** 会按你选择的请求方法添加到每次调用中（例如提供方的 API key）。
- **Data Retrieval Caching Enabled** 按设置的分钟数缓存 GET 响应。
- 在 **服务定义** 中可以粘贴提供方的 OpenAPI，以便在 API 文档中查看。

### 使用
@@usage`,

    soap: `把 SOAP Web 服务发布为 JSON REST API：OpenFactory 读取 WSDL，每个操作都可通过 \`/api/v2/{name}/<操作>\` 调用。

### 配置
@@config
- **Endpoint** 替换 WSDL 中的地址。**Options** 支持 \`login\`/\`password\`（Basic）、\`wsse_username\`/\`wsse_password\`（WS-Security）和 \`timeout\`。
- **SOAP Headers** 用 \`name\`、\`namespace\` 和 \`data\` 添加 SOAP 头。

### 使用
@@usage
SOAP Fault 会返回 400 或 500，并附带 \`faultcode\` 和 \`detail\`。`,
  },
};

export default zhCN;
