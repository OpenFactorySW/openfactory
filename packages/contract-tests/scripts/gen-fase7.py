"""Genera los casos de la fase 7 (NoSQL y LDAP).

Uso: python3 packages/contract-tests/scripts/gen-fase7.py
"""
import json, os
HERE = os.path.dirname(os.path.abspath(__file__))
CASES = os.path.join(HERE, '..', 'cases')

def case(name, method, path, **kw):
    c = {'name': name, 'method': method, 'path': path, 'auth': kw.pop('auth', 'admin')}
    c.update(kw)
    return c

def svc(name, type_, config, label=None):
    return case(f'crear servicio {name}', 'POST', '/api/v2/system/service',
                body={'resource': [{'name': name, 'label': label or name.capitalize(), 'type': type_, 'is_active': True, 'config': config}]})

def nosql_cases(s, idf='_id', extra_types=True):
    """Casos comunes de _schema y _table para un servicio NoSQL ya creado con nombre s."""
    p = f'/api/v2/{s}'
    t = f'{p}/_table/gente'
    q = lambda **kw: kw
    out = [
        case(f'{s} raiz', 'GET', p),
        case(f'{s} access list', 'GET', p, query={'as_access_list': 'true'}),
        case(f'{s} schema vacio', 'GET', f'{p}/_schema'),
        case(f'{s} crear tablas', 'POST', f'{p}/_schema', body={'resource': [{'name': 'gente'}, {'name': 'otra', 'label': 'Otra tabla'}]}),
        case(f'{s} crear tabla repetida', 'POST', f'{p}/_schema', body={'resource': [{'name': 'gente'}]}),
        case(f'{s} schema lista', 'GET', f'{p}/_schema'),
        case(f'{s} schema as_list', 'GET', f'{p}/_schema', query={'as_list': 'true'}),
        case(f'{s} schema describir', 'GET', f'{p}/_schema/gente'),
        case(f'{s} schema describir otra', 'GET', f'{p}/_schema/otra'),
        case(f'{s} schema inexistente', 'GET', f'{p}/_schema/nada'),
        case(f'{s} schema campos', 'GET', f'{p}/_schema/gente/_field'),
        case(f'{s} schema fields', 'GET', f'{p}/_schema', query={'fields': 'name,label'}),
        case(f'{s} borrar tabla', 'DELETE', f'{p}/_schema/otra'),
        case(f'{s} borrar tabla inexistente', 'DELETE', f'{p}/_schema/otra'),
        case(f'{s} tablas', 'GET', f'{p}/_table'),
        case(f'{s} tablas as_list', 'GET', f'{p}/_table', query={'as_list': 'true'}),
        case(f'{s} tabla inexistente', 'GET', f'{p}/_table/nada'),
        case(f'{s} crear sin registros', 'POST', t, body={}),
        case(f'{s} crear', 'POST', t, body={'resource': [
            {idf: 'a1', 'name': 'Ana', 'edad': 30, 'activo': True, 'tags': ['x', 'y'], 'dir': {'ciudad': 'Lima', 'cp': 15000}},
            {idf: 'b2', 'name': 'Bob', 'edad': 25, 'activo': False, 'nota': None},
            {idf: 'c3', 'name': 'Carla', 'edad': 41, 'activo': True, 'dir': {'ciudad': 'Quito'}},
        ]}),
        case(f'{s} crear con fields', 'POST', t, query={'fields': '*'}, body={'resource': [{idf: 'd4', 'name': 'Dario', 'edad': 19}]}),
        case(f'{s} crear con fields lista', 'POST', t, query={'fields': 'name'}, body={'resource': [{idf: 'e5', 'name': 'Eva', 'edad': 52}]}),
        case(f'{s} crear sin id', 'POST', t, query={'fields': 'name'}, body={'resource': [{'name': 'SinId', 'edad': 1}]}),
        case(f'{s} crear duplicado', 'POST', t, body={'resource': [{idf: 'a1', 'name': 'Otra Ana'}]}),
        case(f'{s} crear lote con continue', 'POST', t, query={'continue': 'true'}, body={'resource': [{idf: 'f6', 'name': 'Fede', 'edad': 33}, {idf: 'a1', 'name': 'Dup'}, {idf: 'g7', 'name': 'Gabi', 'edad': 28}]}),
        case(f'{s} crear lote con rollback', 'POST', t, query={'rollback': 'true'}, body={'resource': [{idf: 'h8', 'name': 'Hugo'}, {idf: 'a1', 'name': 'Dup'}]}),
        case(f'{s} rollback y continue', 'POST', t, query={'rollback': 'true', 'continue': 'true'}, body={'resource': [{idf: 'i9', 'name': 'Ines'}]}),
        case(f'{s} leer todos', 'GET', t, query={'filter': f"{idf} != 'nadie'", 'order': f'{idf}', 'fields': f'{idf},name,edad'}),
        case(f'{s} leer por id', 'GET', f'{t}/a1'),
        case(f'{s} leer por id fields', 'GET', f'{t}/a1', query={'fields': 'name'}),
        case(f'{s} leer id inexistente', 'GET', f'{t}/zz'),
        case(f'{s} leer ids', 'GET', t, query={'ids': 'a1,c3', 'fields': 'name'}),
        case(f'{s} leer ids con faltante', 'GET', t, query={'ids': 'a1,zz'}),
        case(f'{s} leer ids continue', 'GET', t, query={'ids': 'a1,zz', 'continue': 'true', 'fields': 'name'}),
        case(f'{s} leer por registros', 'POST', t, headers={'X-HTTP-Method': 'GET'}, body={'resource': [{idf: 'b2'}, {idf: 'c3'}]}),
        case(f'{s} filtro igual', 'GET', t, query={'filter': "name = 'Bob'"}),
        case(f'{s} filtro numero', 'GET', t, query={'filter': 'edad > 29', 'order': 'edad', 'fields': 'name,edad'}),
        case(f'{s} filtro mayor igual', 'GET', t, query={'filter': 'edad >= 30', 'order': 'edad desc', 'fields': 'name'}),
        case(f'{s} filtro menor', 'GET', t, query={'filter': '(edad < 30)', 'order': 'edad', 'fields': 'name'}),
        case(f'{s} filtro distinto', 'GET', t, query={'filter': "name != 'Bob'", 'order': 'name', 'fields': 'name'}),
        case(f'{s} filtro booleano', 'GET', t, query={'filter': 'activo = true', 'order': 'name', 'fields': 'name'}),
        case(f'{s} filtro like', 'GET', t, query={'filter': "name like 'A%'", 'fields': 'name'}),
        case(f'{s} filtro like final', 'GET', t, query={'filter': "name like '%la'", 'fields': 'name'}),
        case(f'{s} filtro contains', 'GET', t, query={'filter': "name contains 'ar'", 'order': 'name', 'fields': 'name'}),
        case(f'{s} filtro starts with', 'GET', t, query={'filter': "name starts with 'Ev'", 'fields': 'name'}),
        case(f'{s} filtro in', 'GET', t, query={'filter': "name in ('Ana','Bob')", 'order': 'name', 'fields': 'name'}),
        case(f'{s} filtro and', 'GET', t, query={'filter': "(edad > 20) and (activo = true)", 'order': 'name', 'fields': 'name'}),
        case(f'{s} filtro or', 'GET', t, query={'filter': "(name = 'Ana') or (name = 'Eva')", 'order': 'name', 'fields': 'name'}),
        case(f'{s} filtro is null', 'GET', t, query={'filter': 'nota is null', 'order': 'name', 'fields': 'name'}),
        case(f'{s} filtro campo anidado', 'GET', t, query={'filter': "dir.ciudad = 'Lima'", 'fields': 'name'}),
        case(f'{s} filtro con params', 'GET', t, query={'filter': 'name = :n', 'params[:n]': 'Carla', 'fields': 'name'}),
        case(f'{s} limit y offset', 'GET', t, query={'order': 'edad', 'limit': '2', 'offset': '1', 'fields': 'name', 'filter': 'edad > 0'}),
        case(f'{s} include_count', 'GET', t, query={'include_count': 'true', 'limit': '2', 'order': 'edad', 'fields': 'name', 'filter': 'edad > 0'}),
        case(f'{s} count_only', 'GET', t, query={'count_only': 'true', 'filter': 'edad > 26'}),
        case(f'{s} as_list', 'GET', t, query={'as_list': 'true', 'filter': 'edad > 26', 'order': f'{idf}'}),
        case(f'{s} put por id', 'PUT', f'{t}/b2', body={'name': 'Roberto', 'edad': 26}),
        case(f'{s} leer put', 'GET', f'{t}/b2'),
        case(f'{s} patch por id', 'PATCH', f'{t}/c3', body={'edad': 42, 'nueva': 'si'}),
        case(f'{s} leer patch', 'GET', f'{t}/c3'),
        case(f'{s} patch por id fields', 'PATCH', f'{t}/c3', query={'fields': 'name,edad'}, body={'edad': 43}),
        case(f'{s} patch id inexistente', 'PATCH', f'{t}/zz', body={'edad': 1}),
        case(f'{s} patch registros', 'PATCH', t, body={'resource': [{idf: 'a1', 'edad': 31}, {idf: 'd4', 'edad': 20}]}),
        case(f'{s} patch registros sin id', 'PATCH', t, body={'resource': [{'edad': 31}]}),
        case(f'{s} patch por ids', 'PATCH', t, query={'ids': 'a1,d4', 'fields': 'name,edad'}, body={'resource': [{'activo': False}]}),
        case(f'{s} patch por filtro', 'PATCH', t, query={'filter': 'edad > 40', 'fields': 'name,activo'}, body={'resource': [{'activo': True}]}),
        case(f'{s} patch filtro sin coincidencias', 'PATCH', t, query={'filter': 'edad > 400'}, body={'resource': [{'activo': True}]}),
        case(f'{s} put registros', 'PUT', t, body={'resource': [{idf: 'e5', 'name': 'Eva Maria', 'edad': 53}]}),
        case(f'{s} leer put registros', 'GET', f'{t}/e5'),
        case(f'{s} put por ids', 'PUT', t, query={'ids': 'f6,g7'}, body={'resource': [{'name': 'Igual'}]}),
        case(f'{s} leer put por ids', 'GET', t, query={'ids': 'f6,g7'}),
        case(f'{s} delete por id', 'DELETE', f'{t}/g7'),
        case(f'{s} delete id inexistente', 'DELETE', f'{t}/g7'),
        case(f'{s} delete por ids', 'DELETE', t, query={'ids': 'f6,e5', 'fields': 'name'}),
        case(f'{s} delete por registros', 'DELETE', t, body={'resource': [{idf: 'd4'}]}),
        case(f'{s} delete por filtro', 'DELETE', t, query={'filter': "name = 'SinId'", 'fields': 'name,edad'}),
        case(f'{s} delete sin filtro', 'DELETE', t),
        case(f'{s} leer restantes', 'GET', t, query={'filter': 'edad > 0', 'order': f'{idf}'}),
        case(f'{s} delete force', 'DELETE', t, query={'force': 'true'}),
        case(f'{s} vacia', 'GET', t),
    ]
    return out

