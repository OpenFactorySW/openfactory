/**
 * Guías por tipo de servicio (pestaña «Guía» de Servicios).
 *
 * El texto está en guides/<idioma>.ts con un formato de markdown reducido (### títulos, párrafos, listas con
 * «- » o «1. », `código`, **negrita** y [enlaces](url)). Una línea «@@clave» inserta un bloque de código de
 * SNIPPETS: así los comandos y ejemplos son los mismos en todos los idiomas y solo se traduce el texto.
 *
 * La guía de un tipo es el texto de su familia (FAMILY) seguido del texto propio del tipo, si lo tiene.
 * Variables: {name} (nombre del servicio), {base} (URL de la instancia), {label} (nombre del tipo) y las de VARS.
 * «@@docker» busca primero SNIPPETS['<tipo>.docker'] y después SNIPPETS['<familia>.docker']. Si un bloque no
 * existe para ese tipo, se omite; si no existe ninguno de los bloques de una sección (### ...), se omite la sección.
 */
import { currentLanguage } from '../i18n';

export interface GuideTexts { families: Record<string, string>; types: Record<string, string> }

const LOADERS: Record<string, () => Promise<{ default: GuideTexts }>> = {
  es: () => import('./es'),
  en: () => import('./en'),
  'pt-BR': () => import('./pt-BR'),
  fr: () => import('./fr'),
  de: () => import('./de'),
  'zh-CN': () => import('./zh-CN'),
  ja: () => import('./ja'),
};

/** Familia de cada tipo. Los que no están aquí usan solo su texto propio. */
export const FAMILY: Record<string, string> = {
  ...Object.fromEntries(['mysql', 'pgsql', 'memsql', 'sqlsrv', 'oracle', 'firebird', 'ibmdb2', 'informix', 'sqlanywhere'].map((t) => [t, 'sql'])),
  ...Object.fromEntries(['mongodb', 'couchdb', 'aws_dynamodb', 'azure_table', 'azure_documentdb', 'cassandra', 'couchbase'].map((t) => [t, 'nosql'])),
  ...Object.fromEntries(['local_file', 'aws_s3', 'azure_blob', 'ftp_file', 'sftp_file', 'webdav_file', 'gridfs'].map((t) => [t, 'file'])),
  ...Object.fromEntries(['local_email', 'smtp_email', 'mailgun_email', 'mandrill_email', 'sparkpost_email', 'aws_ses'].map((t) => [t, 'email'])),
  ...Object.fromEntries(['cache_local', 'cache_redis', 'cache_memcached'].map((t) => [t, 'cache'])),
  ...Object.fromEntries(['oauth_bitbucket', 'oauth_facebook', 'oauth_github', 'oauth_google', 'oauth_linkedin', 'oauth_microsoft-live', 'oauth_twitter'].map((t) => [t, 'oauth'])),
  ...Object.fromEntries(['ldap', 'adldap'].map((t) => [t, 'ldap'])),
  ...Object.fromEntries(['nodejs', 'php', 'python', 'v8js', 'typescript', 'go', 'rust'].map((t) => [t, 'script'])),
  ...Object.fromEntries(['kafka', 'rabbitmq', 'nats', 'redis_streams', 'aws_sqs'].map((t) => [t, 'broker'])),
  ...Object.fromEntries(['aws_redshift_db', 'openstack_object_storage', 'rackspace_cloud_files', 'github', 'gitlab', 'bitbucket'].map((t) => [t, 'pending'])),
};

