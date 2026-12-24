import type { GuideTexts } from './index';

/** Anleitungen auf Deutsch. Format: siehe guides/index.ts. */
const de: GuideTexts = {
  families: {
    sql: `Stellt eine {label}-Datenbank als REST-API bereit: Tabellen, Views, Prozeduren und Funktionen, mit Filtern, Beziehungen, Batches und rollenbasierter Zugriffskontrolle.

### Lokal starten
Wenn kein Server zur Hand ist, starte einen mit Docker:
@@docker

### Einrichten
1. Unter **Information** einen kurzen **Namen** eintragen (er wird zum Pfad \`/api/v2/{name}\`).
2. Unter **Einstellungen** die Verbindungsdaten eintragen. Mit dem Container oben:
@@config
3. Speichern. OpenFactory testet die Verbindung und liest das Schema; schlägt etwas fehl, sagt die Meldung, was.
4. Zugriff unter **Rollen** gewähren (Dienst \`{name}\`, Komponente \`_table/*\` oder \`*\`) und eine **App** mit dieser Rolle anlegen, um einen API-Schlüssel zu erhalten.

### Verwenden
@@usage
In einem Skript (zum Beispiel \`{name}._table.{table}.post.pre_process\`) lassen sich die Daten vor dem Speichern ändern:
@@script
Tabellen, Felder und Beziehungen werden unter **Schema** angezeigt und bearbeitet, alle Endpunkte stehen in **API Docs**.`,

    nosql: `Stellt {label} mit derselben Tabellen-API wie die SQL-Datenbanken bereit: \`_table\` zum Lesen und Schreiben von Dokumenten und \`_schema\` zum Auflisten oder Anlegen von Collections, mit Filtern, \`fields\`, \`limit\`/\`offset\`, Batches und rollenbasierter Zugriffskontrolle.

### Lokal starten
@@docker

### Einrichten
1. Unter **Information** einen **Namen** eintragen (der Pfad wird \`/api/v2/{name}\`).
2. Unter **Einstellungen**, mit dem Container oben:
@@config
3. Speichern und unter **Rollen** Zugriff auf den Dienst \`{name}\` gewähren.

### Verwenden
@@usage`,

    file: `Stellt einen Dateispeicher als API bereit: Ordner auflisten, Dateien hoch- und herunterladen, verschieben und löschen sowie öffentliche Pfade ohne Anmeldung ausliefern.

### Lokal starten
@@docker

### Einrichten
1. Unter **Information** einen **Namen** eintragen (der Pfad wird \`/api/v2/{name}\`).
2. Unter **Einstellungen**:
@@config
3. **Public Path** sind die Ordner, die ohne API-Schlüssel unter \`{base}/{name}/<pfad>\` ausgeliefert werden (praktisch für Bilder oder Dateien einer Web-App). Leer lassen, wenn alles privat ist.
4. Speichern und unter **Rollen** Zugriff gewähren. Unter **Dateien** lässt sich der Inhalt durchsuchen.

### Verwenden
@@usage`,

    email: `Versendet E-Mails über die API oder aus Skripten, mit Vorlagen aus **E-Mail-Vorlagen** und Variablen wie \`{vorname}\` in Betreff und Text.

### Lokal starten
Zum Testen ohne echten Versand eignet sich Mailpit: Es nimmt alles per SMTP an und zeigt es im Browser.
@@docker

### Einrichten
@@config
@@env

### Verwenden
@@usage
Mit \`"template": "<Vorlagenname>"\` wird eine Vorlage statt \`subject\` und \`body_text\`/\`body_html\` verwendet. Dieser Dienst kann auch unter **Einstellungen → E-Mail** für Einladungen, Registrierung und Passwort-Zurücksetzen gewählt werden.`,

    cache: `Ein Schlüssel-Wert-Speicher für Daten mit Ablaufzeit (Wechselkurse, Tokens, teure Ergebnisse), nutzbar über die API oder aus Skripten.

### Lokal starten
@@docker

### Einrichten
@@config
**Default TTL** ist in Minuten angegeben, wie in DreamFactory.

### Verwenden
@@usage
\`?ttl=\` ändert die Ablaufzeit (Minuten), \`?forever=true\` läuft nie ab und \`?clear=true\` bei einem GET liest und löscht.`,

    oauth: `Ermöglicht die Anmeldung mit einem {provider}-Konto. Beim ersten Mal wird in OpenFactory ein Benutzer mit der gewählten Rolle angelegt.

### Einrichten
1. In der {provider}-Konsole ([{console}]({console})) eine OAuth-Anwendung anlegen.
2. Als Rückruf-URL (Callback) die Seite eintragen, die die Anmeldung abschließt, zum Beispiel:
@@redirect
3. **Client ID** und **Client Secret** unter **Einstellungen** eintragen und dieselbe URL bei **Redirect URL** angeben.
4. **Default Role** wählen (oder eine Rolle pro App unter **Role per App**). Speichern.

### Verwenden
@@usage
Der Anmeldebildschirm der Apps zeigt die {provider}-Schaltfläche automatisch. \`POST /api/v2/{name}/sso\` mit einem Token des Anbieters meldet ohne Weiterleitung an (mobile Apps).`,

    ldap: `Meldet Benutzer aus einem Verzeichnis an. Beim ersten Mal wird in OpenFactory ein „Schatten“-Benutzer mit der Rolle angelegt, die zu seinen Gruppen passt.

### Lokal starten
@@docker

### Einrichten
@@config
- **Default Role** wird vergeben, wenn keine Gruppe passt; **Group to Role Map** vergibt eine Rolle pro Gruppe (DN).
- **Username**/**Password** ist ein Dienstkonto zum Suchen von Benutzern und Gruppen; das Passwort wird verschlüsselt gespeichert.
- Mit \`ldaps://\` und einem selbstsignierten Zertifikat \`LDAP_TLS_REJECT_UNAUTHORIZED=false\` in der \`.env\` setzen.

### Verwenden
@@usage
\`GET /api/v2/{name}/user\` und \`/group\` durchsuchen das Verzeichnis. Der Anmeldebildschirm bietet den Dienst in der Anbieterliste an.`,

    script: `Ein Dienst, dessen Code ein Skript ist: Jeder Aufruf von \`/api/v2/{name}\` führt das Skript aus und antwortet mit dessen Rückgabewert. Für eigene Logik, Integrationen oder Endpunkte, die mehrere Dienste kombinieren.

### Voraussetzungen
Läuft mit \`{program}\` auf dem Server (Variable \`{env}\`, um das Programm zu ändern). Die Seite **Skripte** zeigt die installierte Version und warnt, wenn es fehlt.

### Einrichten
1. Unter **Information** einen **Namen** eintragen (der Pfad wird \`/api/v2/{name}\`).
2. Unter **Einstellungen** das Skript schreiben. Ein Beispiel, das zwei Parameter addiert:
@@code
3. Speichern und unter **Rollen** Zugriff gewähren.

### Verwenden
@@usage
Das Skript erhält \`event\` (\`request\` mit \`method\`, \`parameters\`, \`payload\` und \`headers\`; \`resource\` mit dem Rest des Pfads) und \`platform\` (\`platform.api\`, um andere Dienste mit derselben Sitzung aufzurufen, \`platform.session\`, \`platform.config\`).`,

    broker: `Veröffentlicht Nachrichten in {label} über die API oder aus Skripten und führt mit **Subscriptions** für jede eingehende Nachricht ein Skript aus.

### Lokal starten
@@docker

### Einrichten
@@config
- **Subscriptions**: worauf OpenFactory im Hintergrund hört. Nach dem Speichern zeigt die Karte oben, ob es **Hört zu**.
- **Run scripts as app**: die App, deren Rolle die Skripte für Aufrufe anderer Dienste verwenden.
- **On script error**: \`retry\` wiederholt die Nachricht, wenn das Skript fehlschlägt; \`discard\` verwirft sie.

### Veröffentlichen
@@publish
Aus einem Skript eines anderen Dienstes:
@@fromscript

### Jede Nachricht verarbeiten
Unter **Skripte** das Ereignis \`{name}.message.post.pre_process\` anlegen (oder \`{name}.message.{topic}.post.pre_process\` für ein einzelnes):
@@script
Zum Testen ohne Broker kann ein Administrator \`POST /api/v2/{name}/message/{topic}\` mit einer Beispielnachricht aufrufen.`,

    pending: `Dieser Diensttyp steht zur Kompatibilität mit DreamFactory im Katalog, ist in OpenFactory aber noch nicht umgesetzt: Er kann angelegt werden, seine Aufrufe antworten mit 501 (Not Implemented).`,
  },

  types: {
    mysql: `### Hinweise
- Funktioniert mit MySQL 5.7+ und MariaDB 10+. **Session Modes** und **Use Strict Mode** werden beim Verbinden angewendet.`,
    pgsql: `### Hinweise
- **Schema** wählt das Schema (standardmäßig \`public\`). Für Cloud-Server **SSL Mode** \`require\` verwenden.`,
    memsql: `### Hinweise
- SingleStore nutzt das MySQL-Protokoll; für lokale Tests genügt MariaDB, wie im Beispiel.`,
    sqlsrv: `### Hinweise
- Verwendet den Client tedious (enthalten, keine zusätzlichen Treiber). Bei selbstsigniertem Zertifikat **Trust Server Certificate** aktivieren; für Azure SQL **Encrypt** aktivieren.`,
    oracle: `### Hinweise
- Verwendet oracledb im Thin-Modus: kein Instant Client nötig. Die Verbindung akzeptiert **Service Name**, **SID** oder einen vollständigen **TNS**-Deskriptor.
- Der Container braucht beim ersten Start ein bis zwei Minuten.`,
    firebird: `### Hinweise
- Benötigt Firebird 3 oder neuer mit \`WireCrypt = Enabled\` (nicht \`Required\`) und \`AuthServer = Srp256, Srp, Legacy_Auth\`; der Beispiel-Container setzt das bereits.`,
    ibmdb2: `### Hinweise
- Der Treiber \`ibm_db\` ist optional: mit dem ersten Befehl oben installieren (er lädt den IBM Data Server Driver). Der Container braucht einige Minuten, um die Datenbank anzulegen.`,
    informix: `### Hinweise
- Verbindet sich per DRDA (Port 9089) mit \`ibm_db\`, das separat installiert werden muss (erster Befehl oben). Tabellen- und Spaltennamen sind kleingeschrieben.`,
    sqlanywhere: `### Lokal starten
Es gibt kein öffentliches Server-Image. Den Treiber und die SAP-Client-Bibliotheken auf dem OpenFactory-Rechner installieren:
@@install`,
    sqlite: `Stellt eine SQLite-Datenbank als REST-API bereit: Tabellen, Views, Filter, Beziehungen, Batches und rollenbasierte Zugriffskontrolle. Kein Server nötig: Es ist eine Datei.

### Einrichten
1. Unter **Information** einen **Namen** eintragen (der Pfad wird \`/api/v2/{name}\`).
2. Unter **Einstellungen** ist **Database** die Datei. Ein einfacher Name wird in \`storage/databases\` angelegt (Variable \`DF_SQLITE_STORAGE\`); ein absoluter Pfad geht auch.
@@config
3. Speichern. Existiert die Datei nicht, wird sie leer angelegt; Tabellen entstehen unter **Schema**.

### Verwenden
@@sql.usage`,

    mongodb: `### Hinweise
- **Connection String** (\`mongodb://\` oder \`mongodb+srv://\` für Atlas) oder die einzelnen Felder Host, Port und Datenbank verwenden. Die Tabelle ist die Collection, die ID ist \`_id\`.`,
    couchdb: `### Hinweise
- Jede CouchDB-Datenbank ist eine Tabelle; die ID ist \`_id\`, Updates benötigen \`_rev\`.`,
    aws_dynamodb: `### Hinweise
- **Region** ist Pflicht. In AWS einen IAM-Schlüssel mit DynamoDB-Rechten verwenden; lokal zeigt die Variable \`AWS_ENDPOINT_URL_DYNAMODB\` auf DynamoDB Local.`,
    azure_table: `### Hinweise
- In Azure Name und Schlüssel des Speicherkontos verwenden. Mit Azurite sind die Werte oben das Standard-Entwicklungskonto. Die ID ist \`PartitionKey\` + \`RowKey\`.`,
    azure_documentdb: `### Hinweise
- Die Datenbank muss existieren. Neue Container verwenden \`/id\` als Partitionsschlüssel.`,
    cassandra: `### Hinweise
- Der Keyspace muss existieren (der zweite Befehl legt ihn an). Heißt das Rechenzentrum nicht \`datacenter1\`, \`local_data_center\` unter **Options** setzen.
- CQL unterstützt in Filtern weder OR noch NOT noch \`!=\`.`,
    couchbase: `### Hinweise
- Nach dem Start des Containers http://localhost:8091 öffnen, den Cluster und einen Bucket anlegen. Jeder Bucket ist eine Tabelle; die Dienste kv, n1ql und index müssen aktiv sein.`,

    local_file: `### Hinweise
- Speichert im Ordner \`storage\` von OpenFactory (Variable \`DF_MANAGED_STORAGE_PATH\`). Ein leerer **Root Folder** nutzt \`storage/app\`; ein relativer Pfad bleibt innerhalb von \`storage\`, ein absoluter wird unverändert verwendet.`,
    aws_s3: `### Hinweise
- In AWS einen IAM-Schlüssel mit Rechten auf den Bucket (**Container**) verwenden. Für MinIO oder einen anderen S3-kompatiblen Speicher \`AWS_ENDPOINT_URL_S3\` in der \`.env\` setzen und den Bucket in der MinIO-Konsole (http://localhost:9001) anlegen.`,
    azure_blob: `### Hinweise
- In Azure Kontoname und Schlüssel verwenden. Mit Azurite zeigt \`AZURE_STORAGE_ENDPOINT\` in der \`.env\` auf den Emulator.`,
    sftp_file: `### Hinweise
- Passwort oder **Private Key** möglich. **Host Finger Print** prüft die Identität des Servers (in Produktion empfohlen).`,
    gridfs: `### Hinweise
- Speichert die Dateien in MongoDB, im GridFS-Bucket **Bucket Name** (standardmäßig \`fs\`).`,

    local_email: `### Hinweise
- Verwendet die Einstellungen der \`.env\`: \`MAIL_DRIVER=sendmail\` (mit \`SENDMAIL_DEFAULT_COMMAND\`) oder \`smtp\` mit \`MAIL_HOST\`, \`MAIL_PORT\`, \`MAIL_USERNAME\`, \`MAIL_PASSWORD\` und \`MAIL_ENCRYPTION\`. Der Absender kommt aus \`MAIL_FROM_ADDRESS\` und \`MAIL_FROM_NAME\`.`,
    smtp_email: `### Hinweise
- In Produktion den SMTP-Server des Anbieters verwenden (Port 587 mit \`tls\` oder 465 mit \`ssl\`). Mailpit braucht weder Benutzer noch Passwort.`,
    mailgun_email: `### Hinweise
- **Mailgun Domain** und **API Key** stehen im Mailgun-Dashboard. Für die EU-Region \`MAILGUN_ENDPOINT=api.eu.mailgun.net\` in der \`.env\` setzen.`,
    mandrill_email: `### Hinweise
- Den **API Key** von Mandrill (Mailchimp Transactional) einfügen.`,
    sparkpost_email: `### Hinweise
- Einen SparkPost-**API Key** mit Senderecht einfügen.`,
    aws_ses: `### Hinweise
- Ein IAM-Schlüssel mit dem Recht \`ses:SendRawEmail\` und die **Region**, in der Domain oder Absender verifiziert sind. \`AWS_ENDPOINT_URL_SES\` erlaubt einen Emulator.`,

    cache_local: `### Hinweise
- **Store** wählt den Speicherort: \`file\` (in \`storage\`), \`array\` (Arbeitsspeicher, nach Neustart weg), \`redis\` oder \`memcached\` (nutzen die Variablen \`REDIS_*\` bzw. \`MEMCACHED_*\` der \`.env\`).`,
    cache_redis: `### Hinweise
- **Database Index** trennt die Daten, wenn der Redis-Server geteilt wird.`,

    'oauth_microsoft-live': `### Hinweise
- In Microsoft Entra eine Anwendung mit einem Web-Umleitungs-URI registrieren. Für einen eigenen Mandanten **Use custom OAuth 2.0 provider** aktivieren und \`MS_LIVE_AUTH_URL\`, \`MS_LIVE_TOKEN_URL\` und \`MS_LIVE_USER_URL\` setzen.`,
    oauth_twitter: `### Hinweise
- X verwendet OAuth 1.0a: **Client ID** ist der API Key, **Client Secret** das API Key Secret der App.`,
    oauth_google: `### Hinweise
- Eine „OAuth-Client-ID“ vom Typ „Webanwendung“ anlegen und die Rückruf-URL unter „Autorisierte Weiterleitungs-URIs“ eintragen.`,
    oauth_github: `### Hinweise
- In GitHub: Settings → Developer settings → OAuth Apps → New OAuth App. Die „Authorization callback URL“ ist die Rückruf-URL.`,

    adldap: `### Active Directory
In AD meldet sich der Benutzer mit dem Kurznamen (\`sAMAccountName\`) an; OpenFactory hängt den **Account Suffix** an. Beispiel:
@@adldap.config
**Map Group to Role** aktivieren, um die Rolle anhand der AD-Gruppen zu vergeben.`,

    v8js: `### Hinweise
- Läuft in Node (node:vm in einem Worker), ohne zusätzliche Programme. \`platform.api\` ist synchron, wie in DreamFactory.`,
    nodejs: `### Hinweise
- \`platform.api.get/post/...\` liefern Promises: \`await\` verwenden. \`require\` lädt Module aus \`DF_SCRIPTING_PATHS\`.`,
    typescript: `### Hinweise
- Wird vor der Ausführung mit esbuild kompiliert; \`event\` und \`platform\` sind bereits typisiert.`,
    python: `### Hinweise
- Das Skript ist der Rumpf einer Funktion: ohne zusätzliche Einrückung schreiben. \`platform.api.post(...)\` liefert eine HTTP-Antwort: \`json.loads(r.read())\` verwenden.`,
    php: `### Hinweise
- Verwendet das Kommandozeilen-\`php\`. \`$platform['api']\` ruft andere Dienste auf.`,
    go: `### Hinweise
- Benötigt Go 1.21 oder neuer. Wird beim Speichern kompiliert (bei Fehlern nennt die Meldung die Zeile), das Binary wird zwischengespeichert.`,
    rust: `### Hinweise
- Benötigt Rust mit \`cargo\`. Der erste Build lädt \`serde_json\` und dauert; danach ist er zwischengespeichert.`,

    kafka: `### Hinweise
- **Consumer group** verteilt die Nachrichten auf mehrere OpenFactory-Instanzen. Ein Abonnement zwischen Schrägstrichen (\`/orders\\..*/\`) ist ein regulärer Ausdruck.
- Für Confluent Cloud oder MSK: **Use TLS**, **SASL mechanism** (\`plain\`, \`scram-sha-256\` oder \`scram-sha-512\`), Benutzer und Passwort.`,
    rabbitmq: `### Hinweise
- **Default exchange** veröffentlicht in einen Exchange (mit \`routing_key\` im Body) statt in eine Queue. **Prefetch** begrenzt die gleichzeitig verarbeiteten Nachrichten.
- \`GET /api/v2/{name}/consume/{topic}?limit=10\` liest Nachrichten bei Bedarf.`,
    nats: `### Hinweise
- **Publish with JetStream** speichert Nachrichten in einem Stream (vorher anlegen). **Queue group** verhindert, dass jede Instanz eine Kopie erhält.
- \`POST /api/v2/{name}/request/<subject>\` macht Request/Reply: Antwortet das Abo-Skript mit \`event.setResponse(...)\`, ist das die Antwort.`,
    redis_streams: `### Hinweise
- Mit **Consumer group** werden Nachrichten verteilt und mit XACK bestätigt; ohne Gruppe liest jede Instanz alles. **Max length** kürzt den Stream.
- \`GET /api/v2/{name}/consume/{topic}?group=<gruppe>\` liest bei Bedarf.`,
    aws_sqs: `### Hinweise
- In AWS **Endpoint** leer lassen und einen IAM-Schlüssel mit SQS-Rechten verwenden. Der zweite Befehl legt die Queue in ElasticMQ an.
- Schlägt das Skript fehl, erscheint die Nachricht nach Ablauf des Visibility Timeout erneut.`,

    aws_sns: `Veröffentlicht Benachrichtigungen in Amazon-SNS-Topics (Standard oder FIFO), auch kompatibel mit der df-aws-API von DreamFactory.

### Lokal starten
Mit moto (AWS-Emulator), das Topic wird mit der AWS CLI angelegt:
@@docker

### Einrichten
@@config
In AWS **Endpoint** leer lassen und einen IAM-Schlüssel mit dem Recht \`sns:Publish\` verwenden.

### Verwenden
@@usage
\`GET /api/v2/{name}/topic\` listet die Topics. Um eingehende Nachrichten eines Topics zu verarbeiten, eine SQS-Queue abonnieren (und einen Amazon-SQS-Dienst mit **Subscriptions** nutzen) oder einen Webhook.`,

    webhook: `Empfängt Aufrufe anderer Systeme (GitHub, Stripe, Slack, Shopify, WhatsApp...) unter einer OpenFactory-URL, prüft die Signatur und führt deine Skripte aus.

### Einrichten
1. **Authentication** wählen: \`github\`, \`stripe\`, \`slack\`, \`hmac_sha256\` (Shopify und andere mit HMAC-Signatur), \`token\` (gemeinsames Token; Meta/WhatsApp), \`api_key\` oder \`none\`.
2. Das **Secret** des Anbieters einfügen (oder eines ausdenken und dort eintragen).
3. **Endpoints** (optional) fügt Namen wie \`orders\` hinzu, um je eines ein eigenes Skript zu haben.
4. Speichern und diese URL beim Anbieter eintragen:
@@url

### Verarbeiten
Unter **Skripte** das Ereignis \`{name}.post.pre_process\` anlegen (oder \`{name}.<endpoint>.post.pre_process\`):
@@script
Mit **Darf das Ereignis ändern** antwortet \`event.setResponse(...)\` dem Anbieter. Für lange Arbeiten das Ereignis \`{name}.post\` verwenden, das nach der Antwort läuft.

### Testen
@@test
Ein angemeldeter Administrator kann ohne Signatur aus **API Docs** aufrufen.`,

    graphql: `Eine GraphQL-API über deinen Datenbanken (oder ein Proxy zu einem anderen GraphQL-Server), mit denselben Rollen wie die REST-API.

### Einrichten
1. **Mode** \`database\`: unter **Database services** eine oder mehrere vorhandene Datenbanken wählen. Das Schema entsteht aus deren Tabellen und Beziehungen.
2. **Read only** entfernt die Mutations; **Max records** begrenzt \`limit\`.
3. **Mode** \`remote\`: **URL** des anderen Servers und dessen **Headers** (zum Beispiel \`Authorization\`) eintragen.
4. Speichern und unter **Rollen** Zugriff auf den Dienst \`{name}\` und die verwendeten Datenbanken gewähren.

### Abfragen
Jede Tabelle hat eine Liste mit \`filter\`, \`order\`, \`limit\` und \`offset\`, dazu \`<tabelle>_count\`, \`<tabelle>_by_pk\` und die Mutations \`insert_\`, \`update_\` und \`delete_\`. Beziehungen sind verschachtelte Felder:
@@query

### Verwenden
@@usage
Jeder GraphQL-Client funktioniert (Apollo, urql, Postman, Insomnia) mit dem Header \`X-DreamFactory-API-Key\`.`,

    grpc: `Ruft einen gRPC-Server über die REST-API und aus Skripten auf: \`.proto\` einfügen, und jede Methode ist unter \`/api/v2/{name}/<paket.Dienst>/<Methode>\` erreichbar.

### Lokal starten
Ein Testserver mit Beispielmethoden (seine \`.proto\` liegt auf github.com/moul/pb, Ordner grpcbin):
@@docker

### Einrichten
1. **Address**: \`host:port\` des Servers. **Use TLS**, wenn er TLS verwendet.
2. **Proto definition**: die \`.proto\` einfügen (die Typen \`google/protobuf/*\` sind enthalten). Sie wird beim Speichern geprüft. Beispiel:
@@proto
3. **Metadata**: feste Header für jeden Aufruf (zum Beispiel \`authorization\`).
4. Speichern: Die Karte **Methoden** oben listet, was gefunden wurde.

### Verwenden
@@usage
Server-Streaming antwortet mit \`{ "resource": [...] }\`; Client- oder bidirektionales Streaming erhält \`{ "messages": [...] }\`. gRPC-Fehler werden zu HTTP-Codes (NOT_FOUND → 404, UNAVAILABLE → 503...).`,

    mcp: `Macht deine Dienste zu Werkzeugen für KI-Agenten (Claude, Cursor, VS Code, ChatGPT und jeder MCP-Client), unter Beachtung der Rollen.

### Einrichten
1. Unter **Services** wählen, was freigegeben wird. Datenbanken liefern Werkzeuge zum Auflisten, Beschreiben und Abfragen von Tabellen; andere Dienste ein Werkzeug zum Aufruf ihrer Routen.
2. **Read only** (standardmäßig aktiv) veröffentlicht keine Werkzeuge zum Anlegen, Ändern oder Löschen.
3. **Instructions**: was der Agent wissen soll (wofür jede Datenbank da ist, Geschäftsregeln).
4. Eine **App** mit einer eng gefassten Rolle nur für den Agenten anlegen und deren API-Schlüssel verwenden, nicht den des Administrators.

### Einen Client verbinden
Claude Code:
@@claude
Claude Desktop, Cursor, VS Code und andere (\`mcp.json\` oder die MCP-Server-Einstellungen):
@@client

### Testen
@@test
Die Karte oben zeigt die Werkzeuge, die deine Sitzung sieht.`,

    ai: `Verbindet OpenFactory mit einem KI-Modell (Anthropic Claude, OpenAI, Google Gemini, Mistral, Ollama oder jede OpenAI-kompatible API) zur Nutzung über die API, in Skripten und im Skript-Assistenten.

### Einrichten
@@config
- Der **API Key** wird verschlüsselt gespeichert. **System Prompt** wird jeder Unterhaltung vorangestellt.
- **Allow Model Per Request** erlaubt die Modellwahl pro Aufruf.

### Lokal starten (ohne API-Schlüssel)
@@ollama

### Verwenden
@@usage
Mit \`"stream": true\` kommt die Antwort live (SSE). Aus einem Node.js-Skript:
@@script`,

    rws: `Stellt eine externe HTTP-API hinter OpenFactory: Deine Apps rufen \`/api/v2/{name}/...\` auf und OpenFactory leitet an die Basis-URL weiter, mit Rollen, Cache, Skripten und geheimen Headern, die der Client nie sieht.

### Einrichten
@@config
- **Parameters** und **Headers** werden jedem Aufruf hinzugefügt (zum Beispiel der API-Schlüssel des Anbieters), je nach gewähltem Verb.
- **Data Retrieval Caching Enabled** speichert GET-Antworten für die angegebenen Minuten.
- Unter **Dienstdefinition** lässt sich die OpenAPI des Anbieters einfügen, um sie in API Docs zu sehen.

### Verwenden
@@usage`,

    soap: `Stellt einen SOAP-Webdienst als JSON-REST-API bereit: OpenFactory liest die WSDL und jede Operation ist unter \`/api/v2/{name}/<operation>\` erreichbar.

### Einrichten
@@config
- **Endpoint** ersetzt die Adresse aus der WSDL. **Options** akzeptiert \`login\`/\`password\` (Basic), \`wsse_username\`/\`wsse_password\` (WS-Security) und \`timeout\`.
- **SOAP Headers** fügt SOAP-Header mit \`name\`, \`namespace\` und \`data\` hinzu.

### Verwenden
@@usage
Ein SOAP Fault antwortet mit 400 oder 500 samt \`faultcode\` und \`detail\`.`,
  },
};

export default de;
