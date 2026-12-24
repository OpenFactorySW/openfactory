import type { GuideTexts } from './index';

/** Guides en français. Voir guides/index.ts pour le format. */
const fr: GuideTexts = {
  families: {
    sql: `Publie une base de données {label} sous forme d'API REST : tables, vues, procédures et fonctions, avec filtres, relations, lots et contrôle d'accès par rôle.

### Le lancer en local
Si vous n'avez pas de serveur sous la main, lancez-en un avec Docker :
@@docker

### Le configurer
1. Dans **Informations**, saisissez un **Nom** court (il devient le chemin \`/api/v2/{name}\`).
2. Dans **Configuration**, renseignez la connexion. Avec le conteneur ci-dessus :
@@config
3. Enregistrez. OpenFactory teste la connexion et lit le schéma ; en cas d'échec, le message indique pourquoi.
4. Donnez l'accès dans **Rôles** (service \`{name}\`, composant \`_table/*\` ou \`*\`) et créez une **App** avec ce rôle pour obtenir une clé d'API.

### L'utiliser
@@usage
Depuis un script (par exemple \`{name}._table.{table}.post.pre_process\`), vous pouvez modifier les données avant leur enregistrement :
@@script
Les tables, champs et relations se consultent et se modifient dans **Schéma**, et tous les endpoints sont dans **API Docs**.`,

    nosql: `Publie {label} avec la même API de tables que les bases SQL : \`_table\` pour lire et écrire des documents et \`_schema\` pour lister ou créer des collections, avec filtres, \`fields\`, \`limit\`/\`offset\`, lots et contrôle d'accès par rôle.

### Le lancer en local
@@docker

### Le configurer
1. Dans **Informations**, saisissez un **Nom** (le chemin sera \`/api/v2/{name}\`).
2. Dans **Configuration**, avec le conteneur ci-dessus :
@@config
3. Enregistrez et donnez l'accès au service \`{name}\` dans **Rôles**.

### L'utiliser
@@usage`,

    file: `Expose un stockage de fichiers sous forme d'API : lister les dossiers, envoyer, télécharger, déplacer et supprimer des fichiers, et servir des chemins publics sans authentification.

### Le lancer en local
@@docker

### Le configurer
1. Dans **Informations**, saisissez un **Nom** (le chemin sera \`/api/v2/{name}\`).
2. Dans **Configuration** :
@@config
3. **Public Path** liste les dossiers servis sans clé d'API à \`{base}/{name}/<chemin>\` (utile pour les images ou fichiers d'une app web). Laissez vide si tout est privé.
4. Enregistrez et donnez l'accès dans **Rôles**. Vous pouvez parcourir le contenu dans **Fichiers**.

### L'utiliser
@@usage`,

    email: `Envoie des e-mails depuis l'API ou des scripts, avec les modèles de **Modèles d'e-mail** et des variables comme \`{prenom}\` dans l'objet et le corps.

### Le lancer en local
Pour tester sans envoyer de vrais e-mails, utilisez Mailpit : il reçoit tout en SMTP et l'affiche dans le navigateur.
@@docker

### Le configurer
@@config
@@env

### L'utiliser
@@usage
Avec \`"template": "<nom du modèle>"\`, un modèle remplace \`subject\` et \`body_text\`/\`body_html\`. Ce service peut aussi être choisi dans **Configuration → E-mail** pour les invitations, l'inscription et la réinitialisation du mot de passe.`,

    cache: `Un stockage clé-valeur pour conserver des données avec une expiration (taux de change, jetons, résultats coûteux) depuis l'API ou des scripts.

### Le lancer en local
@@docker

### Le configurer
@@config
**Default TTL** est en minutes, comme dans DreamFactory.

### L'utiliser
@@usage
\`?ttl=\` change l'expiration (minutes), \`?forever=true\` n'expire jamais et \`?clear=true\` sur un GET lit puis supprime.`,

    oauth: `Permet aux utilisateurs de se connecter avec leur compte {provider}. La première fois, un utilisateur est créé dans OpenFactory avec le rôle choisi.

### Le configurer
1. Dans la console {provider} ([{console}]({console})), créez une application OAuth.
2. Enregistrez comme URL de retour (callback) la page qui termine la connexion, par exemple :
@@redirect
3. Copiez le **Client ID** et le **Client Secret** dans **Configuration**, et saisissez la même URL dans **Redirect URL**.
4. Choisissez le **Default Role** (ou un rôle par app dans **Role per App**). Enregistrez.

### L'utiliser
@@usage
L'écran de connexion des apps affiche automatiquement le bouton {provider}. \`POST /api/v2/{name}/sso\` avec un jeton du fournisseur connecte sans redirection (apps mobiles).`,

    ldap: `Connecte les utilisateurs d'un annuaire. La première fois, un utilisateur « fantôme » est créé dans OpenFactory avec le rôle correspondant à ses groupes.

### Le lancer en local
@@docker

### Le configurer
@@config
- **Default Role** est attribué si aucun groupe ne correspond ; **Group to Role Map** attribue un rôle par groupe (DN).
- **Username**/**Password** est un compte de service pour chercher les utilisateurs et les groupes ; le mot de passe est stocké chiffré.
- Avec \`ldaps://\` et un certificat auto-signé, définissez \`LDAP_TLS_REJECT_UNAUTHORIZED=false\` dans \`.env\`.

### L'utiliser
@@usage
\`GET /api/v2/{name}/user\` et \`/group\` cherchent dans l'annuaire. L'écran de connexion propose le service dans la liste des fournisseurs.`,

    script: `Un service dont le code est un script : chaque appel à \`/api/v2/{name}\` exécute le script et renvoie ce qu'il retourne. Pour une logique propre, des intégrations ou des endpoints qui combinent plusieurs services.

### Prérequis
Il s'exécute avec \`{program}\` sur le serveur (variable \`{env}\` pour changer de programme). L'écran **Scripts** affiche la version installée et prévient s'il manque.

### Le configurer
1. Dans **Informations**, saisissez un **Nom** (le chemin sera \`/api/v2/{name}\`).
2. Dans **Configuration**, écrivez le script. Un exemple qui additionne deux paramètres :
@@code
3. Enregistrez et donnez l'accès dans **Rôles**.

### L'utiliser
@@usage
Le script reçoit \`event\` (\`request\` avec \`method\`, \`parameters\`, \`payload\` et \`headers\` ; \`resource\` avec le reste du chemin) et \`platform\` (\`platform.api\` pour appeler d'autres services avec la même session, \`platform.session\`, \`platform.config\`).`,

    broker: `Publie des messages dans {label} depuis l'API ou des scripts et, avec **Subscriptions**, exécute un script pour chaque message reçu.

### Le lancer en local
@@docker

### Le configurer
@@config
- **Subscriptions** : ce qu'OpenFactory écoute en arrière-plan. Après l'enregistrement, la carte ci-dessus indique s'il est **À l'écoute**.
- **Run scripts as app** : l'app dont le rôle sert aux scripts pour appeler d'autres services.
- **On script error** : \`retry\` réessaie le message si le script échoue ; \`discard\` l'abandonne.

### Publier
@@publish
Depuis un script d'un autre service :
@@fromscript

### Traiter chaque message
Dans **Scripts**, créez l'événement \`{name}.message.post.pre_process\` (ou \`{name}.message.{topic}.post.pre_process\` pour un seul) :
@@script
Pour tester sans le broker, un administrateur peut appeler \`POST /api/v2/{name}/message/{topic}\` avec un message d'exemple.`,

    pending: `Ce type de service figure au catalogue pour la compatibilité avec DreamFactory, mais OpenFactory ne l'implémente pas encore : il peut être créé et ses appels répondent 501 (Not Implemented).`,
  },

  types: {
    mysql: `### Remarques
- Fonctionne avec MySQL 5.7+ et MariaDB 10+. **Session Modes** et **Use Strict Mode** s'appliquent à la connexion.`,
    pgsql: `### Remarques
- **Schema** choisit le schéma (\`public\` par défaut). Utilisez **SSL Mode** \`require\` pour les serveurs cloud.`,
    memsql: `### Remarques
- SingleStore utilise le protocole MySQL ; pour tester en local, MariaDB convient, comme dans l'exemple.`,
    sqlsrv: `### Remarques
- Utilise le client tedious (inclus, sans pilote supplémentaire). Avec un certificat auto-signé, cochez **Trust Server Certificate** ; pour Azure SQL, cochez **Encrypt**.`,
    oracle: `### Remarques
- Utilise oracledb en mode Thin : pas besoin d'Instant Client. La connexion accepte un **Service Name**, un **SID** ou un descripteur **TNS** complet.
- Le conteneur met une à deux minutes à être prêt la première fois.`,
    firebird: `### Remarques
- Nécessite Firebird 3 ou plus avec \`WireCrypt = Enabled\` (pas \`Required\`) et \`AuthServer = Srp256, Srp, Legacy_Auth\` ; le conteneur d'exemple les définit déjà.`,
    ibmdb2: `### Remarques
- Le pilote \`ibm_db\` est optionnel : installez-le avec la première commande ci-dessus (il télécharge l'IBM Data Server Driver). Le conteneur met plusieurs minutes à créer la base.`,
    informix: `### Remarques
- Se connecte en DRDA (port 9089) avec \`ibm_db\`, à installer à part (première commande ci-dessus). Les noms de tables et de colonnes sont en minuscules.`,
    sqlanywhere: `### Le lancer en local
Il n'existe pas d'image publique du serveur. Installez le pilote et les bibliothèques clientes de SAP sur la machine d'OpenFactory :
@@install`,
    sqlite: `Publie une base SQLite sous forme d'API REST : tables, vues, filtres, relations, lots et contrôle d'accès par rôle. Aucun serveur : c'est un fichier.

### Le configurer
1. Dans **Informations**, saisissez un **Nom** (le chemin sera \`/api/v2/{name}\`).
2. Dans **Configuration**, **Database** est le fichier. Un nom simple est créé dans \`storage/databases\` (variable \`DF_SQLITE_STORAGE\`) ; un chemin absolu fonctionne aussi.
@@config
3. Enregistrez. Si le fichier n'existe pas, il est créé vide ; les tables se créent dans **Schéma**.

### L'utiliser
@@sql.usage`,

    mongodb: `### Remarques
- Utilisez une **Connection String** (\`mongodb://\`, ou \`mongodb+srv://\` pour Atlas) ou les champs séparés hôte, port et base. La table est la collection et l'id est \`_id\`.`,
    couchdb: `### Remarques
- Chaque base CouchDB est une table ; l'id est \`_id\` et les mises à jour exigent \`_rev\`.`,
    aws_dynamodb: `### Remarques
- **Region** est obligatoire. Sur AWS, utilisez une clé IAM avec des droits DynamoDB ; en local, la variable \`AWS_ENDPOINT_URL_DYNAMODB\` pointe vers DynamoDB Local.`,
    azure_table: `### Remarques
- Sur Azure, utilisez le nom et la clé du compte de stockage. Avec Azurite, les valeurs ci-dessus sont le compte de développement standard. L'id est \`PartitionKey\` + \`RowKey\`.`,
    azure_documentdb: `### Remarques
- La base de données doit exister. Les nouveaux conteneurs utilisent \`/id\` comme clé de partition.`,
    cassandra: `### Remarques
- Le keyspace doit exister (la deuxième commande le crée). Si le datacenter ne s'appelle pas \`datacenter1\`, indiquez \`local_data_center\` dans **Options**.
- CQL n'accepte ni OR, ni NOT, ni \`!=\` dans les filtres.`,
    couchbase: `### Remarques
- Après avoir lancé le conteneur, ouvrez http://localhost:8091, créez le cluster et un bucket. Chaque bucket est une table ; les services kv, n1ql et index doivent être actifs.`,

    local_file: `### Remarques
- Stocke les fichiers dans le dossier \`storage\` d'OpenFactory (variable \`DF_MANAGED_STORAGE_PATH\`). Un **Root Folder** vide utilise \`storage/app\` ; un chemin relatif reste dans \`storage\` et un chemin absolu est utilisé tel quel.`,
    aws_s3: `### Remarques
- Sur AWS, utilisez une clé IAM avec des droits sur le bucket (**Container**). Pour MinIO ou un autre stockage compatible S3, définissez \`AWS_ENDPOINT_URL_S3\` dans \`.env\` et créez le bucket dans la console MinIO (http://localhost:9001).`,
    azure_blob: `### Remarques
- Sur Azure, utilisez le nom et la clé du compte. Avec Azurite, \`AZURE_STORAGE_ENDPOINT\` dans \`.env\` pointe vers l'émulateur.`,
    sftp_file: `### Remarques
- Vous pouvez utiliser un mot de passe ou une **Private Key**. **Host Finger Print** vérifie l'identité du serveur (recommandé en production).`,
    gridfs: `### Remarques
- Stocke les fichiers dans MongoDB, dans le bucket GridFS **Bucket Name** (\`fs\` par défaut).`,

    local_email: `### Remarques
- Utilise la configuration du \`.env\` : \`MAIL_DRIVER=sendmail\` (avec \`SENDMAIL_DEFAULT_COMMAND\`) ou \`smtp\` avec \`MAIL_HOST\`, \`MAIL_PORT\`, \`MAIL_USERNAME\`, \`MAIL_PASSWORD\` et \`MAIL_ENCRYPTION\`. L'expéditeur vient de \`MAIL_FROM_ADDRESS\` et \`MAIL_FROM_NAME\`.`,
    smtp_email: `### Remarques
- En production, utilisez le serveur SMTP de votre fournisseur (port 587 avec \`tls\` ou 465 avec \`ssl\`). Mailpit ne demande ni utilisateur ni mot de passe.`,
    mailgun_email: `### Remarques
- **Mailgun Domain** et **API Key** viennent du tableau de bord Mailgun. Pour la région Europe, définissez \`MAILGUN_ENDPOINT=api.eu.mailgun.net\` dans \`.env\`.`,
    mandrill_email: `### Remarques
- Collez l'**API Key** de Mandrill (Mailchimp Transactional).`,
    sparkpost_email: `### Remarques
- Collez une **API Key** SparkPost autorisée à envoyer.`,
    aws_ses: `### Remarques
- Une clé IAM avec le droit \`ses:SendRawEmail\` et la **Region** où vous avez vérifié le domaine ou l'expéditeur. \`AWS_ENDPOINT_URL_SES\` permet d'utiliser un émulateur.`,

    cache_local: `### Remarques
- **Store** choisit où stocker : \`file\` (dans \`storage\`), \`array\` (mémoire, perdu au redémarrage), \`redis\` ou \`memcached\` (ils utilisent les variables \`REDIS_*\` ou \`MEMCACHED_*\` du \`.env\`).`,
    cache_redis: `### Remarques
- **Database Index** sépare les données si le serveur Redis est partagé.`,

    'oauth_microsoft-live': `### Remarques
- Dans Microsoft Entra, inscrivez une application avec un URI de redirection de type Web. Pour votre propre locataire, cochez **Use custom OAuth 2.0 provider** et définissez \`MS_LIVE_AUTH_URL\`, \`MS_LIVE_TOKEN_URL\` et \`MS_LIVE_USER_URL\`.`,
    oauth_twitter: `### Remarques
- X utilise OAuth 1.0a : le **Client ID** est l'API Key et le **Client Secret** l'API Key Secret de votre app.`,
    oauth_google: `### Remarques
- Créez un « ID client OAuth » de type « Application Web » et ajoutez l'URL de retour dans « URI de redirection autorisés ».`,
    oauth_github: `### Remarques
- Sur GitHub : Settings → Developer settings → OAuth Apps → New OAuth App. L'« Authorization callback URL » est l'URL de retour.`,

    adldap: `### Active Directory
Dans AD, l'utilisateur se connecte avec son nom court (\`sAMAccountName\`) ; OpenFactory ajoute l'**Account Suffix**. Exemple :
@@adldap.config
Cochez **Map Group to Role** pour attribuer le rôle selon les groupes AD.`,

    v8js: `### Remarques
- S'exécute dans Node (node:vm dans un worker), sans programme supplémentaire. \`platform.api\` est synchrone, comme dans DreamFactory.`,
    nodejs: `### Remarques
- \`platform.api.get/post/...\` renvoient des promesses : utilisez \`await\`. \`require\` charge les modules de \`DF_SCRIPTING_PATHS\`.`,
    typescript: `### Remarques
- Compilé avec esbuild avant l'exécution ; \`event\` et \`platform\` sont déjà typés.`,
    python: `### Remarques
- Le script est le corps d'une fonction : écrivez-le sans indentation supplémentaire. \`platform.api.post(...)\` renvoie une réponse HTTP : utilisez \`json.loads(r.read())\`.`,
    php: `### Remarques
- Utilise le \`php\` en ligne de commande. \`$platform['api']\` appelle d'autres services.`,
    go: `### Remarques
- Nécessite Go 1.21 ou plus. Il est compilé à l'enregistrement (en cas d'échec, l'erreur indique la ligne) et le binaire est mis en cache.`,
    rust: `### Remarques
- Nécessite Rust avec \`cargo\`. La première compilation télécharge \`serde_json\` et prend du temps ; ensuite elle est en cache.`,

    kafka: `### Remarques
- **Consumer group** répartit les messages entre plusieurs instances d'OpenFactory. Un abonnement entre barres obliques (\`/orders\\..*/\`) est une expression régulière.
- Pour Confluent Cloud ou MSK : **Use TLS**, **SASL mechanism** (\`plain\`, \`scram-sha-256\` ou \`scram-sha-512\`), utilisateur et mot de passe.`,
    rabbitmq: `### Remarques
- **Default exchange** publie dans un exchange (avec \`routing_key\` dans le corps) au lieu d'une file. **Prefetch** limite le nombre de messages traités en même temps.
- \`GET /api/v2/{name}/consume/{topic}?limit=10\` lit des messages à la demande.`,
    nats: `### Remarques
- **Publish with JetStream** stocke les messages dans un stream (créez-le avant). **Queue group** évite que chaque instance reçoive une copie.
- \`POST /api/v2/{name}/request/<subject>\` fait du request/reply : si le script de l'abonnement répond avec \`event.setResponse(...)\`, c'est la réponse.`,
    redis_streams: `### Remarques
- Avec un **Consumer group**, les messages sont répartis et acquittés avec XACK ; sans groupe, chaque instance lit tout. **Max length** tronque le stream.
- \`GET /api/v2/{name}/consume/{topic}?group=<groupe>\` lit à la demande.`,
    aws_sqs: `### Remarques
- Sur AWS, laissez **Endpoint** vide et utilisez une clé IAM avec des droits SQS. La deuxième commande crée la file dans ElasticMQ.
- Si le script échoue, le message réapparaît à l'expiration du visibility timeout.`,

    aws_sns: `Publie des notifications dans des topics Amazon SNS (standard ou FIFO), compatible aussi avec l'API df-aws de DreamFactory.

### Le lancer en local
Avec moto (émulateur AWS), en créant le topic avec l'AWS CLI :
@@docker

### Le configurer
@@config
Sur AWS, laissez **Endpoint** vide et utilisez une clé IAM avec le droit \`sns:Publish\`.

### L'utiliser
@@usage
\`GET /api/v2/{name}/topic\` liste les topics. Pour traiter ce qui arrive sur un topic, abonnez une file SQS (et utilisez un service Amazon SQS avec **Subscriptions**) ou un webhook.`,

    webhook: `Reçoit des appels d'autres systèmes (GitHub, Stripe, Slack, Shopify, WhatsApp...) sur une URL d'OpenFactory, vérifie la signature et exécute vos scripts.

### Le configurer
1. Choisissez **Authentication** : \`github\`, \`stripe\`, \`slack\`, \`hmac_sha256\` (Shopify et autres qui signent en HMAC), \`token\` (jeton partagé ; Meta/WhatsApp), \`api_key\` ou \`none\`.
2. Collez le **Secret** fourni par le fournisseur (ou inventez-en un et copiez-le là-bas).
3. **Endpoints** (optionnel) ajoute des noms comme \`orders\` pour avoir un script par endpoint.
4. Enregistrez et déclarez cette URL chez le fournisseur :
@@url

### Le traiter
Dans **Scripts**, créez l'événement \`{name}.post.pre_process\` (ou \`{name}.<endpoint>.post.pre_process\`) :
@@script
Avec **Peut modifier l'événement**, \`event.setResponse(...)\` répond au fournisseur. Pour un traitement long, utilisez l'événement \`{name}.post\`, exécuté après la réponse.

### Le tester
@@test
Un administrateur connecté peut l'appeler sans signature depuis **API Docs**.`,

    graphql: `Une API GraphQL sur vos bases de données (ou un proxy vers un autre serveur GraphQL), avec les mêmes rôles que l'API REST.

### Le configurer
1. **Mode** \`database\` : choisissez dans **Database services** une ou plusieurs bases existantes. Le schéma est construit à partir de leurs tables et relations.
2. **Read only** retire les mutations ; **Max records** plafonne \`limit\`.
3. **Mode** \`remote\` : indiquez l'**URL** de l'autre serveur et ses **Headers** (par exemple \`Authorization\`).
4. Enregistrez et donnez l'accès dans **Rôles** au service \`{name}\` et aux bases qu'il utilise.

### Requêtes
Chaque table a une liste avec \`filter\`, \`order\`, \`limit\` et \`offset\`, plus \`<table>_count\`, \`<table>_by_pk\` et les mutations \`insert_\`, \`update_\` et \`delete_\`. Les relations sont des champs imbriqués :
@@query

### L'utiliser
@@usage
Tout client GraphQL convient (Apollo, urql, Postman, Insomnia) avec l'en-tête \`X-DreamFactory-API-Key\`.`,

    grpc: `Appelle un serveur gRPC depuis l'API REST et les scripts : collez le \`.proto\`, et chaque méthode est disponible sur \`/api/v2/{name}/<paquet.Service>/<Méthode>\`.

### Le lancer en local
Un serveur de test avec des méthodes d'exemple (son \`.proto\` est sur github.com/moul/pb, dossier grpcbin) :
@@docker

### Le configurer
1. **Address** : \`hôte:port\` du serveur. **Use TLS** s'il utilise TLS.
2. **Proto definition** : collez le \`.proto\` (les types \`google/protobuf/*\` sont inclus). Il est validé à l'enregistrement. Exemple :
@@proto
3. **Metadata** : en-têtes fixes pour chaque appel (par exemple \`authorization\`).
4. Enregistrez : la carte **Méthodes** ci-dessus liste ce qui a été trouvé.

### L'utiliser
@@usage
Le streaming serveur renvoie \`{ "resource": [...] }\` ; le streaming client ou bidirectionnel reçoit \`{ "messages": [...] }\`. Les erreurs gRPC deviennent des codes HTTP (NOT_FOUND → 404, UNAVAILABLE → 503...).`,

    mcp: `Transforme vos services en outils pour agents IA (Claude, Cursor, VS Code, ChatGPT et tout client MCP), dans le respect des rôles.

### Le configurer
1. Dans **Services**, choisissez quoi exposer. Les bases de données donnent des outils pour lister les tables, les décrire et les interroger ; les autres services donnent un outil pour appeler leurs routes.
2. **Read only** (coché par défaut) ne publie aucun outil pour créer, modifier ou supprimer.
3. **Instructions** : ce que l'agent doit savoir (rôle de chaque base, règles métier).
4. Créez une **App** avec un rôle restreint réservé à l'agent et utilisez sa clé d'API, pas celle de l'administrateur.

### Connecter un client
Claude Code :
@@claude
Claude Desktop, Cursor, VS Code et autres (\`mcp.json\` ou la configuration des serveurs MCP) :
@@client

### Le tester
@@test
La carte ci-dessus montre les outils visibles par votre session.`,

    ai: `Connecte OpenFactory à un modèle d'IA (Anthropic Claude, OpenAI, Google Gemini, Mistral, Ollama ou toute API compatible OpenAI) pour l'utiliser depuis l'API, les scripts et l'assistant de Scripts.

### Le configurer
@@config
- L'**API Key** est stockée chiffrée. **System Prompt** est ajouté à chaque conversation.
- **Allow Model Per Request** permet de choisir le modèle à chaque appel.

### Le lancer en local (sans clé d'API)
@@ollama

### L'utiliser
@@usage
Ajoutez \`"stream": true\` pour recevoir la réponse en direct (SSE). Depuis un script Node.js :
@@script`,

    rws: `Place une API HTTP externe derrière OpenFactory : vos apps appellent \`/api/v2/{name}/...\` et OpenFactory relaie vers l'URL de base, avec rôles, cache, scripts et en-têtes secrets invisibles pour le client.

### Le configurer
@@config
- **Parameters** et **Headers** s'ajoutent à chaque appel (par exemple la clé d'API du fournisseur), selon les verbes choisis.
- **Data Retrieval Caching Enabled** conserve les réponses GET le nombre de minutes indiqué.
- Dans **Définition du service**, vous pouvez coller l'OpenAPI du fournisseur pour le voir dans API Docs.

### L'utiliser
@@usage`,

    soap: `Expose un service web SOAP sous forme d'API REST JSON : OpenFactory lit le WSDL et chaque opération est disponible sur \`/api/v2/{name}/<opération>\`.

### Le configurer
@@config
- **Endpoint** remplace l'adresse du WSDL. **Options** accepte \`login\`/\`password\` (Basic), \`wsse_username\`/\`wsse_password\` (WS-Security) et \`timeout\`.
- **SOAP Headers** ajoute des en-têtes SOAP avec \`name\`, \`namespace\` et \`data\`.

### L'utiliser
@@usage
Un SOAP Fault renvoie 400 ou 500 avec \`faultcode\` et \`detail\`.`,
  },
};

export default fr;