mongo = [
    svc('mongo', 'mongodb', {'host': '127.0.0.1', 'port': 27017, 'database': 'oftest'}),
    case('leer servicio mongo', 'GET', '/api/v2/system/service', query={'filter': "name='mongo'"}),
    svc('mongonodb', 'mongodb', {'host': '127.0.0.1'}),
    svc('mongodsn', 'mongodb', {'dsn': '127.0.0.1:27017/oftest', 'password': 'x', 'max_records': 2, 'allow_upsert': True}),
    case('leer servicio mongodsn', 'GET', '/api/v2/system/service', query={'filter': "name='mongodsn'"}),
] + nosql_cases('mongo') + [
    # Específicos de MongoDB
    case('mongo crear con objectid', 'POST', '/api/v2/mongo/_table/gente', query={'fields': '*'}, body={'resource': [
        {'name': 'Oid', 'edad': 5, 'cuando': {'$date': '2020-01-02T03:04:05Z'}}]}),
    case('mongo filtro fecha', 'GET', '/api/v2/mongo/_table/gente', query={'filter': "name = 'Oid'", 'fields': 'name,cuando'}),
    case('mongo filtro json', 'GET', '/api/v2/mongo/_table/gente', query={'filter': '{"edad":{"$lt":10}}', 'fields': 'name'}),
    case('mongo patch modificador', 'PATCH', '/api/v2/mongo/_table/gente', query={'filter': "name = 'Oid'", 'fields': 'name,edad'}, body={'resource': [{'$inc': {'edad': 2}}]}),
    case('mongo leer modificado', 'GET', '/api/v2/mongo/_table/gente', query={'filter': "name = 'Oid'", 'fields': 'name,edad'}),
    case('mongo max_records', 'POST', '/api/v2/mongodsn/_table/gente', body={'resource': [{'_id': 'm1', 'n': 1}, {'_id': 'm2', 'n': 2}, {'_id': 'm3', 'n': 3}]}),
    case('mongo max_records leer', 'GET', '/api/v2/mongodsn/_table/gente', query={'order': '_id'}),
    case('mongo max_records include_count', 'GET', '/api/v2/mongodsn/_table/gente', query={'order': '_id', 'include_count': 'true'}),
    case('mongo upsert put', 'PUT', '/api/v2/mongodsn/_table/gente/m9', body={'n': 9}),
    case('mongo upsert leer', 'GET', '/api/v2/mongodsn/_table/gente/m9'),
    case('mongo sin base', 'GET', '/api/v2/mongonodb/_table'),
    case('mongo borrar tabla gente', 'DELETE', '/api/v2/mongo/_schema/gente'),
    case('mongodsn borrar tabla gente', 'DELETE', '/api/v2/mongodsn/_schema/gente'),
]
json.dump(mongo, open(os.path.join(CASES, 'fase7-mongo.json'), 'w'), indent=1, ensure_ascii=False)
print('ok', len(mongo))

