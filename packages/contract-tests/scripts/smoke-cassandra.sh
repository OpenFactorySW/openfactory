#!/bin/bash
# Smoke test del conector cassandra.
# Requisitos: Cassandra en 127.0.0.1:9042 con el keyspace of_test, OpenFactory en $OF,
# token admin en $OFT y un servicio "cas" (cassandra, hosts 127.0.0.1, keyspace of_test).
OF=${OF:-http://127.0.0.1:3000}
T=/api/v2/cas/_table/smoke
fail=0
R(){ local m=$1 p=$2 d=$3; if [ -n "$d" ]; then curl -s -X "$m" "$OF$p" -H "X-DreamFactory-Session-Token: $OFT" -H 'Content-Type: application/json' -d "$d"; else curl -s -X "$m" "$OF$p" -H "X-DreamFactory-Session-Token: $OFT"; fi; }
chk(){ if echo "$2" | grep -q -- "$3"; then echo "OK   $1"; else echo "FAIL $1: $2"; fail=1; fi; }
R DELETE /api/v2/cas/_schema/smoke >/dev/null
chk "crear tabla"      "$(R POST /api/v2/cas/_schema '{"resource":[{"name":"smoke","field":[{"name":"id","type":"uuid","is_primary_key":true},{"name":"nombre","type":"string"},{"name":"edad","type":"integer"},{"name":"alta","type":"timestamp"},{"name":"tags","db_type":"list<text>"}]}]}')" '"name":"smoke"'
chk "esquema"          "$(R GET /api/v2/cas/_schema/smoke)" '"primary_key":\["id"\]'
chk "insertar (uuid generado)" "$(R POST "$T?fields=*" '{"resource":[{"nombre":"Ana","edad":30,"alta":"2026-01-02 03:04:05","tags":["a","b"]},{"nombre":"Beto","edad":41}]}')" '"alta":"2026-01-02 03:04:05.000+0000"'
chk "filtro y conteo"  "$(R GET "$T?filter=edad%20%3E%3D%2035&fields=nombre&include_count=true")" '"count":1'
chk "OR no soportado"  "$(R GET "$T?filter=edad%20=%201%20or%20edad%20=%202")" 'OR is not supported'
ID=$(R GET "$T?filter=nombre%20=%20'Ana'&fields=id" | python3 -c "import sys,json;print(json.load(sys.stdin)['resource'][0]['id'])")
chk "patch por id"     "$(R PATCH "$T/$ID?fields=edad" '{"edad":31}')" '"edad":31'
chk "put inexistente"  "$(R PUT "$T/00000000-0000-0000-0000-000000000000" '{"edad":1}')" '"code":404'
chk "patch por filtro" "$(R PATCH "$T?filter=edad%20%3E%2040&fields=nombre,edad" '{"resource":[{"edad":42}]}')" '"edad":42'
chk "borrar por id"    "$(R DELETE "$T/$ID?fields=nombre")" '"nombre":"Ana"'
chk "vaciar"           "$(R DELETE "$T?force=true")" 'success'
chk "borrar tabla"     "$(R DELETE /api/v2/cas/_schema/smoke)" 'success'
exit $fail
