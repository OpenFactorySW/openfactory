import type { GuideTexts } from './index';

/** Guias em português do Brasil. Veja guides/index.ts para o formato. */
const ptBR: GuideTexts = {
  families: {
    sql: `Publica um banco de dados {label} como API REST: tabelas, views, procedures e funções, com filtros, relacionamentos, lotes e controle de acesso por papel.

### Subir localmente
Se você não tem um servidor à mão, suba um com Docker:
@@docker

### Configurar
1. Em **Informações**, defina um **Nome** curto (vira o caminho \`/api/v2/{name}\`).
2. Em **Configurações**, preencha os dados de conexão. Com o contêiner acima:
@@config
3. Salve. O OpenFactory testa a conexão e lê o esquema; se algo falhar, a mensagem diz o quê.
4. Dê acesso em **Papéis** (serviço \`{name}\`, componente \`_table/*\` ou \`*\`) e crie um **App** com esse papel para ter uma API key.

### Usar
@@usage
A partir de um script (por exemplo \`{name}._table.{table}.post.pre_process\`) você pode alterar os dados antes de salvá-los:
@@script
Tabelas, campos e relacionamentos são vistos e editados em **Esquema**, e todos os endpoints estão em **API Docs**.`,

    nosql: `Publica {label} com a mesma API de tabelas dos bancos SQL: \`_table\` para ler e gravar documentos e \`_schema\` para listar ou criar coleções, com filtros, \`fields\`, \`limit\`/\`offset\`, lotes e controle de acesso por papel.

### Subir localmente
@@docker

### Configurar
1. Em **Informações**, defina um **Nome** (o caminho será \`/api/v2/{name}\`).
2. Em **Configurações**, com o contêiner acima:
@@config
3. Salve e dê acesso ao serviço \`{name}\` em **Papéis**.

### Usar
@@usage`,

    file: `Expõe um armazenamento de arquivos como API: listar pastas, enviar, baixar, mover e apagar arquivos, e servir caminhos públicos sem autenticação.

### Subir localmente
@@docker

### Configurar
1. Em **Informações**, defina um **Nome** (o caminho será \`/api/v2/{name}\`).
2. Em **Configurações**:
@@config
3. **Public Path** são as pastas servidas sem API key em \`{base}/{name}/<caminho>\` (útil para imagens ou arquivos de um app web). Deixe vazio se tudo for privado.
4. Salve e dê acesso em **Papéis**. Em **Arquivos** você pode navegar pelo conteúdo.

### Usar
@@usage`,

    email: `Envia e-mails pela API ou por scripts, com modelos de **Modelos de e-mail** e variáveis como \`{primeiro_nome}\` no assunto e no corpo.

### Subir localmente
Para testar sem enviar e-mails de verdade, use o Mailpit: ele recebe tudo por SMTP e mostra no navegador.
@@docker

### Configurar
@@config
@@env

### Usar
@@usage
Com \`"template": "<nome do modelo>"\` usa-se um modelo no lugar de \`subject\` e \`body_text\`/\`body_html\`. Este serviço também pode ser escolhido em **Configurações → E-mail** para convites, cadastro e recuperação de senha.`,

    cache: `Um armazenamento chave-valor para guardar dados com validade (câmbio, tokens, resultados caros) pela API ou por scripts.

### Subir localmente
@@docker

### Configurar
@@config
**Default TTL** é em minutos, como no DreamFactory.

### Usar
@@usage
\`?ttl=\` muda a validade (minutos), \`?forever=true\` não expira e \`?clear=true\` em um GET lê e apaga.`,

    oauth: `Permite que os usuários entrem com a conta do {provider}. Na primeira vez, é criado um usuário no OpenFactory com o papel que você escolher.

### Configurar
1. No console do {provider} ([{console}]({console})) crie um aplicativo OAuth.
2. Registre como URL de retorno (callback) a página que conclui o login, por exemplo:
@@redirect
3. Copie o **Client ID** e o **Client Secret** para **Configurações** e coloque a mesma URL em **Redirect URL**.
4. Escolha o **Default Role** (ou um papel por app em **Role per App**). Salve.

### Usar
@@usage
A tela de login dos apps mostra o botão do {provider} automaticamente. \`POST /api/v2/{name}/sso\` com um token do provedor faz login sem redirecionamento (apps móveis).`,

    ldap: `Faz login com usuários de um diretório. Na primeira vez, é criado um usuário "sombra" no OpenFactory com o papel correspondente aos seus grupos.

### Subir localmente
@@docker

### Configurar
@@config
- **Default Role** é atribuído se nenhum grupo coincidir; **Group to Role Map** atribui um papel por grupo (DN).
- **Username**/**Password** é uma conta de serviço para buscar usuários e grupos; a senha é guardada criptografada.
- Com \`ldaps://\` e um certificado próprio, defina \`LDAP_TLS_REJECT_UNAUTHORIZED=false\` no \`.env\`.

### Usar
@@usage
\`GET /api/v2/{name}/user\` e \`/group\` buscam no diretório. A tela de login oferece o serviço na lista de provedores.`,

    script: `Um serviço cujo código é um script: cada chamada a \`/api/v2/{name}\` executa o script e responde o que ele retorna. Serve para lógica própria, integrações ou endpoints que combinam vários serviços.

### Requisitos
Executa com \`{program}\` no servidor (variável \`{env}\` para trocar o programa). A tela **Scripts** mostra a versão instalada e avisa se estiver faltando.

### Configurar
1. Em **Informações**, defina um **Nome** (o caminho será \`/api/v2/{name}\`).
2. Em **Configurações**, escreva o script. Um exemplo que soma dois parâmetros:
@@code
3. Salve e dê acesso em **Papéis**.

### Usar
@@usage
O script recebe \`event\` (\`request\` com \`method\`, \`parameters\`, \`payload\` e \`headers\`; \`resource\` com o resto do caminho) e \`platform\` (\`platform.api\` para chamar outros serviços com a mesma sessão, \`platform.session\`, \`platform.config\`).`,

    broker: `Publica mensagens no {label} pela API ou por scripts e, com **Subscriptions**, executa um script para cada mensagem que chega.

### Subir localmente
@@docker

### Configurar
@@config
- **Subscriptions**: o que o OpenFactory escuta em segundo plano. Ao salvar, o cartão acima mostra se está **Escutando**.
- **Run scripts as app**: o app cujo papel os scripts usam para chamar outros serviços.
- **On script error**: \`retry\` tenta de novo a mensagem se o script falhar; \`discard\` a descarta.

### Publicar
@@publish
A partir de um script de outro serviço:
@@fromscript

### Processar cada mensagem
Crie em **Scripts** o evento \`{name}.message.post.pre_process\` (ou \`{name}.message.{topic}.post.pre_process\` para um só):
@@script
Para testar sem o broker, um administrador pode chamar \`POST /api/v2/{name}/message/{topic}\` com uma mensagem de exemplo.`,

    pending: `Este tipo de serviço está no catálogo para manter a compatibilidade com o DreamFactory, mas o OpenFactory ainda não o implementa: ele pode ser criado, e suas chamadas respondem 501 (Not Implemented).`,
  },

  types: {
    mysql: `### Observações
- Funciona com MySQL 5.7+ e MariaDB 10+. **Session Modes** e **Use Strict Mode** são aplicados ao conectar.`,
    pgsql: `### Observações
- **Schema** escolhe o esquema (\`public\` por padrão). Use **SSL Mode** \`require\` para servidores na nuvem.`,
    memsql: `### Observações
- O SingleStore usa o protocolo do MySQL; para testar localmente serve o MariaDB, como no exemplo.`,
    sqlsrv: `### Observações
- Usa o cliente tedious (incluído, sem drivers extras). Com certificado próprio, marque **Trust Server Certificate**; para Azure SQL, marque **Encrypt**.`,
    oracle: `### Observações
- Usa oracledb no modo Thin: não precisa de Instant Client. A conexão aceita **Service Name**, **SID** ou um descritor **TNS** completo.
- O contêiner leva um ou dois minutos para ficar pronto na primeira vez.`,
    firebird: `### Observações
- Requer Firebird 3 ou superior com \`WireCrypt = Enabled\` (não \`Required\`) e \`AuthServer = Srp256, Srp, Legacy_Auth\`; o contêiner de exemplo já configura isso.`,
    ibmdb2: `### Observações
- O driver \`ibm_db\` é opcional: instale-o com o primeiro comando acima (ele baixa o IBM Data Server Driver). O contêiner leva vários minutos para criar o banco.`,
    informix: `### Observações
- Conecta por DRDA (porta 9089) com \`ibm_db\`, que deve ser instalado à parte (primeiro comando acima). Os nomes de tabelas e colunas ficam em minúsculas.`,
    sqlanywhere: `### Subir localmente
Não há imagem pública do servidor. Instale o driver e as bibliotecas cliente da SAP na máquina do OpenFactory:
@@install`,
    sqlite: `Publica um banco SQLite como API REST: tabelas, views, filtros, relacionamentos, lotes e controle de acesso por papel. Não precisa de servidor: é um arquivo.

### Configurar
1. Em **Informações**, defina um **Nome** (o caminho será \`/api/v2/{name}\`).
2. Em **Configurações**, **Database** é o arquivo. Um nome simples é criado em \`storage/databases\` (variável \`DF_SQLITE_STORAGE\`); também aceita um caminho absoluto.
@@config
3. Salve. Se o arquivo não existir, ele é criado vazio; as tabelas são criadas em **Esquema**.

### Usar
@@sql.usage`,

    mongodb: `### Observações
- Use **Connection String** (\`mongodb://\`, ou \`mongodb+srv://\` para o Atlas) ou os campos separados de host, porta e banco. A tabela é a coleção e o id é \`_id\`.`,
    couchdb: `### Observações
- Cada banco do CouchDB é uma tabela; o id é \`_id\` e as atualizações precisam de \`_rev\`.`,
    aws_dynamodb: `### Observações
- **Region** é obrigatória. Na AWS use uma chave IAM com permissões de DynamoDB; localmente, a variável \`AWS_ENDPOINT_URL_DYNAMODB\` aponta para o DynamoDB Local.`,
    azure_table: `### Observações
- No Azure use o nome e a chave da conta de armazenamento. Com o Azurite, os dados acima são a conta de desenvolvimento padrão. O id é \`PartitionKey\` + \`RowKey\`.`,
    azure_documentdb: `### Observações
- O banco de dados deve existir. Os contêineres novos usam \`/id\` como chave de partição.`,
    cassandra: `### Observações
- O keyspace deve existir (o segundo comando o cria). Se o datacenter não se chamar \`datacenter1\`, defina \`local_data_center\` em **Options**.
- O CQL não aceita OR, NOT nem \`!=\` nos filtros.`,
    couchbase: `### Observações
- Depois de subir o contêiner, abra http://localhost:8091, crie o cluster e um bucket. Cada bucket é uma tabela; os serviços kv, n1ql e index devem estar ativos.`,

    local_file: `### Observações
- Guarda na pasta \`storage\` do OpenFactory (variável \`DF_MANAGED_STORAGE_PATH\`). **Root Folder** vazio usa \`storage/app\`; um caminho relativo fica dentro de \`storage\` e um absoluto é usado como está.`,
    aws_s3: `### Observações
- Na AWS use uma chave IAM com permissões no bucket (**Container**). Para MinIO ou outro compatível com S3, defina \`AWS_ENDPOINT_URL_S3\` no \`.env\` e crie o bucket no console do MinIO (http://localhost:9001).`,
    azure_blob: `### Observações
- No Azure use o nome e a chave da conta. Com o Azurite, \`AZURE_STORAGE_ENDPOINT\` no \`.env\` aponta para o emulador.`,
    sftp_file: `### Observações
- Você pode usar senha ou **Private Key**. **Host Finger Print** verifica a identidade do servidor (recomendado em produção).`,
    gridfs: `### Observações
- Guarda os arquivos dentro do MongoDB, no bucket GridFS **Bucket Name** (\`fs\` por padrão).`,

    local_email: `### Observações
- Usa a configuração do \`.env\`: \`MAIL_DRIVER=sendmail\` (com \`SENDMAIL_DEFAULT_COMMAND\`) ou \`smtp\` com \`MAIL_HOST\`, \`MAIL_PORT\`, \`MAIL_USERNAME\`, \`MAIL_PASSWORD\` e \`MAIL_ENCRYPTION\`. O remetente vem de \`MAIL_FROM_ADDRESS\` e \`MAIL_FROM_NAME\`.`,
    smtp_email: `### Observações
- Em produção use o servidor SMTP do seu provedor (porta 587 com \`tls\` ou 465 com \`ssl\`). O Mailpit não pede usuário nem senha.`,
    mailgun_email: `### Observações
- **Mailgun Domain** e **API Key** vêm do painel do Mailgun. Para a região da Europa, defina \`MAILGUN_ENDPOINT=api.eu.mailgun.net\` no \`.env\`.`,
    mandrill_email: `### Observações
- Cole a **API Key** do Mandrill (Mailchimp Transactional).`,
    sparkpost_email: `### Observações
- Cole uma **API Key** do SparkPost com permissão de envio.`,
    aws_ses: `### Observações
- Chave IAM com a permissão \`ses:SendRawEmail\` e a **Region** onde você verificou o domínio ou o remetente. \`AWS_ENDPOINT_URL_SES\` permite usar um emulador.`,

    cache_local: `### Observações
- **Store** escolhe onde guardar: \`file\` (em \`storage\`), \`array\` (memória, perde ao reiniciar), \`redis\` ou \`memcached\` (usam as variáveis \`REDIS_*\` ou \`MEMCACHED_*\` do \`.env\`).`,
    cache_redis: `### Observações
- **Database Index** separa os dados se o Redis for compartilhado.`,

    'oauth_microsoft-live': `### Observações
- No Microsoft Entra, registre um aplicativo com um URI de redirecionamento do tipo Web. Para um locatário próprio, marque **Use custom OAuth 2.0 provider** e defina \`MS_LIVE_AUTH_URL\`, \`MS_LIVE_TOKEN_URL\` e \`MS_LIVE_USER_URL\`.`,
    oauth_twitter: `### Observações
- O X usa OAuth 1.0a: o **Client ID** é a API Key e o **Client Secret** é o API Key Secret do seu app.`,
    oauth_google: `### Observações
- Crie um "ID do cliente OAuth" do tipo "Aplicativo da Web" e adicione a URL de retorno em "URIs de redirecionamento autorizados".`,
    oauth_github: `### Observações
- No GitHub: Settings → Developer settings → OAuth Apps → New OAuth App. A "Authorization callback URL" é a URL de retorno.`,

    adldap: `### Active Directory
No AD o usuário entra com o nome curto (\`sAMAccountName\`); o OpenFactory acrescenta o **Account Suffix**. Exemplo:
@@adldap.config
Marque **Map Group to Role** para atribuir o papel conforme os grupos do AD.`,

    v8js: `### Observações
- Roda dentro do Node (node:vm em um worker), sem programas extras. \`platform.api\` é síncrono, como no DreamFactory.`,
    nodejs: `### Observações
- \`platform.api.get/post/...\` retornam promises: use \`await\`. \`require\` carrega módulos de \`DF_SCRIPTING_PATHS\`.`,
    typescript: `### Observações
- É compilado com esbuild antes de rodar; \`event\` e \`platform\` já têm tipos.`,
    python: `### Observações
- O script é o corpo de uma função: escreva sem indentação extra. \`platform.api.post(...)\` retorna uma resposta HTTP: use \`json.loads(r.read())\`.`,
    php: `### Observações
- Usa o \`php\` de linha de comando. \`$platform['api']\` chama outros serviços.`,
    go: `### Observações
- Precisa do Go 1.21 ou superior. É compilado ao salvar (se não compilar, o erro indica a linha) e o binário fica em cache.`,
    rust: `### Observações
- Precisa do Rust com \`cargo\`. A primeira compilação baixa o \`serde_json\` e demora; depois fica em cache.`,

    kafka: `### Observações
- **Consumer group** distribui as mensagens entre várias instâncias do OpenFactory. Uma assinatura entre barras (\`/orders\\..*/\`) é uma expressão regular.
- Para Confluent Cloud ou MSK: **Use TLS**, **SASL mechanism** (\`plain\`, \`scram-sha-256\` ou \`scram-sha-512\`), usuário e senha.`,
    rabbitmq: `### Observações
- **Default exchange** publica em um exchange (com \`routing_key\` no corpo) em vez de uma fila. **Prefetch** limita as mensagens em processamento ao mesmo tempo.
- \`GET /api/v2/{name}/consume/{topic}?limit=10\` lê mensagens sob demanda.`,
    nats: `### Observações
- **Publish with JetStream** guarda as mensagens em um stream (crie-o antes). **Queue group** evita que cada instância receba uma cópia.
- \`POST /api/v2/{name}/request/<subject>\` faz request/reply: se o script da assinatura responder com \`event.setResponse(...)\`, essa é a resposta.`,
    redis_streams: `### Observações
- Com **Consumer group** as mensagens são distribuídas e confirmadas com XACK; sem grupo, cada instância lê tudo. **Max length** corta o stream.
- \`GET /api/v2/{name}/consume/{topic}?group=<grupo>\` lê sob demanda.`,
    aws_sqs: `### Observações
- Na AWS deixe **Endpoint** vazio e use uma chave IAM com permissões de SQS. O segundo comando cria a fila no ElasticMQ.
- Se o script falhar, a mensagem reaparece quando o visibility timeout vence.`,

    aws_sns: `Publica notificações em tópicos do Amazon SNS (padrão ou FIFO), compatível também com a API df-aws do DreamFactory.

### Subir localmente
Com o moto (emulador da AWS), criando o tópico com o AWS CLI:
@@docker

### Configurar
@@config
Na AWS deixe **Endpoint** vazio e use uma chave IAM com a permissão \`sns:Publish\`.

### Usar
@@usage
\`GET /api/v2/{name}/topic\` lista os tópicos. Para processar o que chega a um tópico, assine uma fila SQS (e use um serviço Amazon SQS com **Subscriptions**) ou um webhook.`,

    webhook: `Recebe chamadas de outros sistemas (GitHub, Stripe, Slack, Shopify, WhatsApp...) em uma URL do OpenFactory, valida a assinatura e executa seus scripts.

### Configurar
1. Escolha **Authentication**: \`github\`, \`stripe\`, \`slack\`, \`hmac_sha256\` (Shopify e outros que assinam com HMAC), \`token\` (token compartilhado; Meta/WhatsApp), \`api_key\` ou \`none\`.
2. Cole o **Secret** que o provedor fornece (ou invente um e copie lá).
3. **Endpoints** (opcional) adiciona nomes como \`orders\` para ter um script para cada um.
4. Salve e registre esta URL no provedor:
@@url

### Processar
Crie em **Scripts** o evento \`{name}.post.pre_process\` (ou \`{name}.<endpoint>.post.pre_process\`):
@@script
Com **Pode modificar o evento**, \`event.setResponse(...)\` responde ao provedor. Para trabalho longo use o evento \`{name}.post\`, que roda depois de responder.

### Testar
@@test
Um administrador conectado pode chamar sem assinatura pelo **API Docs**.`,

    graphql: `Uma API GraphQL sobre seus bancos de dados (ou um proxy para outro servidor GraphQL), com os mesmos papéis da API REST.

### Configurar
1. **Mode** \`database\`: escolha em **Database services** um ou mais bancos já criados. O esquema é montado com suas tabelas e relacionamentos.
2. **Read only** remove as mutations; **Max records** limita o \`limit\`.
3. **Mode** \`remote\`: informe a **URL** do outro servidor e seus **Headers** (por exemplo \`Authorization\`).
4. Salve e dê acesso em **Papéis** ao serviço \`{name}\` e aos bancos que ele usa.

### Consultas
Cada tabela tem uma lista com \`filter\`, \`order\`, \`limit\` e \`offset\`, \`<tabela>_count\`, \`<tabela>_by_pk\` e as mutations \`insert_\`, \`update_\` e \`delete_\`. Os relacionamentos são campos aninhados:
@@query

### Usar
@@usage
Qualquer cliente GraphQL serve (Apollo, urql, Postman, Insomnia) com o cabeçalho \`X-DreamFactory-API-Key\`.`,

    grpc: `Chama um servidor gRPC pela API REST e por scripts: você cola o \`.proto\`, e cada método fica em \`/api/v2/{name}/<pacote.Serviço>/<Método>\`.

### Subir localmente
Um servidor de teste com métodos de exemplo (o \`.proto\` está em github.com/moul/pb, pasta grpcbin):
@@docker

### Configurar
1. **Address**: \`host:porta\` do servidor. **Use TLS** se ele usar TLS.
2. **Proto definition**: cole o \`.proto\` (os tipos \`google/protobuf/*\` já vêm incluídos). É validado ao salvar. Exemplo:
@@proto
3. **Metadata**: cabeçalhos fixos para cada chamada (por exemplo \`authorization\`).
4. Salve: o cartão **Métodos** acima lista o que foi encontrado.

### Usar
@@usage
Streaming do servidor responde \`{ "resource": [...] }\`; streaming do cliente ou bidirecional recebe \`{ "messages": [...] }\`. Os erros gRPC viram HTTP (NOT_FOUND → 404, UNAVAILABLE → 503...).`,

    mcp: `Transforma seus serviços em ferramentas para agentes de IA (Claude, Cursor, VS Code, ChatGPT e qualquer cliente MCP), respeitando os papéis.

### Configurar
1. Em **Services**, escolha o que expor. Os bancos de dados dão ferramentas para listar tabelas, descrevê-las e consultar; os demais serviços dão uma ferramenta para chamar suas rotas.
2. **Read only** (marcado por padrão) não publica ferramentas para criar, alterar ou apagar.
3. **Instructions**: o que o agente deve saber (para que serve cada banco, regras do negócio).
4. Crie um **App** com um papel restrito só para o agente e use a API key dele, não a do administrador.

### Conectar um cliente
Claude Code:
@@claude
Claude Desktop, Cursor, VS Code e outros (\`mcp.json\` ou a configuração de servidores MCP):
@@client

### Testar
@@test
O cartão acima mostra as ferramentas que sua sessão vê.`,

    ai: `Conecta o OpenFactory a um modelo de IA (Anthropic Claude, OpenAI, Google Gemini, Mistral, Ollama ou qualquer API compatível com a OpenAI) para usá-lo pela API, por scripts e no assistente de Scripts.

### Configurar
@@config
- A **API Key** é guardada criptografada. **System Prompt** é adicionado a cada conversa.
- **Allow Model Per Request** permite escolher o modelo em cada chamada.

### Subir localmente (sem API key)
@@ollama

### Usar
@@usage
Adicione \`"stream": true\` para receber a resposta ao vivo (SSE). A partir de um script em Node.js:
@@script`,

    rws: `Coloca uma API HTTP externa atrás do OpenFactory: seus apps chamam \`/api/v2/{name}/...\` e o OpenFactory repassa para a URL base, com papéis, cache, scripts e cabeçalhos secretos que o cliente não vê.

### Configurar
@@config
- **Parameters** e **Headers** são adicionados a cada chamada (por exemplo uma API key do provedor), conforme o verbo que você escolher.
- **Data Retrieval Caching Enabled** guarda as respostas GET pelos minutos que você definir.
- Em **Definição do serviço** você pode colar o OpenAPI do provedor para vê-lo no API Docs.

### Usar
@@usage`,

    soap: `Expõe um web service SOAP como API REST em JSON: o OpenFactory lê o WSDL e cada operação fica em \`/api/v2/{name}/<operação>\`.

### Configurar
@@config
- **Endpoint** muda o endereço do WSDL. **Options** aceita \`login\`/\`password\` (Basic), \`wsse_username\`/\`wsse_password\` (WS-Security) e \`timeout\`.
- **SOAP Headers** adiciona cabeçalhos SOAP com \`name\`, \`namespace\` e \`data\`.

### Usar
@@usage
Um SOAP Fault responde 400 ou 500 com \`faultcode\` e \`detail\`.`,
  },
};

export default ptBR;