/** Variables por tipo (no se traducen: nombres de productos, puertos, URLs de consolas, rutas de tablas...). */
const VARS: Record<string, Record<string, string>> = {
  mysql: { port: '3306', table: 'customers' },
  pgsql: { port: '5432', table: 'customers' },
  memsql: { port: '3306', table: 'customers' },
  sqlsrv: { port: '1433', table: 'customers' },
  oracle: { port: '1521', table: 'CUSTOMERS' },
  firebird: { port: '3050', table: 'CUSTOMERS' },
  ibmdb2: { port: '50000', table: 'CUSTOMERS' },
  informix: { port: '9089', table: 'customers' },
  sqlanywhere: { port: '2638', table: 'customers' },
  sqlite: { table: 'customers' },
  mongodb: { table: 'customers' }, couchdb: { table: 'customers' }, aws_dynamodb: { table: 'customers' },
  azure_table: { table: 'customers' }, azure_documentdb: { table: 'customers' }, cassandra: { table: 'customers' }, couchbase: { table: 'customers' },
  oauth_bitbucket: { provider: 'Bitbucket', console: 'https://bitbucket.org/account/settings/' },
  oauth_facebook: { provider: 'Facebook', console: 'https://developers.facebook.com/apps/' },
  oauth_github: { provider: 'GitHub', console: 'https://github.com/settings/developers' },
  oauth_google: { provider: 'Google', console: 'https://console.cloud.google.com/apis/credentials' },
  oauth_linkedin: { provider: 'LinkedIn', console: 'https://www.linkedin.com/developers/apps' },
  'oauth_microsoft-live': { provider: 'Microsoft', console: 'https://entra.microsoft.com/' },
  oauth_twitter: { provider: 'X (Twitter)', console: 'https://developer.x.com/en/portal/dashboard' },
  nodejs: { program: 'node', env: 'DF_NODEJS_PATH' },
  typescript: { program: 'node', env: 'DF_NODEJS_PATH' },
  php: { program: 'php', env: 'DF_PHP_PATH' },
  python: { program: 'python3', env: 'DF_PYTHON_PATH' },
  v8js: { program: 'node:vm', env: 'DF_SCRIPTING_DISABLE' },
  go: { program: 'go', env: 'DF_GO_PATH' },
  rust: { program: 'cargo', env: 'DF_CARGO_PATH' },
  kafka: { topic: 'orders' }, rabbitmq: { topic: 'orders' }, nats: { topic: 'orders' }, redis_streams: { topic: 'orders' }, aws_sqs: { topic: 'orders' },
};