# ---------------------------------------------------------------- GridFS (servicio de archivos sobre MongoDB)
g = '/api/v2/gfs'
gridfs = [
    svc('gfs', 'gridfs', {'host': '127.0.0.1', 'port': 27017, 'database': 'oftest', 'bucket_name': 'b1'}),
    case('leer servicio gfs', 'GET', '/api/v2/system/service', query={'filter': "name='gfs'"}),
    svc('gfs2', 'gridfs', {'dsn': '127.0.0.1:27017/oftest'}),
    case('leer servicio gfs2', 'GET', '/api/v2/system/service', query={'filter': "name='gfs2'"}),
    case('gfs raiz vacia', 'GET', g + '/'),
    case('gfs raiz sin barra', 'GET', g),
    case('gfs access list', 'GET', g, query={'as_access_list': 'true'}),
    case('gfs crear archivo', 'POST', g + '/hola.txt', raw='hola mundo', contentType='text/plain'),
    case('gfs leer archivo', 'GET', g + '/hola.txt', checkHeaders=['content-type', 'content-length']),
    case('gfs propiedades', 'GET', g + '/hola.txt', query={'include_properties': 'true', 'content': 'true'}),
    case('gfs propiedades texto', 'GET', g + '/hola.txt', query={'include_properties': 'true', 'content': 'true', 'is_base64': 'false'}),
    case('gfs listar', 'GET', g + '/'),
    case('gfs crear carpeta', 'POST', g + '/d/'),
    case('gfs crear en carpeta', 'POST', g + '/d/x.txt', raw='equis', contentType='text/plain'),
    case('gfs crear json', 'POST', g + '/a.json', raw='{"a":1}', contentType='application/json'),
    case('gfs listar despues', 'GET', g + '/'),
    case('gfs listar arbol', 'GET', g + '/', query={'full_tree': 'true'}),
    case('gfs listar lista', 'GET', g + '/', query={'as_list': 'true'}),
    case('gfs listar carpeta', 'GET', g + '/d/'),
    case('gfs archivo inexistente', 'GET', g + '/nada.txt'),
    case('gfs carpeta inexistente', 'GET', g + '/nada/'),
    case('gfs ya existe', 'POST', g + '/hola.txt', query={'check_exist': 'true'}, raw='otro', contentType='text/plain'),
    case('gfs reemplazar', 'PUT', g + '/hola.txt', raw='nuevo', contentType='text/plain'),
    case('gfs leer reemplazado', 'GET', g + '/hola.txt'),
    case('gfs crear por lista', 'POST', g + '/', body={'resource': [{'type': 'file', 'name': 'b.txt', 'content': 'abc'}]}),
    case('gfs copiar', 'POST', g + '/', body={'resource': [{'type': 'file', 'name': 'copia.txt', 'source_path': 'hola.txt'}]}),
    case('gfs otro bucket', 'GET', '/api/v2/gfs2/'),
    case('gfs borrar archivo', 'DELETE', g + '/hola.txt'),
    case('gfs borrar inexistente', 'DELETE', g + '/hola.txt'),
    case('gfs borrar por lista', 'DELETE', g + '/', body={'resource': [{'type': 'file', 'path': 'a.json'}]}),
    case('gfs borrar carpeta', 'DELETE', g + '/d/', query={'force': 'true'}),
    case('gfs listar final', 'GET', g + '/', query={'full_tree': 'true'}),
]
json.dump(gridfs, open(os.path.join(CASES, 'fase7-gridfs.json'), 'w'), indent=1, ensure_ascii=False)
print('ok', len(gridfs))

