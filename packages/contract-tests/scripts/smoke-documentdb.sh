#!/bin/bash
# Smoke test de azure_documentdb contra el emulador de Cosmos DB (vnext-preview con --protocol http).
# Requisitos: base "oftest" creada en el emulador, OpenFactory en $OF, token admin en $OFT
# y un servicio "ddb" (azure_documentdb, uri http://127.0.0.1:8081, clave del emulador, database oftest).
OF=${OF:-http://127.0.0.1:3000}
T=/api/v2/ddb/_table/smoke
fail=0
R(){ local m=$1 p=$2 d=$3; if [ -n "$d" ]; then curl -s -X "$m" "$OF$p" -H "X-DreamFactory-Session-Token: $OFT" -H 'Content-Type: application/json' -d "$d"; else curl -s -X "$m" "$OF$p" -H "X-DreamFactory-Session-Token: $OFT"; fi; }
chk(){ if echo "$2" | grep -q -- "$3"; then echo "OK   $1"; else echo "FAIL $1: $2"; fail=1; fi; }
R DELETE /api/v2/ddb/_schema/smoke >/dev/null
chk "crear colección"  "$(R POST /api/v2/ddb/_schema '{"resource":[{"name":"smoke"}]}')" '"name":"smoke"'
chk "insertar"         "$(R POST $T '{"resource":[{"id":"a1","nombre":"Ana","edad":30},{"id":"b2","nombre":"Beto","edad":41,"dir":{"ciudad":"CDMX"}}]}')" '"id":"b2"'
chk "id generado"      "$(R POST $T '{"resource":[{"nombre":"SinId","edad":20}]}')" '"id":"[0-9a-f-]\{36\}"'
chk "leer tabla"       "$(R GET "$T?fields=id,nombre")" '"nombre":"SinId"'
chk "filtro OR"        "$(R GET "$T?filter=(edad%20%3E%2035)%20or%20(edad%20%3C%2025)&fields=nombre&include_count=true")" '"count":2'
chk "subcampo"         "$(R GET "$T?filter=dir.ciudad%20=%20'CDMX'&fields=nombre")" '"nombre":"Beto"'
chk "no existe"        "$(R GET "$T/zz")" '"code":404'
chk "patch mezcla"     "$(R PATCH "$T/a1?fields=*" '{"edad":31}')" '"nombre":"Ana"'
chk "duplicado + rollback" "$(R POST "$T?rollback=true" '{"resource":[{"id":"c3"},{"id":"a1"}]}' >/dev/null; R GET "$T/c3")" '"code":404'
chk "borrar por filtro" "$(R DELETE "$T?filter=edad%20%3C%2025&fields=nombre")" '"nombre":"SinId"'
chk "borrar colección" "$(R DELETE /api/v2/ddb/_schema/smoke)" 'success'
exit $fail
