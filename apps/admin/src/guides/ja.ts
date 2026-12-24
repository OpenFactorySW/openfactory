import type { GuideTexts } from './index';

/** 日本語ガイド。形式は guides/index.ts を参照。 */
const ja: GuideTexts = {
  families: {
    sql: `{label} データベースを REST API として公開します。テーブル、ビュー、ストアドプロシージャ、関数に対応し、フィルター、リレーション、一括処理、ロールによるアクセス制御が使えます。

### ローカルで起動する
手元にサーバーがなければ、Docker で起動できます。
@@docker

### 設定する
1. **情報** で短い **名前** を入力します（パス \`/api/v2/{name}\` になります）。
2. **設定** に接続情報を入力します。上のコンテナの場合:
@@config
3. 保存します。OpenFactory が接続を確認してスキーマを読み込みます。失敗した場合は、原因がメッセージに表示されます。
4. **ロール** でアクセスを許可し（サービス \`{name}\`、コンポーネント \`_table/*\` または \`*\`）、そのロールで **アプリ** を作成して API キーを取得します。

### 使う
@@usage
スクリプト（例: \`{name}._table.{table}.post.pre_process\`）から、保存前にデータを変更できます。
@@script
テーブル、フィールド、リレーションは **スキーマ** で確認・編集でき、すべてのエンドポイントは **API ドキュメント** にあります。`,

    nosql: `SQL データベースと同じテーブル API で {label} を公開します。\`_table\` でドキュメントを読み書きし、\`_schema\` でコレクションを一覧・作成します。フィルター、\`fields\`、\`limit\`/\`offset\`、一括処理、ロールによるアクセス制御が使えます。

### ローカルで起動する
@@docker

### 設定する
1. **情報** で **名前** を入力します（パスは \`/api/v2/{name}\`）。
2. **設定** で、上のコンテナの場合:
@@config
3. 保存し、**ロール** でサービス \`{name}\` へのアクセスを許可します。

### 使う
@@usage`,

    file: `ファイルストレージを API として公開します。フォルダーの一覧、アップロード、ダウンロード、移動、削除ができ、公開パスは認証なしで配信できます。

### ローカルで起動する
@@docker

### 設定する
1. **情報** で **名前** を入力します（パスは \`/api/v2/{name}\`）。
2. **設定** で:
@@config
3. **Public Path** は、API キーなしで \`{base}/{name}/<パス>\` から配信するフォルダーです（Web アプリの画像やファイルに便利）。すべて非公開なら空のままにします。
4. 保存し、**ロール** でアクセスを許可します。**ファイル** で内容を参照できます。

### 使う
@@usage`,

    email: `API やスクリプトからメールを送信します。**メールテンプレート** のテンプレートと、件名・本文の \`{shimei}\` のような変数が使えます。

### ローカルで起動する
実際にメールを送らずに試すには Mailpit を使います。SMTP ですべて受け取り、ブラウザーに表示します。
@@docker

### 設定する
@@config
@@env

### 使う
@@usage
\`"template": "<テンプレート名>"\` を指定すると、\`subject\` と \`body_text\`/\`body_html\` の代わりにテンプレートを使います。このサービスは **設定 → メール** で選んで、招待、登録、パスワード再設定にも使えます。`,

    cache: `有効期限付きでデータ（為替レート、トークン、計算コストの高い結果など）を保存するキーバリューストアです。API やスクリプトから使えます。

### ローカルで起動する
@@docker

### 設定する
@@config
**Default TTL** の単位は DreamFactory と同じく分です。

### 使う
@@usage
\`?ttl=\` で有効期限（分）を変更、\`?forever=true\` で無期限、GET で \`?clear=true\` を付けると読み取り後に削除します。`,

    oauth: `ユーザーが {provider} アカウントでサインインできるようにします。初回は、選んだロールで OpenFactory にユーザーが作成されます。

### 設定する
1. {provider} のコンソール（[{console}]({console})）で OAuth アプリを作成します。
2. サインインを完了するページを戻り先（コールバック）URL として登録します。例:
@@redirect
3. **Client ID** と **Client Secret** を **設定** にコピーし、**Redirect URL** に同じ URL を入力します。
4. **Default Role**（または **Role per App** でアプリごとのロール）を選んで保存します。

### 使う
@@usage
アプリのサインイン画面には {provider} のボタンが自動で表示されます。プロバイダーのトークンを付けて \`POST /api/v2/{name}/sso\` を呼ぶと、リダイレクトなしでサインインできます（モバイルアプリ向け）。`,

    ldap: `ディレクトリのユーザーでサインインします。初回は、所属グループに応じたロールで OpenFactory に「シャドー」ユーザーが作成されます。

### ローカルで起動する
@@docker

### 設定する
@@config
- 一致するグループがない場合は **Default Role** が割り当てられます。**Group to Role Map** はグループ（DN）ごとにロールを割り当てます。
- **Username**/**Password** はユーザーとグループを検索するサービスアカウントです。パスワードは暗号化して保存されます。
- \`ldaps://\` で自己署名証明書を使う場合は、\`.env\` に \`LDAP_TLS_REJECT_UNAUTHORIZED=false\` を設定します。

### 使う
@@usage
\`GET /api/v2/{name}/user\` と \`/group\` でディレクトリを検索できます。サインイン画面のプロバイダー一覧にこのサービスが表示されます。`,

    script: `コードがスクリプトそのものであるサービスです。\`/api/v2/{name}\` を呼ぶたびにスクリプトが実行され、その戻り値が返されます。独自ロジック、連携、複数サービスを組み合わせたエンドポイントに使えます。

### 前提条件
サーバー上で \`{program}\` で実行されます（変数 \`{env}\` でプログラムを変更できます）。**スクリプト** 画面にインストール済みのバージョンが表示され、見つからない場合は警告されます。

### 設定する
1. **情報** で **名前** を入力します（パスは \`/api/v2/{name}\`）。
2. **設定** でスクリプトを書きます。2 つのパラメーターを足す例:
@@code
3. 保存し、**ロール** でアクセスを許可します。

### 使う
@@usage
スクリプトは \`event\`（\`request\` に \`method\`、\`parameters\`、\`payload\`、\`headers\`、\`resource\` にパスの残り）と \`platform\`（同じセッションで他のサービスを呼ぶ \`platform.api\`、\`platform.session\`、\`platform.config\`）を受け取ります。`,

    broker: `API やスクリプトから {label} にメッセージを発行し、**Subscriptions** を設定すると、届いたメッセージごとにスクリプトを実行します。

### ローカルで起動する
@@docker

### 設定する
@@config
- **Subscriptions**: OpenFactory がバックグラウンドで受信する対象です。保存後、上のカードに **受信中** かどうかが表示されます。
- **Run scripts as app**: スクリプトが他のサービスを呼ぶときに、そのロールを使うアプリです。
- **On script error**: \`retry\` はスクリプトが失敗したらメッセージを再試行し、\`discard\` は破棄します。

### 発行する
@@publish
別のサービスのスクリプトから:
@@fromscript

### メッセージごとに処理する
**スクリプト** でイベント \`{name}.message.post.pre_process\`（1 つだけなら \`{name}.message.{topic}.post.pre_process\`）を作成します。
@@script
ブローカーなしで試すには、管理者がサンプルメッセージで \`POST /api/v2/{name}/message/{topic}\` を呼び出せます。`,

    pending: `このサービス種別は DreamFactory との互換性のためカタログにありますが、OpenFactory ではまだ実装されていません。作成はできますが、呼び出しには 501（Not Implemented）が返ります。`,
  },

  types: {
    mysql: `### メモ
- MySQL 5.7 以降と MariaDB 10 以降に対応しています。**Session Modes** と **Use Strict Mode** は接続時に適用されます。`,
    pgsql: `### メモ
- **Schema** でスキーマを選びます（既定は \`public\`）。クラウドのサーバーでは **SSL Mode** を \`require\` にします。`,
    memsql: `### メモ
- SingleStore は MySQL プロトコルを使います。ローカルでの確認には、例のように MariaDB を使えます。`,
    sqlsrv: `### メモ
- tedious クライアント（同梱、追加ドライバー不要）を使います。自己署名証明書の場合は **Trust Server Certificate** を、Azure SQL では **Encrypt** をオンにします。`,
    oracle: `### メモ
- Thin モードの oracledb を使うため、Instant Client は不要です。接続には **Service Name**、**SID**、または完全な **TNS** 記述子を使えます。
- 初回はコンテナーの準備に 1〜2 分かかります。`,
    firebird: `### メモ
- Firebird 3 以降で、\`WireCrypt = Enabled\`（\`Required\` ではない）と \`AuthServer = Srp256, Srp, Legacy_Auth\` が必要です。例のコンテナーでは設定済みです。`,
    ibmdb2: `### メモ
- \`ibm_db\` ドライバーは任意です。上の最初のコマンドでインストールします（IBM Data Server Driver をダウンロードします）。コンテナーがデータベースを作成するまで数分かかります。`,
    informix: `### メモ
- \`ibm_db\` を使って DRDA（ポート 9089）で接続します。別途インストールが必要です（上の最初のコマンド）。テーブル名と列名は小文字になります。`,
    sqlanywhere: `### ローカルで起動する
公開されたサーバーイメージはありません。OpenFactory のマシンにドライバーと SAP のクライアントライブラリをインストールします。
@@install`,
    sqlite: `SQLite データベースを REST API として公開します。テーブル、ビュー、フィルター、リレーション、一括処理、ロールによるアクセス制御が使えます。サーバーは不要で、ファイルだけです。

### 設定する
1. **情報** で **名前** を入力します（パスは \`/api/v2/{name}\`）。
2. **設定** の **Database** がファイルです。ファイル名だけなら \`storage/databases\`（変数 \`DF_SQLITE_STORAGE\`）に作成されます。絶対パスも使えます。
@@config
3. 保存します。ファイルがなければ空で作成されます。テーブルは **スキーマ** で作成します。

### 使う
@@sql.usage`,

    mongodb: `### メモ
- **Connection String**（\`mongodb://\`、Atlas なら \`mongodb+srv://\`）か、ホスト・ポート・データベースの個別フィールドを使います。テーブルはコレクション、id は \`_id\` です。`,
    couchdb: `### メモ
- CouchDB の各データベースがテーブルです。id は \`_id\` で、更新には \`_rev\` が必要です。`,
    aws_dynamodb: `### メモ
- **Region** は必須です。AWS では DynamoDB の権限を持つ IAM キーを使います。ローカルでは変数 \`AWS_ENDPOINT_URL_DYNAMODB\` で DynamoDB Local を指定します。`,
    azure_table: `### メモ
- Azure ではストレージアカウントの名前とキーを使います。Azurite の場合、上の値は標準の開発用アカウントです。id は \`PartitionKey\` + \`RowKey\` です。`,
    azure_documentdb: `### メモ
- データベースは事前に存在している必要があります。新しいコンテナーは \`/id\` をパーティションキーにします。`,
    cassandra: `### メモ
- keyspace は事前に存在している必要があります（2 つ目のコマンドで作成します）。データセンター名が \`datacenter1\` でない場合は、**Options** に \`local_data_center\` を設定します。
- CQL のフィルターでは OR、NOT、\`!=\` は使えません。`,
    couchbase: `### メモ
- コンテナー起動後に http://localhost:8091 を開き、クラスターとバケットを作成します。各バケットがテーブルです。kv、n1ql、index サービスを有効にしてください。`,

    local_file: `### メモ
- OpenFactory の \`storage\` フォルダー（変数 \`DF_MANAGED_STORAGE_PATH\`）に保存します。**Root Folder** が空なら \`storage/app\`、相対パスは \`storage\` の中、絶対パスはそのまま使われます。`,
    aws_s3: `### メモ
- AWS ではバケット（**Container**）に権限のある IAM キーを使います。MinIO など S3 互換ストレージでは、\`.env\` に \`AWS_ENDPOINT_URL_S3\` を設定し、MinIO コンソール（http://localhost:9001）でバケットを作成します。`,
    azure_blob: `### メモ
- Azure ではアカウント名とキーを使います。Azurite の場合は、\`.env\` の \`AZURE_STORAGE_ENDPOINT\` でエミュレーターを指定します。`,
    sftp_file: `### メモ
- パスワードか **Private Key** を使えます。**Host Finger Print** はサーバーの身元を確認します（本番環境では推奨）。`,
    gridfs: `### メモ
- ファイルを MongoDB 内の GridFS バケット **Bucket Name**（既定は \`fs\`）に保存します。`,

    local_email: `### メモ
- \`.env\` の設定を使います。\`MAIL_DRIVER=sendmail\`（\`SENDMAIL_DEFAULT_COMMAND\` と併用）、または \`smtp\`（\`MAIL_HOST\`、\`MAIL_PORT\`、\`MAIL_USERNAME\`、\`MAIL_PASSWORD\`、\`MAIL_ENCRYPTION\` と併用）。差出人は \`MAIL_FROM_ADDRESS\` と \`MAIL_FROM_NAME\` から取られます。`,
    smtp_email: `### メモ
- 本番ではプロバイダーの SMTP サーバーを使います（ポート 587 で \`tls\`、または 465 で \`ssl\`）。Mailpit はユーザー名もパスワードも不要です。`,
    mailgun_email: `### メモ
- **Mailgun Domain** と **API Key** は Mailgun のダッシュボードで確認できます。EU リージョンでは \`.env\` に \`MAILGUN_ENDPOINT=api.eu.mailgun.net\` を設定します。`,
    mandrill_email: `### メモ
- Mandrill（Mailchimp Transactional）の **API Key** を貼り付けます。`,
    sparkpost_email: `### メモ
- 送信権限のある SparkPost の **API Key** を貼り付けます。`,
    aws_ses: `### メモ
- \`ses:SendRawEmail\` 権限を持つ IAM キーと、ドメインまたは差出人を検証した **Region** が必要です。\`AWS_ENDPOINT_URL_SES\` でエミュレーターも使えます。`,

    cache_local: `### メモ
- **Store** で保存先を選びます: \`file\`（\`storage\` 内）、\`array\`（メモリー、再起動で消える）、\`redis\` または \`memcached\`（\`.env\` の \`REDIS_*\` または \`MEMCACHED_*\` 変数を使用）。`,
    cache_redis: `### メモ
- Redis を共有する場合は **Database Index** でデータを分けられます。`,

    'oauth_microsoft-live': `### メモ
- Microsoft Entra で、Web のリダイレクト URI を持つアプリを登録します。自社テナントの場合は **Use custom OAuth 2.0 provider** をオンにし、\`MS_LIVE_AUTH_URL\`、\`MS_LIVE_TOKEN_URL\`、\`MS_LIVE_USER_URL\` を設定します。`,
    oauth_twitter: `### メモ
- X は OAuth 1.0a を使います。**Client ID** はアプリの API Key、**Client Secret** は API Key Secret です。`,
    oauth_google: `### メモ
- 種類が「ウェブ アプリケーション」の「OAuth クライアント ID」を作成し、「承認済みのリダイレクト URI」に戻り先 URL を追加します。`,
    oauth_github: `### メモ
- GitHub で Settings → Developer settings → OAuth Apps → New OAuth App を開きます。「Authorization callback URL」が戻り先 URL です。`,

    adldap: `### Active Directory
AD ではユーザーは短い名前（\`sAMAccountName\`）でサインインし、OpenFactory が **Account Suffix** を付け加えます。例:
@@adldap.config
AD のグループに応じてロールを割り当てるには **Map Group to Role** をオンにします。`,

    v8js: `### メモ
- Node 内（worker の node:vm）で実行され、追加のプログラムは不要です。\`platform.api\` は DreamFactory と同じく同期的です。`,
    nodejs: `### メモ
- \`platform.api.get/post/...\` は Promise を返すので \`await\` を使います。\`require\` は \`DF_SCRIPTING_PATHS\` のモジュールを読み込みます。`,
    typescript: `### メモ
- 実行前に esbuild でコンパイルされます。\`event\` と \`platform\` には型が付いています。`,
    python: `### メモ
- スクリプトは関数の本体です。余分なインデントを付けずに書きます。\`platform.api.post(...)\` は HTTP レスポンスを返すので、\`json.loads(r.read())\` を使います。`,
    php: `### メモ
- コマンドラインの \`php\` を使います。\`$platform['api']\` で他のサービスを呼び出せます。`,
    go: `### メモ
- Go 1.21 以降が必要です。保存時にコンパイルされ（失敗した場合はエラーに行番号が表示されます）、バイナリはキャッシュされます。`,
    rust: `### メモ
- \`cargo\` を含む Rust が必要です。初回のビルドは \`serde_json\` をダウンロードするため時間がかかりますが、その後はキャッシュされます。`,

    kafka: `### メモ
- **Consumer group** を使うと、複数の OpenFactory インスタンスにメッセージが分配されます。スラッシュで囲んだ購読（\`/orders\\..*/\`）は正規表現です。
- Confluent Cloud や MSK では、**Use TLS**、**SASL mechanism**（\`plain\`、\`scram-sha-256\`、\`scram-sha-512\`）、ユーザー名とパスワードを設定します。`,
    rabbitmq: `### メモ
- **Default exchange** を設定すると、キューではなく exchange に発行します（本文に \`routing_key\` を指定）。**Prefetch** は同時に処理するメッセージ数を制限します。
- \`GET /api/v2/{name}/consume/{topic}?limit=10\` で必要なときにメッセージを読み取れます。`,
    nats: `### メモ
- **Publish with JetStream** はメッセージを stream に保存します（事前に作成してください）。**Queue group** を使うと、各インスタンスにコピーが届くのを防げます。
- \`POST /api/v2/{name}/request/<subject>\` は request/reply です。購読側のスクリプトが \`event.setResponse(...)\` で応答すると、それが返答になります。`,
    redis_streams: `### メモ
- **Consumer group** を使うとメッセージが分配され、XACK で確認されます。グループなしでは各インスタンスがすべて読み取ります。**Max length** は stream を切り詰めます。
- \`GET /api/v2/{name}/consume/{topic}?group=<グループ>\` で必要なときに読み取れます。`,
    aws_sqs: `### メモ
- AWS では **Endpoint** を空にし、SQS の権限を持つ IAM キーを使います。2 つ目のコマンドで ElasticMQ にキューを作成します。
- スクリプトが失敗すると、visibility timeout の経過後にメッセージが再び現れます。`,

    aws_sns: `Amazon SNS のトピック（標準または FIFO）に通知を発行します。DreamFactory の df-aws API とも互換性があります。

### ローカルで起動する
moto（AWS エミュレーター）を使い、AWS CLI でトピックを作成します。
@@docker

### 設定する
@@config
AWS では **Endpoint** を空にし、\`sns:Publish\` 権限を持つ IAM キーを使います。

### 使う
@@usage
\`GET /api/v2/{name}/topic\` でトピックを一覧表示します。トピックに届いた内容を処理するには、SQS キューを購読させて（**Subscriptions** 付きの Amazon SQS サービスを使う）か、webhook を使います。`,

    webhook: `他のシステム（GitHub、Stripe、Slack、Shopify、WhatsApp など）からの呼び出しを OpenFactory の URL で受け取り、署名を検証してスクリプトを実行します。

### 設定する
1. **Authentication** を選びます: \`github\`、\`stripe\`、\`slack\`、\`hmac_sha256\`（Shopify など HMAC で署名するサービス）、\`token\`（共有トークン。Meta/WhatsApp）、\`api_key\`、\`none\`。
2. プロバイダーから受け取った **Secret** を貼り付けます（または自分で作ってプロバイダー側に設定します）。
3. **Endpoints**（任意）に \`orders\` のような名前を追加すると、それぞれに別のスクリプトを用意できます。
4. 保存し、この URL をプロバイダーに登録します。
@@url

### 処理する
**スクリプト** でイベント \`{name}.post.pre_process\`（または \`{name}.<endpoint>.post.pre_process\`）を作成します。
@@script
**イベントを変更可能** をオンにすると、\`event.setResponse(...)\` でプロバイダーに応答できます。時間のかかる処理には、応答後に実行される \`{name}.post\` イベントを使います。

### 試す
@@test
サインイン中の管理者は、**API ドキュメント** から署名なしで呼び出せます。`,

    graphql: `データベース上の GraphQL API（または別の GraphQL サーバーへのプロキシ）です。ロールは REST API と同じです。

### 設定する
1. **Mode** が \`database\` の場合: **Database services** で既存のデータベースを 1 つ以上選びます。スキーマはそのテーブルとリレーションから作られます。
2. **Read only** はミューテーションをなくし、**Max records** は \`limit\` の上限です。
3. **Mode** が \`remote\` の場合: 別サーバーの **URL** と **Headers**（例: \`Authorization\`）を入力します。
4. 保存し、**ロール** でサービス \`{name}\` と使用するデータベースへのアクセスを許可します。

### クエリ
各テーブルには \`filter\`、\`order\`、\`limit\`、\`offset\` を持つ一覧と、\`<テーブル>_count\`、\`<テーブル>_by_pk\`、ミューテーション \`insert_\`、\`update_\`、\`delete_\` があります。リレーションは入れ子のフィールドです。
@@query

### 使う
@@usage
\`X-DreamFactory-API-Key\` ヘッダーを付ければ、どの GraphQL クライアント（Apollo、urql、Postman、Insomnia）でも使えます。`,

    grpc: `REST API やスクリプトから gRPC サーバーを呼び出します。\`.proto\` を貼り付けると、各メソッドを \`/api/v2/{name}/<パッケージ.サービス>/<メソッド>\` で呼べます。

### ローカルで起動する
サンプルメソッドを持つテストサーバーです（\`.proto\` は github.com/moul/pb の grpcbin フォルダーにあります）。
@@docker

### 設定する
1. **Address**: サーバーの \`ホスト:ポート\`。TLS を使う場合は **Use TLS** をオンにします。
2. **Proto definition**: \`.proto\` を貼り付けます（\`google/protobuf/*\` の型は同梱済み）。保存時に検証されます。例:
@@proto
3. **Metadata**: 毎回の呼び出しに付ける固定ヘッダー（例: \`authorization\`）。
4. 保存すると、上の **メソッド** カードに見つかったメソッドが表示されます。

### 使う
@@usage
サーバーストリーミングは \`{ "resource": [...] }\` を返し、クライアントストリーミングと双方向ストリーミングは \`{ "messages": [...] }\` を受け取ります。gRPC のエラーは HTTP に変換されます（NOT_FOUND → 404、UNAVAILABLE → 503 など）。`,

    mcp: `サービスを AI エージェント（Claude、Cursor、VS Code、ChatGPT、その他の MCP クライアント）のツールにします。ロールの権限は守られます。

### 設定する
1. **Services** で公開するサービスを選びます。データベースからはテーブルの一覧、説明、検索のツールが、その他のサービスからはルートを呼び出すツールが作られます。
2. **Read only**（既定でオン）では、作成・変更・削除のツールは公開されません。
3. **Instructions**: エージェントが知っておくべきこと（各データベースの用途、業務ルール）。
4. エージェント専用に権限を絞ったロールの **アプリ** を作り、管理者ではなくそのアプリの API キーを使います。

### クライアントを接続する
Claude Code:
@@claude
Claude Desktop、Cursor、VS Code など（\`mcp.json\` または MCP サーバーの設定）:
@@client

### 試す
@@test
上のカードには、現在のセッションから見えるツールが表示されます。`,

    ai: `OpenFactory を AI モデル（Anthropic Claude、OpenAI、Google Gemini、Mistral、Ollama、または OpenAI 互換の API）に接続し、API、スクリプト、スクリプトのアシスタントから使えるようにします。

### 設定する
@@config
- **API Key** は暗号化して保存されます。**System Prompt** はすべての会話に追加されます。
- **Allow Model Per Request** を有効にすると、呼び出しごとにモデルを選べます。

### ローカルで起動する（API キー不要）
@@ollama

### 使う
@@usage
\`"stream": true\` を付けると、回答をリアルタイム（SSE）で受け取れます。Node.js のスクリプトから:
@@script`,

    rws: `外部の HTTP API を OpenFactory の背後に置きます。アプリは \`/api/v2/{name}/...\` を呼び、OpenFactory がベース URL に転送します。ロール、キャッシュ、スクリプト、クライアントからは見えない秘密のヘッダーが使えます。

### 設定する
@@config
- **Parameters** と **Headers** は、選んだメソッドの呼び出しすべてに追加されます（例: プロバイダーの API キー）。
- **Data Retrieval Caching Enabled** は、指定した分数だけ GET のレスポンスを保持します。
- **サービス定義** にプロバイダーの OpenAPI を貼り付けると、API ドキュメントで確認できます。

### 使う
@@usage`,

    soap: `SOAP Web サービスを JSON の REST API として公開します。OpenFactory が WSDL を読み込み、各操作を \`/api/v2/{name}/<操作>\` で呼べるようにします。

### 設定する
@@config
- **Endpoint** は WSDL のアドレスを置き換えます。**Options** には \`login\`/\`password\`（Basic）、\`wsse_username\`/\`wsse_password\`（WS-Security）、\`timeout\` を指定できます。
- **SOAP Headers** は \`name\`、\`namespace\`、\`data\` で SOAP ヘッダーを追加します。

### 使う
@@usage
SOAP Fault の場合は、\`faultcode\` と \`detail\` を付けて 400 または 500 を返します。`,
  },
};

export default ja;
