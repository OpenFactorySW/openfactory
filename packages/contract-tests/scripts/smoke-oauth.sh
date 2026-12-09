#!/usr/bin/env bash
# Prueba de humo del login OAuth completo contra mocks/oauth-mock.mjs (puerto 7072).
# OpenFactory debe arrancar con las URL del proveedor apuntando al mock:
#   export OAUTH_GITHUB_TOKEN_URL=http://127.0.0.1:7072/token OAUTH_GITHUB_USER_URL=http://127.0.0.1:7072/user-noemail \
#          OAUTH_GITHUB_EMAILS_URL=http://127.0.0.1:7072/emails \
#          OAUTH_TWITTER_REQUEST_URL=http://127.0.0.1:7072/request_token OAUTH_TWITTER_TOKEN_URL=http://127.0.0.1:7072/access_token \
#          OAUTH_TWITTER_USER_URL=http://127.0.0.1:7072/verify
# Uso: node mocks/oauth-mock.mjs 7072 &  ;  TOKEN=<token admin> bash scripts/smoke-oauth.sh
set -u
OF=${OF:-http://localhost:3000}; H="X-DreamFactory-Session-Token: $TOKEN"; J='Content-Type: application/json'; AJ='X-Requested-With: XMLHttpRequest'; fail=0
chk() { if echo "$2" | grep -q -- "$3"; then echo "ok   $1"; else echo "FALLA $1: $2"; fail=1; fi; }
curl -s -X POST $OF/api/v2/system/service -H "$H" -H "$J" -d '{"resource":[{"name":"smokegh","label":"GH","type":"oauth_github","is_active":true,"config":{"client_id":"cid","client_secret":"sec","redirect_url":"http://localhost/cb"}},{"name":"smoketw","label":"TW","type":"oauth_twitter","is_active":true,"config":{"client_id":"cid","client_secret":"sec","redirect_url":"http://localhost/cb"}}]}' >/dev/null
R=$(curl -s "$OF/api/v2/user/session?service=smokegh" -H "$AJ"); ST=$(echo "$R" | grep -o 'state=[A-Za-z0-9]*' | cut -d= -f2)
chk "redirección OAuth 2" "$R" '"redirect":true'
chk "callback OAuth 2" "$(curl -s -X POST "$OF/api/v2/user/session?oauth_callback=true&state=$ST&code=good")" '"email":"octo+smokegh@github.example"'
chk "state usado dos veces" "$(curl -s -X POST "$OF/api/v2/user/session?oauth_callback=true&service=smokegh&state=$ST&code=good")" '"code":500'
chk "sso con token" "$(curl -s -X POST $OF/api/v2/smokegh/sso -H "$J" -d '{"access_token":"tok123","token_type":"bearer"}')" '"oauth_token":"tok123"'
chk "sso token malo" "$(curl -s -X POST $OF/api/v2/smokegh/sso -H "$J" -d '{"access_token":"x"}')" '"code":401'
chk "redirección OAuth 1" "$(curl -s "$OF/api/v2/user/session?service=smoketw" -H "$AJ")" 'oauth_token=tmp'
chk "callback OAuth 1 (firma HMAC-SHA1)" "$(curl -s -X POST "$OF/api/v2/user/session?oauth_callback=true&oauth_token=tmp&oauth_verifier=v")" '"email":"octo+smoketw@example.com"'
for n in smokegh smoketw; do
  ID=$(curl -s "$OF/api/v2/system/service?filter=name%3D$n&fields=id" -H "$H" | grep -o '"id":[0-9]*' | cut -d: -f2)
  curl -s -X DELETE $OF/api/v2/system/service/$ID -H "$H" >/dev/null
done
exit $fail