# ---------------------------------------------------------------- CouchDB
CDSN = 'http://admin:couchpw@127.0.0.1:5984'
cp = '/api/v2/couch'
ct = cp + '/_table/gente'
cl = cp + '/_table/lote'
BULK = ('DreamFactory usa _bulk_docs con all_or_nothing, que CouchDB 2+ rechaza con 417; '
        'OpenFactory hace el lote sin esa opción y la operación funciona.')
PUTID = ('DreamFactory pierde el id en PUT por id/ids y crea un documento nuevo con id aleatorio; '
         'OpenFactory reemplaza el documento indicado.')
couch = [
    svc('couch', 'couchdb', {'dsn': CDSN}),
    case('leer servicio couch', 'GET', '/api/v2/system/service', query={'filter': "name='couch'"}),
    svc('couchmal', 'couchdb', {'options': {'x': '1'}}),
    svc('couchopt', 'couchdb', {'dsn': CDSN + '/gente', 'options': {'db': 'gente'}}),
    case('couch raiz', 'GET', cp),
    case('couch access list', 'GET', cp, query={'as_access_list': 'true'}),
    case('couch schema vacio', 'GET', cp + '/_schema'),
    case('couch crear tablas', 'POST', cp + '/_schema', body={'resource': [{'name': 'gente'}, {'name': 'otra', 'label': 'Otra tabla'}, {'name': 'lote'}, {'name': 'auto'}]}),
    case('couch crear tabla repetida', 'POST', cp + '/_schema', body={'resource': [{'name': 'gente'}]}),
    case('couch schema as_list', 'GET', cp + '/_schema', query={'as_list': 'true'}),
    case('couch schema campos', 'GET', cp + '/_schema/gente/_field'),
    case('couch schema fields', 'GET', cp + '/_schema', query={'fields': 'name,label'}),
    case('couch schema inexistente', 'GET', cp + '/_schema/nada'),
    case('couch borrar tabla', 'DELETE', cp + '/_schema/otra'),
    case('couch borrar tabla inexistente', 'DELETE', cp + '/_schema/otra'),
    case('couch tablas', 'GET', cp + '/_table'),
    case('couch tabla inexistente', 'GET', cp + '/_table/nada'),
    case('couch crear sin registros', 'POST', ct, body={}),
    case('couch crear', 'POST', ct, body={'resource': [
        {'_id': 'a1', 'name': 'Ana', 'edad': 30, 'activo': True, 'tags': ['x', 'y'], 'dir': {'ciudad': 'Lima', 'cp': 15000}},
        {'_id': 'b2', 'name': 'Bob', 'edad': 25, 'activo': False, 'nota': None},
        {'_id': 'c3', 'name': 'Carla', 'edad': 41, 'activo': True, 'dir': {'ciudad': 'Quito'}},
    ]}),
    case('couch crear con fields', 'POST', ct, query={'fields': '*'}, body={'resource': [{'_id': 'd4', 'name': 'Dario', 'edad': 19}]}),
    case('couch crear con fields lista', 'POST', ct, query={'fields': 'name'}, body={'resource': [{'_id': 'e5', 'name': 'Eva', 'edad': 52}]}),
    case('couch crear sin id', 'POST', cp + '/_table/auto', query={'fields': 'name'}, body={'resource': [{'name': 'SinId', 'edad': 1}]}),
    case('couch crear duplicado', 'POST', ct, body={'resource': [{'_id': 'a1', 'name': 'Otra Ana'}]}),
    case('couch crear lote con continue', 'POST', ct, query={'continue': 'true'}, body={'resource': [{'_id': 'f6', 'name': 'Fede', 'edad': 33}, {'_id': 'a1', 'name': 'Dup'}, {'_id': 'g7', 'name': 'Gabi', 'edad': 28}]}),
    case('couch rollback y continue', 'POST', ct, query={'rollback': 'true', 'continue': 'true'}, body={'resource': [{'_id': 'i9', 'name': 'Ines'}]}),
    case('couch filtro', 'GET', ct, query={'filter': "name = 'Bob'"}),
    case('couch leer sin filtro', 'GET', ct),
    case('couch leer include_docs', 'GET', ct, query={'include_docs': 'true'}),
    case('couch leer fields', 'GET', ct, query={'fields': 'name'}),
    case('couch leer fields todos', 'GET', ct, query={'fields': '*'}),
    case('couch leer ids solo', 'GET', ct, query={'fields': '_id'}),
    case('couch limit', 'GET', ct, query={'limit': '1', 'fields': 'name'}),
    case('couch offset', 'GET', ct, query={'offset': '1', 'fields': 'name'}),
    case('couch offset con docs', 'GET', ct, query={'offset': '1', 'include_docs': 'true', 'fields': 'name'}),
    case('couch include_count', 'GET', ct, query={'include_count': 'true', 'fields': 'name'}),
    case('couch as_list', 'GET', ct, query={'as_list': 'true'}),
    case('couch leer por id', 'GET', ct + '/a1'),
    case('couch leer por id fields', 'GET', ct + '/a1', query={'fields': 'name'}),
    case('couch leer id inexistente', 'GET', ct + '/zz'),
    case('couch leer ids', 'GET', ct, query={'ids': 'a1,c3', 'fields': 'name'}),
    case('couch leer ids con faltante', 'GET', ct, query={'ids': 'a1,zz'}),
    case('couch leer ids continue', 'GET', ct, query={'ids': 'a1,zz', 'continue': 'true', 'fields': 'name'}),
    case('couch leer por registros', 'POST', ct, headers={'X-HTTP-Method': 'GET'}, body={'resource': [{'_id': 'b2'}, {'_id': 'c3'}]}),
    case('couch patch por id', 'PATCH', ct + '/c3', body={'edad': 42, 'nueva': 'si'}),
    case('couch leer patch', 'GET', ct + '/c3'),
    case('couch patch por id fields', 'PATCH', ct + '/c3', query={'fields': 'name,edad'}, body={'edad': 43}),
    case('couch patch id inexistente', 'PATCH', ct + '/zz', body={'edad': 1}),
    case('couch patch registros sin id', 'PATCH', ct, body={'resource': [{'edad': 31}]}),
    case('couch patch por filtro', 'PATCH', ct, query={'filter': 'edad > 40'}, body={'resource': [{'activo': True}]}),
    case('couch patch un registro', 'PATCH', ct, body={'resource': [{'_id': 'a1', 'edad': 31}]}),
    case('couch patch con continue', 'PATCH', ct, query={'continue': 'true', 'fields': 'edad'}, body={'resource': [{'_id': 'a1', 'edad': 32}, {'_id': 'zz', 'edad': 1}, {'_id': 'd4', 'edad': 20}]}),
    case('couch put registros', 'PUT', ct, body={'resource': [{'_id': 'e5', 'name': 'Eva Maria', 'edad': 53}]}),
    case('couch leer put registros', 'GET', ct + '/e5'),
    case('couch put con fields', 'PUT', ct, query={'fields': '*'}, body={'resource': [{'_id': 'e5', 'name': 'Eva M', 'edad': 54}]}),
    case('couch put continue', 'PUT', ct, query={'continue': 'true'}, body={'resource': [{'_id': 'f6', 'name': 'Fede II'}, {'_id': 'g7', 'name': 'Gabi II'}]}),
    case('couch delete por id', 'DELETE', ct + '/g7'),
    case('couch delete id inexistente', 'DELETE', ct + '/g7'),
    case('couch delete por registros', 'DELETE', ct, body={'resource': [{'_id': 'd4'}]}),
    case('couch delete continue', 'DELETE', ct, query={'continue': 'true', 'fields': 'name'}, body={'resource': [{'_id': 'f6'}, {'_id': 'zz'}]}),
    case('couch delete por filtro', 'DELETE', ct, query={'filter': "name = 'x'"}),
    case('couch delete sin filtro', 'DELETE', ct),
    case('couch leer restantes', 'GET', ct, query={'include_docs': 'true'}),
    case('couch crear vista', 'POST', ct, body={'resource': [{'_id': '_design/d', 'views': {'por_edad': {'map': 'function(doc){ if(doc.edad) emit(doc.edad, doc.name); }'}}}]}),
    case('couch leer vista', 'GET', ct, query={'design': 'd', 'view': 'por_edad'}),
    case('couch leer vista con limite', 'GET', ct, query={'design': 'd', 'view': 'por_edad', 'limit': '1', 'include_count': 'true'}),
    case('couchopt tablas', 'GET', '/api/v2/couchopt/_table'),
    # Lote: operaciones que en DreamFactory fallan contra CouchDB 2+ (diferencias conocidas).
    case('couch lote crear', 'POST', cl, body={'resource': [{'_id': 'l1', 'n': 1}, {'_id': 'l2', 'n': 2}, {'_id': 'l3', 'n': 3}]}),
    case('couch lote crear con rollback', 'POST', cl, query={'rollback': 'true'}, body={'resource': [{'_id': 'l4', 'n': 4}, {'_id': 'l1', 'n': 9}]}, known=BULK),
    case('couch lote patch registros', 'PATCH', cl, body={'resource': [{'_id': 'l1', 'n': 10}, {'_id': 'l2', 'n': 20}]}, known=BULK),
    case('couch lote patch por ids', 'PATCH', cl, query={'ids': 'l1,l2', 'fields': 'n'}, body={'resource': [{'x': True}]}, known=BULK),
    case('couch lote put por id', 'PUT', cl + '/l3', body={'n': 33}, known=PUTID),
    case('couch lote leer', 'GET', cl, query={'include_docs': 'true'}, known=PUTID),
    case('couch lote delete por ids', 'DELETE', cl, query={'ids': 'l1,l2'}, known=BULK),
    case('couch lote delete force', 'DELETE', cl, query={'force': 'true'}, known=BULK),
    case('couch lote vacio', 'GET', cl, known=BULK),
    case('couch borrar tabla gente', 'DELETE', cp + '/_schema/gente'),
]
json.dump(couch, open(os.path.join(CASES, 'fase7-couchdb.json'), 'w'), indent=1, ensure_ascii=False)
print('ok', len(couch))