/** Bloques de código, iguales en todos los idiomas. */
export const SNIPPETS: Record<string, string> = {
  // --- SQL ---
  'mysql.docker': 'docker run -d --name mysql -p 3306:3306 \\\n  -e MYSQL_ROOT_PASSWORD=secret -e MYSQL_DATABASE=app mysql:8.4',
  'mysql.config': 'Host: localhost\nPort Number: 3306\nDatabase: app\nUsername: root\nPassword: secret',
  'pgsql.docker': 'docker run -d --name postgres -p 5432:5432 \\\n  -e POSTGRES_PASSWORD=secret -e POSTGRES_DB=app postgres:17',
  'pgsql.config': 'Host: localhost\nPort Number: 5432\nDatabase: app\nUsername: postgres\nPassword: secret\nSchema: public',
  'memsql.docker': 'docker run -d --name mariadb -p 3306:3306 \\\n  -e MARIADB_ROOT_PASSWORD=secret -e MARIADB_DATABASE=app mariadb:11',
  'memsql.config': 'Host: localhost\nPort Number: 3306\nDatabase: app\nUsername: root\nPassword: secret',
  'sqlsrv.docker': "docker run -d --name sqlserver -p 1433:1433 \\\n  -e ACCEPT_EULA=Y -e MSSQL_SA_PASSWORD='Secret123!' \\\n  mcr.microsoft.com/mssql/server:2022-latest\n\ndocker exec sqlserver /opt/mssql-tools18/bin/sqlcmd -C \\\n  -S localhost -U sa -P 'Secret123!' -Q 'CREATE DATABASE app'",
  'sqlsrv.config': 'Host: localhost\nPort Number: 1433\nDatabase: app\nUsername: sa\nPassword: Secret123!\nTrust Server Certificate: ✓',
  'oracle.docker': 'docker run -d --name oracle -p 1521:1521 \\\n  -e ORACLE_PASSWORD=secret -e APP_USER=app -e APP_USER_PASSWORD=secret \\\n  gvenzl/oracle-free:23-slim',
  'oracle.config': 'Host: localhost\nPort Number: 1521\nService Name: FREEPDB1\nUsername: app\nPassword: secret',
  'firebird.docker': 'docker run -d --name firebird -p 3050:3050 \\\n  -e FIREBIRD_ROOT_PASSWORD=secret -e FIREBIRD_DATABASE=app.fdb \\\n  -e FIREBIRD_CONF_WireCrypt=Enabled \\\n  -e FIREBIRD_CONF_AuthServer="Srp256, Srp, Legacy_Auth" \\\n  firebirdsql/firebird:5',
  'firebird.config': 'Host: localhost\nPort Number: 3050\nDatabase: /var/lib/firebird/data/app.fdb\nUsername: SYSDBA\nPassword: secret',
  'ibmdb2.docker': 'pnpm --filter @openfactory/sqldb add ibm_db\n\ndocker run -d --name db2 --privileged -p 50000:50000 \\\n  -e LICENSE=accept -e DB2INST1_PASSWORD=secret -e DBNAME=app \\\n  icr.io/db2_community/db2',
  'ibmdb2.config': 'Host: localhost\nPort Number: 50000\nDatabase: app\nUsername: db2inst1\nPassword: secret',
  'informix.docker': 'pnpm --filter @openfactory/sqldb add ibm_db\n\ndocker run -d --name informix -p 9089:9089 \\\n  -e LICENSE=accept icr.io/informix/informix-developer-database:latest',
  'informix.config': 'Host: localhost\nPort Number: 9089\nDatabase: sysadmin\nServer: informix\nUsername: informix\nPassword: in4mix',
  'sqlanywhere.install': 'pnpm --filter @openfactory/sqldb add sqlanywhere',
  'sqlanywhere.config': 'Host: localhost\nPort Number: 2638\nServer: demo\nDatabase: demo\nUsername: DBA\nPassword: sql',
  'sql.usage': 'curl -H "X-DreamFactory-API-Key: <api key>" \\\n  "{base}/api/v2/{name}/_table/{table}?filter=(city=\'Lima\')&limit=10&order=id%20desc"\n\ncurl -X POST -H "X-DreamFactory-API-Key: <api key>" -H "Content-Type: application/json" \\\n  -d \'{"resource":[{"name":"Ana","city":"Lima"}]}\' "{base}/api/v2/{name}/_table/{table}"',
  'sqlite.config': 'Database: app.sqlite',
  'sql.script': "// Node.js (pre_process of {name}._table.{table}.post)\nfor (const r of event.request.payload.resource ?? []) r.created_at = new Date().toISOString();",
  // --- NoSQL ---
  'mongodb.docker': 'docker run -d --name mongo -p 27017:27017 mongo:7',
  'mongodb.config': 'Connection String: mongodb://localhost:27017/app',
  'couchdb.docker': 'docker run -d --name couchdb -p 5984:5984 \\\n  -e COUCHDB_USER=admin -e COUCHDB_PASSWORD=secret couchdb:3',
  'couchdb.config': 'Connection String: http://admin:secret@localhost:5984',
  'aws_dynamodb.docker': 'docker run -d --name dynamodb -p 8000:8000 amazon/dynamodb-local\n\n# .env\nAWS_ENDPOINT_URL_DYNAMODB=http://localhost:8000',
  'aws_dynamodb.config': 'Access Key ID: local\nSecret Access Key: local\nRegion: us-east-1',
  'azure_table.docker': 'docker run -d --name azurite -p 10002:10002 \\\n  mcr.microsoft.com/azure-storage/azurite azurite-table --tableHost 0.0.0.0\n\n# .env\nAZURE_TABLE_ENDPOINT=http://localhost:10002/devstoreaccount1',
  'azure_table.config': 'Account Name: devstoreaccount1\nAccount Key: Eby8vdM02xNOcqFlqUwJPLlmEtlCDXJ1OUzFT50uSRZ6IFsuFq2UVErCz4I6tq/K1SZFPTOtr/KBHBeksoGMGw==\nProtocol: http',
  'azure_documentdb.docker': 'docker run -d --name cosmos -p 8081:8081 \\\n  mcr.microsoft.com/cosmosdb/linux/azure-cosmos-emulator:vnext-preview --protocol http',
  'azure_documentdb.config': 'URI: http://localhost:8081\nKey: C2y6yDjf5/R+ob0N8A7Cgv30VRDJIWEHLM+4QDU5DE2nQ9nDuVTqobD4b8mGGyPMbIZnqyMsEcaGQy67XIw/Jw==\nDatabase: app',
  'cassandra.docker': 'docker run -d --name cassandra -p 9042:9042 cassandra:4.1\n\ndocker exec cassandra cqlsh -e \\\n  "CREATE KEYSPACE app WITH replication = {\'class\':\'SimpleStrategy\',\'replication_factor\':1}"',
  'cassandra.config': 'Host: 127.0.0.1\nPort: 9042\nKeyspace: app',
  'couchbase.docker': 'docker run -d --name couchbase -p 8091-8097:8091-8097 -p 11210:11210 \\\n  couchbase/server:community\n# http://localhost:8091 → Setup New Cluster, bucket "app"',
  'couchbase.config': 'Host: 127.0.0.1\nUsername: Administrator\nPassword: <password>',
  'nosql.usage': 'curl -H "X-DreamFactory-API-Key: <api key>" "{base}/api/v2/{name}/_table/{table}?limit=10"\n\ncurl -X POST -H "X-DreamFactory-API-Key: <api key>" -H "Content-Type: application/json" \\\n  -d \'{"resource":[{"name":"Ana","city":"Lima"}]}\' "{base}/api/v2/{name}/_table/{table}"',
  // --- Archivos ---
  'aws_s3.docker': 'docker run -d --name minio -p 9000:9000 -p 9001:9001 \\\n  -e MINIO_ROOT_USER=minio -e MINIO_ROOT_PASSWORD=minio123 \\\n  minio/minio server /data --console-address :9001\n\n# .env\nAWS_ENDPOINT_URL_S3=http://localhost:9000',
  'aws_s3.config': 'Access Key ID: minio\nSecret Access Key: minio123\nRegion: us-east-1\nContainer: app',
  'azure_blob.docker': 'docker run -d --name azurite-blob -p 10000:10000 \\\n  mcr.microsoft.com/azure-storage/azurite azurite-blob --blobHost 0.0.0.0\n\n# .env\nAZURE_STORAGE_ENDPOINT=http://localhost:10000/devstoreaccount1',
  'azure_blob.config': 'Account Name: devstoreaccount1\nAccount Key: Eby8vdM02xNOcqFlqUwJPLlmEtlCDXJ1OUzFT50uSRZ6IFsuFq2UVErCz4I6tq/K1SZFPTOtr/KBHBeksoGMGw==\nContainer: app',
  'ftp_file.docker': 'docker run -d --name ftp -p 21:21 -p 21000-21010:21000-21010 \\\n  -e USERS="app|secret" delfer/alpine-ftp-server',
  'ftp_file.config': 'Host: localhost\nPort: 21\nUsername: app\nPassword: secret\nPassive: ✓',
  'sftp_file.docker': 'docker run -d --name sftp -p 2222:22 atmoz/sftp app:secret:::upload',
  'sftp_file.config': 'Host: localhost\nPort: 2222\nUsername: app\nPassword: secret\nRoot folder: upload',
  'webdav_file.docker': 'docker run -d --name webdav -p 8088:80 \\\n  -e USERNAME=app -e PASSWORD=secret bytemark/webdav',
  'webdav_file.config': 'Base URI: http://localhost:8088/\nUsername: app\nPassword: secret',
  'gridfs.docker': 'docker run -d --name mongo -p 27017:27017 mongo:7',
  'gridfs.config': 'Host: localhost\nPort: 27017\nDatabase: app\nBucket Name: fs',
  'local_file.config': 'Root Folder: uploads\nPublic Path: public',
  'file.usage': 'curl -H "X-DreamFactory-API-Key: <api key>" "{base}/api/v2/{name}/?include_folders=true"\n\ncurl -X POST -H "X-DreamFactory-API-Key: <api key>" \\\n  -F "files=@report.pdf" "{base}/api/v2/{name}/docs/"\n\ncurl -H "X-DreamFactory-API-Key: <api key>" "{base}/api/v2/{name}/docs/report.pdf" -o report.pdf',
  // --- Correo ---
  'smtp_email.docker': 'docker run -d --name mailpit -p 1025:1025 -p 8025:8025 axllent/mailpit\n# http://localhost:8025',
  'local_email.docker': 'docker run -d --name mailpit -p 1025:1025 -p 8025:8025 axllent/mailpit\n# http://localhost:8025',
  'smtp_email.config': 'Host: localhost\nPort: 1025\nEncryption: (none)',
  'mailgun_email.config': 'Mailgun Domain: mg.example.com\nAPI Key: <api key>',
  'mandrill_email.config': 'API Key: <api key>',
  'sparkpost_email.config': 'API Key: <api key>',
  'aws_ses.config': 'Access Key ID: <access key>\nSecret Access Key: <secret>\nRegion: us-east-1',
  'local_email.env': '# .env\nMAIL_DRIVER=smtp\nMAIL_HOST=localhost\nMAIL_PORT=1025\nMAIL_FROM_ADDRESS=noreply@example.com\nMAIL_FROM_NAME=OpenFactory',
  'email.usage': 'curl -X POST -H "X-DreamFactory-API-Key: <api key>" -H "Content-Type: application/json" \\\n  -d \'{"to":[{"name":"Ana","email":"ana@example.com"}],"subject":"Test","body_text":"Hello Ana","from_email":"noreply@example.com"}\' \\\n  "{base}/api/v2/{name}"',
  // --- Caché ---
  'cache_local.config': 'Store: file\nDefault TTL: 300',
  'cache_redis.docker': 'docker run -d --name redis -p 6379:6379 redis',
  'cache_redis.config': 'Host: 127.0.0.1\nPort: 6379\nDefault TTL: 300',
  'cache_memcached.docker': 'docker run -d --name memcached -p 11211:11211 memcached',
  'cache_memcached.config': 'Host: 127.0.0.1\nPort: 11211\nDefault TTL: 300',
  'cache.usage': 'curl -X PUT -H "X-DreamFactory-API-Key: <api key>" -H "Content-Type: application/json" \\\n  -d \'{"rate":3.72}\' "{base}/api/v2/{name}/usd_pen?ttl=60"\n\ncurl -H "X-DreamFactory-API-Key: <api key>" "{base}/api/v2/{name}/usd_pen"\n\ncurl -X DELETE -H "X-DreamFactory-API-Key: <api key>" "{base}/api/v2/{name}/usd_pen"',
  // --- OAuth y LDAP ---
  'oauth.redirect': '{base}/admin/',
  'oauth.usage': 'GET  {base}/api/v2/user/session?service={name}\n     → redirect to the provider\nPOST {base}/api/v2/user/session?oauth_callback=true&service={name}&code=...&state=...\n     → { session_token, ... }',
  'ldap.docker': 'docker run -d --name openldap -p 389:389 \\\n  -e LDAP_ORGANISATION=Example -e LDAP_DOMAIN=example.org -e LDAP_ADMIN_PASSWORD=secret \\\n  osixia/openldap:1.5.0',
  'ldap.config': 'Host: ldap://localhost\nPort: 389\nBase DN: dc=example,dc=org\nUser Attribute: uid\nUsername: cn=admin,dc=example,dc=org\nPassword: secret',
  'adldap.config': 'Host: ldaps://dc01.example.local\nPort: 636\nBase DN: dc=example,dc=local\nAccount Suffix: example.local\nUsername: svc_openfactory\nPassword: <password>\nUse TLS: ✓',
  'ldap.usage': 'curl -X POST -H "Content-Type: application/json" \\\n  -d \'{"username":"ana","password":"<password>"}\' \\\n  "{base}/api/v2/user/session?service={name}"',
  // --- Scripts ---
  'nodejs.code': "const { a = 1, b = 2 } = event.request.parameters;\nreturn { sum: Number(a) + Number(b) };",
  'typescript.code': "const p = event.request.parameters as { a?: string; b?: string };\nreturn { sum: Number(p.a ?? 1) + Number(p.b ?? 2) };",
  'v8js.code': "var p = event.request.parameters;\nreturn { sum: Number(p.a || 1) + Number(p.b || 2) };",
  'php.code': "$p = $event['request']['parameters'];\nreturn ['sum' => ($p['a'] ?? 1) + ($p['b'] ?? 2)];",
  'python.code': "p = event['request']['parameters']\nreturn {'sum': int(p.get('a', 1)) + int(p.get('b', 2))}",
  'go.code': 'a, _ := strconv.Atoi(fmt.Sprint(event.Get("request.parameters.a")))\nb, _ := strconv.Atoi(fmt.Sprint(event.Get("request.parameters.b")))\nreturn map[string]any{"sum": a + b}',
  'rust.code': 'let a: i64 = event["request"]["parameters"]["a"].as_str().unwrap_or("1").parse().unwrap_or(1);\nlet b: i64 = event["request"]["parameters"]["b"].as_str().unwrap_or("2").parse().unwrap_or(2);\nreturn json!({ "sum": a + b });',
  'script.usage': 'curl -H "X-DreamFactory-API-Key: <api key>" "{base}/api/v2/{name}?a=3&b=4"\n→ {"sum":7}',
  // --- Mensajería ---
  'kafka.docker': 'docker run -d --name kafka -p 9092:9092 apache/kafka',
  'kafka.config': 'Brokers: localhost:9092\nDefault topic: orders\nConsumer group: openfactory\nSubscriptions (topics): orders',
  'rabbitmq.docker': 'docker run -d --name rabbitmq -p 5672:5672 -p 15672:15672 rabbitmq:4-management-alpine\n# http://localhost:15672 (guest / guest)',
  'rabbitmq.config': 'URL: amqp://localhost:5672\nUsername: guest\nPassword: guest\nDefault queue: orders\nSubscriptions (queues): orders',
  'nats.docker': 'docker run -d --name nats -p 4222:4222 nats -js',
  'nats.config': 'Servers: localhost:4222\nDefault subject: orders\nSubscriptions (subjects): orders.>',
  'redis_streams.docker': 'docker run -d --name redis -p 6379:6379 redis',
  'redis_streams.config': 'Host: 127.0.0.1\nPort: 6379\nDefault stream: orders\nConsumer group: openfactory\nSubscriptions (streams): orders',
  'aws_sqs.docker': 'docker run -d --name elasticmq -p 9324:9324 softwaremill/elasticmq-native\n\nAWS_ACCESS_KEY_ID=x AWS_SECRET_ACCESS_KEY=x aws --endpoint-url http://localhost:9324 --region us-east-1 sqs create-queue --queue-name orders',
  'aws_sqs.config': 'Region: us-east-1\nAccess Key ID: x\nSecret Access Key: x\nEndpoint: http://localhost:9324\nDefault queue: orders\nSubscriptions (queues): orders',
  'broker.publish': 'curl -X POST -H "X-DreamFactory-API-Key: <api key>" -H "Content-Type: application/json" \\\n  -d \'{"message":{"id":1,"total":99.5}}\' "{base}/api/v2/{name}/publish/{topic}"',
  'broker.script': "// {name}.message.post.pre_process\nconst msg = event.request.payload;          // { topic, key, value, headers, ... }\nawait platform.api.post('db/_table/orders', { resource: [msg.value] });",
  'broker.fromscript': "await platform.api.post('{name}/publish/{topic}', { message: event.response.content });",
  'aws_sns.docker': 'docker run -d --name moto -p 5000:5000 motoserver/moto\n\nAWS_ACCESS_KEY_ID=x AWS_SECRET_ACCESS_KEY=x aws --endpoint-url http://localhost:5000 --region us-east-1 sns create-topic --name orders',
  'aws_sns.config': 'Region: us-east-1\nAccess Key ID: test\nSecret Access Key: test\nEndpoint: http://localhost:5000\nDefault topic: arn:aws:sns:us-east-1:000000000000:orders',
  'aws_sns.usage': 'curl -X POST -H "X-DreamFactory-API-Key: <api key>" -H "Content-Type: application/json" \\\n  -d \'{"message":"New order 1001","subject":"Orders"}\' "{base}/api/v2/{name}/publish"',
  'webhook.url': '{base}/api/v2/{name}\n{base}/api/v2/{name}/<endpoint>',
  'webhook.test': "BODY='{\"action\":\"opened\"}'\nSIG=$(printf '%s' \"$BODY\" | openssl dgst -sha256 -hmac '<secret>' | sed 's/^.* //')\ncurl -X POST -H \"Content-Type: application/json\" -H \"X-Signature-256: sha256=$SIG\" \\\n  -d \"$BODY\" \"{base}/api/v2/{name}\"",
  'webhook.script': "// {name}.post.pre_process\nconst body = event.request.payload;\nawait platform.api.post('db/_table/events', { resource: [{ source: '{name}', data: JSON.stringify(body) }] });",
  // --- APIs ---
  'graphql.query': '{\n  customers(filter: "city = \'Lima\'", order: "id desc", limit: 10) {\n    id\n    name\n    orders_by_customer_id { id total }\n  }\n  customers_count\n}',
  'graphql.usage': 'curl -X POST -H "X-DreamFactory-API-Key: <api key>" -H "Content-Type: application/json" \\\n  -d \'{"query":"{ customers(limit: 5) { id name } }"}\' "{base}/api/v2/{name}"\n\ncurl -H "X-DreamFactory-API-Key: <api key>" "{base}/api/v2/{name}/schema"',
  'grpc.proto': 'syntax = "proto3";\npackage demo;\n\nservice Greeter {\n  rpc SayHello (HelloRequest) returns (HelloReply);\n}\nmessage HelloRequest { string name = 1; }\nmessage HelloReply { string message = 1; }',
  'grpc.usage': 'curl -H "X-DreamFactory-API-Key: <api key>" "{base}/api/v2/{name}"\n\ncurl -X POST -H "X-DreamFactory-API-Key: <api key>" -H "Content-Type: application/json" \\\n  -d \'{"name":"Ana"}\' "{base}/api/v2/{name}/demo.Greeter/SayHello"',
  'grpc.docker': 'docker run -d --name grpcbin -p 9000:9000 moul/grpcbin\n# Address: localhost:9000',
  'mcp.client': '{\n  "mcpServers": {\n    "openfactory": {\n      "type": "http",\n      "url": "{base}/api/v2/{name}",\n      "headers": { "X-DreamFactory-API-Key": "<api key>" }\n    }\n  }\n}',
  'mcp.claude': 'claude mcp add --transport http openfactory {base}/api/v2/{name} \\\n  --header "X-DreamFactory-API-Key: <api key>"',
  'mcp.test': 'curl -X POST -H "X-DreamFactory-API-Key: <api key>" -H "Content-Type: application/json" \\\n  -H "Accept: application/json, text/event-stream" \\\n  -d \'{"jsonrpc":"2.0","id":1,"method":"tools/list"}\' "{base}/api/v2/{name}"',
  // --- Otros ---
  'ai.config': 'Provider: anthropic\nAPI Key: sk-ant-...\nModel: claude-sonnet-5-5\nMax Tokens: 4096',
  'ai.ollama': 'docker run -d --name ollama -p 11434:11434 ollama/ollama\ndocker exec ollama ollama pull llama3.2\n# Provider: ollama · Model: llama3.2',
  'ai.usage': 'curl -X POST -H "X-DreamFactory-API-Key: <api key>" -H "Content-Type: application/json" \\\n  -d \'{"prompt":"Summarize this order in one line: ..."}\' "{base}/api/v2/{name}/chat"',
  'ai.script': "const r = await platform.api.post('{name}/chat', { prompt: 'Classify this ticket: ' + event.request.payload.text });\nevent.request.payload.category = r.content.content;",
  'rws.config': 'Base URL: https://api.example.com/v1\nHeaders: Authorization = Bearer <token> (pass to remote: ✓)',
  'rws.usage': 'curl -H "X-DreamFactory-API-Key: <api key>" "{base}/api/v2/{name}/users/42?fields=id,name"\n# → GET https://api.example.com/v1/users/42?fields=id,name',
  'soap.config': 'WSDL URI: https://www.dataaccess.com/webservicesserver/NumberConversion.wso?WSDL',
  'soap.usage': 'curl -H "X-DreamFactory-API-Key: <api key>" "{base}/api/v2/{name}"\n\ncurl -X POST -H "X-DreamFactory-API-Key: <api key>" -H "Content-Type: application/json" \\\n  -d \'{"ubiNum": 42}\' "{base}/api/v2/{name}/NumberToWords"',
};

