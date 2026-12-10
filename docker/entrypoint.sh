#!/bin/sh
# Arranque del contenedor: asegura APP_KEY, crea el primer administrador si se pidió y arranca el servidor.
set -e
cd /app
mkdir -p /data/databases /data/storage /data/scripting

# APP_KEY firma los JWT y cifra campos sensibles. Si no viene por variable, se genera una vez y se guarda en /data.
if [ -z "$APP_KEY" ]; then
  if [ ! -s /data/app_key ]; then
    node -e "process.stdout.write('base64:'+require('crypto').randomBytes(32).toString('base64'))" > /data/app_key
    chmod 600 /data/app_key
    echo "APP_KEY generada y guardada en /data/app_key (respáldala junto con la base de datos)."
  fi
  APP_KEY=$(cat /data/app_key)
  export APP_KEY
fi

TSX=/app/node_modules/.bin/tsx

# Primer administrador desde variables (opcional). Si no se dan, el navegador lleva a /setup.
if [ -n "$OF_ADMIN_EMAIL" ] && [ -n "$OF_ADMIN_PASSWORD" ]; then
  $TSX apps/cli/src/main.ts setup --env /dev/null --email "$OF_ADMIN_EMAIL" --password "$OF_ADMIN_PASSWORD" \
    --first-name "${OF_ADMIN_FIRST_NAME:-Admin}" --last-name "${OF_ADMIN_LAST_NAME:-OpenFactory}" --name "${OF_ADMIN_NAME:-Admin}" \
    || echo "El administrador ya existe; se deja como está."
fi

exec $TSX apps/server/src/main.ts