# ---------------------------------------------------------------- DynamoDB (DynamoDB Local)
# "name" es palabra reservada en DynamoDB y DreamFactory no la escapa en ProjectionExpression,
# así que las pruebas de registros usan "nombre".
import re as _re
def _rename(c):
    if '/_table/' not in c['path']:
        return c
    c = json.loads(json.dumps(c))
    def fix(v):
        if isinstance(v, dict):
            return {('nombre' if k == 'name' else k): fix(x) for k, x in v.items()}
        if isinstance(v, list):
            return [fix(x) for x in v]
        return v
    if 'body' in c: c['body'] = fix(c['body'])
    for k in ('fields', 'filter', 'order'):
        if k in c.get('query', {}):
            c['query'][k] = _re.sub(r'\bname\b', 'nombre', c['query'][k])
    c['name'] = c['name']
    return c
AWSERR = 'Los mensajes de error del SDK de AWS para PHP (Guzzle) no se copian textualmente; se compara el estado.'
OFFSET = 'DreamFactory pasa el offset como ExclusiveStartKey numérico y el SDK lo rechaza; OpenFactory salta los registros.'
DELIDS = 'DreamFactory lee los registros a borrar con BatchGetItem sin claves (falla con fields); OpenFactory los devuelve.'
TRUNC = 'DreamFactory falla al vaciar la tabla (parámetros nulos en buildFilterExpression); OpenFactory la vacía.'
REPE = 'DreamFactory intenta UpdateTable sin cambios y DynamoDB responde "Nothing to update"; se compara el estado.'
DYN = {'key': 'local', 'secret': 'local', 'region': 'us-east-1'}
dp = '/api/v2/dyn'
dt = dp + '/_table/gente'
dyn_known = {
    'dyn crear tabla repetida': (REPE, 'status'),
    'dyn crear duplicado': (AWSERR, 'status'), 'dyn crear lote con continue': (AWSERR, 'status'),
    'dyn crear lote con rollback': (AWSERR, 'status'),
    'dyn filtro is null': (AWSERR, 'status'), 'dyn filtro campo anidado': (AWSERR, 'status'),
    'dyn limit y offset': (OFFSET, None), 'dyn delete por ids': (DELIDS, None), 'dyn delete force': (TRUNC, None),
    'dyn vacia': (TRUNC, None), 'dyn leer restantes': (DELIDS, None),
}
dyn = [
    svc('dyn', 'aws_dynamodb', DYN),
    case('leer servicio dyn', 'GET', '/api/v2/system/service', query={'filter': "name='dyn'"}),
    svc('dynmal', 'aws_dynamodb', {'key': 'x'}),
]
for c in nosql_cases('dyn', idf='id'):
    if c['name'].endswith(('describir', 'describir otra')):
        continue
    c = _rename(c)
    if c['name'] in dyn_known:
        note, cmp = dyn_known[c['name']]
        c['known'] = note
        if cmp: c['compare'] = cmp
    dyn.append(c)
