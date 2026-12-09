"""Genera los casos fase5-<motor>.json a partir de fase2-mysql.json (mismos nombres de caso).

Uso: python3 packages/contract-tests/scripts/gen-fase5.py
Los motores se comparan con snapshots/fase2-mysql.json, salvo Firebird, que se compara con la
grabación de DreamFactory 2.14 real (snapshots/fase5-firebird.json).
"""
import json, os
HERE = os.path.dirname(os.path.abspath(__file__))
CASES = os.path.join(HERE, '..', 'cases')
base = json.load(open(os.path.join(CASES, 'fase2-mysql.json')))

SERVICE = 'El servicio tiene otro nombre y tipo que el de la referencia MySQL'
NATIVE = 'Tipos nativos del motor (db_type, largo, supports_multibyte) distintos de MySQL'
NO_ACTION = 'El motor no tiene ON UPDATE RESTRICT: informa NO ACTION'
NULLS = 'El motor ordena los NULL al final en orden ascendente (MySQL los pone primero)'
SQLSTATE = 'DB2 informa el SQLSTATE 23505 para la llave duplicada, como PDO_IBM'
FB_BUGS = 'DreamFactory 2.14 con Firebird: falla al agregar columnas (500) y publica defaults y escala erróneos; OpenFactory lo hace bien'
NATIVE_CASES = ['campo email', 'campos de contact', 'describe tras agregar']
KNOWN = {
 'sqlsrv': {**{n: NATIVE for n in NATIVE_CASES}, 'relaciones de contact': NO_ACTION},
 'oracle': {**{n: NATIVE for n in NATIVE_CASES}, 'relaciones de contact': NO_ACTION, 'orden y paginacion': NULLS},
 'memsql': {},
 'ibmdb2': {**{n: NATIVE for n in NATIVE_CASES}, 'relaciones de contact': NO_ACTION, 'orden y paginacion': NULLS, 'crear duplicado unico': SQLSTATE},
 'informix': {n: NATIVE for n in NATIVE_CASES},
 'firebird': {n: FB_BUGS for n in ['campos de contact', 'agregar campo', 'describe tras agregar', 'listar contactos', 'por id', 'related belongs_to', 'related inexistente']},
}
ENGINES = {
 'sqlsrv': ('ms', 'Ms', {"host": "127.0.0.1", "port": 1433, "database": "oftest", "username": "sa", "password": "OfTest!2345", "schema": "dbo"}),
 'oracle': ('ora', 'Ora', {"host": "127.0.0.1", "port": 1521, "database": "FREEPDB1", "username": "oftest", "password": "OfTest2345"}),
 'memsql': ('mem', 'Mem', {"host": "127.0.0.1", "port": 3306, "database": "oftest", "username": "of", "password": "ofpass", "schema": "oftest"}),
 'firebird': ('fb', 'Fb', {"host": "127.0.0.1", "port": 3050, "database": "/var/lib/firebird/data/ofnode.fdb", "username": "SYSDBA", "password": "masterkey", "charset": "UTF8"}),
 'ibmdb2': ('db2', 'Db2', {"host": "127.0.0.1", "port": 50000, "database": "oftest", "username": "db2inst1", "password": "OfTest2345"}),
 'informix': ('ifx', 'Ifx', {"host": "127.0.0.1", "port": 9089, "database": "oftest", "server": "informix", "username": "informix", "password": "in4mix"}),
}
for eng, (svc, label, cfg) in ENGINES.items():
    out = []
    for c in base:
        c = json.loads(json.dumps(c).replace('/api/v2/my/', f'/api/v2/{svc}/').replace('/api/v2/my"', f'/api/v2/{svc}"'))
        if c['name'] == 'crear servicio':
            r = c['body']['resource'][0]
            r.update({"name": svc, "label": label, "type": eng}); r['config'] = cfg
            if eng != 'firebird': c['known'] = SERVICE
        reason = KNOWN[eng].get(c['name'])
        if reason and not c.get('known'): c['known'] = reason
        out.append(c)
    json.dump(out, open(os.path.join(CASES, f'fase5-{eng}.json'), 'w'), indent=1, ensure_ascii=False)
print('ok')
