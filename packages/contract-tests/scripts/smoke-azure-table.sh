#!/bin/bash
# Smoke test de azure_table contra Azurite (azurite-table en :10002).
# Requisitos: OpenFactory en $OF con AZURE_TABLE_ENDPOINT=http://127.0.0.1:10002/devstoreaccount1,
# token admin en $OFT y un servicio "azt" (azure_table, cuenta devstoreaccount1, protocolo http).
OF=${OF:-http://127.0.0.1:3000}
T=/api/v2/azt/_table/smoke
fail=0
R(){ local m=$1 p=$2 d=$3; if [ -n "$d" ]; then curl -s -X "$m" "$OF$p" -H "X-DreamFactory-Session-Token: $OFT" -H 'Content-Type: application/json' -d "$d"; else curl -s -X "$m" "$OF$p" -H "X-DreamFactory-Session-Token: $OFT"; fi; }
chk(){ if echo "$2" | grep -q -- "$3"; then echo "OK   $1"; else echo "FAIL $1: $2"; fail=1; fi; }
R DELETE /api/v2/azt/_schema/smoke >/dev/null
chk "crear tabla"        "$(R POST /api/v2/azt/_schema '{"resource":[{"name":"smoke"}]}')" '"name":"smoke"'
chk "insertar"           "$(R POST $T '{"resource":[{"PartitionKey":"mx","RowKey":"1","nombre":"Ana","edad":30},{"PartitionKey":"mx","RowKey":"2","nombre":"Beto","edad":41},{"PartitionKey":"co","RowKey":"3","nombre":"Caro","edad":25,"grande":3000000000}]}')" '"RowKey":"3"'
chk "filtro >="          "$(R GET "$T?filter=edad%3E%3D30&fields=nombre")" '"nombre":"Beto"'
chk "filtro AND"         "$(R GET "$T?filter=(PartitionKey%20=%20'co')%20AND%20(edad%20<%2030)")" '"grande":3000000000'
chk "Timestamp"          "$(R GET "$T/1?PartitionKey=mx")" '"timezone":"UTC"'
chk "ids + PartitionKey" "$(R GET "$T?ids=1,2&PartitionKey=mx&fields=nombre")" '"nombre":"Ana"'
chk "patch"              "$(R PATCH "$T/1?PartitionKey=mx&fields=*" '{"edad":31}')" '"edad":31'
chk "put reemplaza"      "$(R PUT "$T/2?PartitionKey=mx" '{"nombre":"Beto R"}' >/dev/null; R GET "$T/2?PartitionKey=mx")" '"nombre":"Beto R"'
chk "duplicado + rollback" "$(R POST "$T?rollback=true" '{"resource":[{"PartitionKey":"mx","RowKey":"7"},{"PartitionKey":"mx","RowKey":"1"}]}')" 'The specified entity already exists'
chk "rollback deshizo"   "$(R GET "$T?filter=RowKey%20eq%20'7'")" '"resource":\[\]'
chk "lote por partición" "$(R POST "$T?rollback=true&PartitionKey=pe" '{"resource":[{"RowKey":"10"},{"RowKey":"11"}]}')" '"RowKey":"11"'
chk "borrar por filtro"  "$(R DELETE "$T?filter=PartitionKey%20%3D%20'pe'&fields=RowKey")" '"RowKey":"10"'
chk "borrar tabla"       "$(R DELETE /api/v2/azt/_schema/smoke)" 'success'
exit $fail