dyn += [
    case('dyn crear tabla numerica', 'POST', dp + '/_schema', body={'resource': [{'name': 'num', 'native': {
        'AttributeDefinitions': [{'AttributeName': 'n', 'AttributeType': 'N'}],
        'KeySchema': [{'AttributeName': 'n', 'KeyType': 'HASH'}]}}]}),
    case('dyn num campos', 'GET', dp + '/_schema/num/_field'),
    case('dyn num crear', 'POST', dp + '/_table/num', body={'resource': [{'n': 1, 'v': 'uno'}, {'n': 2, 'v': 'dos'}]}),
    case('dyn num leer id', 'GET', dp + '/_table/num/1'),
    case('dyn num leer ids', 'GET', dp + '/_table/num', query={'ids': '1,2', 'fields': 'v'}),
    case('dyn num patch', 'PATCH', dp + '/_table/num/2', body={'v': 'DOS'}),
    case('dyn num delete', 'DELETE', dp + '/_table/num/1', query={'fields': '*'}, known=DELIDS),
    case('dyn num delete sin fields', 'DELETE', dp + '/_table/num/2'),
    case('dyn filtro exists', 'GET', dp + '/_table/num', query={'filter': 'v exists'}),
    case('dyn borrar tabla num', 'DELETE', dp + '/_schema/num'),
    case('dyn borrar tabla gente', 'DELETE', dp + '/_schema/gente'),
]
json.dump(dyn, open(os.path.join(CASES, 'fase7-dynamodb.json'), 'w'), indent=1, ensure_ascii=False)
print('ok', len(dyn))
