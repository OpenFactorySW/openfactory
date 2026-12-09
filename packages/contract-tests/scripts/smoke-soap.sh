#!/usr/bin/env bash
# Prueba de humo SOAP contra mocks/soap-mock.mjs (puerto 7071) y OpenFactory en $OF (default localhost:3000).
# Uso: node mocks/soap-mock.mjs 7071 &  ;  TOKEN=<token admin> bash scripts/smoke-soap.sh
set -u
OF=${OF:-http://localhost:3000}; H="X-DreamFactory-Session-Token: $TOKEN"; fail=0
chk() { if echo "$2" | grep -q -- "$3"; then echo "ok   $1"; else echo "FALLA $1: $2"; fail=1; fi; }
curl -s -X POST $OF/api/v2/system/service -H "$H" -H 'Content-Type: application/json' -d '{"resource":[{"name":"smokecalc","label":"smokecalc","type":"soap","is_active":true,"config":{"wsdl":"http://127.0.0.1:7071/calc?wsdl","options":{"wsse_username":"ana","wsse_password":"pw"},"headers":[{"name":"AuthHeader","namespace":"http://example.com/calc","data":{"Token":"t123"}}]}}]}' >/dev/null
chk "lista operaciones" "$(curl -s "$OF/api/v2/smokecalc?as_list=true" -H "$H")" '"Add","Divide","WhoAmI"'
chk "Add por GET" "$(curl -s "$OF/api/v2/smokecalc/Add?a=2&b=3" -H "$H")" '"AddResult":5'
chk "Divide por POST" "$(curl -s -X POST $OF/api/v2/smokecalc/Divide -H "$H" -H 'Content-Type: application/json' -d '{"a":9,"b":3}')" '"DivideResult":3'
chk "Fault" "$(curl -s -X POST $OF/api/v2/smokecalc/Divide -H "$H" -H 'Content-Type: application/json' -d '{"a":1,"b":0}')" '"faultcode":"soap:Client"'
chk "WSSE + header" "$(curl -s $OF/api/v2/smokecalc/WhoAmI -H "$H")" '{"user":"ana","token":"t123"}'
chk "operación inexistente" "$(curl -s $OF/api/v2/smokecalc/Nope -H "$H")" '"status_code":404'
ID=$(curl -s "$OF/api/v2/system/service?filter=name%3Dsmokecalc&fields=id" -H "$H" | grep -o '"id":[0-9]*' | cut -d: -f2)
curl -s -X DELETE $OF/api/v2/system/service/$ID -H "$H" >/dev/null
exit $fail