export interface GuideInput { type: string; name?: string; label?: string }

const cache = new Map<string, GuideTexts>();

async function texts(lang: string): Promise<GuideTexts> {
  const code = LOADERS[lang] ? lang : 'en';
  if (!cache.has(code)) cache.set(code, (await LOADERS[code]()).default);
  return cache.get(code)!;
}

/** Variables de una guía. */
export function guideVars(g: GuideInput): Record<string, string> {
  return { ...(VARS[g.type] ?? {}), name: g.name || g.type, base: window.location.origin, label: g.label ?? g.type, type: g.type };
}

export function fill(s: string, vars: Record<string, string>): string {
  return s.replace(/\{([a-z_]+)\}/g, (m, k: string) => vars[k] ?? m);
}

export function snippet(key: string, type: string): string | undefined {
  const family = FAMILY[type];
  return SNIPPETS[`${type}.${key}`] ?? (family ? SNIPPETS[`${family}.${key}`] : undefined) ?? SNIPPETS[key];
}

/** Texto de la guía de un tipo en el idioma actual (con respaldo en inglés y español), o null si no tiene. */
export async function loadGuide(type: string, lang = currentLanguage()): Promise<string | null> {
  const pick = (t: GuideTexts) => {
    const family = FAMILY[type];
    const parts = [family ? t.families[family] : undefined, t.types[type]].filter(Boolean) as string[];
    return parts.length ? parts.join('\n\n') : null;
  };
  return pick(await texts(lang)) ?? pick(await texts('en')) ?? pick(await texts('es'));
}

/** Todos los tipos con guía (para pruebas). */
export function guideTypes(t: GuideTexts): string[] {
  return [...new Set([...Object.keys(FAMILY).filter((k) => t.families[FAMILY[k]]), ...Object.keys(t.types)])].sort();
}
