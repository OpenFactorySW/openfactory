import type { GuideTexts } from './index';

/** Guías en español (idioma fuente). Ver guides/index.ts para el formato. */
const es: GuideTexts = {
  families: {
    sql: `Publica una base de datos {label} como API REST: tablas, vistas, procedimientos y funciones, con filtros, relaciones, lotes y control de acceso por rol.

### Levantarlo en local
Si no tienes un servidor a mano, levanta uno con Docker:
@@docker

### Configurarlo
1. En **Información**, pon un **Nombre** corto (será la ruta \`/api/v2/{name}\`).
2. En **Configuración**, llena los datos de conexión. Con el contenedor de arriba:
@@config
3. Guarda. OpenFactory prueba la conexión y lee el esquema; si algo falla, el mensaje dice qué.
4. Dale acceso en **Roles** (servicio \`{name}\`, componente \`_table/*\` o \`*\`) y crea una **App** con ese rol para tener una API key.

### Usarlo
@@usage
Desde un script (por ejemplo \`{name}._table.{table}.post.pre_process\`) puedes cambiar los datos antes de guardarlos:
@@script
Las tablas, sus campos y relaciones se ven y se editan en **Esquema**, y todos los endpoints están en **API Docs**.`,

    nosql: `Publica {label} con la misma API de tablas que las bases SQL: \`_table\` para leer y escribir documentos y \`_schema\` para ver o crear colecciones, con filtros, \`fields\`, \`limit\`/\`offset\`, lotes y control de acceso por rol.

### Levantarlo en local
@@docker

### Configurarlo
1. En **Información**, pon un **Nombre** (la ruta será \`/api/v2/{name}\`).
2. En **Configuración**, con el contenedor de arriba:
@@config
3. Guarda y dale acceso en **Roles** al servicio \`{name}\`.

### Usarlo
@@usage`,

    file: `Expone un almacenamiento de archivos como API: listar carpetas, subir, descargar, mover y borrar archivos, y servir rutas públicas sin autenticación.

### Levantarlo en local
@@docker

### Configurarlo
1. En **Información**, pon un **Nombre** (la ruta será \`/api/v2/{name}\`).
2. En **Configuración**:
@@config
3. **Public Path** son las carpetas que se sirven sin API key en \`{base}/{name}/<ruta>\` (útil para imágenes o archivos de una app web). Déjalo vacío si todo es privado.
4. Guarda y dale acceso en **Roles**. En **Archivos** puedes navegar el contenido.

### Usarlo
@@usage`,

    email: `Envía correos desde la API o desde scripts, con plantillas de **Plantillas de correo** y variables \`{nombre}\` en el asunto y el cuerpo.

### Levantarlo en local
Para probar sin mandar correos de verdad, usa Mailpit: recibe todo por SMTP y lo muestra en el navegador.
@@docker

### Configurarlo
@@config
@@env

### Usarlo
@@usage
Con \`"template": "<nombre de plantilla>"\` se usa una plantilla en lugar de \`subject\` y \`body_text\`/\`body_html\`. Este servicio también se puede elegir en **Configuración → Correo** para invitaciones, registro y recuperación de contraseña.`,

    cache: `Un almacén clave-valor para guardar datos con vencimiento (tipos de cambio, tokens, resultados costosos) desde la API o desde scripts.

### Levantarlo en local
@@docker

### Configurarlo
@@config
**Default TTL** está en minutos, como en DreamFactory.

### Usarlo
@@usage
\`?ttl=\` cambia el vencimiento (minutos), \`?forever=true\` no vence y \`?clear=true\` en un GET lee y borra.`,

    oauth: `Permite que los usuarios inicien sesión con su cuenta de {provider}. La primera vez se crea un usuario en OpenFactory con el rol que elijas.

### Configurarlo
1. En la consola de {provider} ([{console}]({console})) crea una aplicación OAuth.
2. Registra como URL de retorno (callback) la página que termina el login, por ejemplo:
@@redirect
3. Copia el **Client ID** y el **Client Secret** a **Configuración**, y pon la misma URL en **Redirect URL**.
4. Elige el **Default Role** (o un rol por app en **Role per App**). Guarda.

### Usarlo
@@usage
La pantalla de login de las apps muestra el botón de {provider} automáticamente. \`POST /api/v2/{name}/sso\` con un token del proveedor inicia sesión sin redirección (apps móviles).`,

    ldap: `Inicia sesión con usuarios de un directorio. La primera vez se crea un usuario «sombra» en OpenFactory con el rol que corresponda a sus grupos.

### Levantarlo en local
@@docker

### Configurarlo
@@config
- **Default Role** se asigna si ningún grupo coincide; **Group to Role Map** asigna un rol por grupo (DN).
- **Username**/**Password** es una cuenta de servicio para buscar usuarios y grupos; la contraseña se guarda cifrada.
- Con \`ldaps://\` y un certificado propio, pon \`LDAP_TLS_REJECT_UNAUTHORIZED=false\` en el \`.env\`.

### Usarlo
@@usage
\`GET /api/v2/{name}/user\` y \`/group\` buscan en el directorio. La pantalla de login ofrece el servicio en la lista de proveedores.`,

    script: `Un servicio cuyo código es un script: cada llamada a \`/api/v2/{name}\` ejecuta el script y responde lo que devuelve. Sirve para lógica propia, integraciones o endpoints que combinan varios servicios.

### Requisitos
Se ejecuta con \`{program}\` en el servidor (variable \`{env}\` para cambiar el programa). La pantalla **Scripts** muestra la versión instalada y avisa si falta.

### Configurarlo
1. En **Información**, pon un **Nombre** (la ruta será \`/api/v2/{name}\`).
2. En **Configuración**, escribe el script. Un ejemplo que suma dos parámetros:
@@code
3. Guarda y dale acceso en **Roles**.

### Usarlo
@@usage
El script recibe \`event\` (\`request\` con \`method\`, \`parameters\`, \`payload\` y \`headers\`; \`resource\` con el resto de la ruta) y \`platform\` (\`platform.api\` para llamar a otros servicios con la misma sesión, \`platform.session\`, \`platform.config\`).`,

    broker: `Publica mensajes en {label} desde la API o desde scripts y, con **Subscriptions**, corre un script por cada mensaje que llega.

### Levantarlo en local
@@docker

### Configurarlo
@@config
- **Subscriptions**: lo que OpenFactory escucha en segundo plano. Al guardar, la tarjeta de arriba muestra si está **Escuchando**.
- **Run scripts as app**: la app cuyo rol usan los scripts para llamar a otros servicios.
- **On script error**: \`retry\` reintenta el mensaje si el script falla; \`discard\` lo descarta.

### Publicar
@@publish
Desde un script de otro servicio:
@@fromscript

### Procesar cada mensaje
Crea en **Scripts** el evento \`{name}.message.post.pre_process\` (o \`{name}.message.{topic}.post.pre_process\` para uno solo):
@@script
Para probar sin el broker, un administrador puede llamar \`POST /api/v2/{name}/message/{topic}\` con un mensaje de ejemplo.`,

    pending: `Este tipo de servicio está en el catálogo para mantener la compatibilidad con DreamFactory, pero OpenFactory todavía no lo implementa: se puede crear, y sus llamadas responden 501 (Not Implemented).`,
  },

  types: {
    mysql: `### Notas
- Funciona con MySQL 5.7+ y MariaDB 10+. **Session Modes** y **Use Strict Mode** se aplican al conectar.`,
    pgsql: `### Notas
- **Schema** elige el esquema (por defecto \`public\`). **SSL Mode** \`require\` para servidores en la nube.`,
    memsql: `### Notas
- SingleStore usa el protocolo de MySQL; para probar en local sirve MariaDB, como en el ejemplo.`,
    sqlsrv: `### Notas
- Usa el cliente tedious (incluido, sin drivers extra). Con un certificado propio, marca **Trust Server Certificate**; para Azure SQL marca **Encrypt**.`,
    oracle: `### Notas
- Usa oracledb en modo Thin: no hace falta Instant Client. La conexión acepta **Service Name**, **SID** o un descriptor **TNS** completo.
- El contenedor tarda uno o dos minutos en estar listo la primera vez.`,
    firebird: `### Notas
- Requiere Firebird 3 o superior con \`WireCrypt = Enabled\` (no \`Required\`) y \`AuthServer = Srp256, Srp, Legacy_Auth\`; el contenedor de ejemplo ya lo configura.`,
    ibmdb2: `### Notas
- El driver \`ibm_db\` es opcional: instálalo con el primer comando de arriba (descarga el IBM Data Server Driver). El contenedor tarda varios minutos en crear la base.`,
    informix: `### Notas
- Se conecta por DRDA (puerto 9089) con \`ibm_db\`, que hay que instalar aparte (primer comando de arriba). Los nombres de tablas y columnas van en minúscula.`,
    sqlanywhere: `### Levantarlo en local
No hay imagen pública del servidor. Instala el driver y las bibliotecas cliente de SAP en el equipo de OpenFactory:
@@install`,
    sqlite: `Publica una base SQLite como API REST: tablas, vistas, filtros, relaciones, lotes y control de acceso por rol. No necesita servidor: es un archivo.

### Configurarlo
1. En **Información**, pon un **Nombre** (la ruta será \`/api/v2/{name}\`).
2. En **Configuración**, **Database** es el archivo. Un nombre suelto se crea en \`storage/databases\` (variable \`DF_SQLITE_STORAGE\`); también acepta una ruta absoluta.
@@config
3. Guarda. Si el archivo no existe, se crea vacío; las tablas se crean en **Esquema**.

### Usarlo
@@sql.usage`,

    mongodb: `### Notas
- Usa **Connection String** (\`mongodb://\` o \`mongodb+srv://\` para Atlas) o los campos sueltos de host, puerto y base. La tabla es la colección y el id es \`_id\`.`,
    couchdb: `### Notas
- Cada base de CouchDB es una tabla; el id es \`_id\` y las actualizaciones necesitan \`_rev\`.`,
    aws_dynamodb: `### Notas
- **Region** es obligatoria. En AWS usa una clave IAM con permisos de DynamoDB; en local, la variable \`AWS_ENDPOINT_URL_DYNAMODB\` apunta a DynamoDB Local.`,
    azure_table: `### Notas
- En Azure usa el nombre y la clave de la cuenta de almacenamiento. Con Azurite, los datos de arriba son la cuenta de desarrollo estándar. El id es \`PartitionKey\` + \`RowKey\`.`,
    azure_documentdb: `### Notas
- La base de datos debe existir. Los contenedores nuevos usan \`/id\` como clave de partición.`,
    cassandra: `### Notas
- El keyspace debe existir (el segundo comando lo crea). Si el datacenter no se llama \`datacenter1\`, ponlo en **Options** como \`local_data_center\`.
- CQL no admite OR, NOT ni \`!=\` en los filtros.`,
    couchbase: `### Notas
- Después de levantar el contenedor, abre http://localhost:8091, crea el clúster y un bucket. Cada bucket es una tabla; los servicios kv, n1ql e index deben estar activos.`,

    local_file: `### Notas
- Guarda en la carpeta \`storage\` de OpenFactory (variable \`DF_MANAGED_STORAGE_PATH\`). **Root Folder** vacío usa \`storage/app\`; una ruta relativa queda dentro de \`storage\` y una absoluta se usa tal cual.`,
    aws_s3: `### Notas
- En AWS usa una clave IAM con permisos sobre el bucket (**Container**). Para MinIO u otro compatible con S3, define \`AWS_ENDPOINT_URL_S3\` en el \`.env\` y crea el bucket en la consola de MinIO (http://localhost:9001).`,
    azure_blob: `### Notas
- En Azure usa el nombre y la clave de la cuenta. Con Azurite, \`AZURE_STORAGE_ENDPOINT\` en el \`.env\` apunta al emulador.`,
    sftp_file: `### Notas
- Puedes usar contraseña o **Private Key**. **Host Finger Print** verifica la identidad del servidor (recomendado en producción).`,
    gridfs: `### Notas
- Guarda los archivos dentro de MongoDB, en el bucket GridFS **Bucket Name** (por defecto \`fs\`).`,

    local_email: `### Notas
- Usa la configuración del \`.env\`: \`MAIL_DRIVER=sendmail\` (con \`SENDMAIL_DEFAULT_COMMAND\`) o \`smtp\` con \`MAIL_HOST\`, \`MAIL_PORT\`, \`MAIL_USERNAME\`, \`MAIL_PASSWORD\` y \`MAIL_ENCRYPTION\`. El remitente sale de \`MAIL_FROM_ADDRESS\` y \`MAIL_FROM_NAME\`.`,
    smtp_email: `### Notas
- En producción usa el servidor SMTP de tu proveedor (puerto 587 con \`tls\` o 465 con \`ssl\`). Mailpit no pide usuario ni contraseña.`,
    mailgun_email: `### Notas
- **Mailgun Domain** y **API Key** salen del panel de Mailgun. Para la región de Europa, pon \`MAILGUN_ENDPOINT=api.eu.mailgun.net\` en el \`.env\`.`,
    mandrill_email: `### Notas
- Pega la **API Key** de Mandrill (Mailchimp Transactional).`,
    sparkpost_email: `### Notas
- Pega la **API Key** de SparkPost con permiso de envío.`,
    aws_ses: `### Notas
- Clave IAM con permiso \`ses:SendRawEmail\` y la **Region** donde verificaste el dominio o el remitente. \`AWS_ENDPOINT_URL_SES\` permite usar un emulador.`,

    cache_local: `### Notas
- **Store** elige dónde se guarda: \`file\` (en \`storage\`), \`array\` (memoria, se pierde al reiniciar), \`redis\` o \`memcached\` (usan las variables \`REDIS_*\` o \`MEMCACHED_*\` del \`.env\`).`,
    cache_redis: `### Notas
- **Database Index** separa los datos si el Redis se comparte.`,

    'oauth_microsoft-live': `### Notas
- En Microsoft Entra registra una aplicación con una URI de redirección de tipo Web. Para un inquilino propio, marca **Use custom OAuth 2.0 provider** y define \`MS_LIVE_AUTH_URL\`, \`MS_LIVE_TOKEN_URL\` y \`MS_LIVE_USER_URL\`.`,
    oauth_twitter: `### Notas
- X usa OAuth 1.0a: el **Client ID** es la API Key y el **Client Secret** el API Key Secret de tu app.`,
    oauth_google: `### Notas
- Crea un «ID de cliente de OAuth» de tipo «Aplicación web» y agrega la URL de retorno en «URIs de redireccionamiento autorizados».`,
    oauth_github: `### Notas
- En GitHub: Settings → Developer settings → OAuth Apps → New OAuth App. La «Authorization callback URL» es la URL de retorno.`,

    adldap: `### Active Directory
En AD el usuario inicia sesión con su nombre corto (\`sAMAccountName\`); OpenFactory agrega **Account Suffix**. Ejemplo:
@@adldap.config
Marca **Map Group to Role** para asignar el rol según los grupos de AD.`,

    v8js: `### Notas
- Corre dentro de Node (node:vm en un worker), sin programas extra. \`platform.api\` es síncrono, como en DreamFactory.`,
    nodejs: `### Notas
- \`platform.api.get/post/...\` devuelven promesas: usa \`await\`. \`require\` carga módulos de \`DF_SCRIPTING_PATHS\`.`,
    typescript: `### Notas
- Se compila con esbuild antes de correr; \`event\` y \`platform\` ya tienen tipos.`,
    python: `### Notas
- El script es el cuerpo de una función: escríbelo sin sangría extra. \`platform.api.post(...)\` devuelve una respuesta HTTP: usa \`json.loads(r.read())\`.`,
    php: `### Notas
- Usa el \`php\` de línea de comandos. \`$platform['api']\` llama a otros servicios.`,
    go: `### Notas
- Necesita Go 1.21 o superior. Se compila al guardar (si no compila, el error indica la línea) y el binario queda en caché.`,
    rust: `### Notas
- Necesita Rust con \`cargo\`. La primera compilación descarga \`serde_json\` y tarda; luego queda en caché.`,

    kafka: `### Notas
- **Consumer group** reparte los mensajes entre varias instancias de OpenFactory. Una suscripción entre barras (\`/orders\\..*/\`) es una expresión regular.
- Para Confluent Cloud o MSK: **Use TLS**, **SASL mechanism** (\`plain\`, \`scram-sha-256\` o \`scram-sha-512\`), usuario y contraseña.`,
    rabbitmq: `### Notas
- **Default exchange** publica en un exchange (con \`routing_key\` en el cuerpo) en lugar de una cola. **Prefetch** limita los mensajes en proceso a la vez.
- \`GET /api/v2/{name}/consume/{topic}?limit=10\` lee mensajes a pedido.`,
    nats: `### Notas
- **Publish with JetStream** guarda los mensajes en un stream (créalo antes). **Queue group** evita que cada instancia reciba una copia.
- \`POST /api/v2/{name}/request/<subject>\` hace request/reply: si el script de la suscripción responde con \`event.setResponse(...)\`, esa es la respuesta.`,
    redis_streams: `### Notas
- Con **Consumer group** los mensajes se reparten y se confirman con XACK; sin grupo, cada instancia lee todo. **Max length** recorta el stream.
- \`GET /api/v2/{name}/consume/{topic}?group=<grupo>\` lee a pedido.`,
    aws_sqs: `### Notas
- En AWS deja **Endpoint** vacío y usa una clave IAM con permisos de SQS. El segundo comando crea la cola en ElasticMQ.
- Si el script falla, el mensaje reaparece al vencer el visibility timeout.`,

    aws_sns: `Publica notificaciones en tópicos de Amazon SNS (estándar o FIFO), compatible también con la API de df-aws de DreamFactory.

### Levantarlo en local
Con moto (emulador de AWS), y el tópico creado con el AWS CLI:
@@docker

### Configurarlo
@@config
En AWS deja **Endpoint** vacío y usa una clave IAM con permiso \`sns:Publish\`.

### Usarlo
@@usage
\`GET /api/v2/{name}/topic\` lista los tópicos. Para procesar lo que llega a un tópico, suscribe una cola SQS (y usa un servicio Amazon SQS con **Subscriptions**) o un webhook.`,

    webhook: `Recibe llamadas de otros sistemas (GitHub, Stripe, Slack, Shopify, WhatsApp...) en una URL de OpenFactory, valida la firma y corre tus scripts.

### Configurarlo
1. Elige **Authentication**: \`github\`, \`stripe\`, \`slack\`, \`hmac_sha256\` (Shopify y otros que firman con HMAC), \`token\` (token compartido; Meta/WhatsApp), \`api_key\` o \`none\`.
2. Pega el **Secret** que te da el proveedor (o invéntalo y cópialo allá).
3. **Endpoints** (opcional) agrega nombres como \`orders\` para tener un script por cada uno.
4. Guarda y registra esta URL en el proveedor:
@@url

### Procesarlo
Crea en **Scripts** el evento \`{name}.post.pre_process\` (o \`{name}.<endpoint>.post.pre_process\`):
@@script
Con **Puede modificar el evento**, \`event.setResponse(...)\` responde al proveedor. Para trabajo largo usa el evento \`{name}.post\`, que corre después de responder.

### Probarlo
@@test
Un administrador conectado puede llamar sin firma desde **API Docs**.`,

    graphql: `Una API GraphQL sobre tus bases de datos (o un proxy a otro servidor GraphQL), con los mismos roles que la API REST.

### Configurarlo
1. **Mode** \`database\`: elige en **Database services** una o más bases ya creadas. El esquema se arma solo con sus tablas y relaciones.
2. **Read only** quita las mutaciones; **Max records** limita \`limit\`.
3. **Mode** \`remote\`: pon la **URL** del otro servidor y sus **Headers** (por ejemplo \`Authorization\`).
4. Guarda y dale acceso en **Roles** al servicio \`{name}\` y a las bases que usa.

### Consultas
Por cada tabla hay una lista con \`filter\`, \`order\`, \`limit\` y \`offset\`, \`<tabla>_count\`, \`<tabla>_by_pk\` y las mutaciones \`insert_\`, \`update_\` y \`delete_\`. Las relaciones son campos anidados:
@@query

### Usarlo
@@usage
Cualquier cliente GraphQL sirve (Apollo, urql, Postman, Insomnia) con la cabecera \`X-DreamFactory-API-Key\`.`,

    grpc: `Llama a un servidor gRPC desde la API REST y desde scripts: pegas el \`.proto\`, y cada método queda en \`/api/v2/{name}/<paquete.Servicio>/<Método>\`.

### Levantarlo en local
Un servidor de prueba con métodos de ejemplo (su \`.proto\` está en github.com/moul/pb, carpeta grpcbin):
@@docker

### Configurarlo
1. **Address**: \`host:puerto\` del servidor. **Use TLS** si es \`https\`.
2. **Proto definition**: pega el \`.proto\` (los tipos \`google/protobuf/*\` ya vienen incluidos). Se valida al guardar. Ejemplo:
@@proto
3. **Metadata**: cabeceras fijas para cada llamada (por ejemplo \`authorization\`).
4. Guarda: la tarjeta **Métodos** de arriba lista lo que encontró.

### Usarlo
@@usage
Streaming del servidor responde \`{ "resource": [...] }\`; streaming del cliente o bidireccional recibe \`{ "messages": [...] }\`. Los errores gRPC pasan a HTTP (NOT_FOUND → 404, UNAVAILABLE → 503...).`,

    mcp: `Convierte tus servicios en herramientas para agentes de IA (Claude, Cursor, VS Code, ChatGPT y cualquier cliente MCP), respetando los roles.

### Configurarlo
1. En **Services** elige qué exponer. Las bases de datos dan herramientas para listar tablas, describirlas y consultar; los demás servicios dan una herramienta para llamar sus rutas.
2. **Read only** (marcado por defecto) no publica herramientas para crear, cambiar o borrar.
3. **Instructions**: lo que el agente debe saber (para qué es cada base, reglas del negocio).
4. Crea una **App** con un rol acotado solo para el agente y usa su API key, no la del administrador.

### Conectar un cliente
Claude Code:
@@claude
Claude Desktop, Cursor, VS Code y otros (\`mcp.json\` o la configuración de servidores MCP):
@@client

### Probarlo
@@test
La tarjeta de arriba muestra las herramientas que ve tu sesión.`,

    ai: `Conecta OpenFactory con un modelo de IA (Anthropic Claude, OpenAI, Google Gemini, Mistral, Ollama o cualquier API compatible con OpenAI) para usarlo desde la API, los scripts y el asistente de Scripts.

### Configurarlo
@@config
- La **API Key** se guarda cifrada. **System Prompt** se agrega a cada conversación.
- **Allow Model Per Request** deja elegir el modelo en cada llamada.

### Levantarlo en local (sin API key)
@@ollama

### Usarlo
@@usage
Agrega \`"stream": true\` para recibir la respuesta en vivo (SSE). Desde un script en Node.js:
@@script`,

    rws: `Pone una API HTTP externa detrás de OpenFactory: tus apps llaman a \`/api/v2/{name}/...\` y OpenFactory reenvía a la URL base, con roles, caché, scripts y cabeceras secretas que el cliente no ve.

### Configurarlo
@@config
- **Parameters** y **Headers** se agregan a cada llamada (por ejemplo una API key del proveedor), según el verbo que elijas.
- **Data Retrieval Caching Enabled** guarda las respuestas GET los minutos que digas.
- En **Definición del servicio** puedes pegar el OpenAPI del proveedor para verlo en API Docs.

### Usarlo
@@usage`,

    soap: `Expone un servicio web SOAP como API REST en JSON: OpenFactory lee el WSDL y cada operación queda en \`/api/v2/{name}/<operación>\`.

### Configurarlo
@@config
- **Endpoint** cambia la dirección del WSDL. **Options** acepta \`login\`/\`password\` (Basic), \`wsse_username\`/\`wsse_password\` (WS-Security) y \`timeout\`.
- **SOAP Headers** agrega encabezados SOAP con \`name\`, \`namespace\` y \`data\`.

### Usarlo
@@usage
Un SOAP Fault responde 400 o 500 con \`faultcode\` y \`detail\`.`,
  },
};

export default es;
