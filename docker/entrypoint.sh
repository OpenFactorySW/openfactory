#!/bin/sh
# Arranque del contenedor: asegura APP_KEY, espera a la base de sistema, crea el primer administrador
# si se pidió y arranca el servidor (las migraciones corren solas al arrancar).
set -e
cd /app
mkdir -p /data/databases /data/storage /data/scripting /data/script-cache

# APP_KEY firma los JWT y cifra campos sensibles. Si no viene por variable, se genera una vez y se guarda en /data.
if [ -z "$APP_KEY" ]; then
  if [ ! -s /data/app_key ]; then
    node -e "process.stdout.write('base64:'+require('crypto').randomBytes(32).toString('base64'))" > /data/app_key
    chmod 600 /data/app_key
    echo "APP_KEY generated and saved to /data/app_key (back it up together with the database)."
  fi
  APP_KEY=$(cat /data/app_key)
  export APP_KEY
fi

# Con una base de sistema externa (MySQL, PostgreSQL, SQL Server, Oracle), espera hasta que acepte conexiones.
if [ "${DB_CONNECTION:-sqlite}" != "sqlite" ] && [ -n "$DB_HOST" ]; then
  node -e '
    const net = require("net");
    const defaults = { mysql: 3306, pgsql: 5432, sqlsrv: 1433, oracle: 1521 };
    const host = process.env.DB_HOST, port = Number(process.env.DB_PORT || defaults[process.env.DB_CONNECTION] || 0);
    const limit = Date.now() + Number(process.env.OF_DB_WAIT_SECONDS || 120) * 1000;
    const tryOnce = () => {
      const s = net.connect({ host, port }, () => { s.end(); process.exit(0); });
      s.on("error", () => {
        if (Date.now() > limit) { console.error(`The system database ${host}:${port} is not responding.`); process.exit(1); }
        setTimeout(tryOnce, 2000);
      });
    };
    console.log(`Waiting for the system database at ${host}:${port}...`);
    tryOnce();
  '
fi

TSX=/app/node_modules/.bin/tsx

# Primer administrador desde variables (opcional). Si no se dan, el navegador lleva a /setup.
if [ -n "$OF_ADMIN_EMAIL" ] && [ -n "$OF_ADMIN_PASSWORD" ] && [ ! -e /data/.admin_created ]; then
  $TSX apps/cli/src/main.ts setup --env /dev/null --email "$OF_ADMIN_EMAIL" --password "$OF_ADMIN_PASSWORD" \
    --first-name "${OF_ADMIN_FIRST_NAME:-Admin}" --last-name "${OF_ADMIN_LAST_NAME:-OpenFactory}" --name "${OF_ADMIN_NAME:-Admin}" \
    && touch /data/.admin_created
fi

exec $TSX apps/server/src/main.ts
