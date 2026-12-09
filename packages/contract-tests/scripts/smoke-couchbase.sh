#!/bin/bash
# Smoke test del conector couchbase.
# Requisitos: Couchbase (kv, n1ql, index) en 127.0.0.1, OpenFactory en $OF, token admin en $OFT
# y un servicio "cb" (couchbase, host 127.0.0.1, usuario administrador del clúster).
OF=${OF:-http://127.0.0.1:3000}
T=/api/v2/cb/_table/smoke
fail=0
R(){ local m=$1 p=$2 d=$3; if [ -n "$d" ]; then curl -s -X "$m" "$OF$p" -H "X-DreamFactory-Session-Token: $OFT" -H 'Content-Type: application/json' -d "$d"; else curl -s -X "$m" "$OF$p" -H "X-DreamFactory-Session-Token: $OFT"; fi; }
chk(){ if echo "$2" | grep -q -- "$3"; then echo "OK   $1"; else echo "FAIL $1: $2"; fail=1; fi; }
R DELETE /api/v2/cb/_schema/smoke >/dev/null
chk "crear bucket"     "$(R POST /api/v2/cb/_schema '{"resource":[{"name":"smoke","ramQuotaMB":100}]}')" '"name":"smoke"'
chk "insertar"         "$(R POST $T '{"resource":[{"_id":"a1","nombre":"Ana","edad":30,"dir":{"ciudad":"CDMX"}},{"_id":"b2","nombre":"Beto","edad":41}]}')" '"_id":"b2"'
chk "id repetido"      "$(R POST $T '{"resource":[{"_id":"a1","nombre":"x"}]}')" '"code":409'
chk "leer por id"      "$(R GET "$T/a1")" '"ciudad":"CDMX"'
chk "no existe"        "$(R GET "$T/zz")" '"code":404'
chk "filtro N1QL OR"   "$(R GET "$T?filter=(edad%20%3E%2035)%20or%20(dir.ciudad%20=%20'CDMX')&fields=nombre&include_count=true")" '"count":2'
chk "patch"            "$(R PATCH "$T/a1?fields=*" '{"edad":31}')" '"edad":31'
chk "put inexistente"  "$(R PUT "$T/zz" '{"nombre":"x"}')" '"code":404'
chk "rollback"         "$(R POST "$T?rollback=true" '{"resource":[{"_id":"c3"},{"_id":"a1"}]}' >/dev/null; R GET "$T/c3")" '"code":404'
chk "borrar por ids"   "$(R DELETE "$T?ids=a1,b2&fields=nombre")" '"nombre":"Beto"'
chk "borrar bucket"    "$(R DELETE /api/v2/cb/_schema/smoke)" 'success'
exit $fail
