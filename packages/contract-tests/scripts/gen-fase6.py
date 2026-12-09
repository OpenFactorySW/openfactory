"""Genera los casos de la fase 6 (caché, web services remotos, OAuth y formatos).

Uso: python3 packages/contract-tests/scripts/gen-fase6.py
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

# ---------------------------------------------------------------- caché
cache = [
    svc('lc', 'cache_local', {'store': 'file', 'default_ttl': 10}),
    svc('rc', 'cache_redis', {'host': '127.0.0.1', 'port': 6379, 'password': 'secreta', 'database_index': 3, 'default_ttl': 10}),
    case('leer servicio redis', 'GET', '/api/v2/system/service', query={'filter': "name='rc'"}),
]
for s in ['lc', 'rc']:
    p = f'/api/v2/{s}'
    cache += [
        case(f'{s} raiz sin clave', 'GET', p),
        case(f'{s} crear texto', 'POST', f'{p}/saludo', raw='hola mundo', contentType='text/plain'),
        case(f'{s} leer texto', 'GET', f'{p}/saludo'),
        case(f'{s} crear repetida', 'POST', f'{p}/saludo', raw='otra', contentType='text/plain'),
        case(f'{s} poner numero json', 'PUT', f'{p}/num', raw='123', contentType='application/json'),
        case(f'{s} leer numero', 'GET', f'{p}/num'),
        case(f'{s} poner varias', 'PUT', p, body={'a': 1, 'b': {'x': [1, 2], 'y': 'z'}}),
        case(f'{s} leer a', 'GET', f'{p}/a'),
        case(f'{s} leer b', 'GET', f'{p}/b'),
        case(f'{s} crear varias repetidas', 'POST', p, body={'a': 2, 'c': 3}),
        case(f'{s} crear varias', 'POST', p, body={'c': 3, 'd': 'cuatro'}),
        case(f'{s} crear anidada', 'POST', f'{p}/sub/clave', body={'v': True}),
        case(f'{s} leer anidada', 'GET', f'{p}/sub/clave'),
        case(f'{s} leer anidada con punto', 'GET', f'{p}/sub.clave'),
        case(f'{s} inexistente', 'GET', f'{p}/nada'),
        case(f'{s} inexistente con default', 'GET', f'{p}/nada', query={'default': 'valor'}),
        case(f'{s} leer y borrar', 'GET', f'{p}/saludo', query={'clear': 'true'}),
        case(f'{s} borrada por clear', 'GET', f'{p}/saludo'),
        case(f'{s} patch', 'PATCH', f'{p}/b', body={'y': 1}),
        case(f'{s} leer patch', 'GET', f'{p}/b'),
        case(f'{s} poner vacio', 'PUT', f'{p}/vacio', raw='', contentType='text/plain'),
        case(f'{s} poner para siempre', 'PUT', f'{p}/fija', query={'forever': 'true'}, raw='fija', contentType='text/plain'),
        case(f'{s} leer para siempre', 'GET', f'{p}/fija'),
        case(f'{s} borrar', 'DELETE', f'{p}/a'),
        case(f'{s} borrar inexistente', 'DELETE', f'{p}/a'),
        case(f'{s} borrar sin clave', 'DELETE', p),
        case(f'{s} leer borrada', 'GET', f'{p}/a'),
    ]
json.dump(cache, open(os.path.join(CASES, 'fase6-cache.json'), 'w'), indent=1, ensure_ascii=False)

# ---------------------------------------------------------------- web services HTTP (rws)
MOCK = 'http://127.0.0.1:7070'
doc = {'swagger': '2.0', 'info': {'title': 'Doc', 'version': '1.0'}, 'host': '127.0.0.1:7070', 'schemes': ['http'], 'basePath': '/echo',
       'paths': {'/users': {'get': {'responses': {}}}, '/users/{id}': {'get': {'responses': {}}}}}
rws = [
    svc('web', 'rws', {'base_url': MOCK, 'headers': [
        {'name': 'X-Custom', 'value': 'fijo', 'pass_from_client': False, 'action': 31},
        {'name': 'X-Pass', 'value': '', 'pass_from_client': True, 'action': 31},
    ], 'parameters': [
        {'name': 'extra', 'value': 'uno', 'exclude': False, 'outbound': True, 'cache_key': True, 'action': 1},
        {'name': 'secreto', 'value': '', 'exclude': True, 'outbound': True, 'cache_key': True, 'action': 31},
    ]}),
    case('leer servicio web', 'GET', '/api/v2/system/service/8'),
    case('web get eco', 'GET', '/api/v2/web/echo/a/b', query={'x': '1', 'y': 'dos'}),
    case('web get excluido y vacio', 'GET', '/api/v2/web/echo', query={'secreto': '1', 'z': '', 'cero': '0'}),
    case('web post json', 'POST', '/api/v2/web/echo', body={'a': 1}),
    case('web post texto', 'POST', '/api/v2/web/echo', raw='hola', contentType='text/plain'),
    case('web put json', 'PUT', '/api/v2/web/echo/1', body={'b': [1, 2]}),
    case('web patch json', 'PATCH', '/api/v2/web/echo/1', body={'c': True}),
    case('web delete', 'DELETE', '/api/v2/web/echo/1'),
    case('web header del cliente', 'GET', '/api/v2/web/echo', headers={'X-Pass': 'del cliente'}),
    case('web texto', 'GET', '/api/v2/web/text'),
    case('web html', 'GET', '/api/v2/web/html'),
    case('web xml', 'GET', '/api/v2/web/xml'),
    case('web 404 remoto', 'GET', '/api/v2/web/status/404'),
    case('web 500 remoto texto', 'GET', '/api/v2/web/status/500text'),
    case('web redireccion', 'GET', '/api/v2/web/redirect'),
    case('web sin contenido', 'GET', '/api/v2/web/empty'),
    case('web raiz', 'GET', '/api/v2/web'),
    case('web access list', 'GET', '/api/v2/web', query={'as_access_list': 'true'}),
    svc('webc', 'rws', {'base_url': MOCK, 'cache_enabled': True, 'cache_ttl': 5}),
    case('webc contador 1', 'GET', '/api/v2/webc/counter'),
    case('webc contador 2 en cache', 'GET', '/api/v2/webc/counter'),
    case('webc contador otra clave', 'GET', '/api/v2/webc/counter', query={'x': '1'}),
    svc('webl', 'rws', {'base_url': MOCK, 'replace_link': True}),
    case('webl enlaces', 'GET', '/api/v2/webl/links'),
    svc('nobase', 'rws', {'base_url': ''}),
    case('nobase llamada', 'GET', '/api/v2/nobase/x'),
    svc('down', 'rws', {'base_url': 'http://127.0.0.1:7999'}),
    case('down llamada', 'GET', '/api/v2/down/x'),
    case('crear rws doc', 'POST', '/api/v2/system/service', body={'resource': [{'name': 'webdoc', 'label': 'Webdoc', 'type': 'rws', 'is_active': True,
        'config': {'base_url': ''}, 'service_doc_by_service_id': [{'format': 0, 'content': json.dumps(doc)}]}]}),
    case('webdoc llamada', 'GET', '/api/v2/webdoc/users/5', known='DreamFactory 2.14 no toma base_url del documento OpenAPI (lee el documento antes de tenerlo); OpenFactory sí'),
    case('webdoc access list', 'GET', '/api/v2/webdoc', query={'as_access_list': 'true'}, known='DreamFactory 2.14 responde 500 sin base_url; OpenFactory lista las rutas del documento'),
    case('rws parametros invalidos', 'POST', '/api/v2/system/service', body={'resource': [{'name': 'badp', 'label': 'B', 'type': 'rws', 'is_active': True, 'config': {'base_url': MOCK, 'parameters': 'x'}}]}),
    svc('badopt', 'rws', {'base_url': MOCK, 'options': {'FOO_BAR': '1'}}),
    case('rws opcion invalida', 'GET', '/api/v2/badopt/echo'),
    case('lookup para rws', 'POST', '/api/v2/system/lookup', body={'resource': [{'name': 'clave', 'value': 'valor-lookup', 'private': False}]}),
    svc('webk', 'rws', {'base_url': MOCK, 'headers': [{'name': 'X-Lookup', 'value': '{clave}', 'action': 31}], 'parameters': [{'name': 'k', 'value': '{clave}', 'outbound': True, 'action': 31}]}),
    case('webk lookup', 'GET', '/api/v2/webk/echo'),
]
json.dump(rws, open(os.path.join(CASES, 'fase6-rws.json'), 'w'), indent=1, ensure_ascii=False)

# ---------------------------------------------------------------- OAuth
AJAX = {'X-Requested-With': 'XMLHttpRequest'}
def oa(name, t, **extra):
    cfg = {'client_id': 'cid', 'client_secret': 'sec', 'redirect_url': 'http://localhost/cb'}
    cfg.update(extra)
    return svc(name, 'oauth_' + t, cfg)
oauth = [
    oa('gh', 'github', icon_class='fa-github'),
    oa('goo', 'google', default_role=None),
    oa('fb', 'facebook'),
    oa('li', 'linkedin'),
    oa('ms', 'microsoft-live'),
    case('leer servicio oauth', 'GET', '/api/v2/system/service', query={'filter': "name='gh'"}),
    case('oauth sin secreto ni redirect', 'POST', '/api/v2/system/service', body={'resource': [{'name': 'gh2', 'label': 'x', 'type': 'oauth_github', 'is_active': True, 'config': {'client_id': 'cid'}}]}),
    case('oauth editar icono', 'PATCH', '/api/v2/system/service', query={'filter': "name='gh'"}, body={'config': {'icon_class': 'fa-git'}}),
    case('oauth leer editado', 'GET', '/api/v2/system/service', query={'filter': "name='gh'"}),
    case('environment con oauth', 'GET', '/api/v2/system/environment', auth='none'),
    case('login github ajax', 'GET', '/api/v2/user/session', query={'service': 'gh'}, headers=AJAX, auth='none'),
    case('login github ajax post', 'POST', '/api/v2/user/session', query={'service': 'gh'}, headers=AJAX, auth='none'),
    case('login github redireccion', 'GET', '/api/v2/user/session', query={'service': 'gh'}, auth='none', noFollow=True, checkHeaders=['location', 'content-type']),
    case('login google ajax', 'GET', '/api/v2/user/session', query={'service': 'goo'}, headers=AJAX, auth='none'),
    case('login facebook ajax', 'GET', '/api/v2/user/session', query={'service': 'fb'}, headers=AJAX, auth='none'),
    case('login linkedin ajax', 'GET', '/api/v2/user/session', query={'service': 'li'}, headers=AJAX, auth='none',
         known='LinkedIn retiró los permisos r_basicprofile/r_emailaddress: OpenFactory pide openid profile email'),
    case('login microsoft ajax', 'GET', '/api/v2/user/session', query={'service': 'ms'}, headers=AJAX, auth='none'),
    case('login servicio inexistente', 'GET', '/api/v2/user/session', query={'service': 'nope'}, auth='none'),
    case('login servicio no oauth get', 'GET', '/api/v2/user/session', query={'service': 'db'}, auth='none'),
    case('login servicio no oauth post', 'POST', '/api/v2/user/session', query={'service': 'db'}, auth='none'),
    case('callback state desconocido', 'POST', '/api/v2/user/session', query={'oauth_callback': 'true', 'state': 'zzz', 'code': 'abc'}, auth='none'),
    case('callback state invalido con servicio', 'POST', '/api/v2/user/session', query={'oauth_callback': 'true', 'service': 'gh', 'state': 'zzz', 'code': 'abc'}, auth='none'),
    case('oauth raiz', 'GET', '/api/v2/gh'),
    case('oauth access list', 'GET', '/api/v2/gh', query={'as_access_list': 'true'}),
    case('oauth sso get', 'GET', '/api/v2/gh/sso'),
    case('oauth borrar', 'DELETE', '/api/v2/system/service/10'),
    case('environment sin facebook', 'GET', '/api/v2/system/environment', auth='none'),
]
json.dump(oauth, open(os.path.join(CASES, 'fase6-oauth.json'), 'w'), indent=1, ensure_ascii=False)

# ---------------------------------------------------------------- formatos XML/CSV
X = 'application/xml'
fmt = [
    case('fmt crear roles json', 'POST', '/api/v2/system/role', body={'resource': [
        {'name': 'fr1', 'description': 'con <menor> & "comillas"', 'is_active': True,
         'role_service_access_by_role_id': [{'service_id': 1, 'component': '*', 'verb_mask': 31, 'requestor_mask': 1}]},
        {'name': 'fr2', 'description': '0123', 'is_active': False}]}),
    case('fmt xml con relacion', 'GET', '/api/v2/system/role', query={'filter': "name like 'fr%'", 'related': 'role_service_access_by_role_id', 'accept': X}),
    case('fmt csv con relacion', 'GET', '/api/v2/system/role', query={'filter': "name like 'fr%'", 'related': 'role_service_access_by_role_id', 'accept': 'text/csv'}),
    case('fmt xml un registro', 'GET', '/api/v2/system/role/1', query={'fields': 'id,name,description', 'accept': X}),
    case('fmt xml con include_count', 'GET', '/api/v2/system/role', query={'fields': 'name', 'include_count': 'true', 'accept': X}),
    case('fmt xml vacio', 'GET', '/api/v2/system/role', query={'filter': "name='nadie'", 'accept': X}),
    case('fmt csv vacio', 'GET', '/api/v2/system/role', query={'filter': "name='nadie'", 'accept': 'text/csv'}),
    case('fmt xml archivo', 'GET', '/api/v2/system/role', query={'fields': 'name', 'file': 'roles.xml'}, checkHeaders=['content-type', 'content-disposition']),
    case('fmt json archivo', 'GET', '/api/v2/system/role', query={'fields': 'name', 'file': 'roles.json'}, checkHeaders=['content-type', 'content-disposition']),
    case('fmt archivo sin extension', 'GET', '/api/v2/system/role', query={'fields': 'name', 'file': 'roles'}, checkHeaders=['content-type', 'content-disposition']),
    case('fmt accept con q', 'GET', '/api/v2/system/role', query={'fields': 'name'}, headers={'Accept': 'application/xml;q=0.9, application/json'}, checkHeaders=['content-type']),
    case('fmt accept html', 'GET', '/api/v2/system/role', query={'fields': 'name'}, headers={'Accept': 'text/html'}, checkHeaders=['content-type']),
    case('fmt accept todo', 'GET', '/api/v2/system/role', query={'fields': 'name'}, headers={'Accept': '*/*'}, checkHeaders=['content-type']),
    case('fmt error 404 csv', 'GET', '/api/v2/system/role/999', query={'accept': 'text/csv'}, checkHeaders=['content-type']),
    case('fmt error 404 xml', 'GET', '/api/v2/system/role/999', query={'accept': X}, checkHeaders=['content-type']),
    case('fmt crear varios xml', 'POST', '/api/v2/system/role', query={'fields': 'name,description,is_active'},
         raw='<?xml version="1.0"?><dfapi><resource><name>fx1</name><is_active>true</is_active></resource><resource><name>fx2</name><description>dos</description></resource></dfapi>', contentType=X),
    case('fmt xml mal formado', 'POST', '/api/v2/system/role', raw='<dfapi><resource><name>roto</name></dfapi', contentType=X,
         known='DreamFactory 2.14 responde 500 "Server Error" (error fatal de PHP); OpenFactory responde 400'),
    case('fmt patch csv', 'PATCH', '/api/v2/system/role', query={'fields': 'name,description'}, raw='id,description\n1,desde csv\n', contentType='text/csv'),
    case('fmt csv vacio body', 'POST', '/api/v2/system/role', raw='', contentType='text/csv'),
    case('fmt csv solo encabezado', 'POST', '/api/v2/system/role', raw='name,description\n', contentType='text/csv'),
    case('fmt leer resultado', 'GET', '/api/v2/system/role', query={'fields': 'name,description,is_active', 'order': 'id'}),
]
json.dump(fmt, open(os.path.join(CASES, 'fase6-formats.json'), 'w'), indent=1, ensure_ascii=False)
print('ok', len(cache), len(rws), len(oauth), len(fmt))
