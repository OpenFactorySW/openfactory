# Diferencias con DreamFactory 2.14

OpenFactory se compara respuesta por respuesta con DreamFactory 2.14.2. Estas son las diferencias que quedan, y son intencionales.

## Generales

- No se puede borrar un servicio marcado como no borrable (DF lo permite y deja la instancia inservible).
- `DELETE system/cache` purga los servicios sin vaciar la lista negra de JWT.
- Los mensajes de error de base de datos siguen el formato `SQLSTATE[...]` pero no repiten el SQL.
- Se agrega el tipo de script `typescript` (también como tipo de servicio).
- V8js corre en el motor V8 de Node (node:vm en un worker) en lugar de la extensión V8Js de PHP; `platform.api` sigue siendo síncrono.
- Python usa Python 3 con una clase `Bunch` propia (DF usa Python 2 y el paquete bunch).
- Node.js y TypeScript aceptan `await` y scripts que devuelven una promesa. `event.setResponse` funciona en servicios de script (DF 2.14 responde 500).
- Los scripts PHP corren en un proceso aparte, no dentro del servidor; `$platform['api']` llama a la API por HTTP con un token de script.
- Los scripts en cola (`.queued` y servicios con `queued`) corren en segundo plano en el mismo proceso, sin una cola de Laravel.
- Servicio MySQL con el esquema vacío: DF lista las tablas de todas las bases (con prefijo `base.`); OpenFactory usa la base de la conexión.
- SQLite permite borrar columnas (DF responde 500).
- Firebird permite agregar columnas y publica bien defaults y escala (DF 2.14 con df-firebird falla).
- `GET /api/v2/{servicio_sql}` lista los recursos (DF 2.14 sobre PHP 8 responde 500).
- Las bases SQLite de servicios se guardan en `storage/databases` (o `DF_SQLITE_STORAGE`).
- Un servicio SQL creado antes de esta fase (con la conexión guardada en `service.config`) se migra solo a `sql_db_config` la primera vez que se usa, con usuario y contraseña cifrados.
- `GET system/app/{id}?regenerate=true` regenera la API key de la app pedida (DF 2.14 la regenera mal).
- Un lookup privado se devuelve enmascarado (`**********`) también en lecturas parciales, igual que DF.
- Los scripts guardados en Git (`scm_repository`) responden 501 por ahora.
- Los mensajes de error no se escapan con htmlspecialchars (DF muestra `&#039;`). Con `DF_ESCAPE_ERROR_MESSAGES=true` se comporta igual que DF.

## Caché, servicios web y OAuth

- Los parámetros de query de `rws` se reenvían decodificados una sola vez (DF los codifica dos veces).
- `rws` toma `base_url` del documento OpenAPI del servicio si no está configurado (DF 2.14 no puede).
- Crear o editar un servicio es una transacción: si la configuración falla, no queda el servicio a medias.
- OAuth usa los endpoints vigentes donde DF usa los retirados: GitHub manda el token en el encabezado, Google usa `oauth2.googleapis.com` y `userinfo` v2, LinkedIn usa "Sign In with LinkedIn" (OpenID Connect, permisos `openid profile email`) y Bitbucket usa OAuth 2 y la API 2.0 (DF usa OAuth 1 contra la API 1.0, que ya no existe).
- El error de `Accept` no soportado muestra el contenido con el formato de `print_r` igual que DF.

## NoSQL y LDAP

- CouchDB: los lotes no usan `all_or_nothing` (CouchDB 2+ lo rechaza con 417) y deshacen a mano con `rollback`; PUT por id conserva el id.
- DynamoDB: `offset` salta registros, el borrado por ids con `fields` devuelve los registros y vaciar la tabla funciona (DF falla en los tres).
- Azure Table: `rollback` sin lote deshace de verdad (en DF la condición está invertida).
- Azure DocumentDB: el GET funciona y PATCH por id mezcla con el documento guardado (DF lo reemplaza).
- Cassandra: PUT/PATCH/DELETE por id usan `IF EXISTS` y responden 404 si el registro no existe (en DF un UPDATE de CQL crea el registro); las operaciones por filtro leen las claves y operan por clave; un blob se devuelve en base64. CQL no admite OR, NOT ni `!=`: esos filtros responden 400.
- Couchbase: el filtro N1QL usa parámetros; también acepta `order` además de `order_by`; clave inexistente responde 404 y repetida 409 (DF responde 500).
