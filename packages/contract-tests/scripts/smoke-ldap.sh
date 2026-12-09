#!/bin/bash
# Smoke test del conector LDAP contra un OpenLDAP de prueba.
# Requisitos: OpenFactory en $OF (default http://127.0.0.1:3000), token admin en $OFT,
# servicio "dir" (tipo ldap) creado y usuarios jdoe/secreto1 (grupo devs) y sinmail/secreto2.
OF=${OF:-http://127.0.0.1:3000}
fail=0
chk(){ if echo "$2" | grep -q "$3"; then echo "OK   $1"; else echo "FAIL $1: $2"; fail=1; fi; }
L(){ curl -s -X POST "$OF/api/v2/user/session?service=dir" -H 'Content-Type: application/json' -d "$1"; }
A(){ curl -s "$OF$1" -H "X-DreamFactory-Session-Token: $OFT"; }
chk "login jdoe"         "$(L '{"username":"jdoe","password":"secreto1"}')" '"email":"jdoe@example.org"'
chk "clave incorrecta"   "$(L '{"username":"jdoe","password":"mal"}')" '"code":401'
chk "login sin mail"     "$(L '{"username":"sinmail","password":"secreto2"}')" 'sinmail+dir@example.org'
chk "buscar usuario"     "$(A '/api/v2/dir/user/jdoe')" 'uid=jdoe'
chk "usuario inexistente" "$(A '/api/v2/dir/user/nadie')" '"code":404'
chk "grupo devs"         "$(A '/api/v2/dir/group/devs')" 'cn=devs'
chk "environment adldap" "$(A '/api/v2/system/environment')" 'service=dir'
exit $fail
